// Phones and tablets get the "Play on a laptop or desktop" screen and download no game files.
// Computers, including ones with a touch screen, still start the game.
// Serves the page from engine/ballisticakit-web/web, or tests BASE when it is set.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { chromium, devices } from 'playwright-core'

const WEB = path.join(import.meta.dirname, '../engine/ballisticakit-web/web')
const SITE = path.join(import.meta.dirname, '../site/public')
let BASE = process.env.BASE
let server
if (!BASE) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png' }
  server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x').pathname
    const f = url.startsWith('/img/') ? path.join(SITE, url) : path.join(WEB, path.basename(url) || 'index.html')
    if (!fs.existsSync(f)) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f))
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  BASE = `http://127.0.0.1:${server.address().port}/index.html`
}

const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36'
const MAC = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${chrome}`
const WIN = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome}`
const LINUX = `Mozilla/5.0 (X11; Linux x86_64) ${chrome}`
const CROS = `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${chrome}`
const ua = (userAgent) => ({ userAgent, viewport: { width: 1180, height: 820 } })
// name, blocked, context options, touch points, primary pointer is touch, has a mouse or trackpad
const CASES = [
  ['iPhone', true, devices['iPhone 13'], 5, true, false],
  ['iPhone landscape', true, devices['iPhone 13 landscape'], 5, true, false],
  ['Android phone', true, devices['Pixel 7'], 5, true, false],
  ['Android tablet', true, devices['Galaxy Tab S4'], 5, true, false],
  ['iPad that reports itself as a Mac', true, ua(MAC), 5, true, false],
  ['iPad with a trackpad', true, ua(MAC), 5, false, true],
  ['Android tablet asking for desktop sites', true, ua(LINUX), 5, true, true],
  ['Windows tablet with no keyboard', true, ua(WIN), 10, true, false],
  ['Mac', false, ua(MAC), 0, false, true],
  ['Windows PC', false, ua(WIN), 0, false, true],
  ['Windows laptop with a touch screen', false, ua(WIN), 10, false, true],
  ['Linux PC', false, ua(LINUX), 0, false, true],
  ['Linux laptop with a touch screen', false, ua(LINUX), 10, false, true],
  ['Chromebook with a touch screen', false, ua(CROS), 10, false, true],
]

const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }
const b = await chromium.launch({ channel: 'chrome', headless: true })
for (const [name, blocked, opts, touch, coarse, fine] of CASES) {
  const ctx = await b.newContext({ ...opts, permissions: ['clipboard-read', 'clipboard-write'] })
  await ctx.addInitScript(([touch, coarse, fine]) => {
    Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => touch })
    const real = window.matchMedia.bind(window)
    const fake = { '(pointer: coarse)': coarse, '(any-pointer: fine)': fine }
    window.matchMedia = (q) => (q in fake ? { matches: fake[q] } : real(q))
  }, [touch, coarse, fine])
  const p = await ctx.newPage()
  const game = []
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  // Abort the game files, so a computer only has to ask for them.
  await p.route(/BallisticaKit\.(data|js|wasm)/, (r) => { game.push(r.request().url()); return r.abort() })
  await p.goto(BASE + '?room=abc234&utm_source=x')
  await p.waitForTimeout(1000)
  const shown = await p.isVisible('#desktop-only')
  check(shown === blocked, `${name}: ${blocked ? 'sees the laptop or desktop message' : 'does not see the message'}`)
  check((game.length === 0) === blocked, `${name}: ${blocked ? 'downloads no game files' : 'starts loading the game'}`)
  if (blocked) {
    check(errors.length === 0, `${name}: no page errors ${errors}`)
    const fits = await p.evaluate(() => {
      const r = document.getElementById('desktop-only-copy').getBoundingClientRect()
      return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth
    })
    check(fits, `${name}: the Copy link button fits on the screen`)
    await p.click('#desktop-only-copy')
    const copied = await p.getByText('Copied!', { exact: true }).waitFor({ timeout: 1400 }).then(() => true, () => false)
    check(copied, `${name}: Copy link says Copied!`)
    const link = await p.evaluate(() => navigator.clipboard.readText())
    check(link === BASE.replace('index.html', '') + '?room=ABC234', `${name}: the copied link keeps the room code (${link})`)
  }
  if (process.env.SHOTS && blocked) await p.screenshot({ path: path.join(process.env.SHOTS, name.replaceAll(' ', '-') + '.png') })
  await ctx.close()
}
await b.close()
server?.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

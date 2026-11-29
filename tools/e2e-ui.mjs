// Clicks through the real menus with mouse and keyboard: Play, Join Room,
// type a code, paste a link, and opens Create Room. Screenshots go to OUT.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8090/index.html'
const OUT = process.env.OUT || '/tmp/bweb'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, })
const p = await ctx.newPage()
p.on('console', (m) => { const t = m.text(); if (/UI |rooms\]|Traceback|Error|File "/.test(t) && !/pickle/.test(t)) console.log(t.slice(0, 300)) })
await p.goto(BASE + '?v=' + Date.now(), { timeout: 120000 })
await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(15000)
const py = (code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
const shot = (n) => p.screenshot({ path: `${OUT}/ui-${n}.png` })
const steps = JSON.parse(process.env.STEPS || '[]')
for (const [i, s] of steps.entries()) {
  if (s.click) await p.mouse.click(s.click[0], s.click[1])
  if (s.type) await p.keyboard.type(s.type, { delay: 80 })
  if (s.key) await p.keyboard.press(s.key)
  if (s.paste) {
    await p.evaluate((t) => {
      const dt = new DataTransfer()
      dt.setData('text/plain', t)
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }))
      document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Meta' }))
    }, s.paste)
  }
  if (s.py) await py(s.py)
  await sleep(s.wait || 1500)
  await shot(i)
}
await b.close()

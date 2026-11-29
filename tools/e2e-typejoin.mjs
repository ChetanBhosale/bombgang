// Host creates a room; a second browser joins by clicking Play, Join Room,
// typing the code on the keyboard and pressing Enter.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8090/index.html'
const b = await chromium.launch({ channel: 'chrome', headless: !process.env.HEADED, args: ['--use-angle=metal', '--enable-gpu'] })
const tabs = []
for (const name of ['host', 'c1']) {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
  p.on('console', (m) => { const t = m.text(); if (/ROSTER|rooms\]|Traceback/.test(t)) console.log(name, '|', t.slice(0, 200)) })
  await p.goto(BASE + '?v=' + Date.now(), { timeout: 120000 })
  tabs.push(p)
}
for (const p of tabs) await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(15000)
const [host, c1] = tabs
const py = (p, c) => p.evaluate((x) => Module.ccall('web_py_exec', null, ['string'], [x]), c)
await py(host, `from bauiv1lib import bgrooms as r
s = r.RoomSettings()
s.fix()
r.start_room(s)`)
await host.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
const code = await host.evaluate(() => document.getElementById('room-code').textContent)
console.log('ROOM CODE', code)
// HIDE_HOST=1 makes the host tab act hidden the way Chrome does it: no
// animation frames, plus the visibilitychange event.
if (process.env.HIDE_HOST) {
  await host.evaluate(() => {
    window._realRaf = window.requestAnimationFrame
    window.requestAnimationFrame = () => 0
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  console.log('HOST HIDDEN')
}
await c1.mouse.click(642, 497); await sleep(2500)
await c1.mouse.click(896, 385); await sleep(2500)
await c1.keyboard.type(code.toLowerCase(), { delay: 80 })
await c1.keyboard.press('Enter')
await sleep(25000)
await py(host, "import bascenev1 as bs\nprint('ROSTER', len(bs.get_game_roster()))")
await sleep(2000)
await c1.screenshot({ path: '/tmp/bweb/typejoin.png' })
// CSTEPS: more client actions after joining (same shape as e2e-ui STEPS).
for (const [i, s] of JSON.parse(process.env.CSTEPS || '[]').entries()) {
  if (s.click) await c1.mouse.click(s.click[0], s.click[1])
  if (s.key) await c1.keyboard.press(s.key)
  await sleep(s.wait || 1500)
  await c1.screenshot({ path: `/tmp/bweb/c-${i}.png` })
}
if (process.env.CSTEPS) {
  await py(host, "import bascenev1 as bs\nprint('ROSTER', len(bs.get_game_roster()))")
  await py(c1, "import bascenev1 as bs\nprint('ROSTER client session', type(bs.get_foreground_host_session()).__name__, bs.get_connection_to_host_info_2())")
  await sleep(2000)
}
await b.close()

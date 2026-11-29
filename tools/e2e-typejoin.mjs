// Host creates a room; a second browser joins by clicking Play, Join Room,
// typing the code on the keyboard and pressing Enter.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8090/index.html'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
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
// HOST=frozen pauses the host loop like a hidden tab; HOST=bg uses the
// hidden-tab worker ticking instead.
if (process.env.HOST === 'frozen') await host.evaluate(() => Module._web_set_background(1))
if (process.env.HOST === 'bg') await host.evaluate(() => window._bgSetBackground(true))
await c1.mouse.click(642, 497); await sleep(2500)
await c1.mouse.click(896, 385); await sleep(2500)
await c1.keyboard.type(code.toLowerCase(), { delay: 80 })
await c1.keyboard.press('Enter')
await sleep(25000)
if (process.env.HOST) await host.evaluate(() => { window._bgSetBackground(false); Module._web_set_background(0) })
await sleep(1000)
await py(host, "import bascenev1 as bs\nprint('ROSTER', len(bs.get_game_roster()))")
await sleep(2000)
await c1.screenshot({ path: '/tmp/bweb/typejoin.png' })
await b.close()

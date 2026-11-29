// One host alone in a Deathmatch room with bots on: bots must appear and fight.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8090/index.html'
const OUT = process.env.OUT || '/tmp/bweb'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const p = await b.newPage({ viewport: { width: 960, height: 540 } })
p.on('console', (m) => { const t = m.text(); if (/BOTS|Traceback|Error|File "|bgbots/.test(t)) console.log(t.slice(0, 300)) })
await p.goto(BASE + '?v=' + Date.now(), { timeout: 120000 })
await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(20000)
const py = (code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
await py(`from bauiv1lib import bgrooms as r
s = r.RoomSettings(map_name='Doom Shroom', bots=True)
s.fix()
r.start_room(s)`)
await sleep(12000)
await p.keyboard.press('p')
await sleep(3000)
await p.keyboard.press('p')
await sleep(30000)
await py(`import bascenev1 as bs
a = bs.get_foreground_host_activity()
f = getattr(a, '_bot_filler', None)
print('BOTS', type(a).__name__, f is not None and len(f._bots.get_living_bots()), len(a.players))`)
await sleep(2000)
await p.screenshot({ path: `${OUT}/bots.png` })
await b.close()

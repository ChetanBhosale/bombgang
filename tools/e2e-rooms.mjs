// End-to-end rooms check: host creates a Teams Hockey room, one browser
// joins by code, one through Join Global. Needs the page on :8090 and the
// BombGang server on :9000 (or BASE=... for a deployed site).
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8090/index.html'
const API = process.env.API || 'http://127.0.0.1:9000/api'
const OUT = process.env.OUT || '/tmp/bweb'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const tabs = []
for (const name of ['host', 'c1', 'c2']) {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 } })
  const p = await ctx.newPage()
  p.on('console', (m) => { const t = m.text(); if (/p2p\]|rooms\]|ROSTER|Traceback|Error|File "/.test(t)) console.log(name, '|', t.slice(0, 220)) })
  await p.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'v=' + Date.now(), { timeout: 120000 })
  tabs.push(p)
}
const py = (p, code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
for (const p of tabs) await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(20000)
const [host, c1, c2] = tabs
await py(host, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.hockey.HockeyGame', teams=True, public=True, max_players=6)
s.fix()
r.start_room(s)`)
await host.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
const code = await host.evaluate(() => document.getElementById('room-code').textContent)
console.log('ROOM CODE', code)
// STALL=secs drops the host's heartbeats, like a throttled background tab.
const STALL = Number(process.env.STALL || 0)
if (STALL) {
  await host.evaluate(() => { const f = window.fetch; window.fetch = (u, o) => String(u).includes('/beat') ? new Promise(() => {}) : f(u, o) })
  await sleep(STALL * 1000)
}
await py(c1, `from bauiv1lib import bgrooms as r\nr.join_room('${code.toLowerCase()}')`)
await sleep(8000)
await py(c2, `from bauiv1lib import bgrooms as r\nr.join_global()`)
await sleep(30000)
await py(host, "import bascenev1 as bs\nprint('ROSTER', len(bs.get_game_roster()))")
console.log('API', await (await fetch(`${API}/rooms/${code}`)).text())
await sleep(3000)
for (const [i, p] of tabs.entries()) await p.screenshot({ path: `${OUT}/r${i}.png` })
await b.close()

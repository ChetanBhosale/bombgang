// End-to-end check for the network and restart work: three browsers share a
// room over the unordered channel, the room server restarts mid-game, then a
// fourth browser joins by code. Needs the page on BASE and the server on API.
// RESTART_CMD restarts the room server (for example a systemctl or kill/start).
import { chromium } from 'playwright-core'
import { execSync } from 'node:child_process'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const API = process.env.API || 'http://127.0.0.1:9000/api'
const RESTART_CMD = process.env.RESTART_CMD || ''
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })

async function open(name) {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 } })
  const p = await ctx.newPage()
  p.on('console', (m) => { const t = m.text(); if (/p2p\]|rooms\]|ROSTER|Traceback|Error/.test(t)) console.log(name, '|', t.slice(0, 200)) })
  await p.addInitScript(() => {
    window.__events = []
    Object.defineProperty(window, 'bgTrack', { configurable: true, get: () => (e, props) => window.__events.push([e, props]), set: () => {} })
  })
  await p.goto(BASE + (BASE.includes('?') ? '&' : '?') + 'v=' + Date.now(), { timeout: 120000 })
  await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
  return p
}
const py = (p, code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

const host = await open('host')
const c1 = await open('c1')
const c2 = await open('c2')
await sleep(15000)
await py(host, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame', teams=False, public=True, max_players=8)
s.fix()
r.start_room(s)`)
await host.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
const code = await host.evaluate(() => document.getElementById('room-code').textContent)
console.log('ROOM CODE', code)

// Record the options of every data channel the joiners open.
for (const p of [c1, c2]) {
  await p.evaluate(() => {
    window.__dc = []
    const orig = RTCPeerConnection.prototype.createDataChannel
    RTCPeerConnection.prototype.createDataChannel = function (label, opts) {
      const ch = orig.call(this, label, opts)
      window.__dc.push({ ordered: ch.ordered, maxRetransmits: ch.maxRetransmits })
      return ch
    }
  })
}
await py(c1, `from bauiv1lib import bgrooms as r\nr.join_room('${code}')`)
await sleep(8000)
await py(c2, `from bauiv1lib import bgrooms as r\nr.join_room('${code}')`)
await sleep(20000)

const dc = await c1.evaluate(() => window.__dc)
check(dc.some((d) => d.ordered === false && d.maxRetransmits === 0), `joiner channel is unordered with no retransmits ${JSON.stringify(dc)}`)
const players = () => host.evaluate(() => document.getElementById('room-count').textContent)
check((await players()).startsWith('3/'), `host sees 3 players before restart (${await players()})`)

if (RESTART_CMD) {
  execSync(RESTART_CMD, { stdio: 'inherit' })
  await sleep(15000)
  const res = await fetch(`${API}/rooms/${code}`)
  check(res.status === 200, `room is found after the server restart (${res.status} ${await res.text()})`)
  const c3 = await open('c3')
  await sleep(10000)
  await py(c3, `from bauiv1lib import bgrooms as r\nr.join_room('${code}')`)
  await sleep(20000)
  check((await players()).startsWith('4/'), `fourth player joins by code after restart (${await players()})`)
}

console.log('waiting for net_stats')
await sleep(62000)
const stats = await host.evaluate(() => window.__events.filter((e) => e[0] === 'net_stats').map((e) => e[1]))
console.log('host net_stats', JSON.stringify(stats.at(-1)))
check(stats.length > 0 && stats.at(-1).net === 'v2' && stats.at(-1).peers >= 2, 'host reports net_stats for its peers')
const cstats = await c1.evaluate(() => window.__events.filter((e) => e[0] === 'net_stats').map((e) => e[1]))
console.log('client net_stats', JSON.stringify(cstats.at(-1)))
check(cstats.length > 0 && cstats.at(-1).rtt_avg_ms !== undefined, 'client reports net_stats')

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

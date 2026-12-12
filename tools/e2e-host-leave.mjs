// When the host leaves, a remaining player becomes host under the same room
// code, the others rejoin them, everyone is told who the new host is, and new
// players can still join with the code.
// Needs the built page on BASE and the room server on 127.0.0.1:9000.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

async function open(name, query = '') {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 } })
  const p = await ctx.newPage()
  await p.addInitScript((n) => { try { localStorage.setItem('bombgang_name', n) } catch (e) {} }, name)
  await p.goto(BASE + query, { timeout: 120000 })
  await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
  await sleep(8000)
  // Keep every on-screen message so the test can read them.
  await py(p, `import bauiv1 as bui, _baplus, json
_orig = bui.screenmessage
def _rec(msg, *a, **k):
    try:
        text = msg.evaluate() if hasattr(msg, 'evaluate') else str(msg)
        _baplus.web_js_run('(window.__msgs = window.__msgs || []).push(' + json.dumps(text) + ')')
    except Exception:
        pass
    return _orig(msg, *a, **k)
bui.screenmessage = _rec`)
  p.__name = name
  return p
}
const py = (p, code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
const msgs = (p) => p.evaluate(() => window.__msgs || [])
const isHost = (p) => p.evaluate(() => !document.getElementById('room-count').textContent === false && document.getElementById('room-count').textContent.length > 0)
async function players(host) {
  await py(host, `import json, _baplus, bascenev1 as bs
s = bs.get_foreground_host_session()
_baplus.web_js_run('window.__p = ' + json.dumps(json.dumps([sp.getname(full=True) for sp in (s.sessionplayers if s else [])])))`)
  await sleep(300)
  return JSON.parse(await host.evaluate(() => window.__p))
}
// Players enter the lobby on their own; punch confirms the character.
async function pressJoin(pages) {
  for (const p of pages) {
    await p.mouse.click(480, 270); await sleep(300)
    await p.keyboard.press('p'); await sleep(1200)
  }
}
async function waitFor(fn, ms, step = 1000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await fn()) return true; await sleep(step) }
  return false
}
const roomCode = (p) => p.evaluate(() => document.getElementById('room-bar').classList.contains('hidden') ? '' : document.getElementById('room-code').textContent)

const alice = await open('Alice')
await py(alice, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame', map_name='Big G'); s.fix(); r.start_room(s)`)
await alice.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
const code = await roomCode(alice)
console.log('ROOM', code)
const bob = await open('Bob')
await py(bob, `from bauiv1lib import bgrooms as r\nr.join_room('${code}')`)
const carol = await open('Carol', '?room=' + code)
await sleep(12000)
await pressJoin([alice, bob, carol])
await sleep(4000)
check(JSON.stringify((await players(alice)).sort()) === '["Alice","Bob","Carol"]', 'Alice hosts Alice, Bob and Carol')

// 1. The host leaves the room from the game (clean leave).
let t0 = Date.now()
await alice.close({ runBeforeUnload: true })
const pages = [bob, carol]
const newHostFound = await waitFor(async () => {
  for (const p of pages) if (await isHost(p)) return true
  return false
}, 60000)
const newHost = (await isHost(bob)) ? bob : carol
const other = newHost === bob ? carol : bob
check(newHostFound, `a remaining player became host after ${Math.round((Date.now() - t0) / 1000)}s (${newHost.__name})`)
check((await roomCode(newHost)) === code, 'the new host keeps the same room code')
const rejoined = await waitFor(async () => (await roomCode(other)) === code && (await other.evaluate(() => window.p2pHostConnected())), 60000)
check(rejoined, `${other.__name} rejoined the new host after ${Math.round((Date.now() - t0) / 1000)}s`)
await sleep(6000)
const hostMsgs = await msgs(newHost)
const otherMsgs = await msgs(other)
check(hostMsgs.includes('Alice left. You are now the host.'), `new host is told (${JSON.stringify(hostMsgs.slice(-3))})`)
check(otherMsgs.includes(`Alice left. ${newHost.__name} is now the host.`), `the other player is told who the host is (${JSON.stringify(otherMsgs.slice(-4))})`)
await pressJoin([newHost, other])
await sleep(4000)
let ps = await players(newHost)
check(ps.includes('Bob') && ps.includes('Carol') && ps.length === 2, `the match goes on with Bob and Carol (${JSON.stringify(ps)})`)
await newHost.screenshot({ path: '/tmp/handover-host.png' })
await other.screenshot({ path: '/tmp/handover-other.png' })

// 2. A new player can still join with the same code.
const dave = await open('Dave')
await py(dave, `from bauiv1lib import bgrooms as r\nr.join_room('${code}')`)
await sleep(12000)
await pressJoin([dave])
await sleep(4000)
ps = await players(newHost)
check(ps.includes('Dave'), `Dave joins with the same code (${JSON.stringify(ps)})`)

// 3. The new host's browser dies without saying goodbye.
t0 = Date.now()
await newHost.context().close()
const left = [other, dave]
const again = await waitFor(async () => {
  for (const p of left) if (await isHost(p)) return true
  return false
}, 90000)
const host3 = (await isHost(other)) ? other : dave
const last = host3 === other ? dave : other
check(again, `after a crash ${host3.__name} became host after ${Math.round((Date.now() - t0) / 1000)}s`)
const back = await waitFor(async () => (await roomCode(last)) === code && (await last.evaluate(() => window.p2pHostConnected())), 60000)
check(back, `${last.__name} rejoined after the crash after ${Math.round((Date.now() - t0) / 1000)}s`)

// 4. When the last host leaves alone, the room closes cleanly.
await last.close({ runBeforeUnload: true })
await sleep(3000)
await host3.close({ runBeforeUnload: true })

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

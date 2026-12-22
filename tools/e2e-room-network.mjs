// Creating, joining and handing over rooms between real browsers, without the game itself.
// The page runs with a stub engine; the test makes the calls the game would make.
// WEB points at another copy of the page.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright-core'

const ROOT = path.join(import.meta.dirname, '..')
const WEB = process.env.WEB || path.join(ROOT, 'engine/ballisticakit-web/web')
const SERVER = process.env.SERVER || path.join(ROOT, 'server/src/index.js')
const PORT = 19500
const API = `http://127.0.0.1:${PORT}/api`
const STUB = `window.Module = { ccall: (name, _r, _t, args) => { (window.__calls = window.__calls || []).push([name, args]) } }`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

const web = http.createServer((req, res) => {
  const name = path.basename(new URL(req.url, 'http://x').pathname)
  if (name === 'BallisticaKit.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(STUB)
  const f = path.join(WEB, name)
  if (!name || !fs.existsSync(f)) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': name.endsWith('.html') ? 'text/html' : 'text/javascript' }).end(fs.readFileSync(f))
})
await new Promise((r) => web.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${web.address().port}/index.html?server=http://127.0.0.1:${PORT}`
const api = spawn(process.execPath, [SERVER], { env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise((r) => api.stdout.on('data', (d) => String(d).includes('"started"') && r()))
const browser = await chromium.launch({ channel: 'chrome', headless: true })

async function player(name) {
  const ctx = await browser.newContext()
  await ctx.addInitScript((n) => {
    localStorage.setItem('bombgang_name', n)
    window.__events = []
    Object.defineProperty(window, 'bgTrack', { configurable: true, get: () => (e) => window.__events.push(e), set: () => {} })
  }, name)
  const p = await ctx.newPage()
  p.on('pageerror', (e) => check(false, `${name} page error: ${e.message}`))
  await p.goto(BASE)
  await p.waitForFunction(() => window.bgCreateRoom && window.Module?.ccall)
  return p
}
const code = (p) => p.evaluate(() => document.getElementById('room-bar').classList.contains('hidden') ? '' : document.getElementById('room-code').textContent)
async function waitFor(fn, ms) {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v || Date.now() > end) return v
    await sleep(100)
  }
}
async function create(p, info = {}) {
  await p.evaluate((i) => window.bgCreateRoom({ game: 'X', teams: false, max: 12, public: false, settings: {}, ...i }), info)
  return waitFor(() => code(p), 10000)
}
async function join(p, room, ms = 60000) {
  const t = Date.now()
  await p.evaluate((c) => { window._bgJoinResult = ''; c ? window.bgJoinRoom(c) : window.bgJoinGlobal() }, room)
  const result = await waitFor(() => p.evaluate(() => window._bgJoinResult), ms)
  return { result, ms: Date.now() - t }
}
const connected = (p) => p.evaluate(() => window.p2pHostConnected())
const joiners = (p) => p.evaluate(() => window.p2pPlayerCount())
const count = (p, e) => p.evaluate((n) => window.__events.filter((x) => x === n).length, e)
const roomStatus = async (c) => (await fetch(`${API}/rooms/${c}`)).status
// What the game does with the page's handover data.
async function followHandover(p) {
  const h = await waitFor(() => p.evaluate(() => window._bgHandover), 20000)
  if (!h) return null
  await p.evaluate((x) => {
    window._bgHandover = null
    if (x.action === 'host') window.bgCreateRoom({ game: 'X', teams: false, max: x.settings.max_players || 12, public: false, settings: x.settings }, x.code)
    else if (x.action === 'closed') { window.bgHandoverDone(); window.bgLeaveRoom() }
    else window.bgJoinRoom(x.code, x.action === 'join' ? 15 : 5)
  }, h)
  return h
}

try {
  const [alice, bob, carol, dave] = await Promise.all(['Alice', 'Bob', 'Carol', 'Dave'].map(player))

  let room = await create(alice)
  check(/^[A-Z2-9]{6}$/.test(room), `creating a room shows a code (${room})`)
  const joins = await Promise.all([join(bob, room.toLowerCase()), join(carol, room), join(dave, room)])
  check(joins.every((j) => j.result === 'ok'), `three players join together (${joins.map((j) => `${j.result} ${j.ms}ms`)})`)
  check(await joiners(alice) === 3, 'the host sees three players')
  check((await join(await player('Lost'), 'ZZZZZZ')).result === 'not-found', 'a wrong code says the room is not found')

  for (const how of ['leaves', 'leaves', 'closes the browser']) {
    const all = [alice, bob, carol, dave].filter((p) => !p.isClosed())
    const active = []
    for (const p of all) if (await code(p)) active.push(p)
    let host
    for (const p of active) if (!(await connected(p))) host = p
    const rest = active.filter((p) => p !== host)
    if (rest.length < 2) { check(false, `not enough players left to test a host who ${how}`); break }
    const t = Date.now()
    if (how === 'leaves') await host.evaluate(() => window.bgLeaveRoom())
    else await host.close()
    const roles = (await Promise.all(rest.map(followHandover))).map((h) => h?.action)
    check(roles.filter((r) => r === 'host').length === 1, `host ${how}: one player takes over (${roles})`)
    const newHost = rest[roles.indexOf('host')]
    const others = rest.filter((p) => p !== newHost)
    const back = newHost && await waitFor(async () => (await joiners(newHost)) === others.length && (await Promise.all(others.map(connected))).every(Boolean), 12000)
    check(back, `host ${how}: everyone is back in the same room within 12s (${Date.now() - t}ms)`)
    check(await roomStatus(room) === 200, `host ${how}: the room code still works`)
    if (how === 'leaves') {
      await fetch(`${API}/rooms/${room}`, { method: 'DELETE' })
      check(await roomStatus(room) === 200, 'a late goodbye from the old host does not close the room')
      check((await join(host, room)).result === 'ok', 'the old host can come back as a player')
    }
  }

  // Full room: the server list is a few seconds old, so the host has the last word.
  const host = await player('Host')
  const [a, extra] = [await player('A'), await player('Extra')]
  room = await create(host, { max: 2 })
  check((await join(a, room)).result === 'ok', 'a two player room takes one more player')
  const full = await join(extra, room)
  await sleep(3000)
  check(full.result === 'full' && await count(extra, 'join_ok') === 0, `one too many is told the room is full (${full.result})`)
  check(await count(extra, 'join_full') === 1 && await count(extra, 'host_disconnected') === 0, `and does not keep trying (${await count(extra, 'join_full')} times)`)

  // A player whose old link never closed gets their own place back.
  await a.evaluate(() => { RTCPeerConnection.prototype.close = () => {}; RTCDataChannel.prototype.close = () => {} })
  let again
  for (let i = 0; i < 3; i++) again = await join(a, room)
  check(again.result === 'ok' && await joiners(host) === 1, `a player who reconnects does not use a second place (${again.result}, ${await joiners(host)})`)

  // The host answers nothing at first, as after a crash, then a working host is there.
  const slow = await player('Slow')
  const made = await (await fetch(`${API}/rooms`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).json()
  const dead = new WebSocket(`ws://127.0.0.1:${PORT}/peerjs/peerjs?key=peerjs&id=bombgang-${made.code}&token=dead`)
  await new Promise((r) => dead.addEventListener('open', r))
  const waiting = join(slow, made.code)
  await sleep(3000)
  dead.close()
  await host.evaluate((c) => window.bgCreateRoom({ game: 'X', max: 12, settings: {} }, c), made.code)
  const late = await waiting
  check(late.result === 'ok', `a join that got no answer is tried again (${late.result} after ${late.ms}ms)`)

  // Global.
  const g1 = await player('G1')
  const g2 = await player('G2')
  check((await join(g1, '')).result === 'create', 'Join Global with nobody online opens a new room')
  room = await create(g1, { public: true })
  check((await join(g2, '')).result === 'ok' && await code(g2) === room, 'Join Global finds the open public room')
} catch (e) {
  check(false, `test stopped: ${e.message}`)
}

await browser.close()
api.kill()
web.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

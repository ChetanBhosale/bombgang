// Room codes work however they are typed: lower case, mixed case, spaces or
// dashes, in the Join Room box and in ?room= links.
// Needs the built page on BASE and the room server on 127.0.0.1:9000.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const API = process.env.API || 'http://127.0.0.1:9000/api'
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
  return p
}
const py = (p, code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
// In a room as a player: the room bar shows the code.
const inRoom = (p, code) => p.waitForFunction((c) => !document.getElementById('room-bar').classList.contains('hidden') && document.getElementById('room-code').textContent === c, code, { timeout: 45000 }).then(() => true, () => false)

const host = await open('Alice')
await py(host, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(); s.fix(); r.start_room(s)`)
await host.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
const code = await host.evaluate(() => document.getElementById('room-code').textContent)
console.log('ROOM', code)

const lookup = async (c) => (await fetch(API + '/rooms/' + encodeURIComponent(c))).status
check((await lookup(code.toLowerCase())) === 200, 'server finds the room by its lower case code')

// Typed into the Join Room box with the keyboard.
async function typeJoin(name, typed) {
  const p = await open(name)
  await py(p, `import bauiv1 as bui
from bauiv1lib import bgrooms as r
bui.app.ui_v1.get_main_window().main_window_replace(lambda: r.JoinRoomWindow())`)
  await sleep(2500)
  await p.keyboard.type(typed, { delay: 60 })
  await sleep(500)
  await p.keyboard.press('Enter')
  const ok = await inRoom(p, code)
  await p.screenshot({ path: `/tmp/join-${name}.png` })
  await p.context().close()
  return ok
}
check(await typeJoin('Bob', code.toLowerCase()), `typing the code in lower case joins (${code.toLowerCase()})`)
const mixed = [...code].map((ch, i) => (i % 2 ? ch.toLowerCase() : ch)).join('')
check(await typeJoin('Carol', mixed), `typing the code in mixed case joins (${mixed})`)

const lc = code.toLowerCase()
check(await typeJoin('Frank', `${lc.slice(0, 3)} ${lc.slice(3)}`), 'typing the code with a space in the middle joins')
check(await typeJoin('Gina', `${code.slice(0, 3)}-${code.slice(3)}`), 'typing the code with a dash in the middle joins')

// Through the join function with spaces and lower case.
const dave = await open('Dave')
await py(dave, `from bauiv1lib import bgrooms as r\nr.join_room('  ${code.toLowerCase()} ')`)
check(await inRoom(dave, code), 'a code with spaces around it joins')
await dave.context().close()

// A lower case invite link.
const erin = await open('Erin', '?room=' + code.toLowerCase())
check(await inRoom(erin, code), 'a lower case ?room= link joins')

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

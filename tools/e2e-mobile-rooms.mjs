// Menu clicks, play modes, automatic lobby entry and 12 player rooms.
// Needs the built page on BASE and the room server on API.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const API = process.env.API || 'http://127.0.0.1:9000/api'
const JOINERS = Number(process.env.JOINERS || 11)
const ARGS = process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : ['--use-angle=metal', '--enable-gpu']
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ARGS })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

async function open(ctxOpts = {}, query = '', name = '', delay = 0) {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 }, ...ctxOpts })
  if (name) await ctx.addInitScript((n) => localStorage.setItem('bombgang_name', n), name)
  await ctx.addInitScript(() => {
    window.__events = []
    Object.defineProperty(window, 'bgTrack', { configurable: true, get: () => (e) => window.__events.push(e), set: () => {} })
  })
  // Holds back everything this player sends, like a slow connection.
  if (delay) await ctx.addInitScript((ms) => {
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (data) { setTimeout(() => { if (this.readyState === 'open') send.call(this, data) }, ms) }
  }, delay)
  const p = await ctx.newPage()
  await p.goto(BASE + query, { timeout: 120000 })
  await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
  await sleep(6000)
  return p
}
const py = (p, code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
async function pyval(p, expr) {
  await py(p, `import json, _baplus\n_baplus.web_js_run('window.__v = ' + json.dumps(json.dumps(${expr})))`)
  await sleep(300)
  return JSON.parse(await p.evaluate(() => window.__v))
}
const sessionPlayers = (host) => pyval(host, `[sp.getname(full=True) for sp in __import__('bascenev1').get_foreground_host_session().sessionplayers]`)
async function spazCount(host) {
  await py(host, `import json, _baplus, bascenev1 as bs
a = bs.get_foreground_host_activity()
with a.context:
    n = len([x for x in bs.getnodes() if x.getnodetype() == 'spaz'])
_baplus.web_js_run('window.__spaz = %d' % n)`)
  await sleep(300)
  return host.evaluate(() => window.__spaz)
}
const waitCode = (p) => p.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 }).then(() => p.evaluate(() => document.getElementById('room-code').textContent))
const leave = (p) => py(p, 'from bauiv1lib import bgrooms as r\nr.leave_room()')
// Slow machines take a while to load the game, so wait for the players instead of a fixed time.
async function waitPlayers(host, count, ms) {
  const end = Date.now() + ms
  let names = await sessionPlayers(host)
  while (names.length < count && Date.now() < end) {
    await sleep(2000)
    names = await sessionPlayers(host)
  }
  return names
}
// Join Global on the live site must not meet real players: this page sees no
// open room, and the server lists the room it creates as private.
async function keepGlobalPrivate(p) {
  const asked = []
  await p.route('**/api/rooms/pick', (route) => route.fulfill({ json: null }))
  await p.route(/\/api\/rooms(\/[A-Z0-9]+\/beat)?$/, (route) => {
    const body = route.request().postDataJSON()
    if (!body) return route.continue()
    if (!route.request().url().endsWith('/beat')) asked.push(body.public)
    return route.continue({ postData: JSON.stringify({ ...body, public: false }) })
  })
  return asked
}

const desk = await open({}, '', 'Desk')
check(!(await pyval(desk, `__import__('bascenev1').getinputdevice('TouchScreen', '#1', doraise=False) is not None`)), 'a desktop without touch gets no touch controls')
check(await desk.isVisible('#fullscreen-toggle'), 'Fullscreen button shows on desktop')

// Real clicks through Play, Play with Friends, then each option.
const mainWin = (p = desk) => pyval(p, `type(__import__('bauiv1').app.ui_v1.get_main_window()).__name__`)
const back = () => py(desk, `__import__('bauiv1').app.ui_v1.get_main_window().main_window_back()`)
await desk.mouse.click(480, 352); await sleep(2500)
await desk.mouse.click(480, 289); await sleep(2500)
check((await mainWin()) === 'FriendsWindow', 'Play with Friends opens')
await desk.mouse.click(371, 270); await sleep(2500)
check((await mainWin()) === 'CreateRoomWindow', 'clicking Create Private Room opens the room settings')
await back(); await sleep(2500)
await desk.mouse.click(586, 270); await sleep(2500)
check((await mainWin()) === 'JoinRoomWindow', 'clicking Join by Code opens the code screen')
await back(); await sleep(1500)
await back(); await sleep(1500)
await back(); await sleep(2500)

// Play with Bots: bots appear. Friends and Global: never.
await py(desk, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame', public=False, bots=True)
s.fix()
r.start_room(s)`)
await waitCode(desk)
await sleep(6000)
await desk.mouse.click(480, 270)
await desk.keyboard.press('p')
await sleep(20000)
const botSpaz = await spazCount(desk)
check(botSpaz > 1, `Play with Bots spawns bots (${botSpaz} fighters)`)
await leave(desk)
await sleep(5000)
await py(desk, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame')
s.fix()
r.start_room(s)`)
await waitCode(desk)
await sleep(20000)
check((await spazCount(desk)) <= 1, 'a friends room has no bots')
check((await pyval(desk, `__import__('bauiv1lib.bgrooms').bgrooms.CURRENT_ROOM.bots`)) === false, 'friends room settings have bots off')
await leave(desk)
await sleep(5000)
const pick = await fetch(`${API}/rooms/pick`)
check(pick.ok, `the server answers a search for a public room (${pick.status})`)
const askedPublic = await keepGlobalPrivate(desk)
await py(desk, 'from bauiv1lib import bgrooms as r\nr.join_global()')
await waitCode(desk)
await sleep(20000)
check((await pyval(desk, `[__import__('bauiv1lib.bgrooms').bgrooms.CURRENT_ROOM.public, __import__('bauiv1lib.bgrooms').bgrooms.CURRENT_ROOM.bots]`)).join() === 'true,false', 'Join Global with nobody online opens a public room without bots')
check(askedPublic.join() === 'true', `Join Global asks the server for one public room (${askedPublic.join()})`)
check((await spazCount(desk)) <= 1, 'the global room has no bots')
check(/Waiting for players/.test(await desk.textContent('#room-count')), 'a lone host sees Waiting for players')
await leave(desk)
await desk.context().close()
await sleep(5000)

// Automatic lobby entry and a full 12 player room.
const host = await open({}, '', 'Host')
await py(host, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame', max_players=12)
s.fix()
r.start_room(s)`)
const code = await waitCode(host)
console.log('ROOM', code)
check((await waitPlayers(host, 1, 60000)).length === 1, 'the host appears in the lobby without pressing a key')
const joiners = []
for (let i = 1; i <= JOINERS; i++) {
  // The first joiner is on a slow connection. The last one has no link and
  // clicks Join three times.
  const last = i === JOINERS
  joiners.push(await open({}, last ? '' : '?room=' + code.toLowerCase(), 'Player' + i, i === 1 ? 400 : 0))
  if (last) {
    // The main menu closes any join when it appears, so click after that.
    for (let n = 0; n < 60 && (await mainWin(joiners.at(-1))) !== 'MainMenuWindow'; n++) await sleep(1000)
    await sleep(2000)
    await py(joiners.at(-1), `from bauiv1lib import bgrooms as r\nfor _ in range(3): r.join_room('${code}')`)
  }
  console.log('joined', i)
}
const names = await waitPlayers(host, JOINERS + 1, 180000)
console.log('lobby', JSON.stringify(names))
check(names.length === JOINERS + 1, `all ${JOINERS + 1} players are in the lobby without pressing a key (${names.length})`)
// Extra clicks on Join must not end the match once their wait is over.
const clicker = joiners.at(-1)
await sleep(90000)
const after = await sessionPlayers(host)
check(after.length === JOINERS + 1 && await clicker.evaluate(() => window.p2pHostConnected()), `a player who clicked Join three times is still in the room (${after.length})`)
const timeouts = await clicker.evaluate(() => window.__events.filter((e) => e === 'join_timeout').length)
check(timeouts === 0, `an old click never times out (${timeouts})`)
const room = await (await fetch(`${API}/rooms/${code}`)).json()
check(room.max === 12, `the room allows 12 players (${room.max})`)
if (JOINERS + 1 === 12) {
const extra = await open({}, '?room=' + code, 'Extra')
await extra.waitForFunction(() => window.__events.some((e) => e.startsWith('join_')), null, { timeout: 60000 }).catch(() => {})
const res = await extra.evaluate(() => window.__events.filter((e) => e.startsWith('join_')).join())
check(res === 'join_full', `a 13th player is told the room is full (${res})`)
check((await sessionPlayers(host)).length === JOINERS + 1, 'the 13th player does not get in')
}

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

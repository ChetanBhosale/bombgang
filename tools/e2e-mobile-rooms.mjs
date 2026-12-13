// Mobile controls, play modes, automatic lobby entry and 12 player rooms.
// Needs the built page on BASE and the room server on API.
import { chromium, devices } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const API = process.env.API || 'http://127.0.0.1:9000/api'
const JOINERS = Number(process.env.JOINERS || 11)
const ARGS = process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : ['--use-angle=metal', '--enable-gpu']
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ARGS })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

async function open(ctxOpts = {}, query = '', name = '') {
  const ctx = await b.newContext({ viewport: { width: 960, height: 540 }, ...ctxOpts })
  if (name) await ctx.addInitScript((n) => localStorage.setItem('bombgang_name', n), name)
  await ctx.addInitScript(() => {
    window.__events = []
    Object.defineProperty(window, 'bgTrack', { configurable: true, get: () => (e) => window.__events.push(e), set: () => {} })
  })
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

// Mobile: touch device, joystick, fullscreen and home screen buttons.
const phone = await open({ ...devices['iPhone 13 landscape'] }, '', 'Phone')
check(await pyval(phone, `__import__('bascenev1').getinputdevice('TouchScreen', '#1', doraise=False) is not None`), 'a phone gets the touch screen controls')
check((await pyval(phone, `__import__('babase').app.config.resolve('Touch Movement Control Type')`)) === 'joystick', 'touch movement uses the joystick')
check(await phone.isVisible('#fullscreen-toggle'), 'Fullscreen button shows on a phone')
check((await phone.locator('#install-toggle').count()) === 0, 'there is no Add to Home Screen button')
const screenSize = (p) => pyval(p, `[round(v) for v in __import__('babase').get_virtual_screen_size()]`)
const before = await screenSize(phone)
await phone.setViewportSize({ width: 390, height: 664 })
await sleep(2000)
const portrait = await screenSize(phone)
await phone.setViewportSize({ width: 844, height: 390 })
await sleep(2000)
const landscape = await screenSize(phone)
check(portrait[0] < portrait[1] && landscape[0] > landscape[1], `the game follows rotation (${before} to ${portrait} to ${landscape})`)
await phone.click('#fullscreen-toggle')
await sleep(1000)
check(await phone.evaluate(() => !!document.fullscreenElement || document.getElementById('install-help').classList.contains('open')), 'Fullscreen goes full screen or explains how')
const desk = await open({}, '', 'Desk')
check(!(await pyval(desk, `__import__('bascenev1').getinputdevice('TouchScreen', '#1', doraise=False) is not None`)), 'a desktop without touch gets no touch controls')
check(await desk.isVisible('#fullscreen-toggle'), 'Fullscreen button shows on desktop')
await phone.context().close()

// Real clicks through Play, Play with Friends, then each option.
const mainWin = () => pyval(desk, `type(__import__('bauiv1').app.ui_v1.get_main_window()).__name__`)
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
await py(desk, 'from bauiv1lib import bgrooms as r\nr.join_global()')
await waitCode(desk)
await sleep(20000)
check((await pyval(desk, `[__import__('bauiv1lib.bgrooms').bgrooms.CURRENT_ROOM.public, __import__('bauiv1lib.bgrooms').bgrooms.CURRENT_ROOM.bots]`)).join() === 'true,false', 'Join Global with nobody online opens a public room without bots')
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
await sleep(8000)
check((await sessionPlayers(host)).length === 1, 'the host appears in the lobby without pressing a key')
const joiners = []
for (let i = 1; i <= JOINERS; i++) {
  joiners.push(await open({}, '?room=' + code.toLowerCase(), 'Player' + i))
  console.log('joined', i)
}
await sleep(20000)
const names = await sessionPlayers(host)
console.log('lobby', JSON.stringify(names))
check(names.length === JOINERS + 1, `all ${JOINERS + 1} players are in the lobby without pressing a key (${names.length})`)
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

// Player name: create, join by code and join by link each ask for a name first,
// the name is saved in the browser, and the host sees every chosen name in the
// room list and on the characters in the match.
// Needs the built page on BASE and the room server on 127.0.0.1:9000.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

async function open(ctx, query = '') {
  const p = await ctx.newPage()
  await p.addInitScript(() => {
    window.__events = []
    Object.defineProperty(window, 'bgTrack', { configurable: true, get: () => (e, props) => window.__events.push([e, props]), set: () => {} })
  })
  await p.goto(BASE + query, { timeout: 120000 })
  await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
  await sleep(8000)
  return p
}
const py = (p, code) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), code)
const popupOpen = (p) => p.evaluate(() => !document.getElementById('name-overlay').classList.contains('hidden'))
const waitPopup = (p) => p.waitForFunction(() => !document.getElementById('name-overlay').classList.contains('hidden'), null, { timeout: 30000 })
async function typeName(p, name) {
  await waitPopup(p)
  await p.fill('#name-input', '')
  await p.keyboard.type(name)
  await p.keyboard.press('Enter')
}
async function roster(host) {
  await py(host, `import json, _baplus, bascenev1 as bs
_baplus.web_js_run('window.__roster = ' + json.dumps(json.dumps([r['display_string'] for r in bs.get_game_roster()])))`)
  await sleep(500)
  return JSON.parse(await host.evaluate(() => window.__roster))
}
async function ingame(host) {
  await py(host, `import json, _baplus, bascenev1 as bs
s = bs.get_foreground_host_session()
_baplus.web_js_run('window.__ingame = ' + json.dumps(json.dumps([sp.getname(full=True) for sp in s.sessionplayers])))`)
  await sleep(500)
  return JSON.parse(await host.evaluate(() => window.__ingame))
}
// Players enter the lobby on their own; punch confirms the character.
async function pressJoin(pages) {
  for (const p of pages) {
    await p.mouse.click(480, 270)
    await p.keyboard.press('p')
    await sleep(1500)
  }
}
const join = (p, code) => py(p, `from bauiv1lib import bgrooms as r\nr.join_room('${code}')`)

const hostCtx = await b.newContext({ viewport: { width: 960, height: 540 } })
const host = await open(hostCtx)
await py(host, `from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame', teams=False, public=False, max_players=8)
s.fix()
r.start_room(s)`)
await waitPopup(host)
await sleep(3000)
check(await host.evaluate(() => document.getElementById('room-bar').classList.contains('hidden')), 'create waits for a name before opening the room')
await host.fill('#name-input', 'a')
await host.keyboard.press('Enter')
check(/2 to 16/.test(await host.textContent('#name-error')) && (await popupOpen(host)), 'a 1 letter name is rejected')
await typeName(host, 'Alice')
await host.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
const code = await host.evaluate(() => document.getElementById('room-code').textContent)
check((await host.evaluate(() => localStorage.getItem('bombgang_name'))) === 'Alice', 'name is saved in localStorage')
console.log('ROOM', code)

const bobCtx = await b.newContext({ viewport: { width: 960, height: 540 } })
const bob = await open(bobCtx)
await join(bob, code)
await typeName(bob, 'Bob')
await sleep(15000)

const carolCtx = await b.newContext({ viewport: { width: 960, height: 540 } })
const carol = await open(carolCtx, '?room=' + code)
await typeName(carol, 'Carol')
await sleep(15000)

let names = await roster(host)
console.log('roster', JSON.stringify(names))
check(['Alice', 'Bob', 'Carol'].every((n) => names.includes(n)), 'host sees Alice, Bob and Carol')
check(!names.includes('Web Browser'), 'nobody shows as Web Browser')

await pressJoin([host, bob, carol])
await sleep(5000)
let players = await ingame(host)
console.log('characters', JSON.stringify(players))
check(['Alice', 'Bob', 'Carol'].every((n) => players.includes(n)) && players.length === 3, 'characters in the match use the picked names')
await py(host, `import json, _baplus, bascenev1 as bs
s = bs.get_foreground_host_session()
_baplus.web_js_run('window.__colors = ' + json.dumps(json.dumps([[round(c, 2) for c in sp.color] for sp in s.sessionplayers])))`)
await sleep(300)
const colors = JSON.parse(await host.evaluate(() => window.__colors)).map((c) => c.join(','))
check(new Set(colors).size === colors.length, `each player has their own color (${JSON.stringify(colors)})`)

await bob.reload()
await bob.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(8000)
await join(bob, code)
await sleep(3000)
check(!(await popupOpen(bob)), 'a saved name is not asked again after reload')
await sleep(12000)
names = await roster(host)
check(names.includes('Bob'), `rejoined player keeps the saved name (${JSON.stringify(names)})`)

await bob.click('#room-name')
await typeName(bob, 'Bobby')
await py(bob, 'import bascenev1 as bs\nbs.disconnect_from_host()')
await sleep(8000)
await join(bob, code)
await sleep(15000)
names = await roster(host)
console.log('roster', JSON.stringify(names))
check(names.includes('Bobby') && !names.includes('Bob'), 'a changed name shows in the next room')
await pressJoin([bob])
await sleep(5000)
players = await ingame(host)
console.log('characters', JSON.stringify(players))
check(players.includes('Bobby') && !players.includes('Bob'), 'a changed name shows on the character in the next room')
const ev = await bob.evaluate(() => window.__events.filter(([e]) => e === 'name_set').map(([, p]) => p))
check(ev.length === 1 && ev[0].changed === true && !JSON.stringify(ev).includes('Bob'), 'name_set is tracked without the name')

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

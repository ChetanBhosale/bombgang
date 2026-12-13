// Plays a match on an emulated phone with real multi-finger touch input.
// Needs the built page on BASE; locally the room server runs on 127.0.0.1:9000.
import { chromium, devices } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const SHOTS = process.env.SHOTS || ''
const ARGS = process.env.CHROME_ARGS ? process.env.CHROME_ARGS.split(' ') : ['--use-angle=metal', '--enable-gpu']
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ARGS })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

const ctx = await b.newContext({ ...devices['iPhone 13 landscape'] })
await ctx.addInitScript(() => localStorage.setItem('bombgang_name', 'Phone'))
const p = await ctx.newPage()
await p.goto(BASE, { timeout: 120000 })
await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(7000)
const shot = (n) => SHOTS && p.screenshot({ path: `${SHOTS}/${n}.png` })
await shot('phone-menu')

const py = (c) => p.evaluate((code) => Module.ccall('web_py_exec', null, ['string'], [code]), c)
async function pyval(expr) {
  await py(`import json, _baplus\n_baplus.web_js_run('window.__v = ' + json.dumps(json.dumps(${expr})))`)
  await sleep(300)
  return JSON.parse(await p.evaluate(() => window.__v))
}

const size = await p.evaluate(() => ({ w: canvas.width, h: canvas.height, cw: canvas.clientWidth, ch: canvas.clientHeight, dpr: devicePixelRatio }))
check(size.w === Math.round(size.cw * Math.min(size.dpr, 2)), `the game draws at the phone's real resolution (${size.w}x${size.h} for ${size.cw}x${size.ch})`)
check((await pyval(`str(__import__('babase').app.ui_v1.uiscale)`)) === 'UIScale.SMALL', 'phones get the large phone menus')

const cdp = await ctx.newCDPSession(p)
const vw = size.cw, vh = size.ch
const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y, id]) => ({ x, y, id, radiusX: 5, radiusY: 5, force: 1 })) })
const tap = async (x, y) => { await touch('touchStart', [[x, y, 9]]); await sleep(80); await touch('touchEnd', []); await sleep(400) }

// Play with Bots from the phone; a tap on the right side readies up.
await py(`from bauiv1lib import bgrooms as r
s = r.RoomSettings(game_type='bascenev1lib.game.deathmatch.DeathMatchGame', public=False, bots=True)
s.fix()
r.start_room(s)`)
await p.waitForFunction(() => document.getElementById('room-code').textContent.length === 6, null, { timeout: 60000 })
await sleep(8000)
for (let i = 0; i < 3; i++) await tap(vw * 0.8, vh * 0.6)
await sleep(20000)
await shot('phone-game')
const pos = () => pyval(`(lambda a: (lambda n: list(n.position) if n else None)(next((pl.actor.node for pl in a.players if pl.actor and pl.actor.node and pl.getname(full=True)=='Phone'), None)))(__import__('bascenev1').get_foreground_host_activity())`)
const start = await pos()
check(Array.isArray(start), 'the phone player spawns in the match')

// Finger one holds the joystick to the right while finger two taps a button.
const jx = vw * 0.18, jy = vh * 0.7
await touch('touchStart', [[jx, jy, 1]])
for (let i = 1; i <= 6; i++) { await touch('touchMove', [[jx + i * 12, jy, 1]]); await sleep(40) }
await touch('touchStart', [[jx + 72, jy, 1], [vw * 0.85, vh * 0.75, 2]])
await sleep(120)
await touch('touchEnd', [[jx + 72, jy, 1]])
await sleep(2500)
const moved = await pos()
await touch('touchEnd', [])
check(start && moved && Math.abs(moved[0] - start[0]) > 1, `the joystick moves the player while another finger presses a button (${start && start[0].toFixed(1)} to ${moved && moved[0].toFixed(1)})`)
await shot('phone-moved')

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

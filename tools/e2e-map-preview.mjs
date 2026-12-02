// Create Room shows a picture of the chosen map, and cycles through every map
// when the map is set to rotate.
// Needs the built page on BASE.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'http://127.0.0.1:8091/index.html'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

const p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
const tracebacks = []
p.on('console', (m) => { if (m.text().includes('Traceback')) tracebacks.push(m.text()) })
await p.goto(BASE, { timeout: 120000 })
await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
await sleep(8000)
const py = (c) => p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), c)
async function state(action = '') {
  await py(`import json, _baplus, bauiv1 as bui
w = bui.app.ui_v1.get_main_window()
${action}
s = w._settings
_baplus.web_js_run('window.__s = ' + json.dumps(json.dumps({
  'map': s.map_name, 'available': s.available_maps(),
  'preview': w._preview_maps, 'shown': w._preview_map})))`)
  await sleep(300)
  return JSON.parse(await p.evaluate(() => window.__s))
}

await py(`import bauiv1 as bui
from bauiv1lib import bgrooms as r
bui.app.ui_v1.get_main_window().main_window_replace(lambda: r.CreateRoomWindow())`)
await sleep(2500)
let s = await state()
check(s.map === '__all__' && s.preview.length === s.available.length && s.available.length > 1, `rotate previews every map (${s.available.length})`)
const first = s.shown
await sleep(1800)
s = await state()
check(s.shown && s.shown !== first, `rotate preview moves on (${first} then ${s.shown})`)

s = await state("w._cycle('map')")
check(s.map !== '__all__' && s.preview.length === 1 && s.shown === s.map, `a picked map shows its own picture (${s.shown})`)
await sleep(1800)
s = await state()
check(s.shown === s.map, 'a picked map does not rotate')

s = await state("w._cycle('game')")
check(s.preview.every((m) => s.available.includes(m)), 'changing the game only previews maps that game supports')
s = await state("w._cycle('mode')")
check(s.preview.every((m) => s.available.includes(m)), 'changing the mode only previews maps that mode supports')

await py(`import bauiv1 as bui
bui.app.ui_v1.get_main_window().main_window_back()`)
await sleep(3500)
check(tracebacks.length === 0, `no Python errors after leaving the screen (${tracebacks.length})`)

await b.close()
console.log(fail.length ? `FAILED ${fail.length}` : 'ALL PASSED')
process.exit(fail.length ? 1 : 0)

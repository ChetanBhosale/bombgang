// Captures gameplay screenshots for the site: one room with bots per scenario.
import { chromium } from 'playwright-core'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const BASE = process.env.BASE || 'https://playbombsquad.com/play/index.html'
const OUT = process.env.OUT || '/tmp/bweb/shots'
const SCENES = [
  ['deathmatch', 'DeathMatchGame', false],
  ['meteor', 'MeteorShowerGame', false],
  ['koth', 'KingOfTheHillGame', false],
  ['hockey', 'HockeyGame', true],
  ['ctf', 'CaptureTheFlagGame', true],
  ['race', 'RaceGame', false],
]
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } })
for (const [name, cls, teams] of SCENES) {
  const p = await ctx.newPage()
  await p.goto(BASE + '?v=' + Date.now(), { timeout: 120000 })
  await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
  await sleep(15000)
  await p.evaluate((c) => Module.ccall('web_py_exec', null, ['string'], [c]), `from bauiv1lib import bgrooms as r
t = [g for g in r.GAME_TYPES if g.endswith('.${cls}')][0]
s = r.RoomSettings(game_type=t, teams=${teams ? 'True' : 'False'}, bots=True)
s.fix()
r.start_room(s)`)
  await sleep(14000)
  await p.keyboard.press('p')
  await sleep(1500)
  await p.keyboard.press('p')
  for (let i = 0; i < 4; i++) {
    for (const k of ['d', 'w', 'a', 's']) {
      await p.keyboard.down(k); await sleep(700); await p.keyboard.up(k)
      await p.keyboard.press(Math.random() < 0.5 ? 'o' : 'p')
    }
    await sleep(2500)
    await p.screenshot({ path: `${OUT}/${name}-${i}.png` })
  }
  console.log('done', name)
  await p.close()
}
await b.close()

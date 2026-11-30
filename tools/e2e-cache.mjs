// Checks that the game data is kept in the browser cache: the first load downloads it,
// the second starts from the cache, and a new build version downloads it again and drops the old copy.
// Needs the built game on BASE.
import { chromium } from 'playwright-core'

const BASE = process.env.BASE || 'http://127.0.0.1:8092/play/'
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu'] })
const ctx = await b.newContext({ viewport: { width: 960, height: 540 } })
const fail = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fail.push(msg) }

await ctx.addInitScript(() => {
  window.__events = []
  Object.defineProperty(window, 'bgTrack', { configurable: true, get: () => (e, props) => window.__events.push([e, props]), set: () => {} })
})

async function load(version) {
  if (version) {
    await ctx.route('**/play/', async (route) => {
      const res = await route.fetch()
      const body = (await res.text()).replace(/var DATA_VERSION = '[^']*'/, `var DATA_VERSION = '${version}'`)
      await route.fulfill({ response: res, body })
    })
  }
  const p = await ctx.newPage()
  let dataRequests = 0, spinnerRequests = 0
  p.on('request', (r) => {
    if (r.url().includes('BallisticaKit.data')) dataRequests++
    if (r.url().includes('_preview.png')) spinnerRequests++
  })
  const t0 = Date.now()
  await p.goto(BASE, { timeout: 120000 })
  await p.waitForFunction(() => document.getElementById('loading-overlay').classList.contains('hidden'), null, { timeout: 300000 })
  const loaded = await p.evaluate(() => window.__events.find(([e]) => e === 'game_loaded')?.[1])
  await p.waitForTimeout(3000)
  const keys = await p.evaluate(async () => (await (await caches.open('bombgang-game')).keys()).map((r) => r.url.split('?v=')[1]))
  await p.close()
  if (version) await ctx.unroute('**/play/')
  return { dataRequests, spinnerRequests, loaded, keys, seconds: (Date.now() - t0) / 1000 }
}

const first = await load()
console.log('first', JSON.stringify(first))
check(first.dataRequests === 1 && first.loaded?.from_cache === false, 'first load downloads the data')
check(first.keys.length === 1, 'data is stored in the cache')
check(first.spinnerRequests <= 13, `spinner frames are requested once (${first.spinnerRequests})`)

const second = await load()
console.log('second', JSON.stringify(second))
check(second.dataRequests === 0 && second.loaded?.from_cache === true, 'second load starts from the cache with no download')

const third = await load('newbuild0000000')
console.log('third', JSON.stringify(third))
check(third.dataRequests === 1 && third.loaded?.from_cache === false, 'a new build version downloads again')
check(third.keys.length === 1 && third.keys[0] === 'newbuild0000000', 'the old version is removed from the cache')

await b.close()
if (fail.length) { console.log(`${fail.length} failed`); process.exit(1) }
console.log('all passed')

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { makeLogger } from '../src/log.js'
import { Metrics } from '../src/metrics.js'
import { Rooms, ROOM_TTL_MS } from '../src/rooms.js'

test('logger writes one JSON line per event', () => {
  const lines = []
  const log = makeLogger((l) => lines.push(l), () => new Date(0))
  log.warn('client_event', { code: 'ABC234' })
  assert.deepEqual(JSON.parse(lines[0]), { t: '1970-01-01T00:00:00.000Z', level: 'warn', event: 'client_event', code: 'ABC234' })
})

test('metrics render counters with labels and gauges', () => {
  const m = new Metrics()
  m.inc('x_total', { result: 'found' })
  m.inc('x_total', { result: 'found' })
  m.inc('x_total', { result: 'bad"quote' })
  const out = m.render({ open: 3 })
  assert.match(out, /^x_total\{result="found"\} 2$/m)
  assert.match(out, /^x_total\{result="bad_quote"\} 1$/m)
  assert.match(out, /^open 3$/m)
})

test('expired rooms are reported', () => {
  let t = 0
  const expired = []
  const rooms = new Rooms({ now: () => t, onExpire: (r) => expired.push(r.code) })
  const a = rooms.create({})
  t = ROOM_TTL_MS + 1
  rooms.sweep()
  assert.deepEqual(expired, [a.code])
})

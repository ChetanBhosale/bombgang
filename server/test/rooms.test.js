import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Rooms, makeCode, CODE_ALPHABET, ROOM_TTL_MS } from '../src/rooms.js'

test('codes use only the unambiguous alphabet', () => {
  for (let i = 0; i < 200; i++) {
    const code = makeCode()
    assert.equal(code.length, 6)
    for (const ch of code) assert.ok(CODE_ALPHABET.includes(ch))
  }
})

test('rooms expire without heartbeat and survive with one', () => {
  let t = 0
  const rooms = new Rooms({ now: () => t })
  const a = rooms.create({})
  const b = rooms.create({})
  t = ROOM_TTL_MS - 1
  rooms.beat(a.code, 3)
  t = ROOM_TTL_MS + 10
  assert.ok(rooms.get(a.code))
  assert.equal(rooms.get(b.code), null)
  assert.equal(rooms.get(a.code).players, 3)
})

test('lookup ignores case and spaces', () => {
  const rooms = new Rooms()
  const r = rooms.create({})
  assert.equal(rooms.get(` ${r.code.toLowerCase()} `).code, r.code)
})

test('pickPublic chooses the fullest public room with space', () => {
  const rooms = new Rooms()
  const priv = rooms.create({ isPublic: false })
  rooms.beat(priv.code, 7)
  const small = rooms.create({ isPublic: true, max: 8 })
  const big = rooms.create({ isPublic: true, max: 8 })
  const full = rooms.create({ isPublic: true, max: 4 })
  rooms.beat(small.code, 2)
  rooms.beat(big.code, 5)
  rooms.beat(full.code, 4)
  assert.equal(rooms.pickPublic().code, big.code)
})

test('pickPublic returns null when nothing has space', () => {
  const rooms = new Rooms()
  const r = rooms.create({ isPublic: true, max: 2 })
  rooms.beat(r.code, 2)
  assert.equal(rooms.pickPublic(), null)
})

test('max players is clamped to 2..8 and players to 1..max', () => {
  const rooms = new Rooms()
  assert.equal(rooms.create({ max: 50 }).max, 8)
  assert.equal(rooms.create({ max: 1 }).max, 2)
  const r = rooms.create({ max: 4 })
  rooms.beat(r.code, 99)
  assert.equal(r.players, 4)
  rooms.beat(r.code, 0)
  assert.equal(r.players, 1)
})

test('room stays while its host is online even without heartbeats', () => {
  let t = 0
  const online = new Set()
  const rooms = new Rooms({ now: () => t, isHostOnline: (code) => online.has(code) })
  const a = rooms.create({})
  const b = rooms.create({})
  online.add(a.code)
  t = ROOM_TTL_MS * 3
  assert.ok(rooms.get(a.code))
  assert.equal(rooms.get(b.code), null)
  online.delete(a.code)
  assert.equal(rooms.get(a.code), null)
})

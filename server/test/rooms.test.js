import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Rooms, makeCode, CODE_ALPHABET, ROOM_TTL_MS, HANDOVER_MS, CLAIM_LEASE_MS, claimView } from '../src/rooms.js'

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
  const rooms = new Rooms({ isHostOnline: () => true })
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

test('pickPublic skips rooms whose host is not reachable', () => {
  const online = new Set()
  const rooms = new Rooms({ isHostOnline: (code) => online.has(code) })
  const gone = rooms.create({ isPublic: true })
  rooms.beat(gone.code, 5)
  assert.equal(rooms.pickPublic(), null)
  const here = rooms.create({ isPublic: true })
  online.add(here.code)
  assert.equal(rooms.pickPublic().code, here.code)
})

test('pickPublic returns null when nothing has space', () => {
  const rooms = new Rooms({ isHostOnline: () => true })
  const r = rooms.create({ isPublic: true, max: 2 })
  rooms.beat(r.code, 2)
  assert.equal(rooms.pickPublic(), null)
})

test('max players is clamped to 2..12 and players to 1..max', () => {
  const rooms = new Rooms()
  assert.equal(rooms.create({ max: 50 }).max, 12)
  assert.equal(rooms.create({ max: 1 }).max, 2)
  const r = rooms.create({ max: 4 })
  rooms.beat(r.code, 99)
  assert.equal(r.players, 4)
  rooms.beat(r.code, 0)
  assert.equal(r.players, 1)
})

test('public rooms never retain bot settings', () => {
  const rooms = new Rooms()
  const r = rooms.create({ isPublic: true, settings: { bots: true } })
  assert.equal(r.settings.bots, false)
})

test('a public room accepts twelve players and becomes full at twelve', () => {
  const rooms = new Rooms({ isHostOnline: () => true })
  const room = rooms.create({ isPublic: true, max: 12 })
  rooms.beat(room.code, 12)
  assert.equal(rooms.get(room.code).players, 12)
  assert.equal(rooms.get(room.code).players >= rooms.get(room.code).max, true)
  assert.equal(rooms.pickPublic(), null)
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

test('restore brings back a forgotten room only while its host is online', () => {
  const online = new Set(['ABC234'])
  const rooms = new Rooms({ isHostOnline: (code) => online.has(code) })
  const r = rooms.restore('abc234', { isPublic: true, game: 'Elimination', teams: true, max: 6 })
  assert.deepEqual(
    { code: r.code, isPublic: r.isPublic, game: r.game, teams: r.teams, max: r.max, players: r.players },
    { code: 'ABC234', isPublic: true, game: 'Elimination', teams: true, max: 6, players: 1 },
  )
  assert.equal(rooms.restore('ABC234', {}), null, 'existing room is not replaced')
  assert.equal(rooms.restore('XYZ789', {}), null, 'host offline')
  online.add('BAD!!!')
  assert.equal(rooms.restore('BAD!!!', {}), null, 'invalid code')
  online.add('ABCDEFG')
  assert.equal(rooms.restore('ABCDEFG', {}), null, 'wrong length')
})

test('snapshot and load keep rooms across a restart', () => {
  let t = 1000
  const a = new Rooms({ now: () => t })
  const pub = a.create({ isPublic: true, game: 'Hockey', teams: true, max: 4 })
  a.beat(pub.code, 3)
  pub.createdAt = 500
  const saved = JSON.parse(JSON.stringify(a.snapshot()))

  const b = new Rooms({ now: () => t })
  assert.equal(b.load(saved), 1)
  const r = b.get(pub.code)
  assert.deepEqual(
    { isPublic: r.isPublic, game: r.game, teams: r.teams, max: r.max, players: r.players, lastBeat: r.lastBeat, createdAt: r.createdAt },
    { isPublic: true, game: 'Hockey', teams: true, max: 4, players: 3, lastBeat: 1000, createdAt: 500 },
  )
  t = 1000 + ROOM_TTL_MS + 1
  assert.equal(b.get(pub.code), null, 'a loaded room still expires without heartbeats')
})

test('load skips bad entries and duplicates', () => {
  const rooms = new Rooms()
  assert.equal(rooms.load(null), 0)
  assert.equal(rooms.load([{ code: 'nope' }, null, { code: 'ABC234', players: 99, max: 3, lastBeat: Date.now() }, { code: 'ABC234', lastBeat: Date.now() }]), 1)
  assert.equal(rooms.get('ABC234').players, 3)
})

test('a room the host left waits for a new host, then is gone', () => {
  let t = 0
  const rooms = new Rooms({ now: () => t })
  const r = rooms.create({ settings: { game_type: 'x.Game', teams: true, max_players: 4, evil: 'no' }, hostName: 'Alice' })
  assert.ok(rooms.close(r.code))
  assert.equal(rooms.get(r.code), null)
  t = HANDOVER_MS + 1
  assert.deepEqual(rooms.claim(r.code, { id: 'p1', name: 'Bob' }), { error: 'not-found' })
})

test('the first player to claim becomes host and the rest learn who it is', () => {
  let t = 0
  const rooms = new Rooms({ now: () => t })
  const r = rooms.create({ settings: { game_type: 'x.Game', teams: true, max_players: 4, evil: 'no' }, hostName: 'Alice' })
  rooms.close(r.code)
  t = 1000
  const bob = claimView(rooms.claim(r.code, { id: 'bob', name: 'Bob' }))
  assert.equal(bob.host, true)
  assert.equal(bob.previousHost, 'Alice')
  assert.deepEqual(bob.settings, { game_type: 'x.Game', teams: true, max_players: 4 })
  const carol = claimView(rooms.claim(r.code, { id: 'carol', name: 'Carol' }))
  assert.equal(carol.host, false)
  assert.equal(carol.hostName, 'Bob')
  assert.equal(rooms.claim(r.code, { id: 'bob', name: 'Bob' }).host, true)
  assert.ok(rooms.get(r.code))
})

test('a claim is refused while the host is still online', () => {
  let online = true
  const rooms = new Rooms({ isHostOnline: () => online })
  const r = rooms.create({ hostName: 'Alice' })
  assert.equal(rooms.claim(r.code, { id: 'bob', name: 'Bob' }).error, 'host-online')
  online = false
  assert.equal(rooms.claim(r.code, { id: 'bob', name: 'Bob' }).host, true)
})

test('after the claim lease a new host that is online is not replaced', () => {
  let t = 0
  let online = false
  const rooms = new Rooms({ now: () => t, isHostOnline: () => online })
  const r = rooms.create({})
  rooms.close(r.code)
  rooms.claim(r.code, { id: 'bob', name: 'Bob' })
  online = true
  t = CLAIM_LEASE_MS + 1
  rooms.beat(r.code, 2)
  assert.equal(rooms.claim(r.code, { id: 'carol', name: 'Carol' }).error, 'host-online')
})

test('claims need an id and drop names the game cannot show', () => {
  const rooms = new Rooms()
  const r = rooms.create({})
  rooms.close(r.code)
  assert.equal(rooms.claim(r.code, { name: 'Bob' }).error, 'bad-request')
  assert.equal(claimView(rooms.claim(r.code, { id: 'x', name: '<b>💣</b>' })).hostName, '')
})

test('codes match in any case and ignore spaces and dashes', () => {
  const rooms = new Rooms()
  const r = rooms.create({})
  const lower = r.code.toLowerCase()
  for (const typed of [lower, ` ${lower} `, `${lower.slice(0, 3)} ${lower.slice(3)}`, `${r.code.slice(0, 3)}-${r.code.slice(3)}`]) {
    assert.equal(rooms.get(typed)?.code, r.code, typed)
  }
})

test('a host that was replaced cannot close the room of the new host', () => {
  const rooms = new Rooms()
  const r = rooms.create({ hostId: 'alice' })
  assert.equal(rooms.claim(r.code, { id: 'bob', name: 'Bob' }).replaced, true)
  assert.equal(rooms.claim(r.code, { id: 'carol', name: 'Carol' }).replaced, undefined)
  assert.equal(rooms.close(r.code, 'alice'), false)
  assert.equal(rooms.close(r.code), false)
  assert.ok(rooms.get(r.code))
  assert.equal(rooms.close(r.code, 'bob'), true)
})

test('a room keeps its host id across a restart', () => {
  const rooms = new Rooms()
  const r = rooms.create({ hostId: 'alice' })
  const after = new Rooms()
  after.load(JSON.parse(JSON.stringify(rooms.snapshot())))
  assert.equal(after.close(r.code, 'mallory'), false)
  assert.equal(after.close(r.code, 'alice'), true)
})

test('a player who lost the newest host can take over during the claim lease', () => {
  const rooms = new Rooms()
  const r = rooms.create({})
  assert.equal(rooms.claim(r.code, { id: 'bob', term: 0 }).host, true)
  assert.equal(rooms.claim(r.code, { id: 'carol', term: 0 }).host, false, 'carol lost the first host, bob is the new one')
  assert.equal(rooms.claim(r.code, { id: 'bob', term: 0 }).host, true, 'bob asking again is still the host')
  assert.equal(rooms.claim(r.code, { id: 'carol', term: 1 }).host, true, 'carol lost bob too')
  assert.equal(rooms.get(r.code).term, 2)
})

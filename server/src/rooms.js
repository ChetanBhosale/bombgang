// In-memory room registry: codes, public list and host heartbeats.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 6
export const ROOM_TTL_MS = 90_000
export const MAX_PLAYERS = 12
// After the host leaves, the room waits this long for a player to take over.
export const HANDOVER_MS = 60_000
// The first player to take over keeps the room this long before anyone else can.
export const CLAIM_LEASE_MS = 30_000
const NAME_RE = /^[A-Za-z0-9 _.\-]{2,16}$/

export function makeCode(random = Math.random) {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)]
  return code
}

// Codes match however they are typed: any case, spaces or dashes inside.
export function normalizeCode(code) {
  return String(code || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase()
}

export class Rooms {
  constructor({ now = Date.now, random = Math.random, isHostOnline = () => false, onExpire = () => {} } = {}) {
    this.now = now
    this.onExpire = onExpire
    this.random = random
    this.isHostOnline = isHostOnline
    this.rooms = new Map()
    this.closed = new Map()
  }

  create(info = {}) {
    this.sweep()
    let code
    do code = makeCode(this.random)
    while (this.rooms.has(code))
    const room = buildRoom(code, info, this.now())
    this.rooms.set(code, room)
    return room
  }

  // Re-registers a room the server forgot (after a restart) when its host is
  // still connected to signaling under that code.
  restore(code, info = {}) {
    code = normalizeCode(code)
    if (!isValidCode(code) || this.rooms.has(code) || !this.isHostOnline(code)) return null
    const room = buildRoom(code, info, this.now())
    this.rooms.set(code, room)
    return room
  }

  snapshot() {
    return [...this.rooms.values()]
  }

  // Loads rooms saved before a restart; stale ones are dropped by the next sweep.
  load(list) {
    if (!Array.isArray(list)) return 0
    let n = 0
    for (const r of list) {
      const code = normalizeCode(r?.code)
      if (!isValidCode(code) || this.rooms.has(code)) continue
      const room = buildRoom(code, r, Number(r.lastBeat) || 0)
      room.players = clampPlayers(r.players, room.max)
      if (Number.isFinite(r.createdAt)) room.createdAt = r.createdAt
      this.rooms.set(code, room)
      n++
    }
    return n
  }

  beat(code, players) {
    const room = this.get(code)
    if (!room) return null
    room.lastBeat = this.now()
    room.players = clampPlayers(players, room.max, room.players)
    return room
  }

  get(code) {
    this.sweep()
    return this.rooms.get(normalizeCode(code)) || null
  }

  // The host left on purpose; keep the room around so a player can take over.
  // A host that was already replaced cannot close the room of the new one.
  close(code, hostId = '') {
    code = normalizeCode(code)
    const room = this.rooms.get(code)
    if (!room) return false
    if (room.hostId && room.hostId !== cleanId(hostId)) return false
    this.rooms.delete(code)
    this.closed.set(code, { room, closedAt: this.now() })
    return true
  }

  // A player asks to become the host after losing the old one. The first one
  // wins; the rest are told who the new host is so they can rejoin. The term
  // says which host the player lost, since a new one may already be there.
  claim(code, { id, name, term } = {}) {
    this.sweep()
    code = normalizeCode(code)
    id = cleanId(id)
    if (!id) return { error: 'bad-request' }
    const now = this.now()
    let room = this.rooms.get(code)
    if (room) {
      const replaced = Number.isInteger(term) ? term < room.term : now - (room.claim?.at ?? -Infinity) < CLAIM_LEASE_MS
      if (room.claim && replaced) return { host: room.claim.id === id, room }
      if (this.isHostOnline(code)) return { error: 'host-online', room }
    } else {
      const left = this.closed.get(code)
      if (!left) return { error: 'not-found' }
      this.closed.delete(code)
      room = left.room
      this.rooms.set(code, room)
    }
    room.previousHost = room.hostName
    room.hostName = cleanName(name)
    room.hostId = id
    room.claim = { id, at: now }
    room.term++
    room.lastBeat = now
    room.players = 1
    return { host: true, room, replaced: true }
  }

  // Fullest public room that still has space and a reachable host, so players
  // end up together.
  pickPublic() {
    this.sweep()
    let best = null
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.players >= room.max || !this.isHostOnline(room.code)) continue
      if (!best || room.players > best.players) best = room
    }
    return best
  }

  listPublic() {
    this.sweep()
    return [...this.rooms.values()].filter((r) => r.isPublic)
  }

  // A room lives while its host is connected to signaling, since background
  // tabs can stall heartbeats for a minute or more.
  sweep() {
    const handoverCutoff = this.now() - HANDOVER_MS
    for (const [code, left] of this.closed) {
      if (left.closedAt < handoverCutoff) this.closed.delete(code)
    }
    const cutoff = this.now() - ROOM_TTL_MS
    for (const [code, room] of this.rooms) {
      if (room.lastBeat < cutoff && !this.isHostOnline(code)) {
        this.rooms.delete(code)
        this.onExpire(room)
      }
    }
  }
}

export function isValidCode(code) {
  return code.length === CODE_LENGTH && [...code].every((ch) => CODE_ALPHABET.includes(ch))
}

function clampPlayers(players, max, fallback = 1) {
  const n = Number(players)
  return Number.isFinite(n) ? Math.min(max, Math.max(1, Math.floor(n))) : fallback
}

function cleanId(id) {
  return String(id || '').slice(0, 64)
}

export function cleanName(name) {
  const n = String(name ?? '').replace(/\s+/g, ' ').trim()
  return NAME_RE.test(n) ? n : ''
}

// Room settings a new host needs to restart the same match. Only known keys
// with short plain values are kept.
export function cleanSettings(settings) {
  if (!settings || typeof settings !== 'object') return {}
  const out = {}
  for (const key of ['game_type', 'map_name']) {
    if (typeof settings[key] === 'string' && settings[key].length <= 80) out[key] = settings[key]
  }
  for (const key of ['teams', 'public', 'bots']) {
    if (typeof settings[key] === 'boolean') out[key] = settings[key]
  }
  const max = Number(settings.max_players)
  if (Number.isInteger(max)) out.max_players = Math.min(MAX_PLAYERS, Math.max(2, max))
  return out
}

function buildRoom(code, { isPublic = false, game = '', teams = false, max = MAX_PLAYERS, settings, hostName, hostId, term } = {}, lastBeat) {
  const clean = cleanSettings(settings)
  if (isPublic) clean.bots = false
  return {
    code,
    settings: clean,
    hostName: cleanName(hostName),
    hostId: cleanId(hostId),
    term: Number.isInteger(term) && term > 0 ? term : 0,
    isPublic: Boolean(isPublic),
    game: String(game ?? '').slice(0, 40),
    teams: Boolean(teams),
    max: Math.min(MAX_PLAYERS, Math.max(2, Number(max) || MAX_PLAYERS)),
    players: 1,
    lastBeat,
  }
}

export function claimView(result) {
  const { room } = result
  return {
    host: Boolean(result.host),
    code: room.code,
    term: room.term,
    max: room.max,
    settings: room.settings,
    hostName: room.hostName,
    previousHost: room.previousHost || '',
  }
}

export function publicView(room) {
  return { code: room.code, term: room.term, game: room.game, teams: room.teams, players: room.players, max: room.max }
}

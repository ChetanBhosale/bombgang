// In-memory room registry: codes, public list and host heartbeats.
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 6
export const ROOM_TTL_MS = 90_000
export const MAX_PLAYERS = 8

export function makeCode(random = Math.random) {
  let code = ''
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)]
  return code
}

export function normalizeCode(code) {
  return String(code || '').trim().toUpperCase()
}

export class Rooms {
  constructor({ now = Date.now, random = Math.random, isHostOnline = () => false, onExpire = () => {} } = {}) {
    this.now = now
    this.onExpire = onExpire
    this.random = random
    this.isHostOnline = isHostOnline
    this.rooms = new Map()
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

  close(code) {
    return this.rooms.delete(normalizeCode(code))
  }

  // Fullest public room that still has space, so players end up together.
  pickPublic() {
    this.sweep()
    let best = null
    for (const room of this.rooms.values()) {
      if (!room.isPublic || room.players >= room.max) continue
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

function buildRoom(code, { isPublic = false, game = '', teams = false, max = MAX_PLAYERS } = {}, lastBeat) {
  return {
    code,
    isPublic: Boolean(isPublic),
    game: String(game ?? '').slice(0, 40),
    teams: Boolean(teams),
    max: Math.min(MAX_PLAYERS, Math.max(2, Number(max) || MAX_PLAYERS)),
    players: 1,
    lastBeat,
  }
}

export function publicView(room) {
  return { code: room.code, game: room.game, teams: room.teams, players: room.players, max: room.max }
}

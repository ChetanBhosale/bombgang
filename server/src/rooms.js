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

  create({ isPublic = false, game = '', teams = false, max = MAX_PLAYERS } = {}) {
    this.sweep()
    let code
    do code = makeCode(this.random)
    while (this.rooms.has(code))
    const room = {
      code,
      isPublic: Boolean(isPublic),
      game: String(game).slice(0, 40),
      teams: Boolean(teams),
      max: Math.min(MAX_PLAYERS, Math.max(2, Number(max) || MAX_PLAYERS)),
      players: 1,
      lastBeat: this.now(),
    }
    this.rooms.set(code, room)
    return room
  }

  beat(code, players) {
    const room = this.get(code)
    if (!room) return null
    room.lastBeat = this.now()
    const n = Number(players)
    if (Number.isFinite(n)) room.players = Math.min(room.max, Math.max(1, Math.floor(n)))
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

export function publicView(room) {
  return { code: room.code, game: room.game, teams: room.teams, players: room.players, max: room.max }
}

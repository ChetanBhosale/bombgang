// BombGang server: room codes, public room list and PeerJS signaling.
import http from 'node:http'
import express from 'express'
import { ExpressPeerServer } from 'peer'
import { Rooms, publicView } from './rooms.js'
import { turnCredentials } from './turn.js'
import { log } from './log.js'
import { Metrics } from './metrics.js'

const PORT = Number(process.env.PORT || 9000)
const HOST = process.env.HOST || '127.0.0.1'
const CREATE_LIMIT_PER_MIN = 20
const TURN_SECRET = process.env.TURN_SECRET
const TURN_URLS = (process.env.TURN_URLS || '').split(',').filter(Boolean)

const app = express()
const server = http.createServer(app)
const HOST_PEER_PREFIX = 'bombgang-'
const onlinePeers = new Set()
const metrics = new Metrics()
const STARTED = Date.now()
const rooms = new Rooms({
  isHostOnline: (code) => onlinePeers.has(HOST_PEER_PREFIX + code),
  onExpire: (room) => {
    metrics.inc('bombgang_rooms_closed_total', { reason: 'expired' })
    log.info('room_expired', { code: room.code, players: room.players, ageSec: ageSec(room) })
  },
})
const ageSec = (room) => Math.round((Date.now() - room.createdAt) / 1000)
const CLIENT_EVENTS = new Set(['join_ok', 'join_not_found', 'join_full', 'join_network', 'join_timeout', 'join_failed', 'create_failed', 'host_disconnected', 'error'])
const createsByIp = new Map()

app.set('trust proxy', 'loopback')
app.use(express.json({ limit: '2kb' }))
app.use((req, res, next) => {
  const start = process.hrtime.bigint()
  res.on('finish', () => {
    const route = req.route?.path ? req.baseUrl + req.route.path : req.path.startsWith('/peerjs') ? '/peerjs' : 'other'
    metrics.inc('bombgang_http_requests_total', { route, status: res.statusCode })
    if (route.endsWith('/beat') && res.statusCode < 400) return
    if (route === '/api/health' || route === '/api/metrics') return
    const ms = Number(process.hrtime.bigint() - start) / 1e6
    log.info('http', { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms), ip: req.ip })
  })
  next()
})
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*')
  res.set('Access-Control-Allow-Headers', 'Content-Type')
  if (req.method === 'OPTIONS') return res.sendStatus(204)
  next()
})

function allowCreate(ip) {
  const now = Date.now()
  const hits = (createsByIp.get(ip) || []).filter((t) => now - t < 60_000)
  if (hits.length >= CREATE_LIMIT_PER_MIN) return false
  hits.push(now)
  createsByIp.set(ip, hits)
  return true
}

app.get('/api/health', (_req, res) => res.json({ ok: true, rooms: rooms.rooms.size }))

// ICE servers for the page: STUN always, TURN when configured.
app.get('/api/ice', (_req, res) => {
  const ice = [{ urls: 'stun:stun.l.google.com:19302' }]
  if (TURN_SECRET && TURN_URLS.length) {
    const { username, credential } = turnCredentials(TURN_SECRET)
    ice.push({ urls: TURN_URLS, username, credential })
  }
  res.json(ice)
})

app.post('/api/rooms', (req, res) => {
  if (!allowCreate(req.ip)) {
    log.warn('room_create_limited', { ip: req.ip })
    return res.status(429).json({ error: 'too-many' })
  }
  const { public: isPublic, game, teams, max } = req.body || {}
  const room = rooms.create({ isPublic, game, teams, max })
  room.createdAt = Date.now()
  metrics.inc('bombgang_rooms_created_total', { public: room.isPublic })
  log.info('room_created', { code: room.code, public: room.isPublic, game: room.game, teams: room.teams, max: room.max, ip: req.ip })
  res.json(publicView(room))
})

app.get('/api/rooms/public', (_req, res) => res.json(rooms.listPublic().map(publicView)))

app.get('/api/rooms/pick', (_req, res) => {
  const room = rooms.pickPublic()
  res.json(room ? publicView(room) : null)
})

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.get(req.params.code)
  if (!room) {
    metrics.inc('bombgang_room_lookups_total', { result: 'not_found' })
    return res.status(404).json({ error: 'not-found' })
  }
  metrics.inc('bombgang_room_lookups_total', { result: room.players >= room.max ? 'full' : 'found' })
  res.json({ ...publicView(room), full: room.players >= room.max })
})

app.post('/api/rooms/:code/beat', (req, res) => {
  const room = rooms.beat(req.params.code, req.body?.players)
  if (!room) return res.status(404).json({ error: 'not-found' })
  res.json(publicView(room))
})

// Join and error outcomes reported by browsers, so failures show up in logs.
app.post('/api/events', (req, res) => {
  const { event, code, detail } = req.body || {}
  if (!CLIENT_EVENTS.has(event)) return res.status(400).json({ error: 'unknown-event' })
  metrics.inc('bombgang_client_events_total', { event })
  const fields = { event, code: String(code || '').slice(0, 8), detail: String(detail || '').slice(0, 300), ip: req.ip, ua: String(req.get('user-agent') || '').slice(0, 120) }
  ;(event === 'join_ok' ? log.info : log.warn)('client_event', fields)
  res.sendStatus(204)
})

app.get('/api/metrics', (_req, res) => {
  const all = [...rooms.rooms.values()]
  res.type('text/plain').send(metrics.render({
    bombgang_rooms_open: all.length,
    bombgang_rooms_public_open: all.filter((r) => r.isPublic).length,
    bombgang_players_in_rooms: all.reduce((n, r) => n + r.players, 0),
    bombgang_signaling_peers_online: onlinePeers.size,
    bombgang_uptime_seconds: Math.round((Date.now() - STARTED) / 1000),
  }))
})

app.delete('/api/rooms/:code', (req, res) => {
  const room = rooms.get(req.params.code)
  if (rooms.close(req.params.code)) {
    metrics.inc('bombgang_rooms_closed_total', { reason: 'host_left' })
    log.info('room_closed', { code: room?.code, players: room?.players, ageSec: room ? ageSec(room) : null })
  }
  res.sendStatus(204)
})

const peerServer = ExpressPeerServer(server, { path: '/', proxied: true })
peerServer.on('connection', (client) => {
  onlinePeers.add(client.getId())
  if (client.getId().startsWith(HOST_PEER_PREFIX)) log.info('host_online', { code: client.getId().slice(HOST_PEER_PREFIX.length) })
})
peerServer.on('disconnect', (client) => {
  onlinePeers.delete(client.getId())
  if (client.getId().startsWith(HOST_PEER_PREFIX)) log.info('host_offline', { code: client.getId().slice(HOST_PEER_PREFIX.length) })
})
app.use('/peerjs', peerServer)

setInterval(() => rooms.sweep(), 10_000).unref()
process.on('uncaughtException', (e) => log.error('uncaught', { message: e.message, stack: e.stack }))
process.on('unhandledRejection', (e) => log.error('unhandled_rejection', { message: String(e?.message || e) }))
server.listen(PORT, HOST, () => log.info('started', { host: HOST, port: PORT }))

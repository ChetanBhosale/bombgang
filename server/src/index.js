// BombGang server: room codes, public room list and PeerJS signaling.
import http from 'node:http'
import express from 'express'
import { ExpressPeerServer } from 'peer'
import { Rooms, publicView } from './rooms.js'
import { turnCredentials } from './turn.js'

const PORT = Number(process.env.PORT || 9000)
const HOST = process.env.HOST || '127.0.0.1'
const CREATE_LIMIT_PER_MIN = 20
const TURN_SECRET = process.env.TURN_SECRET
const TURN_URLS = (process.env.TURN_URLS || '').split(',').filter(Boolean)

const app = express()
const server = http.createServer(app)
const HOST_PEER_PREFIX = 'bombgang-'
const onlinePeers = new Set()
const rooms = new Rooms({ isHostOnline: (code) => onlinePeers.has(HOST_PEER_PREFIX + code) })
const createsByIp = new Map()

app.set('trust proxy', 'loopback')
app.use(express.json({ limit: '2kb' }))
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
  if (!allowCreate(req.ip)) return res.status(429).json({ error: 'too-many' })
  const { public: isPublic, game, teams, max } = req.body || {}
  const room = rooms.create({ isPublic, game, teams, max })
  res.json(publicView(room))
})

app.get('/api/rooms/public', (_req, res) => res.json(rooms.listPublic().map(publicView)))

app.get('/api/rooms/pick', (_req, res) => {
  const room = rooms.pickPublic()
  res.json(room ? publicView(room) : null)
})

app.get('/api/rooms/:code', (req, res) => {
  const room = rooms.get(req.params.code)
  if (!room) return res.status(404).json({ error: 'not-found' })
  res.json({ ...publicView(room), full: room.players >= room.max })
})

app.post('/api/rooms/:code/beat', (req, res) => {
  const room = rooms.beat(req.params.code, req.body?.players)
  if (!room) return res.status(404).json({ error: 'not-found' })
  res.json(publicView(room))
})

app.delete('/api/rooms/:code', (req, res) => {
  rooms.close(req.params.code)
  res.sendStatus(204)
})

const peerServer = ExpressPeerServer(server, { path: '/', proxied: true })
peerServer.on('connection', (client) => onlinePeers.add(client.getId()))
peerServer.on('disconnect', (client) => onlinePeers.delete(client.getId()))
app.use('/peerjs', peerServer)

setInterval(() => rooms.sweep(), 10_000).unref()
server.listen(PORT, HOST, () => console.log(`bombgang-server on ${HOST}:${PORT}`))

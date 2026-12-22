import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { once } from 'node:events'

const SERVER = path.join(import.meta.dirname, '..', 'src', 'index.js')

async function start(stateDir, port) {
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', STATE_DIRECTORY: stateDir },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let out = ''
  proc.stdout.on('data', (d) => { out += d })
  while (!out.includes('"started"')) {
    if (proc.exitCode !== null) throw new Error('server exited: ' + out)
    await new Promise((r) => setTimeout(r, 30))
  }
  return { proc, api: `http://127.0.0.1:${port}/api`, base: `127.0.0.1:${port}` }
}

async function stop(s) {
  s.proc.kill('SIGTERM')
  await once(s.proc, 'exit')
}

const post = (url, body, headers = {}) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })

test('rooms survive a restart through the state file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-state-'))
  let s = await start(dir, 19401)
  const room = await (await post(`${s.api}/rooms`, { public: true, game: 'Hockey', teams: true, max: 4 })).json()
  await post(`${s.api}/rooms/${room.code}/beat`, { players: 3 })
  await stop(s)
  assert.ok(fs.existsSync(path.join(dir, 'rooms.json')))

  s = await start(dir, 19401)
  try {
    const got = await (await fetch(`${s.api}/rooms/${room.code}`)).json()
    assert.deepEqual(got, { code: room.code, term: 0, game: 'Hockey', teams: true, players: 3, max: 4, full: false })
  } finally {
    await stop(s)
  }
})

test('a heartbeat restores a forgotten room only while its host is on signaling', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-state-'))
  const s = await start(dir, 19402)
  try {
    const code = 'ABC234'
    const info = { players: 2, public: true, game: 'Elimination', teams: false, max: 8 }
    assert.equal((await post(`${s.api}/rooms/${code}/beat`, info)).status, 404, 'host not on signaling yet')

    const ws = new WebSocket(`ws://${s.base}/peerjs/peerjs?key=peerjs&id=bombgang-${code}&token=t1`)
    await once(ws, 'open')
    await new Promise((r) => setTimeout(r, 100))
    const res = await post(`${s.api}/rooms/${code}/beat`, info)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { code, term: 0, game: 'Elimination', teams: false, players: 2, max: 8 })
    assert.equal((await (await fetch(`${s.api}/rooms/pick`)).json()).code, code)
    ws.close()
  } finally {
    await stop(s)
  }
})

test('metrics are only served to localhost', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-state-'))
  const s = await start(dir, 19403)
  try {
    assert.equal((await fetch(`${s.api}/metrics`)).status, 200)
    assert.equal((await fetch(`${s.api}/metrics`, { headers: { 'X-Forwarded-For': '203.0.113.9' } })).status, 404)
  } finally {
    await stop(s)
  }
})

test('taking over a room disconnects an old host still holding its address', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-state-'))
  const s = await start(dir, 19404)
  try {
    const { code } = await (await post(`${s.api}/rooms`, { hostId: 'alice' })).json()
    const connect = (token) => new WebSocket(`ws://${s.base}/peerjs/peerjs?key=peerjs&id=bombgang-${code}&token=${token}`)
    const old = connect('old')
    await once(old, 'message')
    const oldClosed = once(old, 'close')
    assert.equal((await fetch(`${s.api}/rooms/${code}?host=mallory`, { method: 'DELETE' })).status, 204)
    assert.equal((await fetch(`${s.api}/rooms/${code}`)).status, 200)
    await fetch(`${s.api}/rooms/${code}?host=alice`, { method: 'DELETE' })
    assert.equal((await (await post(`${s.api}/rooms/${code}/claim`, { id: 'bob', name: 'Bob' })).json()).host, true)
    await oldClosed
    for (let i = 0; i < 30; i++) {
      assert.equal((await post(`${s.api}/rooms/${code}/claim`, { id: `p${i}`, term: 0 })).status, 200, 'a full room on one address is not refused')
    }
    const next = connect('new')
    const [first] = await once(next, 'message')
    assert.equal(JSON.parse(first.data ?? first).type, 'OPEN')
    next.close()
  } finally {
    await stop(s)
  }
})

# BombGang architecture

## How a match runs

```
 Host browser (runs the match)                 Friend browser
 ┌───────────────────────────┐                 ┌──────────────────────┐
 │ Ballistica engine (WASM)  │  WebRTC data    │ Ballistica (WASM)    │
 │ Python game logic         │◄──────────────►│ client view + input  │
 │ PeerJS host "bombgang-CODE"│  direct, or via │                      │
 └────────────┬──────────────┘  TURN relay     └──────────┬───────────┘
              │ HTTPS/WS                                   │
              ▼                                            ▼
 ┌───────────────────────── Oracle A1 VM (130.210.125.135) ─────────────┐
 │ nginx :80   /play/  static game files (index.html, .js, .wasm, .data)│
 │             /api/   ─► bombgang-server (Node, 127.0.0.1:9000)        │
 │             /peerjs ─► PeerJS signaling (same Node process)          │
 │ coturn :3478 + UDP 49160-49260   TURN relay for strict networks      │
 └──────────────────────────────────────────────────────────────────────┘
```

1. The host clicks Create Room. The server gives a 6-letter code; the host registers as PeerJS peer `bombgang-CODE`.
2. A friend enters the code. The server confirms the room exists; the friend's browser opens a WebRTC data channel to the host.
3. Game traffic goes browser to browser. The server only does codes and signaling, so it carries almost no load per match.
4. When a direct path is impossible (strict NAT, office or mobile networks), traffic goes through coturn on the VM.

## Parts

| Part | Where | What it does |
|---|---|---|
| Web client | `engine/ballisticakit-web` | Ballistica C++ engine + CPython 3.13, compiled to WASM with Emscripten |
| Game UI and rooms | `engine/src/assets/ba_data/python/bauiv1lib/bgrooms.py` | Play, Create Room, Join Room screens |
| Bots | `engine/src/assets/ba_data/python/bascenev1lib/bgbots.py` | Keep a lone player company; leave when a friend joins |
| Room server | `server/` | Room codes, public room pick, heartbeats, PeerJS signaling, TURN credentials, logs, metrics |
| Deploy | `deploy/` | nginx, systemd, coturn, deploy and status scripts |
| Checks | `tools/` | Browser end-to-end tests (Playwright) |

## CI/CD

`.github/workflows/ci.yml` on every push and PR:

1. Server unit tests.
2. Web client build (emsdk 4.0.10, CPython for WASM, engine sources, game assets from release `assets-v1`).
3. On `main` only: deploy to the VM over SSH, then a smoke check.

`.github/workflows/uptime.yml` checks the page, API and TURN every 15 minutes. A failed run emails the repo owner.

## Logs and monitoring

- Server logs are JSON lines in journald: `journalctl -u bombgang-server -o cat | jq`.
- Events: `room_created`, `room_closed`, `room_expired`, `host_online`, `host_offline`, `client_event` (join ok / not found / failed), `http`, `uncaught`.
- `GET /api/metrics` gives Prometheus counters and gauges (rooms open, players, joins by result, HTTP by route and status).
- `deploy/status.sh` prints services, metrics, the last warnings and room count from your Mac.

## Scaling

| Load | What runs out first | Plan |
|---|---|---|
| Signaling and room codes | Very light; one Node process handles thousands of rooms | Fine on A1 for a long time |
| Game traffic | Runs on players' browsers | Free for us |
| TURN relay | VM bandwidth (Oracle free: 10 TB/month out) | Watch relay usage; add a second TURN on the Micro VM if needed |
| Game download (174 MB) | First-load time and bandwidth | Next: compress and split assets, cache with a CDN (Cloudflare free) and HTTPS |
| Host quality | The host's device and upload speed | Later: always-on dedicated hosts on the A1 for public rooms |

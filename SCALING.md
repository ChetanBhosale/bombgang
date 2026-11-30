# BombGang scaling and reliability plan

Written 30 November 2026 after a live audit of the Oracle A1 VM (130.210.125.135).

## Why

Three players in one room started lagging. The server was idle (load 0.10, backend 31 MB RAM),
so the lag comes from how the game talks over the network, not from the VM. The audit also found
reliability gaps that will hurt once traffic grows.

## Where we are today

```
 Players ──HTTPS/WSS──► nginx (worker_connections 768, no rate limits)
                          ├─ /            static site
                          ├─ /play/       WASM game build
                          ├─ /ingest/     PostHog proxy
                          └─ /api /peerjs ► bombgang-server (Node 22, systemd, in-memory rooms)
          coturn: UDP and TCP 3478, no TLS, relay ports 49160 to 49260 (101 ports), total-quota 300

 Game traffic: host browser runs the whole game and sends it to every player
               over a WebRTC DataChannel that is reliable + ordered (TCP-like)
```

| Spec | Value |
|---|---|
| VM | Oracle A1, Ampere Neoverse-N1 (ARM64), 4 CPU, 24 GB RAM, 2 GB swap, 48 GB disk (13% used) |
| Backend | One Node 22 process under systemd, `Restart=always`, 0 restarts so far |
| TLS | Let's Encrypt, renewed by certbot.timer, uptime job alerts under 14 days |
| Monitoring | GitHub Action every 15 minutes (HTTP 200 checks only) |

## Problems found

| # | Problem | Severity | Effect |
|---|---|---|---|
| 1 | Game channel is reliable + ordered (`peer.connect(..., { reliable: true })`) | Critical | One lost packet stalls all packets behind it. Lag grows with every extra player. |
| 2 | Host browser simulates, renders and uploads the game to every player | High | A weak laptop, phone or slow upload lags the whole room |
| 3 | Rooms live only in memory, a heartbeat for an unknown room returns 404 and is ignored | High | Every deploy or restart orphans all live rooms. New players get "not found". |
| 4 | coturn: 101 relay ports, total-quota 300, TURN over UDP and TCP but no TLS | High | Relayed players hit the cap early. Networks that only allow TLS cannot connect. |
| 5 | nginx `worker_connections 768` | High | Caps roughly 1,000 to 1,500 connected players |
| 6 | No per-player ping, loss or direct/relay data | High | We cannot see why a room lags |
| 7 | `/api/metrics` is public | Medium | Anyone can read internal numbers |
| 8 | No rate limits on `/api/events`, `/beat`, `/peerjs`, `/ingest` | Medium | Easy to spam |
| 9 | TLS 1.0 and 1.1 enabled, no HSTS or security headers | Low | Weaker TLS setup than needed |
| 10 | `createsByIp` map is never pruned | Low | Slow memory growth |
| 11 | 16 packages pending, auto security updates not confirmed | Low | Unpatched OS |
| 12 | No boot volume backup | Low | Configs, secrets and certs exist only on this VM |
| 13 | Uptime check only tests HTTP 200 | Medium | Broken joins go unnoticed |

## Decisions

- **No PM2.** systemd already restarts the process and starts it on boot. PM2 cluster mode would
  split in-memory rooms and PeerJS sockets across processes and break joins.
- **No Redis or SQLite for rooms now.** Rooms live 90 seconds and are rebuilt from host
  heartbeats. A self-healing heartbeat plus a JSON snapshot fixes restarts with no new service.
  - SQLite comes later for data that must last (accounts, leaderboards, match history, bans).
  - Redis comes only with more than one backend process or VM (Phase G).
  - Both fit the free tier (23 GB RAM and 42 GB disk free).
- **Stay on Oracle Always Free.** Nothing in this plan needs a paid resource.

## Phases

### Phase A: fix the lag (code, 1 day)

Worktree `chetan/net-scale`. Ship behind `?net=v2` first, then make it the default.

1. Open the game DataChannel as unreliable and unordered (`ordered: false, maxRetransmits: 0`).
   PeerJS does not expose `maxRetransmits`, so patch the connection setup or create the channel
   ourselves. Ballistica already handles loss and ordering itself, like on UDP.
2. Use `serialization: 'raw'` instead of `'binary'` (no BinaryPack overhead).
3. Back pressure: skip sending to a player whose `bufferedAmount` is above a threshold, so one
   slow player cannot build a growing queue.
4. Telemetry from `RTCPeerConnection.getStats()` every 10 seconds to PostHog: RTT, packet loss,
   candidate type (host, srflx, relay), host frame time.

Test: four browsers in one room, with and without 2% simulated loss, old vs new path.
Acceptance: no rubber banding at 2% loss with 4 players; telemetry visible in PostHog.

### Phase B: survive deploys and restarts (code, half a day)

1. A heartbeat for an unknown room recreates it with the same code and settings
   (the heartbeat carries `game`, `teams`, `max`, `public`). Every live room is back within 5 seconds.
2. On SIGTERM write rooms to `/var/lib/bombgang/rooms.json`; load it on start, dropping expired rooms.
   Add `StateDirectory=bombgang` to the systemd unit.
3. Prune `createsByIp` in the existing 10 second sweep.
4. Client: when the heartbeat fails, retry and show the room as live again once it succeeds.

Test: unit tests for upsert and snapshot load; e2e restart of the server mid-game, then a new
player joins by code. Acceptance: a restart never orphans a room.

### Phase C: harden nginx (production, 1 hour, needs a yes)

1. `worker_rlimit_nofile 65535`, `worker_connections 8192`.
2. `limit_req` zones: `/api/` 10 r/s per IP with burst, `/peerjs/` connection limit per IP,
   `/ingest/` 20 r/s per IP.
3. `/api/metrics` allowed from 127.0.0.1 only.
4. `ssl_protocols TLSv1.2 TLSv1.3`, HSTS, `X-Content-Type-Options`, `Referrer-Policy`.
5. Long cache for hashed WASM and data files, no-cache for `index.html`.

All changes go into `deploy/` templates so the VM matches the repo. `nginx -t` before reload.

### Phase D: scale the relay (production, 1 hour, needs a yes)

1. Relay ports 49160 to 65535, raise `total-quota` and `user-quota`.
2. TURN over TCP on 3478 already works. Add TURN over TLS on 5349 with a copy of the
   Let's Encrypt cert (renewal hook keeps it fresh) and add it to `/api/ice`.
3. Open the same ports in iptables and in the Oracle VCN security list.

Test: `?relay=1` join over UDP, over TCP and over TLS.

### Phase E: operations (production, half a day)

1. `unattended-upgrades` for security patches, apply the 16 pending packages in a quiet hour.
2. Weekly boot volume backup policy (within Always Free volume backup limits).
3. Synthetic uptime check that creates a room, looks it up and fetches TURN credentials,
   not just HTTP 200. Alert to email when it fails twice in a row.
4. node_exporter on localhost, read through SSH or a later Grafana Cloud free tier.
5. Runbook in `deploy/README.md`: restart, rollback, cert renewal, coturn checks.

### Phase F: dedicated game servers (code + infra, 1 to 2 weeks)

1. Build headless Ballistica for linux arm64 and run N instances on the VM (systemd template unit).
2. WebRTC to UDP bridge (`node-datachannel`) so browsers join server-run rooms.
3. Public "Join Global" rooms run on the server; private rooms can stay host-run.

Effect: the host no longer carries the room, rooms survive the host leaving, cheating gets harder.
Estimate: about 15 to 25 rooms of 8 players on this VM, bounded by CPU and the 10 TB monthly egress.

### Phase G: multi-region (later)

1. A second Always Free VM in another region.
2. Redis (or one region as the source of truth) for the shared room list.
3. The room API sends each player to the nearest region.

## Capacity estimates (not measured)

| Stage | Concurrent players | Limit |
|---|---|---|
| Today | about 1,000 connected, room quality depends on the host | nginx connections, relay ports, reliable channel |
| After A to E | about 5,000 to 10,000 on signaling | bandwidth of relayed players |
| After F | about 120 to 200 in server-run rooms per VM | CPU and 10 TB egress |

## Order and approvals

| Phase | Type | Approval |
|---|---|---|
| A, B | Code in a worktree, shipped by CI on merge | CI deploy already authorized |
| C, D, E | Production config on the VM | Needs an explicit yes |
| F, G | New infrastructure | Needs an explicit yes and a separate plan review |

## Status (30 November 2026)

| Phase | State |
|---|---|
| A | Done on `chetan/net-scale`: unordered no-retransmit channel by default (`?net=v1` falls back), raw packets, send drop above 64 KB queued, `net_stats` event every minute |
| B | Done: heartbeat restores a forgotten room while its host is on signaling, rooms saved to `$STATE_DIRECTORY/rooms.json` every 30 s and on stop, `createsByIp` pruned |
| C | Done in `deploy/`: 8192 connections, rate limits, `/api/metrics` 404 from outside, TLS 1.2+, HSTS and security headers, `server_tokens off` |
| D | Done: relay ports 49160 to 65535, quotas 2000/30, TURN over TLS on 5349, OCI security list applied with OpenTofu; coturn restarts only when its config changes |
| E | Partly: uptime job now creates, looks up and closes a room and checks TURN TLS, metrics and HSTS. Unattended upgrades were already on. Boot volume backups and node_exporter are still open. |
| F, G | Not started |

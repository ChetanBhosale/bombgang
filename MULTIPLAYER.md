# BombGang: Play screen and rooms plan

Goal: open the site, press Play, and be in a match with other people in a few seconds. Everything is online and open to everyone. No sign-in, no single player, no tournaments, no LAN.

## Servers (checked 30 November 2026)

| VM | Size | Use now | BombGang role |
|---|---|---|---|
| `bombgang-a1` 130.210.125.135 | Ampere ARM, 4 cores, 24 GB RAM, 43 GB free disk | Idle (only nginx) | Everything: room service, signaling, TURN relay, game files, always-on public servers |
| Micro 132.226.191.53 | x86, 1 GB RAM | Portfolio and Type Race | Not used for BombGang |

Oracle free tier includes 10 TB of outbound traffic a month, which covers TURN relay and game downloads for a long time. Ports to open on the A1 VM: 443 (site, room service, signaling) and 3478 plus a UDP range for TURN.

## Must-haves confirmed by Chetan

- Create Room has every map unlocked (no store locks).
- Scoreboard during the match and at the end of each round (BombSquad's own).
- Team matches (2 teams) and Free-for-All for every game type that supports them.

## What the player sees

Main menu: **How to Play**, **Play**, **Settings** (keyboard controls only).

Play screen:

| Button | What happens |
|---|---|
| **Join Global** | Puts you into a public match that has space. If none has space, it makes a new public match with you as host. |
| **Create Room** | Choose game type, map list, max players and public or private. You get a 6-letter code and a link to share. |
| **Join Room** | Type a code, or open a shared link like `https://<domain>/?room=K7Q2PX`. |

Removed: Single Player / Co-op, tournaments, Gather, Watch, Credits, party window, account, store, tickets.

## Create Room options

| Option | Choices | Default |
|---|---|---|
| Game type | Deathmatch, Elimination, King of the Hill, Capture the Flag, Hockey, Football, Race, Meteor Shower, and more from BombSquad | Deathmatch |
| Teams | Free-for-All or 2 teams | Free-for-All |
| Maps | One map or a rotation | All maps for that game type |
| Max players | 2 to 8 | 8 |
| Win rule | Kills to win or time limit (per game type) | BombSquad defaults |
| Visibility | Public (shows in Join Global) or private (code only) | Private |
| Bots | Fill empty slots with bots until real players join | On |

These all exist in BombSquad already (game type settings and playlists). We only build the screen that picks them and starts the session.

## How it works under the hood

1. **Room service** (our server): creates the 6-letter code, remembers who hosts it, the game type, player count and public or private. Removes a room 30 seconds after the host stops sending a heartbeat.
2. **Host browser runs the match** (BombSquad's normal party host). Others connect straight to the host's browser with WebRTC.
3. **Signaling server** (our server): lets two browsers find each other. Replaces the free public PeerJS server.
4. **TURN relay** (our server): carries game traffic when a direct connection is blocked (some mobile and office networks).
5. **Join Global** asks the room service for the fullest public room with space; if there is none, the player creates a public room with default settings.

Later: **always-on public servers** run BombSquad's headless server on our VM, so public matches never end when a host leaves. Join Global then prefers these.

## Work list

### A. Game (engine and Python)

| # | Task | Notes |
|---|---|---|
| A1 | Network bridge supports up to 8 players | Today only 1 friend can join; each joining browser needs its own address in `web_main.cc` and `index.html` |
| A2 | New Play screen with 3 buttons | Replaces `bauiv1lib/play.py` |
| A3 | Create Room screen | Game type, teams, maps, players, win rule, public or private, bots |
| A4 | Start a session from the chosen settings | Build a one-off playlist and start Free-for-All or Teams session, then open hosting |
| A5 | Room screen for the host | Shows code, Copy link button, player list, kick |
| A6 | Join Room screen | Code entry, errors: wrong code, room full, room closed |
| A7 | Join Global | Ask the room service, join or create |
| A8 | Bots fill empty slots | Use BombSquad bots (`spazbot.py`); remove one bot when a player joins |
| A9 | `?room=CODE` link opens the room directly | Skips menus |
| A10 | Host left message and return to menu | Clear message instead of a frozen screen |
| A11 | Remove single player, co-op, tournaments, Gather, Watch, Credits, party window | Hide in Python and root toolbar |
| A12 | Settings opens keyboard controls only | Already built, not yet verified |
| A13 | Every map unlocked | Drop store locks in map and playlist pickers |
| A14 | Scoreboard and team colors | BombSquad's own scoreboard; check it shows for every game type in rooms |

### B. Our servers (Oracle VM)

| # | Task | Notes |
|---|---|---|
| B1 | Room service | Small Node service: create, join, list public, heartbeat, rate limit |
| B2 | Signaling server | `peerjs-server` |
| B3 | TURN relay | `coturn` with short-lived passwords from the room service |
| B4 | HTTPS and domain | Needed for WebRTC and room links |
| B5 | Basic monitoring | Rooms open, players online, TURN traffic |

### C. Later

| # | Task | Notes |
|---|---|---|
| C1 | Always-on public servers | Headless BombSquad server plus WebSocket bridge (`ws_proxy.py`); needs the bigger free Oracle Ampere VM |
| C2 | Show host ping when joining | Warn about laggy hosts |
| C3 | Load test | 10 rooms of 8 at the same time; measure host upload and TURN traffic |

## Order and estimates

| Step | Includes | Done when | Estimate |
|---|---|---|---|
| 1 | A1 | 3 browser tabs on one Mac play in one match | 0.5 day |
| 2 | A2, A11, A12 | New Play screen, only online options left | 0.5 day |
| 3 | A3, A4, A5 | Host picks Hockey with 4 players and the match starts | 1 day |
| 4 | B1, B2, B4 | Rooms work with our own services | 1 day |
| 5 | A6, A9, A10 | Friend joins by code and by link; errors are clear | 0.5 day |
| 6 | B3 | A Wi-Fi player and a phone hotspot player join the same room | 0.5 day |
| 7 | A7, A8 | Join Global puts you in a match; bots fill empty slots | 1 day |
| 8 | B5, C3 | Load tested and monitored | 0.5 day |
| 9 | C1 | Always-on public matches | 2 days |

Steps 1 to 3 need nothing from outside and can start right away.

## Risks

- A slow or leaving host hurts everyone in that room until always-on servers exist (step 9).
- TURN traffic is the only cost that grows with players; measured in step 8 before paying.
- Bots run on the host's browser and add load; cap bots so a room never goes over 8 characters.

## Needed from Chetan

1. Domain name for the site and room links (needed by step 4).
2. Oracle VM: settled, `bombgang-a1`.
3. Confirm: Join Global starts with player-hosted public rooms, always-on servers later.
4. Confirm: bots fill empty slots.
5. Which game types to offer at launch (all, or a short list).

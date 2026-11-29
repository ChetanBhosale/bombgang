# BombGang: BombSquad engine in the browser

Goal: a website where people play BombGang (BombSquad graphics, animations and gameplay, renamed) in the browser, with multiplayer, and we earn from it. New maps, bombs and powers come later as mods.

Permission to use BombSquad assets: confirmed by Chetan with Eric Froemling directly. Keep that message saved.

## What we found (29 November 2026)

| Source | What it is | Use for us |
|---|---|---|
| `ref/ballistica-official` (github.com/efroemling/ballistica, v1.8.10) | The official BombSquad engine. C++ engine plus all gameplay in Python (`src/assets/ba_data/python`). MIT code. Assets come from a separate download (efrocache). | The engine and game we ship. |
| `ref/ballistica-web-port` (github.com/voronoff2803/ballistica_web, branch `main`) | Aleksei's browser port. 6 commits on top of the official engine (1 April 2026). Emscripten/WebGL2 build, phone controller by QR, WebRTC P2P multiplayer. 58 files, about 3,000 lines. | The browser build recipe. Already works (live demo). |
| `ref/plugin-manager` (bombsquad-community) | In-game mod installer and an index of community mods. | Source of mods to study and reuse. |
| `ref/modded-server` (imayushsaini, aka Mr.Smoothy) | Modded dedicated server scripts (chat commands, stats, extra modes). | Later: public 24/7 servers. |
| bombsquad-community.web.app | Community hub site (Angular, repo `imayushsaini/ballistica-web`). Mods page is user uploads (846). | Reference only. |

### How the web port works
- `ballisticakit-web/`: CMake build for Emscripten. Builds CPython 3.13 for WASM, the ODE physics engine, and the whole C++ engine into `BallisticaKit.wasm`.
- `baplus_stub.cc`: replaces the closed-source `libballisticaplus` (accounts, master server) with stubs, so no secret binary is needed.
- `web_main.cc`, `app_adapter_web.cc`, `platform_web.cc`: browser main loop, input, screen, saves (IndexedDB).
- Python changes: `gamepadqr.py` (QR phone controller), `gather/invitelinktab.py` (P2P invite links), main menu and settings tweaks.
- Output: `BallisticaKit.wasm` (10 MB), `BallisticaKit.js`, and the game data (about 211 MB, split into 40 MB parts).
- Multiplayer: the host's browser runs the game; others connect with WebRTC (PeerJS for signaling, TURN for strict networks).

### Where gameplay lives (all Python, all editable)
- Characters and moves: `bascenev1lib/actor/spaz.py`, `spazfactory.py`, `spazappearance.py`
- Bombs: `actor/bomb.py`. Power-ups: `actor/powerupbox.py`. Bots: `actor/spazbot.py`
- Maps: `bascenev1lib/maps.py` (17 maps) plus `mapdata/`
- Modes: `bascenev1lib/game/*.py` (deathmatch, elimination, CTF, king of the hill, hockey, football, race, onslaught and more)

## Plan

### Phase 0: build it ourselves (2 to 4 days)
1. Install the tools: emsdk (Emscripten), cmake, ninja. None are on this Mac yet. 78 GB disk free, enough.
2. Build CPython 3.13 for WASM (the web port expects it in `ballisticakit-web/deps/cpython-3.13`).
3. Pull the game assets with the engine's own build (`make` asset targets use efrocache).
4. Build the web port and run it at `localhost`. Done when it matches the live demo.

### Phase 1: move to the latest engine (3 to 5 days)
- The web port is 371 commits behind official v1.8.10. Re-apply its 58 changed files on top of v1.8.10 so we get the latest fixes and stay updatable.
- Our repo layout: `engine/` = official Ballistica plus our web patches as clean commits, so future official updates merge in.

### Phase 2: become BombGang (3 to 5 days)
- Name, logo, loading screen, menu text, app title. Keep the MIT copyright notice in credits.
- Remove what needs Eric's servers: sign-in, store, tickets, achievements, leagues, the master server.
- Controls: Space for jump, everything else the same as BombSquad.
- Our own landing page around the game canvas (play button, how to play, invite link).

### Phase 3: load fast (1 week, the most important for money)
- First load is about 220 MB today; most players leave before it finishes.
- Cut unused files (Python stdlib, unused textures, sounds and languages), compress (Brotli), cache in IndexedDB so the second visit is instant.
- Load the menu and one map first; fetch the rest in the background.
- Host on a CDN (Cloudflare R2 or similar). Target: in a match within 15 seconds on a normal connection.

### Phase 4: multiplayer for real players (1 to 2 weeks)
- Keep the WebRTC P2P design: room code or invite link, host's browser runs the match.
- Replace the demo's borrowed services with ours: our own signaling server (on the Oracle VM) and our own TURN account. The demo's TURN key belongs to Aleksei.
- Phone as controller by QR (already in the port): one screen, friends join with their phones.
- Later: always-on public rooms using the headless server build plus `ws_proxy.py` (WebSocket bridge, already in the port).

### Phase 5: new content (ongoing)
- New bombs, power-ups, superpowers, maps and modes as Python, the same way BombSquad mods work.
- Use community mods from `plugin-manager` as starting points; check each mod author's license before shipping it.
- New maps need models built for the engine's format; the Blender maps and characters from the old BombGang can be converted later.

### Phase 6: money and launch
- Analytics from day 1: page visit, load finished, match started, match finished, returned next day.
- Rewarded ads and banner ads around the game (not during matches). Cosmetics later (skins, hats, bomb trails).
- Submit to web game portals (CrazyGames, Poki) for traffic and ad revenue share. Check their download size limits first; this is why Phase 3 matters.

## Risks
- Download size and memory on low-end laptops (Python plus the engine in WASM).
- P2P: if the host leaves or has a slow connection, the match suffers.
- TURN bandwidth costs money as players grow.
- Keeping up with official engine updates (hence clean patch commits).
- Desktop browsers only for now.

## What happens to the old BombGang (three.js) project
Paused at `~/CHETAN/VM-ORACLE/bombgang`. Its characters, props and 3 maps can be reused as extra content later.

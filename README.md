# bombgang

BombGang is the BombSquad (Ballistica) engine running in the browser, with online rooms.

| Folder | What it is |
|---|---|
| `engine/` | Ballistica fork. `engine/ballisticakit-web` builds the WASM client. |
| `server/` | Node room service: room codes, public rooms, PeerJS signaling, TURN credentials. |
| `deploy/` | nginx, systemd, coturn config and the deploy script for the Oracle VM. |
| `tools/` | Browser end-to-end checks (Playwright). |

Live: http://130.210.125.135/play/

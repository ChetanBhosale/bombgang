#!/usr/bin/env python3
"""Checks playbombsquad.com from another VM and emails when it is down.

Runs every 5 minutes. Emails after 2 failed runs in a row, again every 2 hours
while it stays down, and once when it recovers. If nothing answers and the game
VM is stopped, it starts the VM.
"""
from __future__ import annotations

import json
import os
import socket
import ssl
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

SITE = os.environ.get('SITE', 'https://playbombsquad.com')
TOPIC_ID = os.environ.get('TOPIC_ID', '')
GAME_VM_ID = os.environ.get('GAME_VM_ID', '')
STATE = Path(os.environ.get('STATE_DIR', '/var/lib/bombgang-monitor')) / 'state.json'
FAILS_BEFORE_ALERT = 2
REALERT_SECONDS = 2 * 3600
TIMEOUT = 20


def fetch(path: str, method: str = 'GET', body: dict | None = None) -> tuple[int, bytes, dict]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(SITE + path, data=data, method=method,
                                 headers={'User-Agent': 'bombgang-uptime/1', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.status, r.read() if method != 'HEAD' else b'', dict(r.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def need(ok: bool, msg: str) -> None:
    if not ok:
        raise AssertionError(msg)


def check_home() -> None:
    s, b, _ = fetch('/')
    need(s == 200 and b'BombSquad' in b, f'homepage returned {s}')


def check_game_page() -> None:
    s, b, _ = fetch('/play/')
    need(s == 200 and b'DATA_VERSION' in b, f'/play/ returned {s}')


def check_engine_files() -> None:
    for name, min_bytes in (('BallisticaKit.wasm', 1_000_000), ('BallisticaKit.js', 50_000), ('BallisticaKit.data', 10_000_000)):
        s, _, h = fetch('/play/' + name, 'HEAD')
        size = int(h.get('Content-Length', '0') or 0)
        need(s == 200 and size >= min_bytes, f'{name} returned {s} with {size} bytes')


def check_api() -> None:
    s, b, _ = fetch('/api/health')
    need(s == 200 and json.loads(b).get('ok') is True, f'/api/health returned {s}')
    s, b, _ = fetch('/api/ice')
    need(s == 200 and b'turn:' in b, f'/api/ice returned {s}')
    s, b, _ = fetch('/peerjs/')
    need(s == 200 and b'PeerJS' in b, f'/peerjs/ returned {s}')


def check_rooms() -> None:
    s, b, _ = fetch('/api/rooms', 'POST', {'public': False, 'game': 'uptime', 'max': 2})
    need(s in (200, 201), f'room create returned {s}')
    code = json.loads(b).get('code', '')
    need(len(code) == 6, f'room create gave code {code!r}')
    s, _, _ = fetch(f'/api/rooms/{code}')
    need(s == 200, f'room lookup returned {s}')
    fetch(f'/api/rooms/{code}', 'DELETE')


def check_tls() -> None:
    host = SITE.split('://', 1)[1].split('/', 1)[0]
    for port in (443, 5349):
        ctx = ssl.create_default_context()
        with socket.create_connection((host, port), timeout=TIMEOUT) as sock:
            with ctx.wrap_socket(sock, server_hostname=host) as tls:
                cert = tls.getpeercert()
        days = (ssl.cert_time_to_seconds(cert['notAfter']) - time.time()) / 86400
        need(days > 14, f'certificate on port {port} expires in {days:.0f} days')


CHECKS = [
    ('Homepage', check_home),
    ('Game page', check_game_page),
    ('Game engine files', check_engine_files),
    ('Room server and signaling', check_api),
    ('Create and find a room', check_rooms),
    ('HTTPS and TURN certificates', check_tls),
]


def run_checks() -> list[str]:
    failures = []
    for name, fn in CHECKS:
        for attempt in (1, 2):
            try:
                fn()
                break
            except Exception as e:  # noqa: BLE001
                if attempt == 2:
                    failures.append(f'{name}: {e}')
                else:
                    time.sleep(5)
    return failures


def oci_signer():
    import oci

    return oci.auth.signers.InstancePrincipalsSecurityTokenSigner()


def send_email(title: str, body: str) -> None:
    if not TOPIC_ID:
        print('no TOPIC_ID, not sending:', title)
        return
    import oci

    client = oci.ons.NotificationDataPlaneClient(config={}, signer=oci_signer())
    client.publish_message(TOPIC_ID, oci.ons.models.MessageDetails(title=title, body=body))
    print('emailed:', title)


def start_game_vm_if_stopped() -> str:
    if not GAME_VM_ID:
        return ''
    import oci

    compute = oci.core.ComputeClient(config={}, signer=oci_signer())
    state = compute.get_instance(GAME_VM_ID).data.lifecycle_state
    if state == 'STOPPED':
        compute.instance_action(GAME_VM_ID, 'START')
        return 'The game VM was STOPPED. The monitor sent a START.'
    return f'The game VM is {state}.'


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {}


def main() -> int:
    state = load_state()
    now = time.time()
    stamp = datetime.now(timezone.utc).strftime('%d %b %Y %H:%M UTC')
    failures = run_checks()

    if not failures:
        if state.get('alerted'):
            down_min = round((now - state.get('down_since', now)) / 60)
            send_email('BombGang is back up',
                       f'All checks pass again at {stamp}.\nIt was down for about {down_min} minutes.\n\n{SITE}')
        STATE.write_text(json.dumps({}))
        print(stamp, 'all checks pass')
        return 0

    state['fails'] = state.get('fails', 0) + 1
    state.setdefault('down_since', now)
    print(stamp, 'failures:', failures)

    vm_note = ''
    if len(failures) == len(CHECKS):
        try:
            vm_note = start_game_vm_if_stopped()
        except Exception as e:  # noqa: BLE001
            vm_note = f'Could not read the game VM state: {e}'

    due = state['fails'] >= FAILS_BEFORE_ALERT and now - state.get('alerted_at', 0) >= REALERT_SECONDS
    if due:
        body = (f'Something is not working on {SITE} ({stamp}).\n\n'
                + '\n'.join('- ' + f for f in failures)
                + (f'\n\n{vm_note}' if vm_note else '')
                + '\n\nThe game VM restarts its own services every minute, so if this keeps failing, '
                  'log in and check:\n  ssh -i ~/.ssh/bombgang_deploy ubuntu@130.210.125.135\n'
                  '  systemctl status nginx bombgang-server coturn\n'
                  '  journalctl -t bombgang-watchdog -n 50')
        try:
            send_email('BombGang is down', body)
            state['alerted'] = True
            state['alerted_at'] = now
        except Exception as e:  # noqa: BLE001
            print('email failed:', e, file=sys.stderr)
    STATE.write_text(json.dumps(state))
    return 1


if __name__ == '__main__':
    STATE.parent.mkdir(parents=True, exist_ok=True)
    sys.exit(main())

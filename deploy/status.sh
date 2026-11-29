#!/bin/bash
# Live status of the BombGang VM: services, room metrics and recent warnings.
set -euo pipefail
VM="${VM:-ubuntu@130.210.125.135}"
KEY="${KEY:-$HOME/.ssh/oci_portfolio}"
ssh -i "$KEY" "$VM" 'bash -s' <<'REMOTE'
echo "== services"; systemctl is-active bombgang-server coturn nginx | paste -sd' ' -
echo "== metrics"; curl -s 127.0.0.1:9000/api/metrics | grep -v "^bombgang_http_requests_total"
echo "== warnings and errors (last 24h)"
sudo journalctl -u bombgang-server --since "24 hours ago" -o cat | grep -E '"level":"(warn|error)"' | tail -20
echo "== rooms (last 24h)"
sudo journalctl -u bombgang-server --since "24 hours ago" -o cat | grep -c '"event":"room_created"'
echo "== load"; uptime; free -h | head -2
REMOTE

#!/bin/bash
# Installs the uptime monitor on the portfolio VM (a different machine from the game).
# Usage: TOPIC_ID=<ons topic ocid> GAME_VM_ID=<game instance ocid> deploy/monitor/install.sh
set -euo pipefail
: "${TOPIC_ID:?set TOPIC_ID}" "${GAME_VM_ID:?set GAME_VM_ID}"
VM="${MONITOR_VM:-ubuntu@132.226.191.53}"
KEY="${MONITOR_KEY:-$HOME/.ssh/oci_portfolio}"
HERE="$(cd "$(dirname "$0")" && pwd)"
scp -q -i "$KEY" "$HERE/monitor.py" "$HERE/bombgang-monitor.service" "$HERE/bombgang-monitor.timer" "$VM:/tmp/"
ssh -i "$KEY" "$VM" "TOPIC_ID='$TOPIC_ID' GAME_VM_ID='$GAME_VM_ID' bash -s" <<'REMOTE'
set -euo pipefail
sudo mkdir -p /opt/bombgang-monitor
[ -x /opt/bombgang-monitor/venv/bin/python ] || { sudo apt-get install -y -qq python3-venv >/dev/null; sudo python3 -m venv /opt/bombgang-monitor/venv; }
sudo /opt/bombgang-monitor/venv/bin/pip install -q --upgrade oci
sudo install -m 755 /tmp/monitor.py /opt/bombgang-monitor/monitor.py
printf 'TOPIC_ID=%s\nGAME_VM_ID=%s\n' "$TOPIC_ID" "$GAME_VM_ID" | sudo tee /etc/bombgang-monitor.env >/dev/null
sudo cp /tmp/bombgang-monitor.service /tmp/bombgang-monitor.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now bombgang-monitor.timer
sudo systemctl start bombgang-monitor.service || true
journalctl -u bombgang-monitor -n 5 --no-pager -o cat
REMOTE

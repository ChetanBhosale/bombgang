#!/bin/bash
# Restarts any BombGang service that is down or not answering. Runs every minute.
set -u
log() { logger -t bombgang-watchdog "$*"; }

for svc in nginx bombgang-server coturn; do
  if ! systemctl is-active --quiet "$svc"; then
    log "$svc is not running, restarting"
    systemctl restart "$svc" || log "$svc restart failed: $(systemctl status "$svc" --no-pager -n 5 2>&1 | tail -5)"
  fi
done

# Running but not answering counts as down after two tries.
answers() { for _ in 1 2; do eval "$1" >/dev/null 2>&1 && return 0; sleep 3; done; return 1; }

if ! answers "curl -fsS -m 5 http://127.0.0.1:9000/api/health"; then
  log "room server not answering, restarting"; systemctl restart bombgang-server
fi
if ! answers "curl -sS -m 5 -o /dev/null http://127.0.0.1/"; then
  log "nginx not answering, restarting"
  nginx -t 2>&1 | logger -t bombgang-watchdog
  systemctl restart nginx
fi
if ! answers "timeout 5 bash -c '</dev/tcp/127.0.0.1/3478'"; then
  log "coturn not answering, restarting"; systemctl restart coturn
fi

#!/bin/bash
# Deploys BombGang (game files, room server, landing site, nginx routes) to the A1 VM.
# First run also sets up coturn, the firewall and the TURN secret.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$HERE/.."
VM="${VM:-ubuntu@130.210.125.135}"
KEY="${KEY:-$HOME/.ssh/oci_portfolio}"
SSH=(ssh -i "$KEY" "$VM")
RSYNC_BIN="${RSYNC_BIN:-$(command -v /opt/homebrew/bin/rsync || command -v rsync)}"
RSYNC=("$RSYNC_BIN" -az --delete -e "ssh -i $KEY")

"${RSYNC[@]}" --exclude node_modules --exclude test "$ROOT/server/" "$VM:/opt/bombgang/server/"
"${RSYNC[@]}" "$HERE/" "$VM:/tmp/bombgang-deploy/"

# Only the game files go to the public web folder.
B="$ROOT/engine/ballisticakit-web/build"
GAME_FILES=(index.html BallisticaKit.js BallisticaKit.wasm BallisticaKit.data peerjs.min.js)
for f in "${GAME_FILES[@]}"; do [ -f "$B/$f" ] || { echo "missing $B/$f"; exit 1; }; done
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
for f in "${GAME_FILES[@]}"; do ln "$B/$f" "$STAGE/$f" 2>/dev/null || cp "$B/$f" "$STAGE/$f"; done
cp "$B"/spinner*_preview.png "$STAGE/"
for f in BallisticaKit.data BallisticaKit.wasm BallisticaKit.js; do gzip -9 -k -c "$STAGE/$f" > "$STAGE/$f.gz"; done
chmod 755 "$STAGE"
chmod 644 "$STAGE"/*
"${RSYNC[@]}" "$STAGE/" "$VM:/var/www/bombgang/"

# Landing page and blog for playbombsquad.com.
SITE_OUT="$STAGE-site"
OUT="$SITE_OUT" node "$ROOT/site/build.mjs"
chmod -R a+rX "$SITE_OUT"
"${SSH[@]}" 'sudo mkdir -p /var/www/playbombsquad /var/www/letsencrypt && sudo chown ubuntu:ubuntu /var/www/playbombsquad'
"${RSYNC[@]}" "$SITE_OUT/" "$VM:/var/www/playbombsquad/"
rm -rf "$SITE_OUT"

"${SSH[@]}" 'bash -s' <<'REMOTE'
set -euo pipefail
D=/tmp/bombgang-deploy
cd /opt/bombgang/server && npm ci --omit=dev --silent >/dev/null 2>&1 || npm install --omit=dev --silent >/dev/null

sudo mkdir -p /etc/bombgang
if [ ! -f /etc/bombgang/turn.secret ]; then
  openssl rand -hex 32 | sudo tee /etc/bombgang/turn.secret >/dev/null
  sudo chmod 600 /etc/bombgang/turn.secret
fi
SECRET=$(sudo cat /etc/bombgang/turn.secret)
PUB=$(curl -s -m 5 https://checkip.amazonaws.com || true)
PRIV=$(hostname -I | awk '{print $1}')
[ -n "$PUB" ] || { echo "no public ip"; exit 1; }
printf 'PORT=9000\nHOST=127.0.0.1\nTURN_SECRET=%s\nTURN_URLS=turn:%s:3478?transport=udp,turn:%s:3478?transport=tcp\n' "$SECRET" "$PUB" "$PUB" | sudo tee /etc/bombgang/server.env >/dev/null
sudo chown root:bombgang /etc/bombgang/server.env && sudo chmod 640 /etc/bombgang/server.env
sed -e "s/__SECRET__/$SECRET/" -e "s/__PUBLIC_IP__/$PUB/" -e "s/__PRIVATE_IP__/$PRIV/" $D/turnserver.conf.template | sudo tee /etc/turnserver.conf >/dev/null
sudo chmod 640 /etc/turnserver.conf && sudo chown root:turnserver /etc/turnserver.conf
sudo sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn 2>/dev/null || true

for rule in "-p udp --dport 3478" "-p tcp --dport 3478" "-p udp --dport 49160:49260"; do
  sudo iptables -C INPUT $rule -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 5 $rule -j ACCEPT
done
sudo sh -c 'iptables-save > /etc/iptables/rules.v4' 2>/dev/null || true

sudo cp $D/bombgang-server.service /etc/systemd/system/
sudo cp $D/nginx-bombgang.conf /etc/nginx/snippets/bombgang.conf
SITE=/etc/nginx/sites-enabled/portfolio
grep -q 'snippets/bombgang.conf' $SITE || sudo sed -i '0,/server_name _;/s//server_name _;\n    include snippets\/bombgang.conf;/' $SITE
# playbombsquad.com: HTTPS once the certificate exists. The certificate is
# requested as soon as the domain points at this VM.
DOMAIN=playbombsquad.com
sudo cp $D/nginx-playbombsquad-site.inc /etc/nginx/snippets/playbombsquad-site.conf
LIVE=/etc/letsencrypt/live/$DOMAIN
if ! sudo test -f $LIVE/fullchain.pem; then
  sudo cp $D/nginx-playbombsquad-http.conf /etc/nginx/sites-available/playbombsquad
  sudo ln -sf /etc/nginx/sites-available/playbombsquad /etc/nginx/sites-enabled/playbombsquad
  sudo nginx -t && sudo systemctl reload nginx
  command -v certbot >/dev/null || sudo apt-get install -y -qq certbot >/dev/null
  if [ "$(dig +short $DOMAIN A | tail -1)" = "$PUB" ] && [ "$(dig +short www.$DOMAIN A | tail -1)" = "$PUB" ]; then
    sudo certbot certonly --webroot -w /var/www/letsencrypt -d $DOMAIN -d www.$DOMAIN \
      --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring \
      --deploy-hook "systemctl reload nginx" || echo "certificate request failed"
  else
    echo "$DOMAIN does not point at $PUB yet; serving HTTP only"
  fi
fi
if sudo test -f $LIVE/fullchain.pem; then
  sudo cp $D/nginx-playbombsquad-https.conf /etc/nginx/sites-available/playbombsquad
  sudo ln -sf /etc/nginx/sites-available/playbombsquad /etc/nginx/sites-enabled/playbombsquad
fi

sudo nginx -t
sudo systemctl daemon-reload
sudo systemctl enable --now bombgang-server coturn >/dev/null 2>&1
sudo systemctl restart bombgang-server coturn
sudo systemctl reload nginx
sleep 1
systemctl is-active bombgang-server coturn nginx
curl -s 127.0.0.1:9000/api/health; echo
REMOTE

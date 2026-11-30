#!/bin/sh
# Let's Encrypt deploy hook: give coturn its own copy of the certificate and reload it.
set -e
LIVE=/etc/letsencrypt/live/playbombsquad.com
install -d -m 750 -o root -g turnserver /etc/coturn/certs
install -m 640 -o root -g turnserver "$LIVE/fullchain.pem" /etc/coturn/certs/fullchain.pem
install -m 640 -o root -g turnserver "$LIVE/privkey.pem" /etc/coturn/certs/privkey.pem
systemctl restart coturn || true

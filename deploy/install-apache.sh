#!/usr/bin/env bash
# One-time root setup for serving pipein at https://pipein.mrjon.es.
# Run from the repo root:  sudo deploy/install-apache.sh
# Needs the DNS A record for pipein.mrjon.es to point at this box first.
set -euo pipefail

DOMAIN=pipein.mrjon.es
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "run with sudo" >&2
  exit 1
fi

if [ -z "$(dig +short "$DOMAIN" A)" ]; then
  echo "$DOMAIN has no A record yet; add it at Gandi and retry" >&2
  exit 1
fi

a2enmod -q proxy proxy_http headers rewrite
cp "$HERE/apache-pipein.conf" /etc/apache2/sites-available/pipein.conf
a2ensite -q pipein
apachectl configtest
systemctl reload apache2

# Same account and flags as the existing certs on this box.
certbot --apache -d "$DOMAIN" --non-interactive --redirect

echo "done: https://$DOMAIN"

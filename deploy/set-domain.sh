#!/usr/bin/env bash
# Put the Work Hub on your own web address (e.g. staff.drnishitaranka.com). The old address keeps working too.
# Usage:  bash /docker/clinic-work-hub/src/deploy/set-domain.sh staff.drnishitaranka.com
# Before this: add the DNS record at GoDaddy (see the steps in chat). Does NOT touch n8n or Traefik.
set -euo pipefail
NEW="${1:-}"
[[ "$NEW" =~ ^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$ ]] || { echo "Type the address like:  bash set-domain.sh staff.drnishitaranka.com"; exit 1; }
cd /docker/clinic-work-hub
SERVER_IP=$(curl -s -4 ifconfig.me || true)
FOUND=$(getent ahostsv4 "$NEW" | awk 'NR==1{print $1}' || true)
if [ -z "$FOUND" ]; then echo "The address $NEW is not pointing anywhere yet. Add the GoDaddy record, wait 10-30 minutes, then run this again."; exit 1; fi
if [ -n "$SERVER_IP" ] && [ "$FOUND" != "$SERVER_IP" ]; then echo "$NEW points to $FOUND, but this server is $SERVER_IP. Fix the A record at GoDaddy, wait, then run this again."; exit 1; fi
cp -a data "data-backup-$(date +%Y%m%d-%H%M)"
OLD=$(grep -E '^DOMAIN=' src/deploy/.env | cut -d= -f2)
[ "$OLD" = "$NEW" ] && OLD=$(grep -E '^OLD_DOMAIN=' src/deploy/.env | cut -d= -f2 || true)
printf 'DOMAIN=%s\nOLD_DOMAIN=%s\n' "$NEW" "${OLD:-old.invalid}" > src/deploy/.env
sed -i '/^WEBAUTHN_RP_ID=/d;/^WEBAUTHN_ORIGIN=/d;/^FRONTEND_URL=/d' data/.env
printf 'WEBAUTHN_RP_ID=%s\nWEBAUTHN_ORIGIN=https://%s\n' "$NEW" "$NEW" >> data/.env
(cd src/deploy && docker compose up -d --build)
echo; echo "Done. Open https://$NEW in 1-2 minutes (the secure lock is made automatically)."
echo "Old address $OLD still works. Fingerprint/passkey logins must be added again on the new address."

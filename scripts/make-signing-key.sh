#!/bin/sh
# Makes the key that signs the real vMon app and prints what GitHub needs.
# Needs only openssl. Run it once and keep vmon-signing.p12 with its password:
# without them the installed app can never be updated again.
set -eu
umask 077
out="${1:-vmon-signing.p12}"
[ ! -e "$out" ] || { echo "$out already exists, nothing was changed." >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
VMON_PASS="${VMON_PASS:-$(openssl rand -hex 24)}"
export VMON_PASS

openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -sha256 \
  -days 10950 -subj "/O=SCYDE/CN=vMon" -keyout "$tmp/key.pem" -out "$tmp/cert.pem" 2>/dev/null
openssl pkcs12 -export -name vmon -inkey "$tmp/key.pem" -in "$tmp/cert.pem" \
  -out "$out" -passout env:VMON_PASS

echo
echo "VMON_KEYSTORE_PASSWORD"
echo "$VMON_PASS"
echo
echo "VMON_KEYSTORE_BASE64"
base64 < "$out" | tr -d '\n'
echo

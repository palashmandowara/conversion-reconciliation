#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export STAGING_TLS_DIR="$(mktemp -d)"
export STAGING_PASSWORD="$(openssl rand -hex 24)"
compose=(docker compose -p reconciliation-stage -f staging/compose.yml)
cleanup() {
  "${compose[@]}" down --volumes --remove-orphans
  rm -rf "$STAGING_TLS_DIR"
}
trap cleanup EXIT
openssl req -x509 -nodes -newkey rsa:2048 -days 1 -subj /CN=localhost \
  -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
  -keyout "$STAGING_TLS_DIR/key.pem" -out "$STAGING_TLS_DIR/cert.pem" 2>/dev/null
# Only nginx needs the password hash; the plaintext lives in the verifier environment.
printf 'reviewer:%s\n' "$(printf '%s' "$STAGING_PASSWORD" | openssl passwd -apr1 -stdin)" > "$STAGING_TLS_DIR/users"
chmod 755 "$STAGING_TLS_DIR"
chmod 644 "$STAGING_TLS_DIR/users" "$STAGING_TLS_DIR/cert.pem"
docker compose -p reconciliation-stage -f staging/compose.yml build sender
docker compose -p reconciliation-stage -f staging/compose.yml up -d --no-build --wait --wait-timeout 35
python staging/verify.py || { "${compose[@]}" logs --tail=60; exit 1; }

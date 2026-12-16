#!/bin/sh
set -eu
umask 077
cd /data
if [ -n "${BRANDPRISM_VISION_URL:-}" ]; then
  case "$BRANDPRISM_VISION_URL" in
    https://?*) ;;
    *) echo "The shared vision gateway requires HTTPS." >&2; exit 1 ;;
  esac
  if [ ! -s "${PHOTOPRISM_VISION_YAML:-}" ] || [ ! -r "$PHOTOPRISM_VISION_YAML" ] ||
     [ ! -s "${OLLAMA_API_KEY_FILE:-}" ] || [ ! -r "$OLLAMA_API_KEY_FILE" ] ||
     [ -n "${OLLAMA_API_KEY:-}" ] || ! grep -q '[^[:space:]]' "$OLLAMA_API_KEY_FILE" ||
     { [ -n "${SSL_CERT_FILE:-}" ] && ! grep -q '^-----BEGIN CERTIFICATE-----' "$SSL_CERT_FILE"; }; then
    echo "Check the shared vision configuration, CA and token files." >&2
    exit 1
  fi
fi
if [ "${PHOTOPRISM_PUBLIC:-}" != false ] || [ "${PHOTOPRISM_AUTH_MODE:-}" != password ] || [ "${PHOTOPRISM_ADMIN_PASSWORD_FILE:-}" != /data/admin-password ]; then
  echo "The local launcher requires password authentication and its private credential file." >&2
  exit 1
fi
for path in admin-password storage storage/config originals import; do
  if [ -L "$path" ]; then
    echo "Refusing linked path /data/$path." >&2
    exit 1
  fi
done
for file in storage/config/options.yml storage/config/options.yaml storage/config/defaults.yml storage/config/defaults.yaml; do
  # The server may persist this single generated identifier during normal use.
  if [ "$file" = storage/config/options.yml ] && [ ! -L "$file" ] && [ -f "$file" ] &&
     [ "$(stat -c '%u:%h:%s' "$file")" = "10001:1:47" ] &&
     LC_ALL=C grep -Exq 'NodeUUID: [0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}' "$file"; then
    continue
  fi
  if [ -e "$file" ] || [ -L "$file" ]; then
    echo "Review /data/$file. This private local launcher does not accept configuration overrides." >&2
    exit 1
  fi
done
if [ ! -e admin-password ]; then
  if [ -e storage ] || [ -e originals ] || [ -e import ]; then
    echo "Missing initial credentials for an existing library. Restore the original volume." >&2
    exit 1
  fi
  # Keep bootstrap credentials in the private volume, outside the image, logs and Compose config.
  secret=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
  test "${#secret}" = 48
  (set -C && printf '%s\n' "$secret" > admin-password)
  unset secret
fi
if [ ! -f admin-password ] || [ "$(stat -c '%a:%u:%h:%s' admin-password)" != "600:$(id -u):1:49" ] || ! grep -Eq '^[0-9a-f]{48}$' admin-password; then
  echo "Restore the private mode-0600 admin-password file for this volume." >&2
  exit 1
fi
mkdir -p originals import storage
# Linux containers see the gateway as the peer for the loopback-only published port.
# Pin that one address for local ZIP downloads. It is not an HTTP reverse proxy.
unset BRANDPRISM_LOOPBACK_GATEWAY
if [ -r /proc/net/route ]; then
  gateway=$(awk '$2=="00000000" && length($3)==8 && $3~/^[a-fA-F0-9]+$/ {
    print "0x" substr($3,7,2), "0x" substr($3,5,2), "0x" substr($3,3,2), "0x" substr($3,1,2)
    exit
  }' /proc/net/route)
  if [ -n "$gateway" ]; then
    # The four space-separated octets were validated above.
    BRANDPRISM_LOOPBACK_GATEWAY=$(printf '%d.%d.%d.%d' $gateway)
    export BRANDPRISM_LOOPBACK_GATEWAY
  fi
fi
exec /opt/brandprism/bin/photoprism start

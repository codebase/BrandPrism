#!/bin/sh
set -eu
umask 077
cd /data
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
exec /opt/brandprism/bin/photoprism start

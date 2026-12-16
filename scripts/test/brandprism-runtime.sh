#!/bin/sh
# Check a locally built BrandPrism image with an empty, disposable library and no external network.
set -eu

image=${1:?Specify a local image tag}
profile=${2:-lean}
case "$profile" in
  lean|full) ;;
  *) echo "Expected lean or full" >&2; exit 2 ;;
esac

image=$(docker image inspect "$image" --format '{{.Id}}')
docker image inspect "$image" --format '{{.Architecture}} {{.Size}} bytes'
# Inspect the image before the test's tmpfs hides anything baked into /data.
docker run --pull=never --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --user 10001:10001 -e HOME=/tmp --entrypoint /bin/sh "$image" -ec '
    test -d /data && test ! -L /data || exit 1
    test "$(stat -c %u:%g:%a /data)" = 10001:10001:700
    entries=$(ls -A /data)
    test -z "$entries" || { echo "Expected an empty /data in the image. Rebuild before creating a library." >&2; exit 1; }
  '
container=$(docker run --pull=never --detach --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --memory 4g --cpus 2 \
  --tmpfs /data:rw,uid=10001,gid=10001,mode=0700 --tmpfs /tmp:rw,mode=1777 \
  -e PHOTOPRISM_SITE_URL=http://127.0.0.1:2342/ -e PHOTOPRISM_HTTP_HOST=0.0.0.0 -e PHOTOPRISM_HTTP_PORT=2342 \
  -e PHOTOPRISM_AUTH_MODE=password -e PHOTOPRISM_PUBLIC=false -e PHOTOPRISM_ADMIN_USER=admin \
  -e PHOTOPRISM_ADMIN_PASSWORD_FILE=/data/admin-password -e PHOTOPRISM_SESSION_COOKIE=true \
  -e PHOTOPRISM_PREVIEW_ACCESS=session -e PHOTOPRISM_TRUSTED_PROXY=127.0.0.1/32 \
  -e PHOTOPRISM_DISABLE_TLS=true -e PHOTOPRISM_DISABLE_WEBDAV=true -e PHOTOPRISM_PROD=true \
  -e PHOTOPRISM_DISABLE_FACES=true -e PHOTOPRISM_DISABLE_CLASSIFICATION=true -e PHOTOPRISM_DISABLE_TENSORFLOW=true \
  -e PHOTOPRISM_DATABASE_DRIVER=sqlite -e PHOTOPRISM_ASSETS_PATH=/opt/brandprism/assets \
  -e PHOTOPRISM_STORAGE_PATH=/data/storage -e PHOTOPRISM_CONFIG_PATH=/data/storage/config \
  -e PHOTOPRISM_ORIGINALS_PATH=/data/originals -e PHOTOPRISM_IMPORT_PATH=/data/import "$image")
trap 'docker stop --time 15 "$container" >/dev/null 2>&1 || true' EXIT
trap 'exit 1' HUP INT TERM

docker exec -i "$container" /bin/sh -se -- "$profile" <<'CHECK'
test "$(id -u)" = 10001
test -r LICENSE
test -r NOTICE
test -r frontend/NOTICE
# Also force public mode so a failed guard cannot start a second app against this library.
error=$(PHOTOPRISM_PUBLIC=true BRANDPRISM_VISION_URL=http://example.invalid sh ./start.sh 2>&1 || true)
echo "$error" | grep -q 'requires HTTPS'
error=$(PHOTOPRISM_PUBLIC=true BRANDPRISM_VISION_URL=https://example.invalid sh ./start.sh 2>&1 || true)
echo "$error" | grep -q 'token files'
ffmpeg -version >/dev/null
exiftool -ver >/dev/null
libs=$(ldd /opt/brandprism/bin/photoprism)
if echo "$libs" | grep -q "not found"; then exit 1; fi
if [ "$1" = lean ]; then
  if echo "$libs" | grep -q libtensorflow; then exit 1; fi
else
  echo "$libs" | grep -q libtensorflow
fi
url=http://127.0.0.1:2342
tries=0
until curl -fs --max-time 3 "$url/api/v1/status" | grep -q operational; do
  tries=$((tries+1))
  if [ "$tries" -ge 60 ]; then echo "Timed out waiting for status" >&2; exit 1; fi
  sleep 1
done
curl -fsS --max-time 4 "$url/library/browse" | grep -q '<script type="module" src="/static/build/'
for route in photos assets; do
  curl -s --max-time 4 -o /dev/null -w '%{http_code}' "$url/api/v1/$route?count=1" | grep -Eq '^40[13]$'
done
echo "Application, private API, media tools and runtime dependencies passed"
CHECK
sleep 15
docker stats --no-stream --format '{{.MemUsage}} memory | {{.CPUPerc}} CPU | {{.PIDs}} tasks' "$container"
docker exec "$container" grep '^VmRSS:' /proc/1/status

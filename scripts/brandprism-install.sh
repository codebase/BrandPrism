#!/bin/sh
# Release template. The public build pins the Compose file and image artifacts.
# Parse the entire installer before starting and keep Docker off the script pipe.
(
  set -eu
  umask 077
  expected='__COMPOSE_SHA256__'
  mode='__REGISTRY_MODE__'
  release_url='https://github.com/codebase/BrandPrism/releases/download/__RELEASE_TAG__'
  fail() { printf '%s\n' "$1" >&2; exit 1; }
  verify() {
    if command -v sha256sum >/dev/null; then
      sum=$(sha256sum < "$1")
    else
      sum=$(shasum -a 256 < "$1")
    fi
    [ "${sum%% *}" = "$2" ] || fail 'Checksum mismatch. Review the file and the current release. No containers were started.'
  }

  [ "${#expected}" = 64 ] || fail 'Use the released installer at https://brandprism.app/install.sh.'
  case "$mode" in registry|archives) ;; *) fail 'Unknown image source.' ;; esac
  docker compose version >/dev/null || fail 'Install Docker with Compose v2 or newer first.'
  case "${DOCKER_HOST:-}" in ''|unix://*) ;; *) fail 'Select a local Docker engine.' ;; esac
  endpoint=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
  case "$endpoint" in unix://*) ;; *) fail 'Select a local Docker context.' ;; esac
  [ "$(docker info --format '{{.OSType}}')" = linux ] || fail 'Start Docker with Linux containers.'
  unset COMPOSE_ENV_FILES COMPOSE_REMOVE_ORPHANS

  case "$HOME" in /*) ;; *) fail 'An absolute home directory is required.' ;; esac
  dir="$HOME/BrandPrism"
  [ -d "$dir" ] || mkdir "$dir"
  [ -n "$(find "$dir" -prune -type d -user "$(id -u)" ! -perm -002 ! -perm -020 -print)" ] ||
    fail 'Use a private, owned BrandPrism directory without links.'
  cd "$dir"
  # A saved manifest means the library must already exist on this engine.
  # Recheck after any downloads, before Compose can create a replacement.
  check_library() {
    [ ! -e maintenance.lock ] && [ ! -L maintenance.lock ] || fail 'Maintenance in progress. Finish it in the guided installer first.'
    [ ! -e .env ] && [ ! -L .env ] || fail 'Review the existing .env before installing.'
    containers=$(docker ps -aq --no-trunc --filter label=com.docker.compose.project=brandprism-local)
    matching=$(docker ps -aq --no-trunc --filter "label=com.docker.compose.project.config_files=$dir/compose.yaml" --filter label=com.docker.compose.service=app)
    [ "$matching" = "$containers" ] || fail 'Another Compose file owns the brandprism-local containers. Locate the original installation.'
    volume=$(docker volume ls -q --filter 'name=^brandprism-local_library$')
    if [ "$fresh" = yes ]; then
      [ -z "$containers$volume" ] || fail 'A brandprism-local installation already exists in Docker. Locate its original Compose file.'
      return
    fi
    [ -n "$(find compose.yaml -prune -type f -links 1 -user "$(id -u)" ! -perm -002 ! -perm -020 -print)" ] ||
      fail 'Refusing a linked or untrusted compose.yaml.'
    verify compose.yaml "$expected"
    [ "$volume" = brandprism-local_library ] ||
      fail 'Missing data volume. Keep compose.yaml and switch back to the original Docker context or restore a verified backup.'
    labels=$(docker volume inspect --format '{{.Driver}} {{len .Options}} {{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.volume"}}' "$volume")
    [ "$labels" = 'local 0 brandprism-local library' ] ||
      fail 'Unexpected data volume. Check the original Docker context and volume ownership before starting.'
    if [ -n "$containers" ]; then
      case "$containers" in *[!a-f0-9]*) fail 'Expected one BrandPrism app container.' ;; esac
      [ "${#containers}" = 64 ] || fail 'Expected one BrandPrism app container.'
      mount=$(docker inspect --format '{{len .Mounts}} {{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}} {{.RW}}{{end}}' "$containers")
      [ "$mount" = "1 volume $volume /data true" ] || fail 'The app mounts different data. Locate its original library before starting.'
    fi
    users=$(docker ps -aq --no-trunc --filter "volume=$volume")
    [ -z "$users" ] || [ "$users" = "$containers" ] ||
      fail 'Another container is attached to the library. Review it before starting BrandPrism.'
  }

  fresh=no
  if [ ! -e compose.yaml ] && [ ! -L compose.yaml ]; then
    [ -z "$(find . ! -name . -prune -print)" ] || fail 'The BrandPrism directory already contains other files.'
    fresh=yes
  fi
  check_library
  stage=''
  archive=''
  trap 'if [ -n "$stage" ]; then rm -f "$stage"; fi; if [ -n "$archive" ]; then rm -f "$archive"; fi' EXIT
  if [ "$fresh" = yes ]; then
    stage=$(mktemp ./compose.XXXXXXXX)
    curl -q -fsSL --proto '=https' --proto-redir '=https' --max-redirs 5 --max-time 60 \
      "$release_url/compose.yaml" -o "$stage"
    verify "$stage" "$expected"
  fi

  if [ "$mode" = archives ]; then
    image='__IMAGE_TAG__'
    case "$(docker info --format '{{.Architecture}}')" in
      amd64|x86_64) arch=amd64; checksum='__AMD64_SHA256__'; id='__AMD64_ID__' ;;
      arm64|aarch64) arch=arm64; checksum='__ARM64_SHA256__'; id='__ARM64_ID__' ;;
      *) fail 'The release supports Linux containers on AMD64 and ARM64.' ;;
    esac
    existing=$(docker image ls -q "$image")
    if [ -z "$existing" ]; then
      printf 'Downloading BrandPrism for Linux %s...\n' "$arch"
      archive=$(mktemp ./image.XXXXXXXX)
      curl -q -fSL --proto '=https' --proto-redir '=https' --retry 2 \
        "$release_url/brandprism-linux-$arch.tar.gz" -o "$archive"
      verify "$archive" "$checksum"
      docker load -i "$archive"
      rm -f "$archive"
      archive=''
    fi
    [ "$(docker image inspect --format '{{.Id}}' "$image")" = "$id" ] ||
      fail 'The local image ID does not match the release. Check the Docker image tag.'
  fi

  check_library
  if [ "$fresh" = yes ]; then
    verify "$stage" "$expected"
    ln "$stage" compose.yaml
    rm -f "$stage"
    stage=''
  fi
  docker compose -p brandprism-local -f compose.yaml up --no-build -d --wait
  cat <<'END'
Open http://127.0.0.1:2342/ and sign in as admin.
Read the initial password only in a private terminal, then change it. Keep it out of chat and logs.
docker compose -p brandprism-local -f "$HOME/BrandPrism/compose.yaml" exec -T app cat /data/admin-password
Stop the library and keep the data volume with this command.
docker compose -p brandprism-local -f "$HOME/BrandPrism/compose.yaml" down
END
) </dev/null

#!/bin/sh
# Release template. The public build pins the Compose file and image artifacts.
# Parse the entire installer before starting and keep Docker off the script pipe.
(
  set -eu
  umask 077
  expected='__COMPOSE_SHA256__'
  mode='__REGISTRY_MODE__'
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
  containers=$(docker ps -aq --filter label=com.docker.compose.project=brandprism-local)
  if [ -e compose.yaml ] || [ -L compose.yaml ]; then
    [ -n "$(find compose.yaml -prune -type f -links 1 -user "$(id -u)" ! -perm -002 ! -perm -020 -print)" ] ||
      fail 'Refusing a linked or untrusted compose.yaml.'
    [ ! -e .env ] && [ ! -L .env ] || fail 'Review the existing .env before installing.'
    verify compose.yaml "$expected"
    if [ -n "$containers" ]; then
      matching=$(docker ps -aq --filter "label=com.docker.compose.project.config_files=$dir/compose.yaml")
      [ "$matching" = "$containers" ] || fail 'Another Compose file owns the brandprism-local containers.'
    fi
  else
    [ -z "$(find . ! -name . -prune -print)" ] || fail 'The BrandPrism directory already contains other files.'
    volumes=$(docker volume ls -q --filter 'name=^brandprism-local_library$')
    [ -z "$containers$volumes" ] || fail 'A brandprism-local installation already exists in Docker. Locate its original Compose file.'
    stage=$(mktemp ./compose.XXXXXXXX)
    trap 'rm -f "$stage"' EXIT
    curl -q -fsS --proto '=https' --max-time 60 https://brandprism.app/compose.yaml -o "$stage"
    verify "$stage" "$expected"
    ln "$stage" compose.yaml
    rm -f "$stage"
    trap - EXIT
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
      trap 'rm -f "$archive"' EXIT
      curl -q -fSL --proto '=https' --proto-redir '=https' --retry 2 \
        "https://github.com/codebase/BrandPrism/releases/download/__RELEASE_TAG__/brandprism-linux-$arch.tar.gz" -o "$archive"
      verify "$archive" "$checksum"
      docker load -i "$archive"
      rm -f "$archive"
      trap - EXIT
    fi
    [ "$(docker image inspect --format '{{.Id}}' "$image")" = "$id" ] ||
      fail 'The local image ID does not match the release. Check the Docker image tag.'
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

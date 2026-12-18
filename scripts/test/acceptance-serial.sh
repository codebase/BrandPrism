#!/usr/bin/env bash

# Give each disposable TestCafe fixture copy a distinct instance serial.
set -euo pipefail

if (( $# != 1 )) || [[ -z "${1%/}" ]]; then
  echo "Usage: $0 <fixture folder>" >&2
  exit 2
fi

root=${1%/}
config=$root/config-sqlite
marker=$root/.testcafe-serial

if [[ -L "$config" || ! -d "$config" || -L "$root/backup" ]]; then
  echo "$0: $config must be a folder, and $root/backup must not be a symbolic link" >&2
  exit 1
fi

for f in "$root/serial" "$root/backup/serial" "$marker"; do
  if [[ -L "$f" ]] || { [[ -e "$f" ]] && [[ ! -f "$f" || ! -r "$f" ]]; }; then
    echo "$0: $f must be a readable regular file" >&2
    exit 1
  fi
done

# identity prints the inode and birth time of the serial file and its value; a copied or unpacked fixture has new
# files, so the identity does not depend on the path through which the fixture is reached.
identity() {
  [[ -f "$root/serial" ]] || return 0
  printf '%s %s\n' "$(stat -c %i:%W -- "$root/serial")" "$(tr -d '[:space:]' < "$root/serial")"
}

# newserial prints a random serial in the format of the binary: "z", six base-36 digits of the time and nine random ones.
newserial() {
  local digits=0123456789abcdefghijklmnopqrstuvwxyz s="" t b
  t=$(date +%s)

  while (( t > 0 )); do
    s=${digits:t%36:1}$s
    t=$((t / 36))
  done

  s=z${s:0:6}

  for b in $(od -An -N9 -tu1 /dev/urandom); do
    s+=${digits:b%36:1}
  done

  printf '%s' "$s"
}

# The serial is replaced once per copy; a serial file with several links is shared with a copy made with hard links.
# Removing the backup copy lets the binary create a new one if it rejected the new serial.
serial=$(tr -d '[:space:]' 2>/dev/null < "$root/serial" || true)

if [[ ! "$serial" =~ ^z[0-9a-z]{15}$ || "$(stat -c %h -- "$root/serial")" != 1 ||
  "$(identity)" != "$(cat -- "$marker" 2>/dev/null)" ]]; then
  serial=$(newserial)

  if [[ ! "$serial" =~ ^z[0-9a-z]{15}$ ]]; then
    echo "$0: could not create a new instance serial" >&2
    exit 1
  fi

  rm -f -- "$root/serial" "$root/backup/serial" "$marker"
  (set -C; printf '%s' "$serial" > "$root/serial"; identity > "$marker")
  echo "Created a new instance serial for $root."
fi

#!/usr/bin/env bash

# Tests acceptance-serial.sh with scratch fixtures.
set -uo pipefail

script="$(cd "$(dirname "$0")" && pwd)/acceptance-serial.sh"
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
failed=0
archive=zqnqt973pwbcfm7b

# fixture sets up the primary and backup serial that came with the archive.
fixture() {
  local dir=$tmp/$1
  mkdir -p "$dir/config-sqlite" "$dir/backup"
  printf '%s' "$archive" > "$dir/serial"
  printf '%s' "$archive" > "$dir/backup/serial"
  echo "$dir"
}

# check reports a failed condition with its name.
check() {
  local name=$1
  shift

  if "$@"; then
    echo "ok   $name"
  else
    echo "FAIL $name"
    failed=1
  fi
}

# expect runs the script and checks its exit status and output.
expect() {
  local name=$1 want=$2 pattern=$3 out status
  shift 3
  out=$(bash "$script" "$@" 2>&1)
  status=$?

  if [[ "$status" != "$want" ]] || ! grep -q -- "$pattern" <<< "$out"; then
    echo "FAIL $name: exit $status, want $want and \"$pattern\": $out"
    failed=1
  else
    echo "ok   $name"
  fi
}

# quiet runs the script and checks that it succeeds without output.
quiet() {
  local name=$1 out
  shift
  out=$(bash "$script" "$@" 2>&1)
  check "$name" test $? -eq 0 -a -z "$out"
}

# serial prints the serial of a fixture.
serial() {
  cat "$1/serial"
}

# valid reports whether a serial is accepted by the binary: "z", a base-36 time since 2017 that is not in the
# future, and nine more base-36 digits.
# shellcheck disable=SC2317,SC2329
valid() {
  local s=$1 t
  [[ "$s" =~ ^z[0-9a-z]{15}$ ]] || return 1
  t=$((36#${s:1:6}))
  (( t >= 1483228800 && t <= $(date +%s) ))
}

fx=$(fixture fx)
expect "Usage" 2 "Usage"
expect "UsageArgs" 2 "Usage" "$fx" extra
check "UsageUnchanged" test "$(serial "$fx")" == "$archive"

# Replacing an archive serial must leave legacy configuration untouched.
echo "unchanged" > "$fx/config-sqlite/hub.yml"
ln -s missing "$fx/config-sqlite/hub.yaml"
expect "First" 0 "new instance serial" "$fx"
check "LegacyConfigUnchanged" grep -qx unchanged "$fx/config-sqlite/hub.yml"
check "LegacyLinkUnchanged" test -L "$fx/config-sqlite/hub.yaml"
first=$(serial "$fx")
check "FirstNewSerial" test "$first" != "$archive"
check "FirstValid" valid "$first"
check "FirstBackupSerialRemoved" test ! -e "$fx/backup/serial"
check "FirstMarker" test "$(cat "$fx/.testcafe-serial")" == "$(stat -c %i:%W "$fx/serial") $first"

printf '%s' "$first" > "$fx/backup/serial"
quiet "Second" "$fx"
check "SecondSerial" test "$(serial "$fx")" == "$first"
check "SecondBackupSerial" test "$(cat "$fx/backup/serial")" == "$first"

# A copied fixture folder gets its own serial, although the marker was copied with it.
cp -a "$fx" "$tmp/copy"
expect "Copy" 0 "new instance serial" "$tmp/copy"
check "CopySerial" test "$(serial "$tmp/copy")" != "$first" -a "$(serial "$tmp/copy")" != "$archive"
check "CopyValid" valid "$(serial "$tmp/copy")"
check "CopyOriginalKept" test "$(serial "$fx")" == "$first"
quiet "CopyOriginal" "$fx"
check "CopyOriginalSerial" test "$(serial "$fx")" == "$first"
cp -al "$fx" "$tmp/linkcopy"
expect "HardLinkCopy" 0 "new instance serial" "$tmp/linkcopy"
check "HardLinkCopySerial" test "$(serial "$tmp/linkcopy")" != "$first" -a "$(serial "$fx")" == "$first"
quiet "HardLinkCopyOriginal" "$fx"

# A moved fixture, or one reached through another path, keeps its serial.
mv "$tmp/copy" "$tmp/moved"
moved=$(serial "$tmp/moved")
quiet "Moved" "$tmp/moved"
check "MovedSerial" test "$(serial "$tmp/moved")" == "$moved"
ln -s "$tmp/moved" "$tmp/linked-path"
quiet "OtherPath" "$tmp/linked-path"
check "OtherPathSerial" test "$(serial "$tmp/moved")" == "$moved"

# When the original of a copy made with hard links restarts first, it gets the new serial and the copy keeps its own.
cp -al "$tmp/moved" "$tmp/linkfirst"
expect "LinkOriginalFirst" 0 "new instance serial" "$tmp/moved"
quiet "LinkCopyAfter" "$tmp/linkfirst"
check "LinkPairDistinct" test "$(serial "$tmp/moved")" != "$(serial "$tmp/linkfirst")"

# A copy made with hard links that took the place of the original is recognized by the links of its serial file.
cp -a "$fx" "$tmp/samepath"
expect "SamePathSetup" 0 "new instance serial" "$tmp/samepath"
mv "$tmp/samepath" "$tmp/samepath-orig"
cp -al "$tmp/samepath-orig" "$tmp/samepath"
samepath=$(serial "$tmp/samepath")
expect "SamePathCopy" 0 "new instance serial" "$tmp/samepath"
check "SamePathCopySerial" test "$(serial "$tmp/samepath")" != "$samepath" -a "$(serial "$tmp/samepath-orig")" == "$samepath"

# A serial that was replaced in place, removed, or is not valid is replaced.
printf '%s' "$archive" > "$fx/serial"
expect "Overwritten" 0 "new instance serial" "$fx"
check "OverwrittenSerial" test "$(serial "$fx")" != "$archive" -a "$(serial "$fx")" != "$first"
second=$(serial "$fx")
rm "$fx/serial"
expect "Missing" 0 "new instance serial" "$fx"
check "MissingValid" valid "$(serial "$fx")"
check "MissingSerial" test "$(serial "$fx")" != "$second"
printf 'invalid' > "$fx/serial"
expect "Invalid" 0 "new instance serial" "$fx"
check "InvalidValid" valid "$(serial "$fx")"
rm "$fx/serial" "$fx/.testcafe-serial"
expect "MissingNoMarker" 0 "new instance serial" "$fx"
check "MissingNoMarkerValid" valid "$(serial "$fx")"
rm "$fx/.testcafe-serial"
expect "NoMarker" 0 "new instance serial" "$fx"

# A failed serial generator must leave the archive serial intact.
mkdir "$tmp/bin"
printf '#!/usr/bin/env bash\nexit 1\n' > "$tmp/bin/od"
chmod +x "$tmp/bin/od"
odfails=$(fixture odfails)
PATH="$tmp/bin:$PATH" expect "SerialFails" 1 "could not create" "$odfails"
check "SerialFailsKept" test "$(serial "$odfails")" == "$archive"

# Refuse symbolic links in the files and directories involved in rotating a serial.
for name in serial backup/serial .testcafe-serial; do
  dir=$(fixture "link-${name//\//-}")
  printf '%s' "$archive" > "$tmp/target-${name//\//-}"
  rm -f "$dir/$name"
  ln -s "$tmp/target-${name//\//-}" "$dir/$name"
  expect "Symlink ($name)" 1 "regular file" "$dir"
  check "SymlinkTarget ($name)" test "$(cat "$tmp/target-${name//\//-}")" == "$archive" -a -L "$dir/$name"
done

for name in config-sqlite backup; do
  dir=$(fixture "folder-$name")
  mv "$dir/$name" "$tmp/real-$name"
  ln -s "$tmp/real-$name" "$dir/$name"
  expect "FolderSymlink ($name)" 1 "symbolic link" "$dir"
  check "FolderSymlinkSerial ($name)" test "$(serial "$dir")" == "$archive"
done

exit "$failed"

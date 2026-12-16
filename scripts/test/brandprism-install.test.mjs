import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

// Both clients use a fake local engine and a byte-for-byte Compose fixture.
const compose = "name: brandprism-local\nservices:\n  app:\n    image: example.invalid/brandprism\n";
const checksum = bytes => createHash("sha256").update(bytes).digest("hex");
const release = "v0.1.0-preview.4";
const volume = "brandprism-local_library";
const app = checksum("brandprism-local app");
const extra = checksum("other app");
const stopped = { EXISTING: volume, LABELS: "local 0 brandprism-local library" };
const running = { ...stopped, PROJECT: app, MATCH: app, MOUNT: "1 volume " + volume + " /data true", USERS: app };
const releaseURL = "https://github.com/codebase/BrandPrism/releases/download/" + release;
const url = releaseURL + "/brandprism-linux-";
const image = "brandprism-local:" + checksum("local");
const imageId = arch => "sha256:" + checksum(arch + " image");
const docker = `#!/bin/sh
echo "$*" >> "$HOME/docker.log"
case "$1 $2" in
  'compose version') ;;
  'context inspect') echo unix:///var/run/docker.sock ;;
  'info --format')
    case "$3" in
      '{{.OSType}}') echo "$ENGINE" ;;
      '{{.Architecture}}') echo "$ARCH" ;;
      *) exit 8 ;;
    esac ;;
  'image ls') test "$4" = "${image}" || exit 7; echo "$CACHE" ;;
  'image inspect') test "$4 $5" = "{{.Id}} ${image}" || exit 7; echo "$IMAGE_ID" ;;
  'load -i') test -s "$3" || exit 7; exit "$LOAD_STATUS" ;;
  'ps -aq')
    test "$3 $4" = '--no-trunc --filter' || exit 5
    case "$5" in
      label=com.docker.compose.project=brandprism-local) echo "$PROJECT" ;;
      label=com.docker.compose.project.config_files="$HOME/BrandPrism/compose.yaml")
        test "$6 $7" = '--filter label=com.docker.compose.service=app' || exit 5
        echo "$MATCH" ;;
      volume=${volume}) echo "$USERS" ;;
      *) exit 5 ;;
    esac ;;
  'volume ls')
    test "$3 $4 $5" = '-q --filter name=^${volume}$' || exit 6
    if [ "$CHANGE_VOLUME" = yes ] && grep -q '^image inspect' "$HOME/docker.log"; then
      echo "$AFTER"
    else
      echo "$EXISTING"
    fi ;;
  'volume inspect')
    test "$3 $5" = '--format ${volume}' || exit 6
    case "$4" in
      *'.Driver'*'.Options'*'.Labels'*'com.docker.compose.project'*'com.docker.compose.volume'*) ;;
      *) exit 6 ;;
    esac
    echo "$LABELS"
    if [ "$FAIL_INSPECT" = yes ]; then exit 3; fi ;;
  'inspect --format')
    test "$4" = '${app}' || exit 7
    case "$3" in
      *'.Mounts'*'.Type'*'.Name'*'.Destination'*'.RW'*) echo "$MOUNT" ;;
      *) exit 7 ;;
    esac ;;
  'compose -p')
    test "$*" = 'compose -p brandprism-local -f compose.yaml up --no-build -d --wait' || exit 2
    test "$PWD" -ef "$HOME/BrandPrism" || exit 3
    exit "$UP_STATUS" ;;
  *) exit 4 ;;
esac`;
const curl = `#!/bin/sh
if [ "$2" = -fSL ]; then
  test "$3 $4 $5 $6" = '--proto =https --proto-redir =https' || exit 6
  shift 8
  test "$1" = "$ARCHIVE_URL" || exit 5
  printf %s "$ARCHIVE" > "$3"
  exit
fi
test "$1 $2 $3 $4 $5 $6" = '-q -fsSL --proto =https --proto-redir =https' || exit 6
shift 6
test "$*" = "--max-redirs 5 --max-time 60 ${releaseURL}/compose.yaml -o $7" || exit 5
printf %s "$DOWNLOAD" > "$7"`;
const powershell = `
function Invoke-WebRequest {
    param([switch]$UseBasicParsing, $Uri, $OutFile, $TimeoutSec, $MaximumRedirection)
    if ($Uri -eq $env:ARCHIVE_URL -and $MaximumRedirection -gt 0) {
        [IO.File]::WriteAllText($OutFile, $env:ARCHIVE)
        return
    }
    if ($Uri -ne '${releaseURL}/compose.yaml' -or $MaximumRedirection -ne 5 -or $TimeoutSec -ne 60) { throw 'Unexpected URL' }
    [IO.File]::WriteAllText($OutFile, $env:DOWNLOAD)
}
if ($HOME -ne $env:HOME) { throw 'Missing test home' }
Invoke-Expression ([Console]::In.ReadToEnd())`;

function sandbox(t, shell) {
  const home = mkdtempSync(join(tmpdir(), "brandprism install "));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const dir = join(home, "BrandPrism");
  const file = join(dir, "compose.yaml");
  const log = join(home, "docker.log");
  writeFileSync(join(home, "docker"), docker, { mode: 0o700 });
  writeFileSync(join(home, "curl"), curl, { mode: 0o700 });
  const ext = shell === "sh" ? "sh" : "ps1";
  const script = readFileSync(new URL("../brandprism-install." + ext, import.meta.url), "utf8")
    .replace("__COMPOSE_SHA256__", checksum(compose))
    .replace("__RELEASE_TAG__", release)
    .replace("__IMAGE_TAG__", image)
    .replace("__AMD64_SHA256__", checksum("amd64"))
    .replace("__ARM64_SHA256__", checksum("arm64"))
    .replace("__AMD64_ID__", imageId("amd64"))
    .replace("__ARM64_ID__", imageId("arm64"));
  assert.doesNotMatch(script, /__RELEASE_TAG__|brandprism\.app\/compose\.yaml/);
  function run(env = {}, ok = false) {
    const result = spawnSync(shell, shell === "sh" ? [] : ["-NoProfile", "-NonInteractive", "-Command", powershell], {
      input: script.replace("__REGISTRY_MODE__", env.ARCH ? "archives" : "registry"),
      encoding: "utf8", cwd: home, timeout: 15000,
      env: { HOME: home, PATH: home + ":" + process.env.PATH, DOWNLOAD: compose, ENGINE: "linux", UP_STATUS: "0", LOAD_STATUS: "0", ...env },
    });
    assert.ifError(result.error);
    assert.equal(result.status === 0, ok, result.stdout + result.stderr);
    assert.equal(result.stdout.includes("http://127.0.0.1:2342/"), ok);
    if (ok) assert.match(result.stdout, /exec -T app cat \/data\/admin-password/);
    return result.stderr;
  }
  return { run, dir, file, calls: () => readFileSync(log, "utf8") };
}

for (const shell of ["sh", "pwsh"]) {
  const args = shell === "sh" ? ["-c", "exit 0"] : ["-NoProfile", "-Version"];
  const skip = process.platform === "win32" || spawnSync(shell, args).status !== 0;
  test(shell + " verifies the manifest, starts only the verified project and reuses it without reading credentials", { skip }, t => {
    const { run, file, calls } = sandbox(t, shell);
    run({ DOWNLOAD: "wrong bytes" });
    assert.ok(!existsSync(file));
    run({}, true);
    assert.equal(readFileSync(file, "utf8"), compose);
    run({ ...running, DOWNLOAD: "must not download" }, true);
    run({ ...stopped, DOWNLOAD: "must not download" }, true);
    run({ ...running, PROJECT: extra });
    run({ ...stopped, UP_STATUS: "1" });
    assert.equal(calls().match(/up --no-build -d --wait/g).length, 4);
    assert.doesNotMatch(calls(), /exec|down|rm |logs/);
  });

  test(shell + " refuses a missing or mismatched volume and unexpected writers on reinstall", { skip }, t => {
    const { run, dir, file, calls } = sandbox(t, shell);
    mkdirSync(dir);
    writeFileSync(file, compose);
    assert.match(run(), /Missing data volume/);
    assert.match(run({ ...running, EXISTING: "" }), /Missing data volume/);
    for (const LABELS of ["", "local 0 other library", "local 0 brandprism-local backups", "local 1 brandprism-local library", "remote 0 brandprism-local library"]) {
      assert.match(run({ ...stopped, LABELS }), /Unexpected data volume/);
    }
    run({ ...running, FAIL_INSPECT: "yes" });
    assert.match(run({ ...stopped, USERS: extra }), /Another container/);
    assert.match(run({ ...running, USERS: app + "\n" + extra }), /Another container/);
    assert.match(run({ ...running, MOUNT: "1 volume other /data true" }), /different data/);
    assert.match(run({ ...running, MOUNT: "2 volume " + volume + " /data truebind /backup false" }), /different data/);
    assert.match(run({ ...running, PROJECT: app + "\n" + extra, MATCH: app + "\n" + extra }), /one BrandPrism app/);
    writeFileSync(join(dir, "maintenance.lock"), "");
    assert.match(run(stopped), /Maintenance in progress/);
    assert.equal(readFileSync(file, "utf8"), compose);
    assert.doesNotMatch(calls(), /up --no-build|exec |down|rm |logs/);
  });

  test(shell + " rechecks library identity after image preparation and before starting", { skip }, t => {
    const { run, file, calls } = sandbox(t, shell);
    const opts = { CHANGE_VOLUME: "yes", ARCH: "amd64", CACHE: "existing", IMAGE_ID: imageId("amd64") };
    run({ ...opts, AFTER: volume });
    assert.ok(!existsSync(file));
    writeFileSync(file, compose);
    assert.match(run({ ...stopped, ...opts }), /Missing data volume/);
    assert.doesNotMatch(calls(), /up --no-build/);
  });

  test(shell + " rejects other engines, existing data, modified manifests and links", { skip }, t => {
    const { run, dir, file, calls } = sandbox(t, shell);
    run({ ENGINE: "windows" });
    run({ EXISTING: "brandprism-local_library" });
    assert.ok(!existsSync(file));
    writeFileSync(file, "existing project");
    run();
    assert.equal(readFileSync(file, "utf8"), "existing project");
    rmSync(file);
    const other = join(dir, "other");
    writeFileSync(other, compose);
    symlinkSync(other, file);
    run();
    assert.doesNotMatch(calls(), /up --no-build/);
  });

  test(shell + " loads verified release archives for both architectures and reuses matching images", { skip }, t => {
    for (const [ARCH, arch] of [["x86_64", "amd64"], ["aarch64", "arm64"]]) {
      const { run, calls, dir } = sandbox(t, shell);
      const opts = { ARCH, ARCHIVE_URL: url + arch + ".tar.gz", ARCHIVE: arch, IMAGE_ID: imageId(arch) };
      run(opts, true);
      run({ ...running, ...opts, CACHE: "existing", ARCHIVE: "must not download" }, true);
      assert.equal(calls().match(/load -i/g).length, 1);
      assert.equal(calls().match(/image inspect/g).length, 2);
      assert.deepEqual(readdirSync(dir), ["compose.yaml"]);
    }
  });

  test(shell + " stops before startup on unsupported architectures, bad hashes, failed loads and image conflicts", { skip }, t => {
    const { run, calls, dir } = sandbox(t, shell);
    const opts = { ARCH: "amd64", ARCHIVE_URL: url + "amd64.tar.gz", ARCHIVE: "amd64", IMAGE_ID: imageId("amd64") };
    run({ ...opts, ARCH: "armv7" });
    run({ ...opts, ARCHIVE: "corrupt" });
    run({ ...opts, CACHE: "other", IMAGE_ID: imageId("arm64") });
    assert.doesNotMatch(calls(), /load -i/);
    run({ ...opts, LOAD_STATUS: "1" });
    run({ ...opts, IMAGE_ID: imageId("arm64") });
    assert.doesNotMatch(calls(), /up --no-build/);
    assert.deepEqual(readdirSync(dir), []);
    run(opts, true);
    assert.deepEqual(readdirSync(dir), ["compose.yaml"]);
  });
}

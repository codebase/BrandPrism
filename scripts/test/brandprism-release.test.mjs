import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import fs, { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { manage, manifest, onboarding } from "../brandprism.mjs";

const pinned = JSON.parse(readFileSync(new URL("../../docker/brandprism/release.json", import.meta.url)));
const previewPath = "../../docker/brandprism/release-history/v0.1.0-preview.1";
const preview = JSON.parse(readFileSync(new URL(previewPath + ".json", import.meta.url)));
const previewCompose = readFileSync(new URL(previewPath + ".yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const secondPath = "../../docker/brandprism/release-history/v0.1.0-preview.2";
const second = JSON.parse(readFileSync(new URL(secondPath + ".json", import.meta.url)));
const secondCompose = readFileSync(new URL(secondPath + ".yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const thirdPath = "../../docker/brandprism/release-history/v0.1.0-preview.3";
const third = JSON.parse(readFileSync(new URL(thirdPath + ".json", import.meta.url)));
const thirdCompose = readFileSync(new URL(thirdPath + ".yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const fourthPath = "../../docker/brandprism/release-history/v0.1.0-preview.4";
const fourth = JSON.parse(readFileSync(new URL(fourthPath + ".json", import.meta.url)));
const fourthCompose = readFileSync(new URL(fourthPath + ".yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const first = "brandprism-local_library";
const sha = text => createHash("sha256").update(text).digest("hex");
const image = release => "brandprism-local:" + release.index.slice(7);
const compose = (release, volume = first) => manifest({ release, volume });
const tag = "v0.99.0-preview.2";
const archive = "small release fixture";
const newImage = { id: "sha256:" + "e".repeat(64), sha256: sha(archive) };
const update = { version: tag, delivery: "archives", index: "sha256:" + "f".repeat(64), amd64: newImage, arm64: newImage };
const container = "a".repeat(64);

function fixture(t, arch = "amd64", rehearsal) {
  const project = rehearsal ? "brandprism-check-" + rehearsal.id : "brandprism-local";
  const firstVolume = project + "_library";
  const home = mkdtempSync(join(tmpdir(), "brandprism-test-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = join(home, "compose.yaml");
  const state = join(home, "brandprism.json");
  const calls = [];
  const downloads = [];
  const volumes = new Map();
  const images = new Map([[image(pinned), pinned[arch].id]]);
  const sim = { engine: "unix:///var/run/docker.sock", os: "linux", enabled: false, latest: update, archive };
  const read = () => JSON.parse(readFileSync(state));
  const current = () => read().current.volume;
  const docker = (...args) => {
    calls.push(args);
    const [cmd, op] = args;
    const last = args.at(-1);
    if (cmd === "context") return sim.engine;
    if (cmd === "info") return sim.os + "/" + arch;
    if (cmd === "ps") {
      if (op === "-q") {
        const clients = sim.enabled && last === "volume=" + sim.volume ? [container] : [];
        if (sim.busy || last === "volume=" + sim.foreign) clients.push("b".repeat(64));
        return clients.join("\n");
      }
      assert.ok(args.includes("--no-trunc"));
      if (!sim.enabled && !sim.stopped) return "";
      if (args.includes("label=com.docker.compose.service=app")) return sim.fileID ?? container;
      return sim.projectID ?? container;
    }
    if (cmd === "rm") {
      assert.deepEqual(args, ["rm", container]);
      assert.ok(sim.stopped && !sim.enabled);
      if (sim.failRemoval) throw new Error("container removal failed");
      sim.stopped = false;
      return container;
    }
    if (cmd === "volume") {
      if (op === "ls") {
        const name = last.slice("name=^".length, -1);
        return volumes.has(name) ? name : "";
      }
      if (op === "inspect") {
        if (args[3].includes(".Labels")) return sim.labels ?? project + " library";
        return sim.driver ?? "local 0";
      }
      assert.equal(op, "create");
      assert.ok(!volumes.has(last));
      volumes.set(last, "");
      return last;
    }
    if (cmd === "image") return images.get(last) ?? "";
    if (cmd === "load") {
      assert.equal(readFileSync(last, "utf8"), archive);
      images.set(image(update), sim.badImage ? "wrong" : newImage.id);
      return "";
    }
    if (cmd === "inspect") {
      const ports = { "2342/tcp": [{ HostIp: "127.0.0.1", HostPort: String(rehearsal?.port ?? 2342) }] };
      return [sim.id + " volume " + sim.volume + " /data true" + (sim.extraMount ?? ""),
        sim.network ?? project + "_default", String(!!sim.publishAll),
        JSON.stringify(sim.configured ?? ports), String(!!sim.enabled), JSON.stringify(sim.active ?? ports), sim.networks ?? 1,
        sim.status ?? (sim.enabled ? "running" : "exited")].join("\n");
    }
    if (cmd === "run") {
      assert.equal(sim.enabled, false, "write activity paused before copying");
      assert.ok(args.includes("--read-only"));
      assert.equal(args[args.indexOf("--network") + 1], "none");
      assert.equal(args[args.indexOf("--user") + 1], "10001:10001");
      for (const variable of ["HOME=/tmp", "XDG_CACHE_HOME=/tmp/.cache"]) {
        assert.equal(args[args.indexOf(variable) - 1], "--env", "recovery caches stay outside the library");
      }
      const [source, dest] = args.filter(arg => arg.startsWith("type=volume,"));
      if (args.includes("recover-workspace")) {
        assert.deepEqual(args.slice(-3), ["auth", "recover-workspace", "--confirm"]);
        assert.equal(dest, undefined);
        assert.match(source, /,target=\/data$/);
        const target = source.split("source=")[1].split(",")[0];
        assert.notEqual(target, sim.volume);
        assert.equal(volumes.get(target).length > 0, true);
        assert.match(args.at(-4), /^sha256:[0-9a-f]{64}$/);
        assert.ok(args.includes("PHOTOPRISM_ADMIN_PASSWORD_FILE=/data/admin-password"));
        if (args.at(-4) === preview[arch].id || sim.badReset) return "usage: unknown command";
        sim.resetVolume = target;
        return "Workspace access reset.";
      }
      assert.match(source, /,target=\/before,readonly$/);
      assert.ok(last.includes('entries=$(ls -Aq /data)\ntest -z "$entries"\ncp -a'), "verify an empty destination before copying");
      const name = mount => mount.split("source=")[1].split(",")[0];
      assert.ok(volumes.get(name(source)));
      assert.equal(volumes.get(name(dest)), "");
      if (sim.badCopy) throw new Error("copy failed");
      volumes.set(name(dest), volumes.get(name(source)));
      return "";
    }
    assert.equal(cmd, "compose");
    if (op === "version") return "2.38.1";
    assert.deepEqual(args.slice(1, 5), ["-p", project, "-f", "compose.yaml"]);
    if (args[5] === "ps") return sim.enabled ? container : "";
    if (args[5] === "stop") {
      const active = sim.enabled;
      sim.enabled = false;
      if (active) {
        sim.stopped = true;
        sim.afterStop?.();
      }
      if (sim.busyAfterStop) sim.busy = true;
    }
    if (args[5] === "up") {
      const config = readFileSync(file, "utf8");
      const volume = config.match(/^ {4}name: ([a-z0-9-]+_library_\w+)$/m)?.[1] ?? firstVolume;
      if (volume === firstVolume && !volumes.has(firstVolume)) volumes.set(firstVolume, "accounts, originals, database, managed versions");
      assert.ok(volumes.has(volume));
      sim.volume = volume;
      sim.id = images.get(config.match(/^ {4}image: (.+)$/m)[1]);
      assert.ok(sim.id);
      sim.enabled = true;
      sim.stopped = false;
      if (sim.id === newImage.id && !volumes.get(volume).endsWith(" migrated")) volumes.set(volume, volumes.get(volume) + " migrated");
    }
    return "";
  };
  const request = async (url, { redirect }) => {
    assert.equal(redirect, "manual");
    downloads.push(url);
    if (sim.redirect) return Response.redirect(sim.redirect);
    if (url.endsWith("/release.json")) {
      if (sim.busyOnDownload) sim.busy = true;
      return Response.json(sim.latest);
    }
    assert.ok(url.startsWith("https://github.com/codebase/BrandPrism/releases/download/" + tag + "/"));
    const name = "brandprism-linux-" + arch + ".tar.gz";
    if (url.endsWith("SHA256SUMS")) return new Response(sim.badSums ? "invalid" :
      sha(compose(update)) + "  compose.yaml\n" + sha(archive) + "  " + name + "\n");
    assert.ok(url.endsWith(name));
    return new Response(sim.archive);
  };
  const verify = async () => ({ ok: Boolean(sim.enabled && !sim.allFail && !(sim.failUpgrade && sim.id === newImage.id)) });
  const run = (cmd, confirm = false) => manage(cmd, { home, request, docker, verify, confirm, rehearsal });
  return { home, file, state, read, current, volumes, images, calls, downloads, sim, run };
}

// quickInstall reproduces the preview installers' on-disk state without a local release catalog.
function quickInstall(t, arch = "amd64", release = preview, bytes = previewCompose) {
  const f = fixture(t, arch);
  writeFileSync(f.file, bytes, { mode: 0o600 });
  f.volumes.set(first, "original preview library");
  f.images.set(image(release), release[arch].id);
  Object.assign(f.sim, { enabled: true, id: release[arch].id, volume: first });
  return f;
}

// An installation created with a release that supports offline access reset.
function futureInstall(t) {
  const f = fixture(t);
  const current = { release: update, volume: first };
  writeFileSync(f.file, compose(update), { mode: 0o600 });
  writeFileSync(f.state, JSON.stringify({ schema: 1, arch: "amd64", current, firstRun: false }), { mode: 0o600 });
  f.volumes.set(first, "library migrated");
  f.images.set(image(update), newImage.id);
  Object.assign(f.sim, { enabled: true, id: newImage.id, volume: first });
  return f;
}

test("adoption checks configured and active bindings before making changes", async t => {
  const bindings = (HostIp = "127.0.0.1", HostPort = "2342") => ({ "2342/tcp": [{ HostIp, HostPort }] });
  for (const changed of [
    { network: "host" }, { networks: 2 }, { publishAll: true }, { configured: bindings("0.0.0.0") }, { configured: {} },
    { active: bindings("::") }, { active: {} }, { active: bindings(undefined, "9999") },
    { active: { ...bindings(), "80/tcp": [{ HostIp: "127.0.0.1", HostPort: "8080" }] } },
    { configured: { "2342/tcp": [...bindings()["2342/tcp"], ...bindings("0.0.0.0")["2342/tcp"]] } },
  ]) {
    const f = quickInstall(t);
    Object.assign(f.sim, changed);
    await assert.rejects(f.run("install"), /private loopback port/);
    assert.deepEqual(readdirSync(f.home), ["compose.yaml"]);
    assert.ok(f.calls.every(args => !args.includes("up") && !args.includes("stop")));
  }
});

test("adoption refuses unexpected additional mounts", async t => {
  const f = quickInstall(t);
  f.sim.extraMount = "bind  /data/storage true";
  await assert.rejects(f.run("install"), /image or data volume/);
  assert.deepEqual(readdirSync(f.home), ["compose.yaml"]);
});

test("rehearsals require a separate home, project and unprivileged port", async t => {
  const { home } = fixture(t);
  const id = "1234567890abcdef";
  for (const options of [
    { rehearsal: { id, port: 24711 } }, { home, rehearsal: null },
    { home, rehearsal: { id: "../brandprism-local", port: 24711 } },
    ...[2342, 80, 65536, "27500", 2342.1].map(port => ({ home, rehearsal: { id, port } })),
  ]) {
    await assert.rejects(manage("install", options), /separate project/);
  }
  for (const from of [null, "", preview, "v0.1.0-preview.2", "latest", "https://example.org/image"]) {
    await assert.rejects(manage("install", { home, rehearsal: { id, port: 24711, from } }), /pinned rehearsal baseline/);
  }
});

for (const baseline of [preview, third, fourth]) {
  const from = baseline === preview ? undefined : baseline.version;
  test("isolated rehearsal from " + (from ?? "default Preview 1") + " recovers a failed boot and restores the upgraded database", async t => {
    const id = "1234567890abcdef";
    const f = fixture(t, "amd64", { id, port: 24711, from });
    f.images.set(image(baseline), baseline.amd64.id);
    const original = await f.run("install");
    assert.equal(original.version, baseline.version);
    assert.equal(original.volume, "brandprism-check-" + id + "_library");
    assert.equal(original.url, "http://127.0.0.1:24711/");
    const data = f.volumes.get(original.volume);
    f.sim.failUpgrade = true;
    await assert.rejects(f.run("watch"), /Previous image and data are active/);
    assert.equal(f.sim.id, baseline.amd64.id);
    assert.equal(f.current(), original.volume);
    assert.ok((await f.run("watch")).automaticUpdatesPaused);
    f.sim.failUpgrade = false;
    const upgraded = await f.run("update");
    assert.equal(upgraded.version, update.version);
    const { backup } = await f.run("backup");
    const contents = f.volumes.get(backup);
    assert.equal(contents, data + " migrated");
    f.volumes.set(upgraded.volume, "post-backup write");
    const restored = await f.run("restore", true);
    assert.equal(restored.version, update.version);
    assert.equal(restored.rollback, upgraded.volume);
    assert.ok(restored.accessReset && restored.automaticUpdatesPaused);
    assert.equal(f.sim.resetVolume, restored.volume);
    assert.equal(f.calls.find(args => args.includes("recover-workspace")).at(-4), newImage.id);
    assert.notEqual(restored.volume, backup);
    assert.equal(f.volumes.get(restored.volume), contents);
    assert.equal(f.volumes.get(backup), contents);
    assert.equal(f.volumes.get(original.volume), data);
    assert.equal(f.volumes.get(upgraded.volume), "post-backup write");
    assert.ok([...f.volumes.keys()].every(volume => volume.startsWith(original.volume)));
  });
}

test("archived preview reproduces the shipped Compose bytes and rejects substituted image IDs", () => {
  assert.equal(sha(previewCompose), "d2a1ff550e40020312833921750260e5f94d48f7ee2f6ebf49d2033eb78bf76a");
  assert.equal(compose(preview), previewCompose);
  assert.throws(() => compose({ ...preview, arm64: newImage }), /archived image/);
  assert.throws(() => compose({ ...preview, index: update.index }), /archived image/);
  assert.throws(() => compose({ ...preview, version: update.version }), /archived image/);
});

const historical = [
  [second, secondCompose, "68f0cdb3567bf035c9fdd55719abfcc92439027d4e94fe68e162bca1ad4aa3b2"],
  [third, thirdCompose, "7cb8b4fd8a9e54db11d6f911545c6d83ca1bafcbd4873d0648faba5bcc29878d"],
  [fourth, fourthCompose, "e4891bd5a8d0b7c8da58673daea3bed903e778a48e6f925e8c2328fb470eecbb"],
];
for (const [release, bytes, checksum] of historical) {
  test(release.version + " keeps its shipped manifest and exact archive identities across catalog changes", () => {
    assert.equal(sha(bytes), checksum);
    assert.equal(compose(release), bytes);
    if (pinned.version === release.version) assert.deepEqual(pinned, release);
    assert.throws(() => compose({ ...release, amd64: newImage }), /archived image/);
    assert.throws(() => compose({ ...release, arm64: { ...release.arm64, sha256: newImage.sha256 } }), /archived image/);
    assert.throws(() => compose({ ...release, index: update.index }), /archived image/);
    assert.throws(() => compose({ ...release, version: update.version }), /archived image/);
  });

  for (const arch of ["amd64", "arm64"]) {
    test(arch + " adopts " + release.version + ", upgrades a copy and rolls back with the archived Compose file", async t => {
      const f = quickInstall(t, arch, release, bytes);
      assert.equal((await f.run("install")).version, release.version);
      assert.deepEqual(f.read().current, { release, volume: first });
      assert.equal((await f.run("status")).version, release.version);
      assert.equal(f.downloads.length, 0);
      assert.ok(f.calls.every(args => !args.includes("up") && !args.includes("stop")));
      const upgraded = await f.run("update");
      assert.equal(upgraded.version, tag);
      assert.deepEqual(f.read().previous, { release, volume: first });
      assert.equal(f.volumes.get(first), "original preview library");
      const restored = await f.run("rollback", true);
      assert.equal(restored.version, release.version);
      assert.equal(restored.accessReset, true);
      assert.equal(readFileSync(f.file, "utf8"), bytes + "    external: true\n    name: " + restored.volume + "\n");
    });
  }
}

for (const arch of ["amd64", "arm64"]) {
  test(arch + " adopts a running preview in place with only the installed Compose file", async t => {
    const f = quickInstall(t, arch);
    assert.deepEqual(readdirSync(f.home), ["compose.yaml"]);
    assert.equal((await f.run("install")).version, preview.version);
    assert.deepEqual(f.read().current, { release: preview, volume: first });
    assert.equal(f.read().firstRun, false);
    assert.equal(f.downloads.length, 0);
    assert.ok(f.calls.every(args => !args.includes("up") && !args.includes("stop")));
    assert.equal(readFileSync(f.file, "utf8"), previewCompose);
  });

  test(arch + " directly upgrades a quick install on a copy and retains the original preview for rollback", async t => {
    const f = quickInstall(t, arch);
    const result = await f.run("update");
    assert.equal(result.version, tag);
    assert.deepEqual(f.read().previous, { release: preview, volume: first });
    assert.equal(f.volumes.get(first), "original preview library");
    assert.equal(f.volumes.get(result.volume), "original preview library migrated");
    assert.ok(f.calls.find(args => args[0] === "run").includes(preview[arch].id));
    const restored = await f.run("rollback", true);
    assert.equal(restored.version, preview.version);
    assert.equal(restored.accessReset, true);
    assert.equal(readFileSync(f.file, "utf8"), compose(preview, restored.volume));
  });
}

test("install verifies stopped and removed quick-install containers before reusing data", async t => {
  for (const stopped of [false, true]) {
    const f = quickInstall(t);
    Object.assign(f.sim, { enabled: false, stopped });
    await assert.rejects(f.run("update"), /Run install first/);
    assert.ok(!existsSync(f.state));
    assert.equal((await f.run("install")).version, preview.version);
    assert.ok(f.sim.enabled);
    assert.equal(f.volumes.get(first), "original preview library");
  }
});

test("adoption rejects unknown bytes, missing or foreign volumes and failed identity or health checks without mutating the app", async t => {
  for (const alter of [
    f => writeFileSync(f.file, previewCompose + "\n"),
    f => writeFileSync(f.file, previewCompose.replaceAll("\n", "\r\n")),
    f => writeFileSync(f.file, previewCompose.replace("127.0.0.1", "0.0.0.0")),
    f => writeFileSync(f.file, compose(update)),
    f => f.volumes.delete(first),
    f => f.images.set(image(preview), newImage.id),
    f => Object.assign(f.sim, { id: preview.arm64.id }),
    f => Object.assign(f.sim, { volume: "foreign" }),
    f => Object.assign(f.sim, { labels: "other library" }),
    f => Object.assign(f.sim, { driver: "local 2" }),
    f => Object.assign(f.sim, { busy: true }),
    f => Object.assign(f.sim, { allFail: true }),
  ]) {
    const f = quickInstall(t);
    alter(f);
    const before = readFileSync(f.file);
    for (const operation of ["install", "update"]) {
      await assert.rejects(f.run(operation));
      assert.ok(!existsSync(f.state));
      assert.deepEqual(readFileSync(f.file), before);
      assert.equal(f.downloads.length, 0);
      assert.ok(f.sim.enabled);
      assert.ok(!f.calls.some(args => args.includes("up") || args.includes("stop") || args.includes("create")));
    }
  }
});

test("a stopped app with a replaced image cannot be adopted or started", async t => {
  const f = quickInstall(t);
  Object.assign(f.sim, { enabled: false, stopped: true, id: newImage.id });
  await assert.rejects(f.run("install"), /different image/);
  assert.ok(!existsSync(f.state));
  assert.ok(!f.calls.some(args => args.includes("up")));
});

test("an unresponsive Docker startup probe frees the lock without touching the installation", async t => {
  const f = fixture(t);
  const probe = t.mock.method(childProcess, "execFileSync", (command, args, options) => {
    assert.equal(command, "docker");
    assert.equal(options.timeout, 15000);
    assert.equal(options.killSignal, "SIGKILL");
    if (args[0] === "context") return "unix:///var/run/docker.sock";
    if (args[0] === "compose") return "Compose v2";
    assert.equal(args[0], "info");
    throw Object.assign(new Error("private Docker output"), { code: "ETIMEDOUT" });
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(manage("install", { home: f.home }), /Docker did not answer within 15 seconds/);
    assert.deepEqual(readdirSync(f.home), []);
    assert.equal(probe.mock.callCount(), 3);
  } finally {
    probe.mock.restore();
    syncBuiltinESMExports();
  }
});

test("Docker failures do not copy daemon output into installer errors", async t => {
  const f = fixture(t);
  const probe = t.mock.method(childProcess, "execFileSync", () => {
    throw new Error("private Docker output");
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(manage("install", { home: f.home }), error =>
      error.message.startsWith("Docker operation failed.") && !error.message.includes("private Docker output"));
    assert.deepEqual(readdirSync(f.home), []);
  } finally {
    probe.mock.restore();
    syncBuiltinESMExports();
  }
});

test("extra catalog fields never expand local upgrade and recovery state", async t => {
  const f = fixture(t);
  await f.run("install");
  f.sim.latest = { ...update, notes: "x".repeat(62000), arm64: { ...newImage, notes: "y".repeat(2600) } };
  assert.equal((await f.run("watch")).version, tag);
  assert.deepEqual(f.read().current.release, update);
  assert.equal((await f.run("status")).version, tag);
  assert.equal((await f.run("rollback", true)).version, pinned.version);
});

test("first-run onboarding handles cancellation, organization, recovery and agent setup", async () => {
  for (const [choice, hint] of [["1", /Managed Files/], ["2", /owner authorization/], ["3", /restore-into/]]) {
    const answers = ["yes", choice];
    assert.match(await onboarding(() => answers.shift()), hint);
  }
  assert.equal(await onboarding(() => "n"), null);
});

for (const arch of ["amd64", "arm64"]) {
  test(arch + " install, stop-copy-upgrade, data rollback and automatic update hold", async t => {
    const f = fixture(t, arch);
    if (arch === "arm64") f.sim.engine = "npipe:////./pipe/docker_engine";
    assert.equal((await f.run("install")).version, pinned.version);
    assert.equal((await f.run("install")).volume, first);
    assert.equal(f.downloads.length, 0);
    const original = f.volumes.get(first);
    const upgraded = await f.run("watch");
    assert.equal(f.sim.resetVolume, undefined);
    assert.equal(upgraded.version, tag);
    assert.equal(upgraded.rollback, first);
    assert.equal(f.volumes.get(upgraded.volume), original + " migrated");
    assert.equal(f.volumes.get(first), original);
    await assert.rejects(f.run("rollback"), /--confirm/);
    const rollback = await f.run("rollback", true);
    assert.equal(rollback.accessReset, true);
    assert.equal(rollback.volume, f.sim.resetVolume);
    assert.equal(f.calls.find(args => args.includes("recover-workspace")).at(-4), newImage.id);
    assert.equal(rollback.version, pinned.version);
    assert.equal(f.volumes.get(rollback.volume), original);
    assert.notEqual(rollback.volume, first);
    assert.equal(rollback.rollback, upgraded.volume);
    const before = f.downloads.length;
    assert.equal((await f.run("watch")).automaticUpdatesPaused, true);
    assert.equal(f.downloads.length, before);
    assert.ok(f.calls.every(args => !args.includes("down") && !args.includes("exec") && !args.includes("prune")));
  });
}

test("an interrupted first install can regenerate a never-written Compose file", async t => {
  const f = fixture(t);
  const rename = fs.renameSync;
  const interrupted = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === f.file) throw new Error("interrupted before Compose");
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(f.run("install"), /interrupted before Compose/);
  } finally {
    interrupted.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(f.read().firstRun, true);
  assert(!existsSync(f.file));
  assert.equal(f.volumes.size, 0);
  assert.equal((await f.run("install")).volume, first);
  assert.equal(f.read().firstRun, false);
  assert.equal(readFileSync(f.file, "utf8"), compose(pinned));
});

test("a failed migration health check restarts the untouched old data and retains the failed copy", async t => {
  const f = fixture(t);
  await f.run("install");
  f.sim.failUpgrade = true;
  await assert.rejects(f.run("update"), /Previous image and data are active/);
  assert.equal(f.current(), first);
  assert.equal(f.sim.volume, first);
  assert.equal(f.volumes.size, 2);
  assert.equal(f.read().hold, true);
  assert.equal(f.read().pending, undefined);
  assert.equal((await f.run("status")).version, pinned.version);
  assert.equal(readFileSync(f.file, "utf8"), compose(pinned));
});

test("cold backup copies the complete volume, restore keeps the snapshot and recent edits", async t => {
  const f = futureInstall(t);
  const before = f.volumes.get(first);
  const result = await f.run("backup");
  assert.equal(f.volumes.get(result.backup), before);
  assert.ok(f.sim.enabled);
  f.volumes.set(first, "more recent data");
  await assert.rejects(f.run("restore"), /--confirm/);
  const restored = await f.run("restore", true);
  assert.equal(restored.accessReset, true);
  assert.equal(restored.volume, f.sim.resetVolume);
  assert.equal(f.volumes.get(restored.volume), before);
  assert.equal(f.volumes.get(restored.rollback), "more recent data");
  assert.notEqual(restored.volume, result.backup);
  assert.equal(f.volumes.get(result.backup), before);
  assert.equal(f.sim.volume, restored.volume);
});

test("a legacy-only restore refuses downtime even if the preview binary has a newer tag", async t => {
  const f = quickInstall(t);
  await f.run("install");
  const { backup } = await f.run("backup");
  const before = f.calls.length;
  if (pinned.version !== preview.version) {
    // A newer checkout can supply its own pinned reset binary.
    await f.run("restore", true);
    assert.equal(f.calls.find(args => args.includes("recover-workspace")).at(-4), pinned.amd64.id);
    return;
  }
  await assert.rejects(f.run("restore", true), /first preview cannot reset/);
  const retagged = { ...update, amd64: preview.amd64, arm64: preview.arm64 };
  const previous = { release: retagged, volume: first + "_" + "2".repeat(24) };
  writeFileSync(f.state, JSON.stringify({ ...f.read(), previous }));
  await assert.rejects(f.run("restore", true), /first preview cannot reset/);
  assert.equal(f.read().backup.volume, backup);
  assert.equal(f.read().pending, undefined);
  assert.equal(f.sim.enabled, true);
  assert.equal(f.volumes.size, 2);
  assert(!f.calls.slice(before).some(args => args.includes("stop") || args.includes("create") || args[0] === "run"));
});

test("restore after rollback can reset a preview backup with the displaced, verified image", async t => {
  const f = quickInstall(t);
  await f.run("install");
  const { backup } = await f.run("backup");
  const upgraded = await f.run("update");
  const rolled = await f.run("rollback", true);
  assert.equal(rolled.version, preview.version);
  assert.equal(rolled.rollback, upgraded.volume);
  const state = f.read();
  assert.deepEqual(state.recoveryRelease, update);
  const before = f.calls.length;
  const bad = structuredClone(state);
  bad.previous.release.amd64.id = "--entrypoint";
  writeFileSync(f.state, JSON.stringify(bad));
  await assert.rejects(f.run("restore", true), /image ID or checksum/);
  writeFileSync(f.state, JSON.stringify(state));
  f.images.set(image(update), "wrong");
  await assert.rejects(f.run("restore", true), /Image ID mismatch/);
  assert(!f.calls.slice(before).some(args => args.includes("stop") || args[0] === "run"));
  f.images.set(image(update), newImage.id);
  const restored = await f.run("restore", true);
  assert.equal(restored.version, preview.version);
  assert.equal(restored.accessReset, true);
  assert.equal(f.volumes.get(restored.volume), f.volumes.get(backup));
  const reset = f.calls.slice(before).find(args => args.includes("recover-workspace"));
  assert.deepEqual(reset.slice(-4), [newImage.id, "auth", "recover-workspace", "--confirm"]);

  // Both active and previous volumes now contain only the original preview.
  // A second restore, then a rollback, still reset access on distinct clones.
  assert.equal(f.read().previous.release.version, preview.version);
  const downloads = f.downloads.length;
  const start = f.calls.length;
  const repeated = await f.run("restore", true);
  const again = await f.run("rollback", true);
  assert.equal(repeated.rollback, restored.volume);
  assert.equal(again.rollback, repeated.volume);
  assert.equal(new Set([backup, restored.volume, repeated.volume, again.volume]).size, 4);
  for (const result of [repeated, again]) {
    assert.equal(result.accessReset, true);
    assert.equal(result.automaticUpdatesPaused, true);
    assert.equal(f.volumes.get(result.volume), f.volumes.get(backup));
  }
  const resets = f.calls.slice(start).filter(args => args.includes("recover-workspace"));
  const expected = pinned.version === preview.version ? newImage.id : pinned.amd64.id;
  assert.deepEqual(resets.map(args => args.at(-4)), [expected, expected]);
  assert.equal(f.downloads.length, downloads);
});

test("saved reset metadata rejects malformed, substituted or conflicting identities before downtime", async t => {
  const f = quickInstall(t);
  await f.run("install");
  await f.run("backup");
  await f.run("update");
  await f.run("rollback", true);
  const state = f.read();
  const start = f.calls.length;
  const downloads = f.downloads.length;
  for (const [recoveryRelease, error] of [
    [null, /Unsupported BrandPrism release/],
    [{ ...update, amd64: { ...newImage, id: "--entrypoint" } }, /image ID or checksum/],
    [{ ...update, index: preview.index }, /archived image/],
    [{ ...update, amd64: preview.amd64 }, /Invalid saved recovery release/],
    [{ ...update, arm64: { ...newImage, sha256: "a".repeat(64) } }, /conflicts with installed metadata/],
  ]) {
    writeFileSync(f.state, JSON.stringify({ ...state, recoveryRelease }));
    await assert.rejects(f.run("restore", true), error);
  }
  assert.equal(f.downloads.length, downloads);
  assert(!f.calls.slice(start).some(args => args.includes("stop") || args[0] === "run"));

  // Old state files still have the displaced image, but no saved reference.
  delete state.recoveryRelease;
  writeFileSync(f.state, JSON.stringify(state));
  await f.run("restore", true);
  assert.deepEqual(f.read().recoveryRelease, update);
  if (pinned.version === preview.version) {
    // The saved image is now the only viable helper. Recheck its Docker ID.
    const before = f.calls.length;
    f.images.set(image(update), "wrong");
    await assert.rejects(f.run("rollback", true), /Image ID mismatch/);
    assert(!f.calls.slice(before).some(args => args.includes("stop") || args[0] === "run"));
    assert.equal(f.sim.enabled, true);
    assert.equal(f.downloads.length, downloads);

    f.images.delete(image(update));
    assert.equal((await f.run("rollback", true)).accessReset, true);
    assert.deepEqual(f.downloads.slice(downloads).map(url => url.split("/").at(-1)),
      ["SHA256SUMS", "brandprism-linux-amd64.tar.gz"]);
    assert.equal(f.images.get(image(update)), newImage.id);
  }
});

test("an unconfirmed reset by a newer recovery binary cannot bring a historical account database online", async t => {
  const f = futureInstall(t);
  const { backup } = await f.run("backup");
  assert.equal(f.sim.resetVolume, undefined);
  const before = f.volumes.get(backup);
  f.sim.badReset = true;
  await assert.rejects(f.run("restore", true), /Previous image and data/);
  assert.equal(f.sim.volume, first);
  assert.equal(f.current(), first);
  assert.equal(f.volumes.get(backup), before);
  assert.equal(f.sim.enabled, true);
  assert.equal(f.read().recoveryRelease, undefined);
  assert.equal(f.read().hold, true);
});

test("interruption recovery refuses to overwrite an unknown Compose file", async t => {
  const f = fixture(t);
  await f.run("install");
  const before = f.read();
  const pending = { release: update, volume: first + "_" + "5".repeat(24) };
  writeFileSync(f.state, JSON.stringify({ ...before, pending }));
  writeFileSync(f.file, "something else");
  await assert.rejects(f.run("update"), /Interrupted/);
  await assert.rejects(f.run("recover", true), /Unexpected interrupted/);
  writeFileSync(f.file, compose(update, pending.volume));
  assert.equal((await f.run("recover", true)).volume, first);
  assert.ok(f.sim.enabled);
  assert.equal(f.read().pending, undefined);
});

test("recover recognizes a running pending image only on the expected pending volume", async t => {
  const f = fixture(t);
  await f.run("install");
  const before = f.read();
  await f.run("update");
  const pending = f.read().current;
  writeFileSync(f.state, JSON.stringify({ ...before, pending }));
  const calls = f.calls.length;
  f.sim.volume = first;
  await assert.rejects(f.run("recover", true), /different image or data volume/);
  assert(!f.calls.slice(calls).some(args => args.includes("stop") || args.includes("up")));
  f.sim.volume = pending.volume;
  assert.equal((await f.run("recover", true)).volume, first);
  assert.equal(f.sim.id, pinned.amd64.id);
  assert.equal(f.read().pending, undefined);
});

test("recovery from a missing primary preserves the independent snapshot, even on copy failure", async t => {
  const f = futureInstall(t);
  const before = f.volumes.get(first);
  const { backup } = await f.run("backup");
  f.sim.enabled = false;
  f.volumes.delete(first);
  f.sim.badCopy = true;
  await assert.rejects(f.run("restore", true), /recovery point is retained/);
  assert.ok(!f.sim.enabled && !f.volumes.has(first));
  assert.equal(f.volumes.get(backup), before);
  f.sim.badCopy = false;
  const result = await f.run("restore", true);
  assert.equal(f.volumes.get(result.volume), before);
  assert.equal(f.volumes.get(backup), before);
  assert.equal(result.rollback, undefined);
  assert.ok(f.sim.enabled && !f.volumes.has(first));
});

async function failedRestore(t) {
  const f = futureInstall(t);
  const { backup } = await f.run("backup");
  f.sim.enabled = false;
  f.volumes.delete(first);
  f.sim.allFail = true;
  return { ...f, backup };
}

test("failed health after restoring a missing primary detaches only the stopped clone and permits retry", async t => {
  const f = await failedRestore(t);
  const contents = f.volumes.get(f.backup);
  await assert.rejects(f.run("restore", true), /recovery point is retained/);
  const failed = f.sim.volume;
  assert.notEqual(failed, f.backup);
  assert.deepEqual(f.calls.filter(args => args[0] === "rm"), [["rm", container]]);
  assert.equal(f.read().pending, undefined);
  assert.equal(f.sim.stopped, false);
  f.sim.allFail = false;
  const result = await f.run("restore", true);
  assert.notEqual(result.volume, failed);
  assert.equal(result.accessReset, true);
  for (const name of [failed, f.backup, result.volume]) assert.equal(f.volumes.get(name), contents);
  assert.equal(f.volumes.has(first), false);
});

test("a changed or still-active restore container preserves the pending state and all volumes", async t => {
  const other = "f".repeat(64);
  for (const changed of [
    { fileID: other }, { projectID: other, fileID: other }, { projectID: "abcd", fileID: "abcd" },
    { volume: first }, { id: preview.amd64.id }, { status: "restarting" }, { enabled: true }, { busy: true },
  ]) {
    const f = await failedRestore(t);
    f.sim.afterStop = () => Object.assign(f.sim, changed);
    await assert.rejects(f.run("restore", true), /Recovery is incomplete/);
    const pending = f.read().pending;
    assert.equal(pending.volume, f.sim.resetVolume);
    assert.equal(readFileSync(f.file, "utf8"), manifest(pending));
    assert.equal(f.volumes.get(pending.volume), f.volumes.get(f.backup));
    assert.equal(f.calls.some(args => args[0] === "rm"), false);
  }
});

test("interruption recovery never detaches a retained backup even if pending points to it", async t => {
  const f = await failedRestore(t);
  const state = f.read();
  writeFileSync(f.state, JSON.stringify({ ...state, pending: state.backup }));
  writeFileSync(f.file, manifest(state.backup));
  Object.assign(f.sim, { stopped: true, volume: f.backup });
  await assert.rejects(f.run("recover", true), /stopped recovery clone/);
  assert.deepEqual(f.read().pending, state.backup);
  assert.equal(f.calls.some(args => args[0] === "rm"), false);
});

test("interruption recovery can safely retry a failed clone detachment with the original missing", async t => {
  const f = await failedRestore(t);
  f.sim.failRemoval = true;
  await assert.rejects(f.run("restore", true), /Recovery is incomplete/);
  const pending = f.read().pending;
  assert.equal(pending.volume, f.sim.volume);
  f.sim.failRemoval = false;
  await assert.rejects(f.run("recover", true), /original volume is missing/);
  assert.equal(f.read().pending, undefined);
  assert.equal(f.sim.stopped, false);
  assert.equal(f.volumes.get(pending.volume), f.volumes.get(f.backup));
  f.sim.allFail = false;
  assert.ok((await f.run("restore", true)).ok);
});

test("failed install access check stops the app without deleting its data", async t => {
  const f = fixture(t);
  f.sim.allFail = true;
  await assert.rejects(f.run("install"), /private access checks/);
  assert.equal(f.sim.enabled, false);
  assert.equal(f.volumes.size, 1);
  f.sim.allFail = false;
  assert.equal((await f.run("install")).volume, first);
});

test("reject archive or manifest changes, unexpected hosts and image conflicts before stopping the server", async t => {
  for (const setup of [{ badSums: true }, { archive: "wrong" }, { badImage: true }, { redirect: "https://example.org/" },
    { latest: { ...update, version: "v1.0.0/../" } }]) {
    const f = fixture(t);
    await f.run("install");
    Object.assign(f.sim, setup);
    await assert.rejects(f.run("update"));
    assert.ok(!f.calls.some(args => args.includes("stop")));
    assert.ok(f.sim.enabled);
    assert.equal(f.volumes.size, 1);
    assert.ok(!readdirSync(f.home).some(file => file.endsWith(".tar.gz")));
  }
});

test("watch never attempts a downgrade or a major release", async t => {
  const f = fixture(t);
  await f.run("install");
  f.sim.latest = { ...update, version: "v0.0.9" };
  assert.equal((await f.run("watch")).version, pinned.version);
  f.sim.latest = { ...update, version: "v1.0.0" };
  await assert.rejects(f.run("watch"), /major/);
  assert.ok(!f.calls.some(args => args.includes("stop")));
});

test("invalid or missing data and concurrent writers prevent silent replacement", async t => {
  const f = fixture(t);
  await f.run("install");
  f.sim.busy = true;
  const before = f.calls.length;
  for (const command of ["backup", "install", "watch", "update", "status"]) {
    await assert.rejects(f.run(command), /Another container/);
  }
  assert.equal(f.volumes.size, 1);
  assert.equal(f.sim.enabled, true);
  assert(!f.calls.slice(before).some(args => args.includes("stop") || args.includes("up")));
  f.sim.busy = false;
  f.sim.driver = "local 2";
  await assert.rejects(f.run("install"), /volume/);
  f.sim.driver = "local 0";
  f.volumes.delete(first);
  await assert.rejects(f.run("install"), /Missing data volume/);
  assert.equal(f.volumes.size, 0);
});

test("managed installs reject stopped containers with an unexpected image or data volume", async t => {
  for (const changed of [{ id: newImage.id }, { volume: "another-library" }]) {
    const f = fixture(t);
    await f.run("install");
    const before = f.calls.length;
    Object.assign(f.sim, { enabled: false, stopped: true }, changed);
    await assert.rejects(f.run("install"), /different image or data volume/);
    assert(!f.calls.slice(before).some(args => args.includes("stop") || args.includes("up")));
  }
});

test("a writer joining during update preparation or using a snapshot prevents downtime", async t => {
  const f = fixture(t);
  await f.run("install");
  f.sim.busyOnDownload = true;
  await assert.rejects(f.run("watch"), /Another container/);
  assert(!f.calls.some(args => args.includes("stop")));
  assert.equal(f.sim.enabled, true);
  const g = futureInstall(t);
  g.sim.foreign = (await g.run("backup")).backup;
  const before = g.calls.length;
  await assert.rejects(g.run("restore", true), /Another container/);
  assert(!g.calls.slice(before).some(args => args.includes("stop")));
  assert.equal(g.sim.enabled, true);
});

test("a new writer while offline blocks fallback and recover until the original is free", async t => {
  const f = fixture(t);
  await f.run("install");
  const before = f.calls.length;
  f.sim.busyAfterStop = true;
  await assert.rejects(f.run("backup"), /Recovery is incomplete/);
  assert.equal(f.sim.enabled, false);
  assert.equal(f.read().pending.volume, first);
  await assert.rejects(f.run("recover", true), /Another container/);
  assert(!f.calls.slice(before).some(args => args.includes("up")));
  f.sim.busy = f.sim.busyAfterStop = false;
  assert.equal((await f.run("recover", true)).volume, first);
  assert.equal(f.read().pending, undefined);
  assert.equal(f.sim.enabled, true);
});

test("refuse remote engines, environment overrides, lock collisions and linked manifests", async t => {
  const f = fixture(t);
  f.sim.engine = "tcp://example.org";
  await assert.rejects(f.run("install"), /local Docker context/);
  assert.equal(existsSync(f.file), false);
  f.sim.engine = "unix:///var/run/docker.sock";
  writeFileSync(join(f.home, "maintenance.lock"), "");
  await assert.rejects(f.run("install"), /running/);
  rmSync(join(f.home, "maintenance.lock"));
  writeFileSync(join(f.home, ".env"), "");
  await assert.rejects(f.run("install"), /\.env/);
  rmSync(join(f.home, ".env"));
  if (process.platform !== "win32") {
    symlinkSync(f.state, f.file);
    await assert.rejects(f.run("install"), /Unsafe path/);
  }
});

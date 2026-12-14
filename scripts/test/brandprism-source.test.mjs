import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setupSource } from "../brandprism-source.mjs";

const compose = ["compose", "-p", "brandprism", "-f", "compose.brandprism.yaml"];
const source = readFileSync(new URL("../../compose.brandprism.yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
const image = "sha256:" + "a".repeat(64);
const id = "b".repeat(64);
const hash = "c".repeat(64);
const volume = "brandprism_library";
const capabilities = { guidedAgents: 1, assetReview: 1 };
const ports = (port, host = "127.0.0.1") => JSON.stringify({ "2342/tcp": [{ HostIp: host, HostPort: port }] });

function fixture(t, existing = false) {
  const root = mkdtempSync(join(tmpdir(), "brandprism source "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, compose.at(-1));
  writeFileSync(file, source.replaceAll("\n", "\r\n"));
  const calls = [], writes = [], probes = [];
  const state = {
    engine: "unix:///var/run/docker.sock", system: "linux/x86_64", compose: "2.38.2",
    id: existing ? id : "", image: existing ? image : "", volume: existing ? volume : "",
    owner: "local 0 brandprism library", labels: "brandprism app",
    actual: image, pinned: image, service: "app", hash, running: "running healthy false",
    mount: "volume brandprism_library /data true", network: "brandprism_default 1 false",
    health: { ok: true, capabilities },
  };
  const env = { COMPOSE_FILE: "compose.yaml", COMPOSE_ENV_FILES: "unsafe", COMPOSE_PROJECT_NAME: "other", BUILDKIT_HOST: "remote" };
  const execute = (cmd, args, options) => {
    calls.push({ cmd, args, options });
    const [op, sub] = args;
    if (op === "context") return state.engine;
    if (op === "info") return state.system;
    if (op === "compose" && sub === "version") return state.compose;
    if (op === "compose") {
      const action = args[compose.length];
      if (action === "config") return "app " + hash;
      writes.push(args);
      if (action === "build") {
        state.image = image;
        state.build?.();
      } else if (action === "up") {
        state.id = id;
        state.volume = volume;
        state.up?.();
      }
      return null;
    }
    if (op === "ps") {
      const filter = args.at(-1);
      if (filter.startsWith("volume=")) return state.writer ?? state.id;
      if (filter.startsWith("name=")) return state.named ?? state.id;
      if (filter.includes("config_files=")) return state.checkout ?? state.id;
      if (filter === "label=com.docker.compose.project=brandprism") return state.id;
    }
    if (op === "volume") return sub === "ls" ? state.volume : state.owner;
    if (op === "network") return state.orphan ?? "";
    if (op === "image") return sub === "ls" ? state.image : state.labels;
    if (op === "inspect") {
      const binding = ports(options.env.BRANDPRISM_PORT);
      return [state.actual, state.pinned, state.service, state.hash, state.running, state.mount, state.network,
        state.configured || binding, state.active || binding].join("\r\n");
    }
    throw new Error("Unexpected operation");
  };
  const run = (args = ["--yes"], overrides = {}) => setupSource(args, {
    root, env, execute, checkPort: async () => {}, verify: async args => { probes.push(args); return state.health; }, ...overrides,
  });
  return { run, state, env, file, root, calls, writes, probes };
}

test("a fresh checkout builds only the explicit local source project and reports verified setup", async t => {
  const { run, state, env, root, calls, writes, probes } = fixture(t);
  state.engine = "npipe:////./pipe/docker_engine";
  state.system = "linux/arm64";
  env.BRANDPRISM_PORT = "24500";
  const result = await run();
  const url = "http://127.0.0.1:24500/";
  assert.deepEqual(result, {
    ok: true, created: true, url, setupURL: url + "library/browse?setup=guide",
    project: "brandprism", volume, containerID: id, imageID: image, capabilities,
  });
  assert.deepEqual(probes, [{ url }]);
  assert.deepEqual(writes, [[...compose, "build", "app"],
    [...compose, "up", "--no-build", "--no-recreate", "--pull", "never", "-d", "--wait", "--wait-timeout", "180", "app"]]);
  for (const { cmd, args, options } of calls) {
    assert.equal(cmd, "docker");
    assert.equal(options.cwd, root);
    assert.deepEqual(options.env, { BRANDPRISM_PORT: "24500", COMPOSE_DISABLE_ENV_FILE: "1" });
    if (args[0] === "compose" && args[1] !== "version") assert.deepEqual(args.slice(0, compose.length), compose);
    assert.doesNotMatch(args.join(" "), /\b(exec|stop|down|rm|restart|logs)\b|admin-password|\.Env/);
  }
  writes.length = 0;
  assert.equal((await run()).created, false);
  assert.deepEqual(writes, []);
});

test("interactive start requires consent and reports the default private URL", async t => {
  const { run, calls } = fixture(t);
  await assert.rejects(run([]), /--yes/);
  await assert.rejects(run(["--yes", "--replace"]), /Usage/);
  assert.equal(await run([], { ask: async () => "n" }), null);
  assert.deepEqual(calls, []);
  let prompt;
  const result = await run([], { ask: async question => { prompt = question; return "Y"; } });
  assert.match(prompt, /127\.0\.0\.1:2342/);
  assert.equal(result.setupURL, "http://127.0.0.1:2342/library/browse?setup=guide");
});

test("invalid ports, changed manifests and dotenv overrides stop before Docker", async t => {
  const { run, file, root, calls } = fixture(t);
  for (const port of ["", "70000", "0.0.0.0:2342"]) await assert.rejects(run(["--yes"], { env: { BRANDPRISM_PORT: port } }), /PORT/);
  writeFileSync(file, source.replace("127.0.0.1", "0.0.0.0"));
  await assert.rejects(run(), /original/);
  writeFileSync(file, source);
  writeFileSync(join(root, ".env"), "COMPOSE_FILE=other");
  await assert.rejects(run(), /\.env/);
  assert.deepEqual(calls, []);
});

test("rejects remote engines, unsupported targets and preexisting resources without writes", async t => {
  for (const change of [
    { engine: "ssh://host" }, { system: "windows/amd64" }, { system: "linux/s390x" }, { compose: "1.27" },
    { volume }, { orphan: "network" }, { writer: id }, { named: id }, { checkout: id }, { image, labels: "other app" },
  ]) {
    const { run, state, writes } = fixture(t);
    Object.assign(state, change);
    await assert.rejects(run());
    assert.deepEqual(writes, []);
  }
  const { run, writes } = fixture(t);
  await assert.rejects(run(["--yes"], { env: { DOCKER_HOST: "tcp://host:2375" } }), /local/);
  await assert.rejects(run(["--yes"], { checkPort: async () => { throw new Error("Port busy"); } }), /busy/);
  assert.deepEqual(writes, []);
});

test("an existing project must be the same running app, image, volume, owner and private host binding", async t => {
  for (const change of [
    { id: id + "\n" + id }, { writer: id + "\nother" }, { checkout: "" }, { service: "foreign" }, { hash: "other" },
    { running: "exited unhealthy false" }, { running: "paused healthy true" }, { actual: "other" }, { pinned: "other" },
    { volume: "" }, { owner: "local 1 brandprism library" }, { mount: "volume foreign /data true" },
    { network: "host 1 false" }, { configured: ports("2343") }, { active: ports("2342", "0.0.0.0") },
  ]) {
    const { run, state, writes, probes } = fixture(t, true);
    Object.assign(state, change);
    await assert.rejects(run());
    assert.deepEqual(writes, []);
    assert.deepEqual(probes, []);
  }
});

test("checks again after build and verifies the actual image before probing the server", async t => {
  const race = fixture(t);
  race.state.build = () => { race.state.volume = volume; };
  await assert.rejects(race.run(), /volume/);
  assert.equal(race.writes.length, 1);
  const different = fixture(t);
  different.state.up = () => { different.state.image = "sha256:" + "d".repeat(64); };
  await assert.rejects(different.run(), /source build/);
  assert.deepEqual(different.probes, []);
});

test("an old or unavailable private server never triggers an update or claims readiness", async t => {
  const { run, state, writes } = fixture(t, true);
  for (const health of [{ ok: true }, { ok: false }, { ok: true, capabilities: { guidedAgents: 1, assetReview: 2 } }]) {
    state.health = health;
    const result = await run();
    assert.equal(result.ok, false);
    assert.ok(result.fix);
    assert.equal(result.capabilities, undefined);
  }
  assert.deepEqual(writes, []);
});

test("Docker diagnostics stay out of agent results", async t => {
  const { run } = fixture(t);
  await assert.rejects(run(["--yes"], { execute: () => { throw new Error("private data"); } }), /^Error: Docker check failed/);
});

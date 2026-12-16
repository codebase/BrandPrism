import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { discover } from "../brandprism-discover.mjs";

const standard = "http://127.0.0.1:2342/";
const alternate = "http://127.0.0.1:24500/";
const capabilities = { guidedAgents: 1, assetReview: 1 };
const projects = { "brandprism-local": "a".repeat(64), brandprism: "b".repeat(64) };

// container models only the selected identity and live port fields from Docker.
function container(project, port, host = "127.0.0.1") {
  return project + " app running\r\n" + JSON.stringify({ "2342/tcp": [{ HostIp: host, HostPort: port }], "8000/tcp": null });
}

// fixture simulates the local engine and anonymous endpoints without touching a real library.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "brandprism-discovery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "BrandPrism");
  const calls = [], requests = [];
  const state = { engine: "unix:///var/run/docker.sock", apps: {}, volume: "", servers: {}, env: {} };
  // execute returns fixture data only for the read-only Docker operations.
  function execute(command, args, options) {
    calls.push({ command, args, options });
    if (args[0] === "context") {
      return state.engine;
    }
    if (args[0] === "ps") {
      const project = args.at(-1).split("=").at(-1);
      return state.apps[project] ? projects[project] : "";
    }
    if (args[0] === "inspect") {
      return state.apps[Object.keys(projects).find(key => projects[key] === args.at(-1))];
    }
    if (args[0] === "volume" && args[1] === "ls") {
      if (args.at(-1).startsWith("name=")) {
        return state.volume;
      }
      return args.at(-1) === "label=com.docker.compose.project=" + state.owner ? "renamed" : "";
    }
    throw new Error("Unexpected command");
  }
  // request supplies real Response objects to the shared private status checker.
  async function request(url, options) {
    requests.push({ url, options });
    const server = state.servers[new URL(url).origin + "/"];
    if (!server) {
      throw new TypeError("offline", { cause: { code: "ECONNREFUSED" } });
    }
    if (server.error) {
      throw server.error;
    }
    if (server.html) {
      return new Response("private diagnostic");
    }
    if (url.endsWith("/status")) {
      return Response.json({ status: server.status ?? "operational", brandprism: server.capabilities ?? capabilities });
    }
    if (url.endsWith("/config")) {
      return Response.json({ public: false, authMode: "password", ...server.config });
    }
    if (url.endsWith("/photos?count=1")) {
      return new Response(null, { status: server.photos ?? 401 });
    }
    if (url.endsWith("/assets?count=1")) {
      return new Response(null, { status: server.assets ?? 403 });
    }
    throw new Error("Unexpected URL");
  }
  const run = options => discover({ home, root, env: state.env, execute, request, ...options });
  return { root, home, calls, requests, state, run };
}

test("only a verified private library exposes its endpoint and supported capabilities", async t => {
  const { state, run, requests } = fixture(t);
  state.servers[standard] = { capabilities: { ...capabilities, private: "diagnostic" } };
  const result = await run();
  assert.equal(result.ok, true);
  assert.equal(result.state, "ready");
  assert.equal(result.url, standard);
  assert.equal(result.endpoint, standard + "api/v1/mcp");
  assert.deepEqual(result.capabilities, capabilities);
  assert.deepEqual(requests.map(row => row.url), ["status", "config", "photos?count=1", "assets?count=1"].map(path => standard + "api/v1/" + path));
  for (const { options } of requests) {
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.redirect, "error");
    assert.deepEqual(options.headers, { Connection: "close" });
    assert.equal(options.signal, requests[0].options.signal);
  }
});

test("a busy port, redirect, timeout, public server or wrong app cannot authorize a connection or fresh install", async t => {
  const { state, run } = fixture(t);
  for (const server of [
    { html: true }, { error: new Error("private diagnostic") }, { error: new DOMException("timeout", "TimeoutError") },
    { status: "starting" }, { config: { public: true } }, { config: { staticDemo: true } }, { config: { authMode: "public" } },
    { config: { siteUrl: alternate } }, { config: { disable: { mcp: true } } },
    { photos: 200 }, { assets: 200 }, { assets: 404 },
  ]) {
    state.servers[standard] = server;
    const result = await run();
    assert.equal(result.state, "blocked");
    assert.equal(result.ok, false);
    assert.equal(result.endpoint, null);
    assert.equal(result.capabilities, null);
    assert.doesNotMatch(JSON.stringify(result), /diagnostic/);
  }
});

test("a private but incompatible version needs review and never triggers an update", async t => {
  const { state, run } = fixture(t);
  state.servers[standard] = { capabilities: { guidedAgents: 1 } };
  const result = await run();
  assert.equal(result.state, "upgrade_required");
  assert.equal(result.endpoint, null);
  assert.equal(result.capabilities, null);
  assert.match(result.next, /upgrade/);
});

test("an explicit loopback URL selects one library and bypasses unrelated discovery", async t => {
  const { state, run, calls, requests } = fixture(t);
  state.env.BRANDPRISM_PORT = "bad";
  for (const url of [alternate, "http://localhost:9999/", "https://[::1]:3456/"]) {
    state.servers[url] = {};
    assert.equal((await run({ url: url.slice(0, -1) })).url, url);
    assert.equal(requests.at(-1).url, url + "api/v1/assets?count=1");
  }
  assert.equal((await run({ url: standard })).state, "blocked");
  assert.equal(calls.length, 0);
  assert.equal(requests.length, 13);
});

test("malformed ports and nonlocal or credential-bearing URLs never reach Docker or HTTP", async t => {
  const { state, run, calls, requests } = fixture(t);
  for (const url of [
    "", null, "http://127.1/", "https://example.org/", "http://localhost.example.org/", "http://localhost:99999/",
    "http://127.0.0.1:0/", "http://private@localhost/", standard + "?private", standard + "#private", standard + "api/v1/mcp",
  ]) {
    const result = await run({ url });
    assert.equal(result.state, "blocked");
    assert.equal(result.url, null);
    assert.doesNotMatch(JSON.stringify(result), /private/);
  }
  for (const port of ["", "0", "65536", "2342/private"]) {
    state.env.BRANDPRISM_PORT = port;
    assert.equal((await run()).state, "blocked");
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(requests, []);
});

test("only known local project labels supply private Docker ports, with duplicate URLs checked once", async t => {
  const { state, run, calls, requests } = fixture(t);
  state.engine = "npipe:////./pipe/docker_engine";
  state.apps.brandprism = container("brandprism", "24500");
  state.servers[alternate] = {};
  assert.equal((await run()).url, alternate);
  assert.deepEqual(requests.map(row => row.url).filter(url => url.endsWith("/status")), [standard + "api/v1/status", alternate + "api/v1/status"]);
  assert.deepEqual(calls.map(row => row.args[0]), ["context", "ps", "ps", "inspect"]);
  assert.deepEqual(calls.filter(row => row.args[0] === "ps").map(row => row.args.at(-1)),
    Object.keys(projects).map(project => "label=com.docker.compose.project=" + project));
  for (const { command, args, options } of calls) {
    assert.equal(command, "docker");
    assert.ok(options.timeout > 0 && options.timeout <= 1200);
    assert.equal(options.stdio, "pipe");
    if (args[0] !== "context") {
      assert.equal(options.env.DOCKER_HOST, state.engine);
    }
    assert.doesNotMatch(args.join(" "), /\.Env|admin-password|\blogs\b|\bexec\b/);
  }
  requests.length = 0;
  state.env.BRANDPRISM_PORT = "24500";
  state.apps["brandprism-local"] = container("brandprism-local", "2342");
  state.servers[standard] = {};
  const result = await run();
  assert.equal(result.state, "ambiguous");
  assert.equal(result.endpoint, null);
  assert.deepEqual(result.urls, [standard, alternate]);
  assert.equal(requests.length, 8);
});

test("remote or unavailable Docker is never used to infer absence, and native apps still work", async t => {
  const { state, run, calls } = fixture(t);
  state.env.DOCKER_HOST = "tcp://private:2375";
  assert.equal((await run()).state, "blocked");
  assert.equal(calls.length, 0);
  delete state.env.DOCKER_HOST;
  state.engine = "ssh://private";
  assert.equal((await run()).state, "blocked");
  assert.deepEqual(calls.map(row => row.args[0]), ["context"]);
  const failure = { execute: () => {
    throw new Error("private diagnostic");
  } };
  const result = await run(failure);
  assert.equal(result.state, "blocked");
  assert.doesNotMatch(JSON.stringify(result), /diagnostic/);
  state.env.BRANDPRISM_PORT = "24500";
  state.servers[alternate] = {};
  assert.equal((await run(failure)).url, alternate);
});

test("public bindings, unrelated services or mismatched labels never become probe targets", async t => {
  const { state, run, requests } = fixture(t);
  for (const app of [
    container("brandprism", "24500", "0.0.0.0"), container("other", "24500"),
    container("brandprism", "65536"), "brandprism app running\ninvalid",
    container("brandprism", "24500").replace(" app ", " database "),
  ]) {
    state.apps.brandprism = app;
    assert.equal((await run()).state, "blocked");
  }
  assert.deepEqual(requests, []);
});

test("only a refused default port with no existing installation or data is absent", async t => {
  const { state, run, root, home, calls } = fixture(t);
  assert.equal((await run()).state, "absent");
  assert.deepEqual(calls.at(-1).args.slice(0, 2), ["volume", "ls"]);
  state.apps.brandprism = "brandprism app exited\n{}";
  assert.match((await run()).next, /stopped/);
  state.apps.brandprism = container("brandprism", "24500");
  assert.equal((await run()).state, "blocked");
  delete state.apps.brandprism;
  state.owner = "brandprism";
  assert.equal((await run()).state, "blocked");
  delete state.owner;
  state.volume = "brandprism-local_library";
  assert.equal((await run()).state, "blocked");
  state.volume = "";
  mkdirSync(home);
  writeFileSync(join(home, "compose.yaml"), "private diagnostic");
  const managed = await run();
  assert.equal(managed.state, "blocked");
  assert.doesNotMatch(JSON.stringify(managed), /diagnostic/);
  mkdirSync(join(root, ".local", "brandprism"), { recursive: true });
  assert.equal((await run({ home: join(root, "empty") })).state, "blocked");
});

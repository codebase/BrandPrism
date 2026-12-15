import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { Readable } from "node:stream";
import { agentProfile, localCallback } from "../../frontend/src/common/agent-profile.mjs";
import { pair, publicProfile } from "../brandprism-pair.mjs";
import { clientConfig, prepareLibrary, session, verifyConnection } from "../brandprism-agent.mjs";

const url = "http://127.0.0.1:2342/";
const endpoint = url + "api/v1/mcp";
const profile = agentProfile({ endpoint, callback: localCallback, clientUID: "public_id", scopes: "brands mcp" });

test("only explicit permission and a missing library lead to a new install followed by verification", async () => {
  const ready = { ok: true, state: "ready", url };
  const absent = { ok: false, state: "absent", url };
  const calls = [];
  const install = async action => {
    calls.push(action);
    return { ok: true, url, version: "test" };
  };
  for (const state of ["blocked", "ambiguous", "upgrade_required", "ready"]) {
    const check = await prepareLibrary({ install: true }, async () => ({ state }), install);
    assert.equal(check.state, state);
  }
  await prepareLibrary({}, async () => absent, install);
  await prepareLibrary({ url, install: true }, async () => absent, install);
  assert.deepEqual(calls, []);
  const result = await prepareLibrary({ install: true }, async query => query.url === url ? ready : absent, install);
  assert.deepEqual(calls, ["install"]);
  assert.deepEqual(result, { ...ready, installed: true, version: "test" });
});

test("new libraries respect storage choices and refuse to discard S3 settings", async () => {
  const absent = { ok: false, state: "absent", url };
  const ready = { ok: true, state: "ready", url };
  const inspect = async query => query.url ? ready : absent;
  const calls = [];
  const install = async action => {
    calls.push(action);
    return { ok: true, version: "test", url };
  };
  const options = { install: true, storage: "local" };
  for (const [storage, env] of [
    ["s3", {}], ["local", { BRANDPRISM_S3_BUCKET: "private-value" }],
    [undefined, { BRANDPRISM_ASSET_STORAGE: "s3" }], [undefined, { BRANDPRISM_ASSET_STORAGE: "typo" }],
    ["local", { BRANDPRISM_ASSET_STORAGE: "local", BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "/private-value" }],
  ]) {
    const result = await prepareLibrary({ ...options, storage }, inspect, install, env);
    assert.equal(result.state, "storage_setup_required");
    assert.equal(result.ok, false);
    assert.equal(result.installed, false);
    assert.doesNotMatch(JSON.stringify(result), /private-value/);
  }
  assert.deepEqual(calls, []);
  const result = await prepareLibrary(options, inspect, install, { BRANDPRISM_ASSET_STORAGE: "local" });
  assert.equal(result.installed, true);
  assert.deepEqual(calls, ["install"]);
});

test("storage choices cannot repoint existing libraries or turn public health into backend verification", async () => {
  const never = () => assert.fail("attempted installation");
  for (const storage of ["s3", "local"]) {
    for (const state of ["blocked", "ambiguous", "upgrade_required"]) {
      const original = { ok: false, state, next: "Original guidance" };
      assert.equal(await prepareLibrary({ storage, install: true }, async () => original, never, {}), original);
    }
    const ready = { ok: true, state: "ready", url, capabilities: { assetReview: 1 } };
    const result = await prepareLibrary({ storage, install: true }, async () => ready, never, {});
    assert.equal(result.state, "storage_confirmation_required");
    assert.equal(result.requested, storage);
    assert.equal(result.url, url);
    assert.equal(result.ok, false);
    assert.equal(await prepareLibrary({ url }, async () => ready, never, {}), ready);
  }
});

test("storage guidance and validation are offline and disclose no local values", () => {
  const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    BRANDPRISM_ASSET_STORAGE: "s3", BRANDPRISM_S3_REGION: "private-region", BRANDPRISM_S3_BUCKET: "private-bucket",
    BRANDPRISM_S3_ACCESS_KEY_ID_FILE: "/private-missing/access", BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "/private-missing/secret" };
  const run = (args, extra = {}, expected = 0) => {
    const child = spawnSync(process.execPath, ["scripts/brandprism-agent.mjs", "storage", ...args],
      { encoding: "utf8", env: { ...env, ...extra }, timeout: 4000 });
    assert.equal(child.status, expected, child.stderr);
    assert.equal(child.stderr, "");
    assert.doesNotMatch(child.stdout, /private-(?:bucket|region|missing|value)/);
    const output = JSON.parse(child.stdout);
    assert.equal(output.applied, false);
    return output;
  };
  assert.equal(run([]).recommended, "local");
  assert.equal(run(["local"]).quick_install, true);
  const plan = run(["s3"]);
  assert.equal(plan.quick_install, false);
  assert.ok(plan.required.includes("BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE"));
  const valid = run(["s3", "--check"]);
  assert.equal(valid.state, "storage_settings_checked");
  assert.equal(valid.bucket_verified, false);
  const invalid = run(["s3", "--check"], { BRANDPRISM_S3_SECRET_ACCESS_KEY: "private-value" }, 1);
  assert.equal(invalid.state, "storage_invalid");
  assert.ok(invalid.issues.length);
});

test("the browser form only accepts one local exported profile for the chosen library", async () => {
  assert.deepEqual(publicProfile(profile, endpoint), profile);
  for (const change of [{ client_secret: "never" }, { token: "never" }, { redirect_uri: "https://other.example/" }]) {
    const bad = structuredClone(profile);
    Object.assign(bad.mcp.servers.brandprism.oauth, change);
    assert.throws(() => publicProfile(bad, endpoint));
  }
  assert.throws(() => publicProfile(profile, endpoint.replace("2342", "2343")));
  assert.throws(() => publicProfile({ ...profile, extra: "private" }, endpoint));
  await assert.rejects(pair({ url: "https://remote.example/" }), /loopback/);
});

test("the temporary link binds the host, path, origin, body, consent target and single owner", async () => {
  const ready = Promise.withResolvers();
  let calls = 0;
  const pairing = pair({ url, timeout: 5000, announce: ready.resolve, consent: async (data, redirect) => {
    assert.deepEqual(data, profile);
    calls++;
    redirect(url + "api/v1/oauth/authorize?test");
    return { connected: true };
  } });
  const link = await ready.promise;
  const { origin } = new URL(link);
  const page = await fetch(link);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal(page.headers.get("referrer-policy"), "same-origin");
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(await page.text(), /library\/settings\/agents/);
  assert.equal((await fetch(origin + "/connect/wrong")).status, 404);
  const post = (from, value) => fetch(link, { method: "POST", redirect: "manual", headers: { origin: from },
    body: new URLSearchParams({ profile: JSON.stringify(value) }) });
  assert.equal((await post("https://other.example", profile)).status, 403);
  assert.equal((await post(origin, { ...profile, token: "bad" })).status, 400);
  assert.equal((await post(origin, "x".repeat(33000))).status, 413);
  assert.equal(calls, 0);
  const response = await post(origin, profile);
  assert.equal(response.status, 303);
  assert.equal(response.headers.get("location"), url + "api/v1/oauth/authorize?test");
  assert.deepEqual((await pairing).profile, profile);
  assert.equal(calls, 1);
});

test("owner cancellation, timeout and invalid saved profiles do not create a session", async () => {
  const controller = new AbortController();
  await assert.rejects(pair({ url, signal: controller.signal, announce: () => controller.abort() }));
  await assert.rejects(pair({ url, timeout: 25, announce: () => {} }));
  await assert.rejects(pair({ url: url.replace("2342", "6565"), profile }));
});

test("the first action verifies exactly one brand and returns colors only when asked", async () => {
  const brand = { uid: "b123" };
  const kit = { brand, revision: 4, primary_color: "#123456", guidelines: "private" };
  let items = [brand];
  const client = { tools: async () => ["list_brands", "get_brand_kit"],
    call: async (name, args) => name === "list_brands" ? { items } : args.brand_uid === brand.uid && kit };
  const receipt = await verifyConnection(client);
  assert.equal(receipt.kit_revision, 4);
  assert.doesNotMatch(JSON.stringify(receipt), /private|123456/);
  assert.equal((await verifyConnection(client, true)).colors.primary, "#123456");
  for (items of [[], [brand, brand], [{ uid: "other" }]]) {
    await assert.rejects(verifyConnection(client));
  }
});

test("a session discards invalid lines, undeclared tools and unpinned transfers without replaying data", async () => {
  const requests = ["{", "x".repeat(300000), '{"op":"submit","file":"bad"}', '{"name":"admin"}',
    '{"name":"upload_asset"}', '{"name":"list_brands"}', '{"op":"close"}', '{"name":"list_brands"}'];
  const output = [], calls = [];
  const client = { call: async name => {
    calls.push(name);
    return { op: "submit" };
  } };
  await session(client, ["list_brands", "upload_asset"], Readable.from([requests.join("\n") + "\n"]), item => output.push(item));
  assert.deepEqual(output.map(r => r.ok), [false, false, false, false, false, true]);
  assert.deepEqual(calls, ["list_brands"]);
});

test("launch configuration supports spaces and contains only the local command and public profile path", () => {
  const file = "My Studio/brandprism.json";
  const config = clientConfig(file).mcpServers.brandprism;
  assert.equal(config.command, process.execPath);
  assert.ok(config.args.includes("stdio"));
  assert.match(config.args.at(-2), /My Studio[/\\]brandprism\.json$/);
  assert.deepEqual(clientConfig(file, "vscode").servers.brandprism, { type: "stdio", ...config });
  assert.match(clientConfig(file, "codex"), /^\[mcp_servers.brandprism\]/);
  assert.doesNotMatch(JSON.stringify(config), /token|oauth|public_id/);
});

test("bad flags cannot start setup, select multiple libraries or disclose argument values", () => {
  for (const args of [["discover", "--install"], ["start", "--install", "--url", url], ["start", "--url", url, "--url", url],
    ["stdio", "--install"], ["start", "--token", "private-value"],
    ["setup", "--install", "--storage", "private-value"], ["storage", "private-value"],
    ["storage", "local", "--check"], ["storage", "s3", "--secret", "private-value"],
    ["storage", "--check"], ["storage", "s3", "--install"], ["storage", "s3", "local"]]) {
    const result = spawnSync(process.execPath, ["scripts/brandprism-agent.mjs", ...args], { encoding: "utf8", timeout: 3000 });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /private-value/);
    assert.equal(JSON.parse(result.stderr).state, "failed");
  }
});

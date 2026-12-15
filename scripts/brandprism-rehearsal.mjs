// Opt-in developer test. It never uses the owner's installation or credentials.
// The baseline is a real published archive. The candidate is a trusted local
// image, referenced only by ID in an in-memory catalog for this one process.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manage } from "./brandprism.mjs";
import { status } from "./brandprism-local.mjs";

const random = (bytes = 32) => randomBytes(bytes).toString("hex");

function testLibrary(url) {
  async function api(path, token, body) {
    const headers = { Origin: new URL(url).origin };
    if (token) headers.Authorization = "Bearer " + token;
    if (body && !(body instanceof FormData)) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(body);
    }
    return fetch(url + "api/v1/" + path, {
      method: body ? "POST" : "GET", headers, body, redirect: "error", signal: AbortSignal.timeout(15000),
    });
  }
  const login = password => api("session", null, { username: "admin", password });
  return {
    async signIn(password) {
      const reply = await login(password);
      assert.equal(reply.status, 200);
      const token = (await reply.json()).access_token;
      assert.ok(token);
      return token;
    },
    async upload(token, name) {
      const data = new FormData();
      const bytes = "%PDF-1.4\n% BrandPrism recovery check " + name + "\n%%EOF";
      data.set("file", new Blob([bytes], { type: "application/pdf" }), name + ".pdf");
      const reply = await api("assets", token, data);
      assert.ok(reply.ok);
      const { UID } = await reply.json();
      assert.match(UID, /^a[a-z0-9]+$/);
      return { UID, bytes };
    },
    async verify(token, { UID, bytes }, exists = true) {
      const reply = await api("assets/" + UID + "/download", token);
      assert.equal(reply.status, exists ? 200 : 404);
      if (exists) assert.ok((await reply.text()) === bytes);
      else await reply.body?.cancel();
    },
    async revoked(password, sessions) {
      for (const token of sessions) {
        const reply = await api("assets?count=1", token);
        assert.ok([401, 403].includes(reply.status));
        await reply.body?.cancel();
      }
      const refused = await login(password);
      assert.ok([400, 401, 403].includes(refused.status));
      await refused.body?.cancel();
    },
  };
}

async function rehearse(image, port) {
  const id = random(8);
  const project = "brandprism-check-" + id;
  const home = mkdtempSync(join(realpathSync(tmpdir()), project + "-"));
  const options = { home, rehearsal: { id, port } };
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^COMPOSE_/i.test(key)));
  const docker = (...args) => execFileSync("docker", args, { cwd: home, env, stdio: "pipe", encoding: "utf8" }).trim();
  const compose = (...args) => docker("compose", "-p", project, "-f", "compose.yaml", ...args);
  const password = () => {
    const value = compose("exec", "-T", "app", "cat", "/data/admin-password");
    assert.match(value, /^[a-f0-9]{48}$/);
    return value;
  };
  console.log(JSON.stringify({ project, home, port }));
  // manage checks for a local engine, empty home and project, then checks the
  // archive, container, volume, port and denied anonymous reads.
  const first = await manage("install", options);
  assert.equal(first.version, "v0.1.0-preview.1");
  assert.equal(first.capabilities, undefined);
  const library = testLibrary(first.url);
  const [arch, imageID] = docker("image", "inspect", "--format", "{{.Architecture}} {{.Id}}", image).split(" ");
  assert.ok(["amd64", "arm64"].includes(arch) && image === imageID);
  const index = random();
  const tag = "brandprism-local:" + index;
  assert.ok(!docker("image", "ls", "-q", tag));
  docker("image", "tag", image, tag);
  console.log(JSON.stringify({ candidate: tag }));
  const release = { version: "v0.99.0-preview.2", index: "sha256:" + index, delivery: "archives" };
  for (const platform of ["amd64", "arm64"]) {
    release[platform] = { id: platform === arch ? image : "sha256:" + random(), sha256: random() };
  }
  let lookups = 0;
  options.request = async url => {
    assert.equal(url, "https://raw.githubusercontent.com/codebase/BrandPrism/main/docker/brandprism/release.json");
    lookups++;
    return Response.json(release);
  };
  const originalPassword = password();
  const originalSession = await library.signIn(originalPassword);
  const original = await library.upload(originalSession, "original");
  await library.verify(originalSession, original);
  const backup = await manage("backup", options);
  assert.ok(backup.backup && backup.volume === first.volume);
  const later = await library.upload(await library.signIn(originalPassword), "after-backup");
  console.log("Verified preview upload, cold backup and a later write.");

  // Reject only after the replacement really starts. An unrelated Docker
  // failure must not pass as an intentional failed health check.
  let rejected = false;
  await assert.rejects(manage("watch", { ...options, verify: async paths => {
    const probe = await status(paths);
    if (probe.ok && probe.capabilities?.assetReview === 1) {
      rejected = true;
      return { ok: false };
    }
    return probe;
  } }), /Previous image and data are active/);
  assert.ok(rejected);
  const fallback = await manage("status", options);
  assert.ok(fallback.automaticUpdatesPaused && fallback.volume === first.volume && fallback.version === first.version);
  await library.verify(await library.signIn(originalPassword), later);
  assert.ok((await manage("watch", options)).automaticUpdatesPaused);
  assert.equal(lookups, 1);
  console.log("Failed health check recovered the original volume and paused updates.");

  const update = await manage("update", options);
  assert.ok(update.capabilities?.guidedAgents === 1 && update.capabilities.assetReview === 1);
  assert.ok(update.version === release.version && !update.automaticUpdatesPaused);
  assert.ok(update.volume !== first.volume && update.rollback === first.volume && password() === originalPassword);
  const currentSession = await library.signIn(originalPassword);
  await library.verify(currentSession, original);
  await library.verify(currentSession, later);
  const recent = await library.upload(currentSession, "after-update");
  await library.verify(currentSession, recent);
  console.log("Verified migrated data, sign-in and writes on the candidate.");

  const used = new Set([originalPassword]);
  for (const [operation, hasLater] of [["rollback", true], ["restore", false], ["restore", false], ["rollback", false]]) {
    const prior = password();
    const session = await library.signIn(prior);
    const report = await manage(operation, { ...options, confirm: true });
    assert.ok(report.automaticUpdatesPaused && report.accessReset && report.version === first.version);
    const next = password();
    assert.ok(!used.has(next));
    used.add(next);
    await library.revoked(prior, [originalSession, currentSession, session]);
    const active = await library.signIn(next);
    await library.verify(active, original);
    await library.verify(active, later, hasLater);
    await library.verify(active, recent, false);
    console.log("Verified " + operation + ", file contents, password rotation and session revocation.");
  }
  assert.ok((await manage("status", options)).automaticUpdatesPaused);
  compose("stop", "app");
  console.log(JSON.stringify({ ok: true, stopped: true, retained: [home, project, project + "_library", tag] }));
}

if (import.meta.main) {
  const [run, image, rawPort, ...extra] = process.argv.slice(2);
  const port = Number(rawPort);
  if (run !== "--run" || extra.length || !/^sha256:[a-f0-9]{64}$/.test(image) ||
      !/^[1-9]\d{3,4}$/.test(rawPort) || port < 1024 || port > 65535 || port === 2342) {
    console.error("Usage: node scripts/brandprism-rehearsal.mjs --run sha256:<local-image-id> <unused-port>");
    process.exitCode = 1;
  } else {
    rehearse(image, port).catch(error => {
      // Assertions and process failures can include credentials.
      const line = error.stack?.match(/brandprism-rehearsal\.mjs:(\d+)/)?.[1];
      console.error("Rehearsal failed. Review the isolated project and retained volumes.", line ? "Line " + line : "");
      process.exitCode = 1;
    });
  }
}

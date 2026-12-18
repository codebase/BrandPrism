import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localPaths, prepare, serverEnv, setupSummary, status } from "../brandprism-local.mjs";

test("setup output includes only a relative sign-in hint", () => {
  const paths = localPaths("/private/example-account");
  const result = setupSummary(paths.url);
  assert.deepEqual(Object.keys(result).sort(), ["next", "ok", "url", "user"]);
  assert.match(result.next, /admin-password/);
  assert.ok(!JSON.stringify(result).includes(paths.home));
});

const native = { skip: !["darwin", "linux"].includes(process.platform) };

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), "brandprism-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, paths: localPaths(root, "2342") };
}

test("creates isolated state once and passes only a password file to the app", native, t => {
  const { root, paths } = sandbox(t);
  prepare(paths);
  const original = readFileSync(paths.password, "utf8");
  assert.match(original, /^[A-Za-z0-9_-]{32}\n$/);
  assert.equal(lstatSync(paths.password).mode & 0o777, 0o600);
  assert.equal(lstatSync(paths.home).mode & 0o777, 0o700);
  writeFileSync(join(paths.storage, "index.db"), "existing library");
  prepare(paths);
  assert.equal(readFileSync(paths.password, "utf8"), original);
  assert.equal(readFileSync(join(paths.storage, "index.db"), "utf8"), "existing library");
  const env = serverEnv(paths);
  assert.equal(env.PHOTOPRISM_ADMIN_PASSWORD_FILE, paths.password);
  assert.equal(env.PHOTOPRISM_AUTH_MODE, "password");
  assert.equal(env.PHOTOPRISM_PUBLIC, "false");
  assert.equal(env.PHOTOPRISM_DISABLE_WEBDAV, "true");
  assert.equal(env.PHOTOPRISM_PREVIEW_ACCESS, "session");
  assert.equal(env.PHOTOPRISM_SESSION_COOKIE, "true");
  assert.equal(env.PHOTOPRISM_DATABASE_DRIVER, "sqlite3");
  assert.equal(env.PHOTOPRISM_HTTP_HOST, "127.0.0.1");
  assert.equal(env.PHOTOPRISM_SITE_URL, "http://127.0.0.1:2342/");
  assert.equal(env.PHOTOPRISM_ADMIN_PASSWORD, undefined);
  assert.equal(env.PHOTOPRISM_ORIGINALS_PATH, join(root, ".local", "brandprism", "originals"));
  assert.ok(!JSON.stringify(env).includes(original.trim()));
});

test("passes only the sign-in client IDs, tenant and mounted secret paths to the private server", () => {
  const allowed = {
    BRANDPRISM_GOOGLE_CLIENT_ID: "local-demo", BRANDPRISM_GOOGLE_CLIENT_SECRET_FILE: "/private/google",
    BRANDPRISM_GITHUB_CLIENT_ID: "test", BRANDPRISM_MICROSOFT_TENANT_ID: "tenant",
  };
  const env = serverEnv(localPaths("."), {
    ...allowed, BRANDPRISM_GOOGLE_CLIENT_SECRET: "should-not-inherit", BRANDPRISM_OTHER_KEY: "should-not-inherit",
    PHOTOPRISM_PUBLIC: "true",
  });
  for (const [key, value] of Object.entries(allowed)) assert.equal(env[key], value);
  assert.equal(env.PHOTOPRISM_PUBLIC, "false");
  assert.ok(!JSON.stringify(env).includes("should-not-inherit"));
});

test("forwards managed storage settings and secret file paths only", () => {
  const allowed = {
    BRANDPRISM_ASSET_STORAGE: "s3", BRANDPRISM_S3_BUCKET: "brand-assets", BRANDPRISM_S3_REGION: "us-east-1",
    BRANDPRISM_S3_PREFIX: "studio", BRANDPRISM_S3_ENDPOINT: "https://storage.example.org", BRANDPRISM_S3_PATH_STYLE: "true",
    BRANDPRISM_S3_ACCESS_KEY_ID_FILE: "/private/id", BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE: "/private/key",
    BRANDPRISM_S3_SESSION_TOKEN_FILE: "/private/token",
  };
  const env = serverEnv(localPaths("."), {
    ...allowed, BRANDPRISM_S3_SECRET_ACCESS_KEY: "blocked", AWS_ACCESS_KEY_ID: "blocked", AWS_PROFILE: "blocked",
    BRANDPRISM_S3_SESSION_TOKEN: "blocked", BRANDPRISM_S3_INSECURE: "blocked",
  });
  for (const [key, value] of Object.entries(allowed)) assert.equal(env[key], value);
  assert.ok(!JSON.stringify(env).includes("blocked"));
  assert.equal(serverEnv(localPaths("."), {}).BRANDPRISM_ASSET_STORAGE, undefined);
});

test("refuses unrelated state, unprotected credentials and configuration overrides", native, t => {
  const { paths } = sandbox(t);
  mkdirSync(paths.home, { recursive: true, mode: 0o700 });
  writeFileSync(join(paths.home, "existing"), "unrelated");
  assert.throws(() => prepare(paths), /non-empty/);
  assert.equal(existsSync(paths.password), false);

  const other = sandbox(t).paths;
  prepare(other);
  chmodSync(other.password, 0o644);
  assert.throws(() => prepare(other), /0600/);
  chmodSync(other.password, 0o600);
  writeFileSync(join(other.config, "options.yaml"), "Public: true");
  assert.throws(() => prepare(other), /overrides/);
});

test("restarts with the generated node ID but refuses additional overrides", native, t => {
  const { paths } = sandbox(t);
  prepare(paths);
  const file = join(paths.config, "options.yml");
  const generated = "NodeUUID: 0e88ef55-5125-42bb-8893-d5579a17bfd0\n";
  writeFileSync(file, generated);
  prepare(paths);
  writeFileSync(file, generated + "Public: true\n");
  assert.throws(() => prepare(paths), /overrides/);
});

test("does not follow directory, binary, database or credential symlinks", native, t => {
  for (const name of [".local", ".local/brandprism"]) {
    const { root, paths } = sandbox(t);
    if (name.includes("/")) mkdirSync(join(root, ".local"), { mode: 0o700 });
    symlinkSync(root, join(root, name));
    assert.throws(() => prepare(paths), /directory/);
  }
  for (const name of ["photoprism", "storage/index.db", "admin-password"]) {
    const { paths } = sandbox(t);
    prepare(paths);
    if (name === "admin-password") rmSync(paths.password);
    symlinkSync(join(paths.home, "missing"), join(paths.home, name));
    assert.throws(() => prepare(paths), /unsafe|private/);
  }
});

test("accepts a port override only as an integer and returns JSON on CLI error", () => {
  assert.equal(localPaths(".", "4900").url, "http://127.0.0.1:4900/");
  for (const port of ["0", "65536", "-1", "1.5", "2342/other", ""]) {
    assert.throws(() => localPaths(".", port), /BRANDPRISM_PORT/);
  }
  const cli = spawnSync(process.execPath, [join(import.meta.dirname, "..", "brandprism-local.mjs"), "status"], {
    encoding: "utf8", env: { BRANDPRISM_PORT: "bad" },
  });
  assert.equal(cli.status, 1);
  assert.equal(JSON.parse(cli.stdout).ok, false);
});

test("status requires password auth, a private instance and rejected anonymous photo access", async () => {
  const paths = localPaths(".", "2342");
  const locked = { public: false, authMode: "password" };
  for (const [config, code, ok, health = "operational", assetCode = code] of [
    [locked, 401, true], [locked, 403, true], [locked, 200, false], [locked, 404, false],
    [locked, 401, false, "unavailable"],
    [locked, 401, false, "operational", 200],
    [{ ...locked, public: true }, 401, false], [{ ...locked, authMode: "public" }, 401, false],
    [{ ...locked, staticDemo: true }, 401, false],
  ]) {
    const calls = [];
    const result = await status(paths, async (url, options) => {
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Connection, "close");
      calls.push(url);
      if (url.endsWith("/status")) return Response.json({ status: health });
      if (url.endsWith("/assets?count=1")) return new Response(null, { status: assetCode });
      return url.endsWith("/config") ? Response.json(config) : new Response(null, { status: code });
    });
    assert.deepEqual(calls, [paths.url + "api/v1/status", paths.url + "api/v1/config", paths.url + "api/v1/photos?count=1", paths.url + "api/v1/assets?count=1"]);
    assert.equal(result.ok, ok);
    assert.equal(result.anonymousPhotosStatus, code);
    assert.equal(result.anonymousAssetsStatus, assetCode);
  }
  const offline = await status(paths, async () => { throw new Error("offline"); });
  assert.equal(offline.ok, false);
  assert.equal(offline.reachable, false);
  assert.match(offline.fix, /start/);
});

test("only a verified private build advertises guided setup and asset review", async () => {
  const pair = { guidedAgents: 1, assetReview: 1 };
  for (const [brandprism, code, expected] of [
    [undefined, 401], [{ guidedAgents: 1 }, 401], [{ assetReview: 1 }, 401],
    [{ guidedAgents: "1", assetReview: 1 }, 401], [pair, 200], [{ ...pair, unrelated: true }, 403, pair],
  ]) {
    const result = await status(localPaths(".", "2342"), async url => {
      if (url.endsWith("/status")) return Response.json({ status: "operational", brandprism });
      if (url.endsWith("/config")) return Response.json({ public: false, authMode: "password" });
      return new Response(null, { status: code });
    });
    assert.equal(result.ok, code !== 200);
    assert.deepEqual(result.capabilities, expected);
  }
});

test("localhost callbacks keep the native listener private", () => {
  const env = serverEnv(localPaths(".", "24671", "localhost"));
  assert.equal(env.PHOTOPRISM_HTTP_HOST, "127.0.0.1");
  assert.equal(env.PHOTOPRISM_SITE_URL, "http://localhost:24671/");
  for (const bad of ["0.0.0.0", "localhost.evil", "localhost:80", "localhost/"]) {
    assert.throws(() => localPaths(".", "24671", bad), /BRANDPRISM_LOCAL_HOST/);
  }
});

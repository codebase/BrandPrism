// Local development only. Keep application data and credentials outside the source tree's defaults.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Allow doctor to explain the Node version requirement even before Node 24 is installed.
const script = fileURLToPath(import.meta.url);
const root = resolve(dirname(script), "..");
const host = "127.0.0.1";
const toolEnv = { ...process.env, GOTOOLCHAIN: "auto", CUSTOM_NAME: "BrandPrism" };
if (process.platform === "darwin") {
  const brew = ["/opt/homebrew", "/usr/local"].find(path => existsSync(join(path, "include", "tensorflow")));
  if (brew) {
    toolEnv.CGO_CFLAGS = [toolEnv.CGO_CFLAGS, "-I" + join(brew, "include")].filter(Boolean).join(" ");
    toolEnv.CGO_LDFLAGS = [toolEnv.CGO_LDFLAGS, "-L" + join(brew, "lib")].filter(Boolean).join(" ");
  }
}

// localPaths pins the listener to loopback while permitting a WebAuthn-compatible browser hostname.
export function localPaths(base = root, port = process.env.BRANDPRISM_PORT ?? "2342", site = process.env.BRANDPRISM_LOCAL_HOST ?? host) {
  if (![host, "localhost"].includes(site)) {
    throw new Error("Set BRANDPRISM_LOCAL_HOST to localhost or 127.0.0.1.");
  }
  if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) {
    throw new Error("Set BRANDPRISM_PORT to an integer from 1 to 65535.");
  }
  const home = join(base, ".local", "brandprism");
  return {
    home, port, url: `http://${site}:${port}/`,
    password: join(home, "admin-password"),
    binary: join(home, "photoprism"),
    storage: join(home, "storage"),
    config: join(home, "storage", "config"),
    assets: join(base, "assets"),
  };
}

function tool(command, args) {
  const result = spawnSync(command, args, { cwd: root, env: toolEnv, encoding: "utf8", timeout: 90000 });
  return result.status === 0 ? result.stdout.trim().split("\n")[0] : "";
}

export function doctor() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  const go = tool("go", ["env", "GOVERSION"]);
  const npm = tool("npm", ["--version"]);
  const cc = tool("cc", ["--version"]);
  const vips = tool("pkg-config", ["--modversion", "vips"]);
  const tensorflow = tool("pkg-config", ["--modversion", "tensorflow"]);
  const checks = [
    ["platform", process.platform, ["darwin", "linux"].includes(process.platform), "Use macOS, Linux, WSL or Docker Compose."],
    ["node", process.versions.node, major >= 26 || (major === 24 && minor >= 15), "Select Node 24.15+ LTS or 26+."],
    ["npm", npm, parseInt(npm, 10) >= 9, "Install npm 9+ on PATH."],
    ["go", go, /^go1\.\d+/.test(go) && parseInt(go.slice(4), 10) >= 27, "Install Go and run GOTOOLCHAIN=auto go version from the repository root to enable Go 1.27."],
    ["cc", cc, Boolean(cc), "Install Xcode Command Line Tools on macOS or a C compiler on Linux."],
    ["vips", vips, Boolean(vips), "Install pkg-config and libvips development files (brew install pkg-config vips on macOS)."],
    ["tensorflow", tensorflow, Boolean(tensorflow), "Install the TensorFlow C library and its pkg-config metadata (brew install libtensorflow on macOS)."],
  ].map(([name, version, ok, fix]) => ({ name, version, ok, ...(!ok && { fix }) }));
  const media = {
    ffmpeg: tool("ffmpeg", ["-version"]) || null,
    exiftool: tool("exiftool", ["-ver"]) || null,
  };
  return { ok: checks.every(check => check.ok), checks, media };
}

const inspect = path => lstatSync(path, { throwIfNoEntry: false });

function directory(path, privateDir = true) {
  if (!inspect(path)) mkdirSync(path, { mode: 0o700 });
  const stat = inspect(path);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & (privateDir ? 0o077 : 0o022))) {
    throw new Error(`Expected an owned, secure directory without symlinks at ${path}. Check ownership and permissions.`);
  }
}

export function prepare(paths) {
  if (!["darwin", "linux"].includes(process.platform)) throw new Error("Use Docker Compose or WSL for private credential storage on Windows.");
  directory(resolve(paths.home, ".."), false);
  directory(paths.home);
  if (!inspect(paths.password)) {
    if (readdirSync(paths.home).length) throw new Error(`Refusing to initialize a non-empty directory without credentials. Check ${paths.home}.`);
    writeFileSync(paths.password, randomBytes(24).toString("base64url") + "\n", { flag: "wx", mode: 0o600 });
  }
  const secret = inspect(paths.password);
  if (!secret.isFile() || secret.uid !== process.getuid() || secret.nlink !== 1 || (secret.mode & 0o777) !== 0o600 ||
      secret.size !== 33 || !/^[A-Za-z0-9_-]{32}\n$/.test(readFileSync(paths.password, "utf8"))) {
    throw new Error(`Expected the original private admin-password file (mode 0600) in ${paths.home}. Restore it before starting.`);
  }
  for (const path of [paths.storage, paths.config, ...["cache", "sidecar", "backup", "temp", "originals", "import"].map(name => join(paths.home, name))]) {
    directory(path);
  }
  // options.yml overrides even explicit CLI flags, and defaults.yml can point to external data.
  for (const name of ["options.yml", "options.yaml", "defaults.yml", "defaults.yaml"]) {
    const file = join(paths.config, name);
    const stat = inspect(file);
    if (!stat) continue;
    // PhotoPrism can persist the generated node ID even with no user configuration.
    if (name === "options.yml" && stat.isFile() && stat.uid === process.getuid() && stat.nlink === 1 &&
        stat.size === 47 && /^NodeUUID: [0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\n$/i.test(readFileSync(file, "utf8"))) continue;
    throw new Error(`Review ${name} in ${paths.config}. This launcher requires no configuration overrides.`);
  }
  for (const path of [paths.binary, ...["index.db", "index.db-wal", "index.db-shm", "index.db-journal"].map(name => join(paths.storage, name))]) {
    const stat = inspect(path);
    if (stat && (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid())) throw new Error(`Refusing unsafe file at ${path}.`);
  }
}

export function serverEnv(paths, environment = process.env) {
  // Allow only explicit sign-in and storage settings, with secrets supplied by file.
  const providers = {};
  for (const provider of ["GOOGLE", "MICROSOFT", "GITHUB"]) {
    for (const field of ["CLIENT_ID", "CLIENT_SECRET_FILE", ...(provider === "MICROSOFT" ? ["TENANT_ID"] : [])]) {
      const key = "BRANDPRISM_" + provider + "_" + field;
      if (environment[key]) providers[key] = environment[key];
    }
  }
  for (const name of ["ASSET_STORAGE", "S3_BUCKET", "S3_REGION", "S3_PREFIX", "S3_ENDPOINT", "S3_PATH_STYLE",
    "S3_ACCESS_KEY_ID_FILE", "S3_SECRET_ACCESS_KEY_FILE", "S3_SESSION_TOKEN_FILE"]) {
    const key = "BRANDPRISM_" + name;
    if (environment[key]) providers[key] = environment[key];
  }
  // Do not pass shell credentials, inherited PhotoPrism settings or an existing HOME to the server.
  return {
    PATH: process.env.PATH, LANG: process.env.LANG, HOME: paths.home, TMPDIR: join(paths.home, "temp"),
    ...providers,
    PHOTOPRISM_ADMIN_USER: "admin", PHOTOPRISM_ADMIN_PASSWORD_FILE: paths.password,
    PHOTOPRISM_PUBLIC: "false", PHOTOPRISM_AUTH_MODE: "password", PHOTOPRISM_DISABLE_WEBDAV: "true",
    PHOTOPRISM_SESSION_COOKIE: "true", PHOTOPRISM_PREVIEW_ACCESS: "session",
    PHOTOPRISM_DISABLE_FACES: "true", PHOTOPRISM_DISABLE_TENSORFLOW: "true", PHOTOPRISM_DISABLE_CLASSIFICATION: "true",
    PHOTOPRISM_HTTP_HOST: host, PHOTOPRISM_HTTP_PORT: paths.port, PHOTOPRISM_SITE_URL: paths.url,
    PHOTOPRISM_SITE_TITLE: "BrandPrism", PHOTOPRISM_SITE_CAPTION: "Digital asset management",
    PHOTOPRISM_DISABLE_TLS: "true", PHOTOPRISM_DATABASE_DRIVER: "sqlite3",
    PHOTOPRISM_STORAGE_PATH: paths.storage, PHOTOPRISM_CONFIG_PATH: paths.config,
    PHOTOPRISM_DEFAULTS_YAML: join(paths.config, "defaults.yml"), PHOTOPRISM_ASSETS_PATH: paths.assets,
    PHOTOPRISM_ORIGINALS_PATH: join(paths.home, "originals"), PHOTOPRISM_IMPORT_PATH: join(paths.home, "import"),
    PHOTOPRISM_BACKUP_PATH: join(paths.home, "backup"), PHOTOPRISM_SIDECAR_PATH: join(paths.home, "sidecar"),
    PHOTOPRISM_CACHE_PATH: join(paths.home, "cache"), PHOTOPRISM_TEMP_PATH: join(paths.home, "temp"),
  };
}

export async function status({ url }, request = fetch) {
  const result = { ok: false, url, reachable: false, operational: false, private: false, anonymousPhotosStatus: null, anonymousAssetsStatus: null };
  // A synchronous Compose switch blocks socket close events. Never reuse a
  // health-check connection to the old instance after it has stopped.
  const options = { redirect: "error", signal: AbortSignal.timeout(5000), headers: { Connection: "close" } };
  try {
    const health = await request(url + "api/v1/status", options);
    result.reachable = true;
    const build = health.ok ? await health.json() : null;
    result.operational = build?.status === "operational";
    const response = await request(url + "api/v1/config", options);
    const config = await response.json();
    result.private = response.ok && config.public === false && config.authMode === "password" && !config.staticDemo;
    for (const [route, field] of [["photos", "anonymousPhotosStatus"], ["assets", "anonymousAssetsStatus"]]) {
      const response = await request(url + "api/v1/" + route + "?count=1", options);
      result[field] = response.status;
      await response.body?.cancel();
    }
    result.ok = result.operational && result.private && [401, 403].includes(result.anonymousPhotosStatus) && [401, 403].includes(result.anonymousAssetsStatus);
    if (result.ok && build.brandprism?.guidedAgents === 1 && build.brandprism.assetReview === 1) {
      result.capabilities = { guidedAgents: 1, assetReview: 1 };
    }
    if (!result.ok) result.fix = "Check the port and stop any public instance. Start the private app with node scripts/brandprism-local.mjs start.";
  } catch {
    result.fix = "Check BRANDPRISM_PORT and run node scripts/brandprism-local.mjs start. Retry when startup finishes.";
  }
  return result;
}

async function run(command, args, env = toolEnv, cwd = root) {
  const child = spawn(command, args, { cwd, env, stdio: "inherit" });
  const forward = signal => child.kill(signal);
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
  for (const signal of signals) process.on(signal, forward);
  try {
    await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error(`${command} exited with ${signal ?? code}. Check the preceding output.`));
      });
    });
  } finally {
    for (const signal of signals) process.off(signal, forward);
  }
}

function frontendReady({ assets }) {
  const build = join(assets, "static", "build");
  try {
    const manifest = JSON.parse(readFileSync(join(build, "assets.json"), "utf8"));
    return ["app.js", "app.css"].every(key => manifest[key] && existsSync(join(build, manifest[key])));
  } catch {
    return false;
  }
}

async function main(command) {
  const paths = localPaths();
  if (command === "status" || command === "doctor") {
    const result = command === "status" ? await status(paths) : doctor();
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
    return;
  }
  if (command !== "setup" && command !== "start") throw new Error("Usage: node scripts/brandprism-local.mjs doctor|setup|start|status");
  const report = doctor();
  if (!report.ok) throw new Error(report.checks.filter(check => !check.ok).map(check => check.fix).join(" "));
  process.umask(0o077);
  prepare(paths);
  const setup = command === "setup";
  const deps = existsSync(join(root, "node_modules"));
  if (!deps) await run("npm", ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
  if (setup || !deps || !frontendReady(paths)) await run("npm", ["run", "build", "--workspace", "frontend"]);
  if (setup || !(inspect(paths.binary)?.mode & 0o100)) await run("go", ["build", "-o", paths.binary, "./cmd/photoprism"]);
  console.log(JSON.stringify(setupSummary(paths.url)));
  if (!setup) await run(paths.binary, ["start"], serverEnv(paths), paths.home);
}

// Only the listener and a static, checkout-relative hint belong in setup logs.
export function setupSummary(url) {
  return { ok: true, url, user: "admin", next: "Read .local/brandprism/admin-password privately to sign in." };
}

if (process.argv[1] && resolve(process.argv[1]) === script) {
  main(process.argv[2]).catch(error => {
    console.log(JSON.stringify({ ok: false, error: error.message }));
    process.exitCode = 1;
  });
}

// Run ONLY in an empty, disposable local Docker context with a trusted image
// already loaded. Example with Node 22.18+ and Docker Compose v2:
// node scripts/test/brandprism-live-install.mjs --check sha256:<64 hex digits>
// Repeat with --run to perform the install, upload and stopped reinstall.
// Windows uses PowerShell 7. Unix uses sh or an explicit --pwsh for parity.
// Success stops the generated container. The test never deletes Docker resources.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { status } from "../brandprism-local.mjs";
import { onlyLocalPort } from "../brandprism-docker.mjs";
import { testLibrary } from "../brandprism-rehearsal.mjs";
import { composeFile } from "../installation.mjs";

const run = promisify(execFile);
const project = "brandprism-local", volume = project + "_library";
const url = "http://127.0.0.1:2342/";
const idPattern = /^sha256:[a-f0-9]{64}$/;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
class Refusal extends Error {}

// Linux engines can list unbound EXPOSE entries from the base image as null.
// Verify both the requested bindings and what Docker actually published.
export function verifyPrivateNetwork({ HostConfig, NetworkSettings }) {
  assert.equal(HostConfig.NetworkMode, project + "_default");
  assert.equal(HostConfig.PublishAllPorts, false);
  assert.deepEqual(Object.keys(NetworkSettings.Networks), [project + "_default"]);
  for (const bindings of [HostConfig.PortBindings, NetworkSettings.Ports]) {
    assert.ok(onlyLocalPort(JSON.stringify(bindings), "2342"));
  }
}

export function verifyEmptyEngine(docker, image, tag) {
  if (!idPattern.test(image)) throw new Refusal("Provide the full local image ID.");
  const endpoint = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
  if (!/^unix:\/\/\/.+$/.test(endpoint) && !/^npipe:\/{4}\.\/pipe\/[a-z0-9_.-]+$/i.test(endpoint)) {
    throw new Refusal("Select a local Docker context.");
  }
  if (docker("ps", "-aq") || docker("volume", "ls", "-q") ||
      docker("network", "ls", "--format", "{{.Name}}").split(/\r?\n/).some(name => !["bridge", "host", "none"].includes(name))) {
    throw new Refusal("Use a disposable engine with no containers, volumes or custom networks. Keep existing resources intact.");
  }
  const platform = docker("info", "--format", "{{.OSType}}/{{.Architecture}}");
  const arch = /^linux\/(x86_64|amd64)$/.test(platform) ? "amd64" : /^linux\/(aarch64|arm64)$/.test(platform) ? "arm64" : null;
  if (!arch || docker("image", "inspect", "--format", "{{.Id}} {{.Os}}/{{.Architecture}}", image) !== image + " linux/" + arch) {
    throw new Refusal("Load the trusted Linux image for this engine architecture first.");
  }
  if (docker("image", "ls", "-q", tag)) throw new Refusal("The temporary image tag already exists.");
  return arch;
}

// Run the actual template with a temporary home and local Compose download.
// Disable archive fallback. This rehearsal is for a preloaded image ID only.
export function fixtureInstaller(ext, image, tag, compose, port) {
  assert.ok(["ps1", "sh"].includes(ext) && idPattern.test(image) && /^brandprism-local:[a-f0-9]{64}$/.test(tag));
  assert.ok(Number.isInteger(port) && port > 1023 && port <= 65535 && port !== 2342);
  const base = "http://127.0.0.1:" + port;
  const source = readFileSync(new URL("../brandprism-install." + ext, import.meta.url), "utf8");
  let script = source.replace("__COMPOSE_SHA256__", sha(compose)).replace("__REGISTRY_MODE__", "archives")
    .replace("__IMAGE_TAG__", tag).replace(/__(AMD64|ARM64)_ID__/g, image)
    .replace(/__(AMD64|ARM64)_SHA256__/g, "0".repeat(64))
    .replace("https://github.com/codebase/BrandPrism/releases/download/__RELEASE_TAG__", base);
  if (ext === "sh") {
    script = script.replace("-fsSL --proto '=https' --proto-redir '=https' --max-redirs 5", "-fsS --proto '=http' --noproxy '*'");
    assert.ok(script.includes("release_url='" + base + "'") && script.includes("$release_url/compose.yaml"));
  } else {
    script = script.replace("Join-Path $HOME 'BrandPrism'", "Join-Path $env:BRANDPRISM_TEST_HOME 'BrandPrism'")
      .replaceAll("Invoke-WebRequest -UseBasicParsing", "Invoke-WebRequest -NoProxy -UseBasicParsing")
      .replaceAll("-MaximumRedirection 5", "-MaximumRedirection 0");
    assert.ok(script.includes("$releaseUrl = '" + base + "'") && script.includes("$releaseUrl/compose.yaml"));
    assert.ok(script.includes("$dir = Join-Path $env:BRANDPRISM_TEST_HOME 'BrandPrism'"));
  }
  assert.ok(script.includes(tag));
  assert.doesNotMatch(script, /__[A-Z0-9_]+__|https:\/\/github\.com|https:\/\/brandprism\.app\/compose\.yaml/);
  return script;
}

async function live(image, powershell, checkOnly) {
  if (process.env.DOCKER_HOST) throw new Refusal("Unset DOCKER_HOST and select the disposable local context explicitly.");
  const context = execFileSync("docker", ["context", "show"], { encoding: "utf8", stdio: "pipe" }).trim();
  assert.match(context, /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(COMPOSE_|DOCKER_|HOME$)/i.test(key)));
  env.DOCKER_CONTEXT = context;
  env.DOCKER_CONFIG = resolve(process.env.DOCKER_CONFIG || join(homedir(), ".docker"));
  const docker = (...args) => execFileSync("docker", args, { env, encoding: "utf8", stdio: "pipe" }).trim();
  const index = randomBytes(32).toString("hex"), tag = project + ":" + index;
  const arch = verifyEmptyEngine(docker, image, tag);
  docker("compose", "version");
  const shell = powershell ? "pwsh" : "sh", ext = powershell ? "ps1" : "sh";
  if (powershell) await run(shell, ["-NoProfile", "-NonInteractive", "-Command", "if ($PSVersionTable.PSVersion.Major -lt 7) { exit 1 }"], { env });
  if (checkOnly) return console.log(JSON.stringify({ context, shell, arch, empty: true }));
  const home = mkdtempSync(join(realpathSync(tmpdir()), "brandprism live installer "));
  env.HOME = env.BRANDPRISM_TEST_HOME = home;
  const compose = composeFile("ghcr.io/codebase/brandprism@sha256:" + index, "archives");
  const file = join(home, "BrandPrism", "compose.yaml");
  const installer = join(home, "install." + ext);
  let downloads = 0;
  const server = createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/compose.yaml") return res.writeHead(404).end();
    downloads++;
    res.writeHead(200, { "Content-Type": "application/yaml" }).end(compose);
  });
  await new Promise((ready, fail) => server.once("error", fail).listen(0, "127.0.0.1", ready));
  try {
    writeFileSync(installer, fixtureInstaller(ext, image, tag, compose, server.address().port), { mode: 0o600, flag: "wx" });
    assert.equal(verifyEmptyEngine(docker, image, tag), arch);
    console.log(JSON.stringify({ context, home, arch, tag, project, volume, shell, host: process.platform }));
    docker("image", "tag", image, tag);
    async function install() {
      console.log(downloads ? "Reinstall on the stopped project" : "Install on the empty engine");
      const args = powershell ? ["-NoProfile", "-NonInteractive", "-File", installer] : [installer];
      await run(shell, args, { env, cwd: home, windowsHide: true });
      console.log("Check manifest, project identity and healthy image");
      assert.equal(downloads, 1);
      assert.equal(readFileSync(file, "utf8"), compose);
      const id = docker("ps", "-aq", "--no-trunc");
      assert.match(id, /^[a-f0-9]{64}$/);
      const [app] = JSON.parse(docker("container", "inspect", id));
      const labels = app.Config.Labels;
      assert.equal(labels["com.docker.compose.project"], project);
      assert.equal(relative(file, labels["com.docker.compose.project.config_files"]), "");
      assert.equal(app.Image, image);
      assert.equal(app.State.Health.Status, "healthy");
      console.log("Check private network and persistent volume");
      verifyPrivateNetwork(app);
      assert.deepEqual(app.Mounts.map(m => [m.Type, m.Name, m.Destination, m.RW]), [["volume", volume, "/data", true]]);
      console.log("Check readiness and anonymous access");
      assert.ok((await status({ url })).ok);
      return id;
    }
    const library = testLibrary(url);
    const id = await install();
    console.log("Check administrator sign-in");
    const password = docker("exec", id, "cat", "/data/admin-password");
    assert.ok(/^[a-f0-9]{48}$/.test(password));
    const session = await library.signIn(password);
    console.log("Upload and verify synthetic file");
    const asset = await library.upload(session, "native-install");
    await library.verify(session, asset);
    docker("stop", id);
    const restarted = await install();
    console.log("Verify original file after restart");
    await library.verify(await library.signIn(password), asset);
    docker("stop", restarted);
    console.log("Fresh install, private access, upload, stopped reinstall and SHA-256 readback passed. Test resources retained.");
  } finally {
    server.close();
  }
}

if (import.meta.main) {
  const [flag, image, option, ...rest] = process.argv.slice(2);
  if (!["--run", "--check"].includes(flag) || !idPattern.test(image) || (option !== undefined && option !== "--pwsh") || rest.length) {
    console.error("Usage: node scripts/test/brandprism-live-install.mjs --check|--run sha256:<local-image-id> [--pwsh]");
    process.exitCode = 1;
  } else {
    live(image, process.platform === "win32" || option === "--pwsh", flag === "--check").catch(error => {
      // Child errors, including Docker output, can expose generated credentials.
      console.error(error instanceof Refusal ? error.message :
        "Live installer check failed. Inspect the disposable context. A test app may still be running.");
      process.exitCode = 1;
    });
  }
}

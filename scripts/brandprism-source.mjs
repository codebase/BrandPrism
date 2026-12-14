// Fresh source checkouts only. Never reconcile an existing project or read its credentials.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { localPaths, status } from "./brandprism-local.mjs";
import { onlyLocalPort } from "./brandprism-docker.mjs";

const project = "brandprism";
const file = "compose.brandprism.yaml";
const volume = "brandprism_library";
const tag = "brandprism-app:latest";
const compose = ["compose", "-p", project, "-f", file];
// Only the reviewed, loopback-only source manifest may be launched. Accept Windows checkouts.
const manifest = "11f6be5827bcbdf2c5b1840289ac760cf207b54ab6f917f6986a1c5ed0a3c7f5";
const imageID = /^sha256:[a-f0-9]{64}$/;
const local = /^(?:unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i;

class SetupError extends Error {}
function check(ok, message) {
  if (!ok) throw new SetupError(message);
}

function sourceFile(root) {
  const path = join(root, file);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  check(stat?.isFile() && stat.size < 8192 &&
    createHash("sha256").update(readFileSync(path, "utf8").replaceAll("\r\n", "\n")).digest("hex") === manifest,
  "Expected the original compose.brandprism.yaml from this checkout.");
  check(!lstatSync(join(root, ".env"), { throwIfNoEntry: false }), "Review the checkout’s .env file. Start from a clean checkout without overrides.");
}

function freePort(port) {
  return new Promise((done, fail) => {
    const server = createServer();
    server.once("error", () => fail(new SetupError("Local port unavailable. Set BRANDPRISM_PORT to a free port.")));
    server.listen({ host: "127.0.0.1", port: Number(port), exclusive: true }, () => server.close(done));
  });
}

function engine(root, env, port, execute) {
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) =>
    !/^(COMPOSE_|BUILDX_|BUILDKIT_|DOCKER_DEFAULT_PLATFORM$|BRANDPRISM_PORT$)/i.test(key)));
  clean.COMPOSE_DISABLE_ENV_FILE = "1";
  clean.BRANDPRISM_PORT = port;
  check(!clean.DOCKER_HOST || local.test(clean.DOCKER_HOST), "Select a local Docker engine.");
  function docker(...args) {
    const write = args[0] === "compose" && ["build", "up"].includes(args[compose.length]);
    try {
      const options = { cwd: root, env: clean, windowsHide: true, encoding: "utf8", stdio: write ? "ignore" : "pipe" };
      if (!write) Object.assign(options, { timeout: 15000, killSignal: "SIGKILL" });
      return execute("docker", args, options)?.trim() ?? "";
    } catch {
      throw new SetupError(write ? "Source build or startup failed. Check Docker resources and the source setup guide before retrying." :
        "Docker check failed. Start the local Linux engine and install Docker Compose v2 or newer.");
    }
  }
  check(local.test(docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")), "Select a local Docker context.");
  check(/^linux\/(amd64|x86_64|arm64|aarch64)$/.test(docker("info", "--format", "{{.OSType}}/{{.Architecture}}")),
    "Use Linux containers on AMD64 or ARM64.");
  check(/^v?(?:[2-9]|\d{2,})\./.test(docker("compose", "version", "--short")), "Install Docker Compose v2 or newer.");
  return docker;
}

// Include stopped containers and orphaned data. A fresh project must own neither.
function inventory(docker, root) {
  const containers = filter => docker("ps", "-aq", "--no-trunc", "--filter", filter);
  const id = containers("label=com.docker.compose.project=" + project);
  check((!id || /^[a-f0-9]{64}$/.test(id)) && id === containers("name=^/brandprism-app-1$") &&
    id === containers("label=com.docker.compose.project.config_files=" + join(root, file)) &&
    id === containers("volume=" + volume), "Another project, container or checkout owns this library.");
  const expected = id ? volume : "";
  check(docker("volume", "ls", "-q", "--filter", "name=^" + volume + "$") === expected &&
    docker("volume", "ls", "-q", "--filter", "label=com.docker.compose.project=" + project) === expected,
    "Existing or missing source volume. Locate the original project before continuing.");
  if (!id) {
    check(!docker("network", "ls", "-q", "--filter", "name=^brandprism_default$"), "Existing source network. Review the original project.");
  }
  return { id, image: docker("image", "ls", "--no-trunc", "-q", tag) };
}

function verifyContainer(docker, { id, image }, port, hash) {
  const labels = key => '{{index .Config.Labels "com.docker.compose.' + key + '"}}';
  const format = [
    "{{.Image}}", labels("image"), labels("service"), labels("config-hash"),
    "{{.State.Status}} {{.State.Health.Status}} {{.State.Paused}}",
    '{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}} {{.RW}}{{end}}',
    "{{.HostConfig.NetworkMode}} {{len .NetworkSettings.Networks}} {{.HostConfig.PublishAllPorts}}",
    "{{json .HostConfig.PortBindings}}", "{{json .NetworkSettings.Ports}}",
  ].join("\n");
  const [actual, pinned, service, config, state, mount, network, configured, active] =
    docker("inspect", "--format", format, id).split(/\r?\n/);
  check(state === "running healthy false", "The existing source app is stopped or unhealthy. Review it manually.");
  check(imageID.test(image) && actual === image && pinned === image && service === "app" && config === hash,
    "The existing image or configuration differs. Check the original checkout and BRANDPRISM_PORT.");
  const owner = '{{.Driver}} {{len .Options}} {{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.volume"}}';
  check(mount === "volume " + volume + " /data true" &&
    docker("volume", "inspect", "--format", owner, volume) === "local 0 brandprism library", "Unexpected library volume or driver.");
  check(network === "brandprism_default 1 false" && onlyLocalPort(configured, port) && onlyLocalPort(active, port),
    "Expected only the selected loopback port on the source network.");
}

export async function setupSource(args, {
  root = resolve(import.meta.dirname, ".."), env = process.env, execute = execFileSync, verify = status, ask, checkPort = freePort,
} = {}) {
  check(!args.length || (args.length === 1 && args[0] === "--yes"), "Usage: node scripts/brandprism-source.mjs [--yes]");
  const { port, url } = localPaths(root, env.BRANDPRISM_PORT ?? "2342");
  if (!args.length) {
    check(ask, "Use --yes to start without a terminal prompt.");
    const answer = await ask("Build and start BrandPrism at " + url + " with Docker, or verify this checkout’s running app? [Y/n] ");
    if (!["", "y", "yes"].includes(answer.trim().toLowerCase())) return null;
  }
  sourceFile(root);
  const docker = engine(root, env, port, execute);
  const hash = () => {
    const value = docker(...compose, "config", "--hash", "app").replace(/^app\s+/, "");
    check(/^[a-f0-9]{64}$/.test(value), "Docker Compose could not verify the source configuration.");
    return value;
  };
  const config = hash();
  let current = inventory(docker, root);
  const created = !current.id;
  if (created) {
    if (current.image) {
      const labels = '{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}}';
      check(imageID.test(current.image) && docker("image", "inspect", "--format", labels, current.image) === "brandprism app",
        "The local brandprism-app image belongs to another build.");
    }
    await checkPort(port);
    docker(...compose, "build", "app");
    // Builds can take minutes. Recheck the source and all ownership boundaries before startup.
    sourceFile(root);
    const built = inventory(docker, root);
    check(!built.id && imageID.test(built.image) && hash() === config, "The project changed during the build. Inspect it before continuing.");
    await checkPort(port);
    docker(...compose, "up", "--no-build", "--no-recreate", "--pull", "never", "-d", "--wait", "--wait-timeout", "180", "app");
    current = inventory(docker, root);
    check(current.id && current.image === built.image, "The running project does not match the source build.");
  }
  verifyContainer(docker, current, port, config);
  const health = await verify({ url });
  const supported = health.capabilities?.guidedAgents === 1 && health.capabilities.assetReview === 1;
  const result = {
    ok: health.ok === true && supported, url, setupURL: url + "library/browse?setup=guide", created, project,
    volume, containerID: current.id, imageID: current.image,
  };
  if (supported) result.capabilities = { guidedAgents: 1, assetReview: 1 };
  if (!health.ok) result.fix = "Verify private access and check the local app’s health.";
  else if (!supported) result.fix = "Guided agents and asset review are unverified. Check your build before upgrading.";
  return result;
}

if (import.meta.main) {
  const terminal = process.stdin.isTTY && !process.argv.slice(2).length ? createInterface({ input: process.stdin, output: process.stderr }) : null;
  try {
    const result = await setupSource(process.argv.slice(2), { ask: terminal && (text => terminal.question(text)) });
    if (result) {
      console.log(JSON.stringify(result));
      if (!result.ok) process.exitCode = 1;
      else if (terminal) {
        console.error("Open " + result.setupURL + " and sign in as admin. For first sign-in, read the password privately from this checkout with");
        console.error("docker compose -p brandprism -f compose.brandprism.yaml exec -T app cat /data/admin-password");
        console.error("Change the password after signing in. Never paste it into chat.");
      }
    }
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof SetupError || error.message.startsWith("Set BRANDPRISM_PORT") ?
      error.message : "Could not verify the checkout or local source installation." }));
    process.exitCode = 1;
  } finally {
    terminal?.close();
  }
}

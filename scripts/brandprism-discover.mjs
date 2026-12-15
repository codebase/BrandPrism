// Read-only discovery never invokes Compose or reads credentials or library contents.
import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { localPaths, status } from "./brandprism-local.mjs";

const projects = ["brandprism-local", "brandprism"];
const socket = /^(?:unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i;
const loopback = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::[1-9]\d{0,4})?\/?$/i;
const review = "Check the original BrandPrism project and its library before continuing. Preserve existing data.";

// result exposes a connectable endpoint only after the complete private status check.
function result(state, url, next, extra = {}) {
  return { ok: state === "ready", state, url, endpoint: null, capabilities: null, next, ...extra };
}

// mappedURL accepts only a single running app with a private host binding.
function mappedURL(raw, project) {
  const [identity, ports] = raw.split(/\r?\n/);
  if (identity !== project + " app running") {
    return null;
  }
  try {
    const bindings = JSON.parse(ports);
    const app = bindings?.["2342/tcp"];
    if (!Array.isArray(app) || app.length !== 1 || app[0]?.HostIp !== "127.0.0.1" ||
        typeof app[0].HostPort !== "string" || Object.entries(bindings).some(([key, value]) => key !== "2342/tcp" && value != null)) {
      return null;
    }
    return new URL(localPaths(".", app[0].HostPort).url).href;
  } catch {
    return null;
  }
}

// inventory restricts Docker to a local socket and the two known Compose projects.
function inventory(env, execute) {
  const deadline = Date.now() + 2500;
  const options = { env, encoding: "utf8", windowsHide: true, stdio: "pipe", killSignal: "SIGKILL", maxBuffer: 16384 };
  // docker bounds the whole inspection, including a stalled engine.
  function docker(...args) {
    const timeout = Math.min(1200, deadline - Date.now());
    if (timeout <= 0) {
      throw new Error("Docker timeout");
    }
    return execute("docker", args, { ...options, timeout }).trim();
  }
  try {
    if (env.DOCKER_HOST && !socket.test(env.DOCKER_HOST)) {
      return { unavailable: true };
    }
    const host = docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}");
    if (!socket.test(host)) {
      return { unavailable: true };
    }
    // Pin the checked socket even if the selected Docker context changes during discovery.
    options.env = { ...env, DOCKER_CONTEXT: "", DOCKER_HOST: env.DOCKER_CONTEXT ? host : env.DOCKER_HOST || host };
    const urls = [];
    let stopped = false;
    const format = ['{{index .Config.Labels "com.docker.compose.project"}} {{index .Config.Labels "com.docker.compose.service"}} {{.State.Status}}',
      "{{json .NetworkSettings.Ports}}"].join("\n");
    for (const project of projects) {
      const id = docker("ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=" + project);
      if (!id) {
        continue;
      }
      if (!/^[a-f0-9]{64}$/.test(id)) {
        return { conflict: true };
      }
      const app = docker("inspect", "--type", "container", "--format", format, id);
      if (app.startsWith(project + " app exited") || app.startsWith(project + " app created")) {
        stopped = true;
        continue;
      }
      const url = mappedURL(app, project);
      if (!url) {
        return { conflict: true };
      }
      urls.push(url);
    }
    // Compose labels cover renamed volumes. Recovery snapshots use a separate label and a generated name.
    const volumes = [...projects.map(project => "label=com.docker.compose.project=" + project),
      "name=^brandprism(-local)?_library(_[a-f0-9]{24})?$"];
    const volume = !urls.length && !stopped && volumes.some(filter => docker("volume", "ls", "-q", "--filter", filter));
    return { urls, stopped, volume };
  } catch {
    return { unavailable: true };
  }
}

// installed checks only for native and managed installation markers.
function installed(home, root) {
  const markers = [localPaths(root, "2342").home, ...["compose.yaml", "brandprism.json", "maintenance.lock"].map(name => join(home, name))];
  try {
    return markers.some(path => lstatSync(path, { throwIfNoEntry: false }));
  } catch {
    return true;
  }
}

// probe distinguishes a refused connection from a busy port, redirect or timeout.
async function probe(url, request) {
  let refused = false, config;
  const signal = AbortSignal.timeout(2000);
  const health = await status({ url }, async (target, options) => {
    try {
      const response = await request(target, { ...options, signal });
      if (target.endsWith("/config") && response.ok) {
        config = await response.clone().json();
      }
      return response;
    } catch (error) {
      refused = (error?.cause?.code ?? error?.code) === "ECONNREFUSED";
      throw error;
    }
  });
  if (!health.ok) {
    if (!health.reachable && refused) {
      return null;
    }
    return result("blocked", url, "This port is busy or the server failed private BrandPrism checks. Verify the app, port and access settings.");
  }
  if (config?.siteUrl && (!URL.canParse(config.siteUrl) || new URL(config.siteUrl).href !== url)) {
    return result("blocked", url, "Use the library’s configured loopback URL, including the exact hostname and port.");
  }
  if (config?.disable?.mcp) {
    return result("blocked", url, "MCP is disabled on this library. Ask the owner to check its settings.");
  }
  if (!health.capabilities) {
    return result("upgrade_required", url, "Confirm this is BrandPrism and review an upgrade for guided agents and asset review.");
  }
  return result("ready", url, "Use this library and request owner approval before connecting an agent.",
    { endpoint: url + "api/v1/mcp", capabilities: health.capabilities });
}

// discover checks an explicit loopback URL or the standard, configured and known Docker ports.
export async function discover({
  url, env = process.env, request = fetch, execute = execFileSync,
  root = resolve(import.meta.dirname, ".."), home = join(homedir(), "BrandPrism"),
} = {}) {
  if (url !== undefined) {
    if (typeof url !== "string" || !loopback.test(url) || !URL.canParse(url)) {
      return result("blocked", null, "Provide a loopback HTTP or HTTPS root URL without credentials, query or fragment.");
    }
    const base = new URL(url).href;
    return await probe(base, request) ?? result("blocked", base, "Check the selected URL and start the existing library if it is stopped.");
  }

  const standard = localPaths(root, "2342").url;
  const urls = new Set([standard]);
  try {
    if (env.BRANDPRISM_PORT !== undefined) {
      urls.add(new URL(localPaths(root, env.BRANDPRISM_PORT).url).href);
    }
  } catch {
    return result("blocked", null, "Set BRANDPRISM_PORT to an integer from 1 to 65535.");
  }
  const docker = inventory(env, execute);
  if (docker.conflict) {
    return result("blocked", null, "Verify the existing Docker app and its loopback-only port binding. " + review);
  }
  for (const base of docker.urls ?? []) {
    urls.add(base);
  }
  const checks = await Promise.all([...urls].map(base => probe(base, request)));
  const libraries = checks.filter(check => check?.ok || check?.state === "upgrade_required");
  if (libraries.length > 1) {
    return result("ambiguous", null, "Select the intended library using its explicit loopback URL.", { urls: libraries.map(check => check.url) });
  }
  if (libraries.length) {
    return libraries[0];
  }
  const busy = checks.find(Boolean);
  if (busy) {
    return busy;
  }
  if (docker.stopped) {
    return result("blocked", null, "A BrandPrism container is stopped. " + review);
  }
  if (docker.volume || docker.urls?.length || installed(home, root)) {
    return result("blocked", null, "An existing installation or library was found. " + review);
  }
  if (docker.unavailable) {
    return result("blocked", null, "Check the local Docker engine or specify an existing loopback URL.");
  }
  if (urls.size > 1) {
    return result("blocked", null, "Check BRANDPRISM_PORT or specify the intended library URL.");
  }
  return result("absent", standard, "Get approval before installing a new private BrandPrism library.");
}

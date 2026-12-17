// Manage the public release. The development checkout and hosted edition use other projects.
import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createWriteStream, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { pipeline } from "node:stream/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { composeFile } from "./installation.mjs";
import { status } from "./brandprism-local.mjs";
import { onlyLocalPort } from "./brandprism-docker.mjs";
import { copyWorkspace, resetRecoveredAccess } from "./recovery-volume.mjs";

const standard = { project: "brandprism-local", port: "2342", firstVolume: "brandprism-local_library", url: "http://127.0.0.1:2342/" };
const distribution = "https://github.com/codebase/BrandPrism/releases/download/";
const catalog = "https://raw.githubusercontent.com/codebase/BrandPrism/main/docker/brandprism/release.json";
const allowed = new Set(["github.com", "raw.githubusercontent.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"]);
const digest = /^sha256:[a-f0-9]{64}$/;
const version = /^v(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})(?:-preview\.(0|[1-9]\d{0,5}))?$/;
const bundled = JSON.parse(readFileSync(new URL("../docker/brandprism/release.json", import.meta.url)));
const hash = data => createHash("sha256").update(data).digest("hex");
const random = () => randomBytes(12).toString("hex");
const inspect = file => lstatSync(file, { throwIfNoEntry: false });

// The original quick installers saved only compose.yaml. Keep their reviewed
// bytes independent of changes to the checkout's Compose template and pins.
const firstPreview = archivedRelease("v0.1.0-preview.1", "d2a1ff550e40020312833921750260e5f94d48f7ee2f6ebf49d2033eb78bf76a");
const archived = [
  firstPreview,
  archivedRelease("v0.1.0-preview.2", "68f0cdb3567bf035c9fdd55719abfcc92439027d4e94fe68e162bca1ad4aa3b2"),
  archivedRelease("v0.1.0-preview.3", "7cb8b4fd8a9e54db11d6f911545c6d83ca1bafcbd4873d0648faba5bcc29878d"),
  archivedRelease("v0.1.0-preview.4", "e4891bd5a8d0b7c8da58673daea3bed903e778a48e6f925e8c2328fb470eecbb"),
];
export const rehearsalBaselines = Object.freeze([firstPreview.release.version, "v0.1.0-preview.3", "v0.1.0-preview.4"]);

// archivedRelease normalizes Git checkout line endings only, never installed files.
function archivedRelease(tag, sha256) {
  const path = "../docker/brandprism/release-history/" + tag;
  const release = validate(JSON.parse(readFileSync(new URL(path + ".json", import.meta.url))));
  const compose = readFileSync(new URL(path + ".yaml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  check(release.version === tag && hash(compose) === sha256 && compose.includes("    image: " + image(release) + "\n"),
    "Check the archived release and its Compose checksum.");
  return { release, compose };
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function validate(release) {
  check(release && typeof release.version === "string" && version.test(release.version) && release.delivery === "archives" &&
    typeof release.index === "string" && digest.test(release.index), "Unsupported BrandPrism release.");
  for (const arch of ["arm64", "amd64"]) {
    check(typeof release[arch]?.id === "string" && digest.test(release[arch].id) &&
      typeof release[arch].sha256 === "string" && /^[a-f0-9]{64}$/.test(release[arch].sha256), "Missing image ID or checksum.");
  }
  // Only persist fields used by the installer. Extra catalog metadata would
  // otherwise grow each saved recovery point beyond the local state limit.
  const imageRecord = ({ id, sha256 }) => ({ id, sha256 });
  return {
    version: release.version, delivery: release.delivery, index: release.index,
    amd64: imageRecord(release.amd64), arm64: imageRecord(release.arm64),
  };
}

// Preview numbers precede the stable version of the same release.
function numbers(tag) {
  const [, major, minor, patch, preview] = version.exec(tag);
  return [+major, +minor, +patch, preview === undefined ? Infinity : +preview];
}

function newer(candidate, current) {
  const a = numbers(candidate);
  const b = numbers(current);
  const i = a.findIndex((n, i) => n !== b[i]);
  return i >= 0 && a[i] > b[i];
}

function image(release) {
  return standard.project + ":" + release.index.slice(7);
}

// The release rehearsal exercises the same switch and recovery paths on a
// distinct project and loopback port. Never take isolation settings from state.
function layout(rehearsal, home) {
  if (rehearsal === undefined) return standard;
  const { id, port, from = firstPreview.release.version } = rehearsal ?? {};
  check(typeof id === "string" && /^[a-f0-9]{16}$/.test(id) && Number.isInteger(port) &&
    port >= 1024 && port <= 65535 && port !== 2342 && typeof home === "string" && home &&
    resolve(home) !== join(homedir(), "BrandPrism"),
    "Rehearsal requires a separate project, directory and loopback port.");
  const baseline = archived.find(row => row.release.version === from)?.release;
  check(baseline && rehearsalBaselines.includes(from),
    "Choose a pinned rehearsal baseline from " + rehearsalBaselines.join(", ") + ".");
  const project = "brandprism-check-" + id;
  return { project, port: String(port), firstVolume: project + "_library", url: "http://127.0.0.1:" + port + "/", baseline };
}

function sameRelease(a, b) {
  return a.version === b.version && a.index === b.index &&
    ["amd64", "arm64"].every(arch => a[arch].id === b[arch].id && a[arch].sha256 === b[arch].sha256);
}

// baseManifest pins historical image identities even for supplied state or catalog records.
function baseManifest(release) {
  const prior = archived.find(row => row.release.version === release.version || row.release.index === release.index);
  if (!prior) return composeFile("ghcr.io/codebase/brandprism@" + release.index, release.delivery);
  check(sameRelease(prior.release, release), "Release metadata conflicts with an archived image.");
  return prior.compose;
}

// Only image digests from the catalog reach Compose. Never execute a downloaded script or YAML file.
export function manifest(target) {
  return renderManifest(target, standard);
}

function renderManifest({ release, volume }, installation) {
  validate(release);
  const { project, firstVolume, port, url } = installation;
  check(typeof volume === "string" && (volume === firstVolume || (volume.startsWith(firstVolume + "_") &&
    /^[a-f0-9]{24}$/.test(volume.slice(firstVolume.length + 1)))), "Unexpected data volume.");
  let base = baseManifest(release);
  if (installation !== standard) {
    base = base.replace(/^name: brandprism-local\n/, "name: " + project + "\n")
      .replace('"127.0.0.1:2342:2342"', '"127.0.0.1:' + port + ':2342"')
      .replace('PHOTOPRISM_SITE_URL: "' + standard.url + '"', 'PHOTOPRISM_SITE_URL: "' + url + '"');
    check(base.startsWith("name: " + project + "\n") && base.includes('"127.0.0.1:' + port + ':2342"') &&
      base.includes('PHOTOPRISM_SITE_URL: "' + url + '"'), "Check the isolated Compose layout.");
  }
  check(base.endsWith("volumes:\n  library:\n"), "Review the updated Compose volume declaration.");
  return volume === firstVolume ? base : base + "    external: true\n    name: " + volume + "\n";
}

async function response(request, target, timeout) {
  const signal = AbortSignal.timeout(timeout);
  for (let i = 0; i < 6; i++) {
    const next = new URL(target);
    check(next.protocol === "https:" && allowed.has(next.host) && !next.username && !next.password, "Unexpected release host.");
    const reply = await request(next.href, { redirect: "manual", signal });
    if (reply.status === 200 && reply.body) return reply.body;
    await reply.body?.cancel();
    const location = reply.headers.get("location");
    check(location && [301, 302, 303, 307, 308].includes(reply.status), "Release download failed. Check that this version has been published.");
    target = new URL(location, next);
  }
  throw new Error("Too many release redirects.");
}

async function metadata(request, location) {
  const chunks = [];
  let length = 0;
  for await (const chunk of await response(request, location, 30000)) {
    length += chunk.length;
    check(length <= 65536, "Release metadata is too large.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function prepareImage({ docker, request, home, arch }, release) {
  const expected = hash(manifest({ release, volume: standard.firstVolume }));
  const tag = image(release);
  const row = release[arch];
  if (!docker("image", "ls", "-q", tag)) {
    const base = distribution + release.version + "/";
    const name = "brandprism-linux-" + arch + ".tar.gz";
    const sums = (await metadata(request, base + "SHA256SUMS")).trim().split(/\r?\n/);
    check(sums.includes(expected + "  compose.yaml") && sums.includes(row.sha256 + "  " + name),
      "Release checksums disagree with this checkout. Review the release before updating.");
    const file = join(home, "image-" + random() + ".tar.gz");
    const sha = createHash("sha256");
    try {
      const body = await response(request, base + name, 30 * 60 * 1000);
      await pipeline(body, async function* (chunks) {
        let bytes = 0;
        for await (const chunk of chunks) {
          bytes += chunk.length;
          check(bytes <= 8 * 1024 ** 3, "Image archive exceeds 8 GiB.");
          sha.update(chunk);
          yield chunk;
        }
      }, createWriteStream(file, { flags: "wx", mode: 0o600 }));
      check(sha.digest("hex") === row.sha256, "Image archive checksum mismatch.");
      docker("load", "-i", file);
    } finally {
      if (inspect(file)) unlinkSync(file);
    }
  }
  check(docker("image", "inspect", "--format", "{{.Id}}", tag) === row.id, "Image ID mismatch. Check your local Docker image.");
}

function localDocker(home) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^COMPOSE_/i.test(name)));
  return (...args) => {
    // Bound read-only startup probes. A stalled daemon must not strand the
    // maintenance lock. Never interrupt a volume copy or migration on a timer.
    const probe = args[0] === "context" || args[0] === "info" || (args[0] === "compose" && args[1] === "version");
    const options = { cwd: home, env, windowsHide: true, encoding: "utf8", stdio: "pipe" };
    if (probe) Object.assign(options, { timeout: 15000, killSignal: "SIGKILL" });
    let timedOut;
    try {
      return execFileSync("docker", args, options).trim();
    } catch (error) {
      // Keep the Docker response and its stderr out of the public error chain.
      timedOut = probe && error.code === "ETIMEDOUT";
    }
    throw new Error(timedOut
      ? "Docker did not answer within 15 seconds. Check the local engine and retry."
      : "Docker operation failed. Check the local engine and review the setup guide.");
  };
}

function owned(path, { directory = false } = {}) {
  const stat = inspect(path);
  check(stat && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1) &&
    (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & 0o022))), "Unsafe path or permissions. Review " + path);
}

function atomic(file, text) {
  const stage = file + "." + random();
  writeFileSync(stage, text, { flag: "wx", mode: 0o600, flush: true });
  renameSync(stage, file);
}

function engine(docker) {
  const local = /^(?:unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/i;
  check(!process.env.DOCKER_HOST || local.test(process.env.DOCKER_HOST), "Select a local Docker engine.");
  check(local.test(docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}")), "Select a local Docker context.");
  docker("compose", "version");
  const [os, cpu] = docker("info", "--format", "{{.OSType}}/{{.Architecture}}").split("/");
  const arch = ["arm64", "aarch64"].includes(cpu) ? "arm64" : ["amd64", "x86_64"].includes(cpu) ? "amd64" : null;
  check(os === "linux" && arch, "Start Docker with Linux containers on ARM64 or AMD64.");
  return arch;
}

// Verify the known app image and mounted data before maintenance and after each start.
function verifyContainer(docker, id, target, arch, installation, pending) {
  check(/^[a-f0-9]{12,64}$/.test(id), "Expected one BrandPrism app container.");
  const format = ['{{.Image}} {{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}} {{.RW}}{{end}}',
    "{{.HostConfig.NetworkMode}}", "{{.HostConfig.PublishAllPorts}}", "{{json .HostConfig.PortBindings}}",
    "{{.State.Running}}", "{{json .NetworkSettings.Ports}}", "{{len .NetworkSettings.Networks}}", "{{.State.Status}}"].join("\n");
  const [info, network, publishAll, configured, running, active, networks, status] = docker("inspect", "--format", format, id).split(/\r?\n/);
  check([target, pending].some(item => item && info === item.release[arch].id + " volume " + item.volume + " /data true"),
    "The app has a different image or data volume.");
  check(network === installation.project + "_default" && publishAll === "false" && onlyLocalPort(configured, installation.port) &&
    (running === "false" ? ["0", "1"].includes(networks) : running === "true" && networks === "1" && onlyLocalPort(active, installation.port)),
  "Expected only the private loopback port on the project network.");
  return { stopped: running === "false" && (status === "exited" || status === "created") };
}

// A rollback can leave both the current and backup volumes on the first preview.
// Keep the displaced release available for its offline reset command.
function recoveryImage(state, target, arch, installation) {
  const candidates = [installation === standard ? bundled : firstPreview.release, state.current.release, target.release];
  if (state.previous && state.previous !== target) {
    renderManifest(state.previous, installation);
    candidates.push(state.previous.release);
  }
  const legacy = firstPreview.release;
  // Neither a new tag nor extra catalog fields can make the legacy binary capable.
  const capable = release => newer(release.version, legacy.version) &&
    ![legacy.amd64.id, legacy.arm64.id].includes(release[arch].id);
  // A second historical switch can displace the last compatible volume. Keep
  // its verified reset binary as a fallback, independent of snapshot retention.
  const saved = state.recoveryRelease === undefined ? null : validate(state.recoveryRelease);
  if (saved) {
    baseManifest(saved);
    check(capable(saved), "Invalid saved recovery release.");
    for (const other of candidates) {
      if (other.version === saved.version || other.index === saved.index) {
        check(sameRelease(other, saved), "Saved recovery release conflicts with installed metadata.");
      }
    }
  }
  let selected;
  for (const candidate of candidates) {
    if (!capable(candidate)) continue;
    if (!selected || newer(candidate.version, selected.version)) selected = candidate;
  }
  selected ??= saved;
  check(selected, "The first preview cannot reset workspace access. Use a reviewed release with recovery support.");
  return selected;
}

// The copy runs with the application's UID, no network, a read-only source, and a fresh data volume.
function cloneVolume(docker, from, release, arch, installation) {
  const volume = installation.firstVolume + "_" + random();
  check(!docker("volume", "ls", "-q", "--filter", "name=^" + volume + "$"), "Unexpected existing destination.");
  check(!docker("ps", "-q", "--filter", "volume=" + from.volume), "Another container is writing to the source volume.");
  check(docker("volume", "create", "--label", "brandprism.snapshot=true", volume) === volume, "Could not create a private snapshot.");
  copyWorkspace(docker, from.volume, volume, from.release[arch].id);
  return { release, volume };
}

export async function manage(command, options = {}) {
  const { home = join(homedir(), "BrandPrism"), request = fetch, verify = status, docker = localDocker(home) } = options;
  const installation = layout(options.rehearsal, options.home);
  const { project, firstVolume, url } = installation;
  const render = target => renderManifest(target, installation);
  check(["install", "update", "watch", "backup", "rollback", "restore", "recover", "status"].includes(command), "Unknown release operation.");
  if (["rollback", "restore", "recover"].includes(command)) check(options.confirm, "Confirm the volume switch with --confirm.");
  if (command === "install" && !inspect(home)) mkdirSync(home, { mode: 0o700 });
  owned(home, { directory: true });
  const lock = join(home, "maintenance.lock");
  check(!inspect(lock), "Another operation may be running. Check maintenance.lock and the setup guide.");
  writeFileSync(lock, String(process.pid), { flag: "wx", mode: 0o600 });
  try {
    const arch = engine(docker);
    const file = join(home, "compose.yaml");
    const metadataFile = join(home, "brandprism.json");
    const initial = { release: validate(installation.baseline ?? bundled), volume: firstVolume };
    const read = path => {
      owned(path);
      check(inspect(path).size < 65536, "Unexpected installer file size.");
      return readFileSync(path, "utf8");
    };
    const save = value => {
      const data = JSON.stringify(value, null, 2) + "\n";
      check(Buffer.byteLength(data) < 65536, "Installation metadata exceeds the supported size.");
      atomic(metadataFile, data);
    };
    const compose = (...args) => docker("compose", "-p", project, "-f", "compose.yaml", ...args);
    const available = name => {
      if (docker("volume", "ls", "-q", "--filter", "name=^" + name + "$") !== name) return false;
      check(docker("volume", "inspect", "--format", "{{.Driver}} {{len .Options}}", name) === "local 0",
        "Use an unmodified local volume with no driver options.");
      return true;
    };
    const projectContainer = () => {
      const id = docker("ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project=" + project);
      const app = docker("ps", "-aq", "--no-trunc", "--filter", "label=com.docker.compose.project.config_files=" + file,
        "--filter", "label=com.docker.compose.service=app");
      check(id === app && (!id || /^[a-f0-9]{64}$/.test(id)), "Another Compose project owns this installation.");
      return id;
    };
    const containers = projectContainer();
    const checkWriter = (target, owner = "") => {
      const writer = docker("ps", "-q", "--no-trunc", "--filter", "volume=" + target.volume);
      check(!writer || writer === owner, "Another container is using the installed library.");
      if (writer) verifyContainer(docker, writer, target, arch, installation);
      return Boolean(writer);
    };
    check(!inspect(join(home, ".env")), "Review the existing .env file before continuing.");
    let state;
    let adopting = false;
    if (inspect(metadataFile)) {
      state = JSON.parse(read(metadataFile));
      check(state.schema === 1 && state.arch === arch, "Check the installed version and Docker architecture.");
    } else {
      check(command === "install" || (command === "update" && inspect(file)), "Run install first to check and register the pinned release.");
      if (!inspect(file)) {
        check(!containers && !available(firstVolume) && readdirSync(home).length === 1, "Existing project or files found. Locate the original installation.");
        state = { schema: 1, arch, current: initial, firstRun: true };
      } else {
        const actual = read(file);
        const release = archived.find(row => render({ release: row.release, volume: firstVolume }) === actual)?.release ??
          (actual === render(initial) ? initial.release : null);
        check(release, "Unknown Compose file. Restore an exact generated release before continuing.");
        check(available(firstVolume), "Missing data volume. Refusing to initialize a new library from an existing Compose file.");
        const labels = docker("volume", "inspect", "--format", '{{index .Labels "com.docker.compose.project"}} {{index .Labels "com.docker.compose.volume"}}', firstVolume);
        check(labels === project + " library", "The existing volume does not belong to the generated installation.");
        adopting = true;
        state = { schema: 1, arch, current: { release, volume: firstVolume }, firstRun: false };
      }
    }
    const old = state.current;
    const config = render(old);
    if (state.pending) {
      check(command === "recover", "Interrupted maintenance. Review the state and use recover --confirm.");
      const actual = read(file);
      const pending = render(state.pending);
      check(actual === config || actual === pending, "Unexpected interrupted installation manifest.");
    } else {
      check(command !== "recover", "No interrupted operation.");
      if (inspect(file)) check(read(file) === config, "Unexpected Compose file. Review local changes before continuing.");
      else check(state.firstRun && command === "install", "Missing installed Compose file.");
    }
    const hadVolume = available(old.volume);
    // During recovery Compose may still point at either side of the switch.
    if (containers) verifyContainer(docker, containers, old, arch, installation, state.pending);
    const inUse = hadVolume && checkWriter(old, containers);
    const adoptingRunning = adopting && inUse;
    check(!adopting || command === "install" || inUse, "Run install first to verify and start the stopped installation.");
    if (state.firstRun) check(command === "install", "Finish the interrupted installation with install.");
    else if (!hadVolume) check(["rollback", "restore", "recover"].includes(command), "Missing data volume. Use an existing recovery point. Refusing to initialize a new library.");
    let capabilities;
    const report = () => ({
      ok: true, url, version: state.current.release.version, volume: state.current.volume,
      ...(capabilities ? { capabilities } : {}),
      backup: state.backup?.volume, rollback: state.previous?.volume, automaticUpdatesPaused: Boolean(state.hold)
    });
    const health = async () => {
      const result = await verify({ url });
      check(result.ok, "The app failed its private access checks.");
      capabilities = result.capabilities;
    };
    const running = target => verifyContainer(docker, compose("ps", "-q", "app"), target, arch, installation);
    const start = async (target = old) => {
      if (!state.firstRun) check(available(target.volume), "Missing data volume. Refusing to initialize a new library.");
      compose("config", "--quiet");
      // A failed copy can mean a new writer appeared after the original app stopped.
      // Only an idempotent install may find the verified app already running.
      checkWriter(target, command === "install" ? containers : "");
      try {
        compose("up", "--no-build", "-d", ...(command === "install" || command === "backup" ? [] : ["--force-recreate"]), "--wait", "--wait-timeout", "180");
        running(target);
        await health();
      } catch (error) {
        if (command === "install") compose("stop", "app");
        throw error;
      }
    };
    const prepare = release => prepareImage({ docker, request, home, arch }, release);
    if (adoptingRunning) {
      // Register a healthy quick installation in place, without a restart.
      running(old);
      await health();
      await prepare(old.release);
      save(state);
      if (command === "install") return report();
    }
    if (command === "status") {
      running(old);
      await health();
      return report();
    }
    if (command === "install") {
      await prepare(old.release);
      // An interrupted first run can regenerate a missing manifest. A lone
      // Compose file must still be treated as an existing quick installation.
      save(state);
      if (!inspect(file)) atomic(file, config);
      await start();
      state.firstRun = false;
      save(state);
      return report();
    }

    let target = old;
    if (command === "watch" || command === "update") {
      if (command === "watch" && state.hold) return report();
      if (!adoptingRunning) {
        running(old);
        await health();
      }
      const release = validate(JSON.parse(await metadata(request, catalog)));
      if (!newer(release.version, old.release.version)) return report();
      if (command === "watch") {
        check(numbers(release.version)[0] === numbers(old.release.version)[0] &&
          (!release.version.includes("-preview.") || old.release.version.includes("-preview.")), "A major or preview release needs a manual update.");
      }
      target = { release };
    } else if (command === "rollback" || command === "restore") {
      target = command === "rollback" ? state.previous : state.backup;
      check(target, "No matching recovery point.");
      render(target);
      check(target.volume !== old.volume && available(target.volume), "Recovery volume is missing or already active.");
    } else if (command === "backup") running(old);

    const historical = command === "rollback" || command === "restore";
    // Reset using a current binary even when targeting a pre-recovery release.
    // This offline command never starts the server or runs migrations.
    const recoveryRelease = historical && recoveryImage(state, target, arch, installation);
    if (hadVolume) await prepare(old.release);
    if (target !== old) await prepare(target.release);
    if (historical && recoveryRelease !== target.release && (!hadVolume || recoveryRelease !== old.release)) {
      await prepare(recoveryRelease);
    }
    const resume = async () => {
      const failedClone = !hadVolume && state.pending.volume !== old.volume;
      const candidate = failedClone && projectContainer();
      compose("stop", "app");
      // With no original to restart, Compose cannot reconcile a failed restore.
      // Detach only its verified stopped app. Retain the clone and every snapshot.
      if (failedClone) {
        const id = projectContainer();
        check(id === candidate, "The pending app changed during recovery.");
        if (id) {
          check(![firstVolume, state.previous?.volume, state.backup?.volume].includes(state.pending.volume) &&
            !available(old.volume) && available(state.pending.volume) &&
            verifyContainer(docker, id, state.pending, arch, installation).stopped, "Expected a stopped recovery clone.");
          checkWriter(state.pending);
          docker("rm", id);
          check(!projectContainer(), "Another app appeared during recovery.");
        }
      }
      atomic(file, config);
      if (hadVolume) await start();
      delete state.pending;
      state.hold = true;
      save(state);
    };
    if (command === "recover") {
      await resume();
      check(hadVolume, "The original volume is missing. Restore an existing snapshot with restore --confirm.");
      return report();
    }

    // Downloads may take a while. Repeat the ownership check before downtime.
    if (hadVolume) checkWriter(old, containers);
    if (historical) checkWriter(target);
    // Durable intent lets recover restart the unmigrated volume after interruption.
    state.pending = old;
    save(state);
    try {
      compose("stop", "app");
      if (command === "backup") {
        state.backup = cloneVolume(docker, old, old.release, arch, installation);
      } else {
        state.pending = cloneVolume(docker, historical ? target : old, target.release, arch, installation);
        if (historical) resetRecoveredAccess(docker, state.pending.volume, recoveryRelease[arch].id);
        save(state);
        atomic(file, render(state.pending));
      }
      await start(state.pending);
    } catch (failure) {
      // Keep both volumes even if the fallback itself fails.
      try {
        await resume();
      } catch {
        throw new Error("Recovery is incomplete. All volumes were retained. Check Docker, then use recover --confirm.");
      }
      check(hadVolume, "Restore failed. The original volume is missing. The recovery point is retained.");
      throw new Error("Maintenance failed. Previous image and data are active. Automatic updates are paused.", { cause: failure });
    }
    if (command !== "backup") {
      if (hadVolume) state.previous = old;
      if (historical) state.recoveryRelease = validate(recoveryRelease);
      state.current = state.pending;
      state.hold = command !== "update" && command !== "watch";
    }
    delete state.pending;
    save(state);
    if (historical) return { ...report(), accessReset: true, next: "Read the new admin password privately, change it, and review members, agents and shares." };
    return report();
  } finally {
    unlinkSync(lock);
  }
}

export async function onboarding(ask) {
  const answer = (await ask("Create or verify the private library in ~/BrandPrism on port 2342? [Y/n] ")).trim().toLowerCase();
  if (!["", "yes", "y"].includes(answer)) return null;
  const goal = (await ask("What would you like to do first? [1] Organize assets  [2] Connect an agent  [3] Restore files  ")).trim();
  return ({
    "2": "After signing in, follow the owner authorization steps in docs/brandprism/setup.md#connect-an-agent.",
    "3": "Keep the original library untouched. See docs/brandprism/setup.md#restore-into-an-empty-library.",
  })[goal] ?? "Open All Assets → Managed Files to add a logo or campaign document. Version history starts enabled.";
}

async function run(args) {
  const [command = "install", option] = args;
  check(args.length < 3 && (!option || (command === "install" && option === "--yes") ||
    (["recover", "rollback", "restore"].includes(command) && option === "--confirm")), "Unknown option. See docs/brandprism/setup.md.");
  let guide;
  if (command === "install" && !option) {
    check(process.stdin.isTTY, "For a noninteractive install, use install --yes.");
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
      guide = await onboarding(text => rl.question(text));
      if (!guide) return;
    } finally {
      rl.close();
    }
  }
  for (;;) {
    const result = await manage(command, { confirm: option === "--confirm" });
    console.log(JSON.stringify(result));
    if (guide) {
      console.error("Open " + result.url + " and sign in as admin. In a private terminal inside ~/BrandPrism, read the initial password with");
      console.error("docker compose -p brandprism-local -f compose.yaml exec -T app cat /data/admin-password");
      console.error("Change it after sign-in and keep it out of chat and logs.");
      console.error(guide.includes("#connect-an-agent") && !result.capabilities
        ? "This build does not advertise guided agent setup. See docs/brandprism/setup.md for a separate current source build on another port."
        : guide);
    }
    if (command !== "watch" || result.automaticUpdatesPaused) break;
    await sleep(24 * 60 * 60 * 1000);
  }
}

if (import.meta.main) {
  run(process.argv.slice(2)).catch(error => {
    // Docker output and network responses can contain private values.
    const message = error instanceof SyntaxError ? "Invalid release or local state. Check the release and the installation directory." : error.message;
    console.error(JSON.stringify({ ok: false, error: message }));
    process.exitCode = 1;
  });
}

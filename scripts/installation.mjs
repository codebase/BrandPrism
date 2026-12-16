import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const read = file => readFileSync(resolve(root, file), "utf8").replaceAll("\r\n", "\n");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

export function composeFile(image, delivery) {
  assert.match(image, /^ghcr\.io\/codebase\/brandprism@sha256:[0-9a-f]{64}$/);
  assert(["archives", "registry"].includes(delivery));
  const reference = delivery === "archives" ? "brandprism-local:" + image.split(":").at(-1) + "\n    pull_policy: never" : image;
  const local = read("compose.brandprism.yaml");
  const compose = local
    .replace(/^name: brandprism\n/, "name: brandprism-local\n")
    .replace("    build:\n      context: .\n      dockerfile: docker/brandprism/Dockerfile", "    image: " + reference)
    .replaceAll("${BRANDPRISM_PORT:-2342}", "2342");
  assert(compose.startsWith("name: brandprism-local\n"));
  assert(compose.includes("    image: " + reference + "\n"));
  assert(compose.includes('"127.0.0.1:2342:2342"'));
  assert.doesNotMatch(compose, /\$[a-zA-Z_{]|build:|PHOTOPRISM_ADMIN_PASSWORD:/);
  return compose;
}

// The published skill ZIP includes a DOS timestamp and Unix file mode.
// Normalize a temporary copy so different checkouts reproduce the release.
function skillArchive(bytes) {
  const cwd = mkdtempSync(resolve(tmpdir(), "brandprism-skill-"));
  try {
    const entry = "brandprism/SKILL.md";
    const file = resolve(cwd, entry);
    mkdirSync(resolve(cwd, "brandprism"));
    writeFileSync(file, bytes);
    chmodSync(file, 0o644);
    const stamp = new Date("2026-12-13T14:49:10Z");
    utimesSync(file, stamp, stamp);
    return execFileSync("zip", ["-q", "-X", "-", entry], {
      cwd, env: { ...process.env, TZ: "UTC", COPYFILE_DISABLE: "1", ZIPOPT: "" }
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Keep the original installer bytes for the published preview checksums.
export function installerTemplate(version, ext) {
  assert(["sh", "ps1"].includes(ext));
  return /^v0\.1\.0-preview\.[123]$/.test(version)
    ? read("scripts/release/preview-1-3/install." + ext + ".txt")
    : read("scripts/brandprism-install." + ext);
}

// Publish the same bytes with the installers and the corresponding GitHub release.
export function installationFiles(output) {
  const image = read("docker/brandprism/image.txt").trim();
  const release = JSON.parse(read("docker/brandprism/release.json"));
  assert.equal(image, "ghcr.io/codebase/brandprism@" + release.index);
  assert.match(release.version, /^v\d+\.\d+\.\d+(-preview\.\d+)?$/);
  const files = new Map();
  const compose = composeFile(image, release.delivery);
  const values = {
    COMPOSE_SHA256: sha256(compose),
    REGISTRY_MODE: release.delivery,
    RELEASE_TAG: release.version,
    IMAGE_TAG: "brandprism-local:" + release.index.slice(7)
  };
  const checksums = [];
  for (const arch of ["amd64", "arm64"]) {
    const entry = release[arch];
    assert.match(entry.id, /^sha256:[0-9a-f]{64}$/);
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    values[arch.toUpperCase() + "_ID"] = entry.id;
    values[arch.toUpperCase() + "_SHA256"] = entry.sha256;
    checksums.push(entry.sha256 + "  brandprism-linux-" + arch + ".tar.gz");
  }
  files.set("compose.yaml", compose);
  for (const ext of ["sh", "ps1"]) {
    let script = installerTemplate(release.version, ext);
    for (const [key, value] of Object.entries(values)) {
      const token = "__" + key + "__";
      assert.equal(script.split(token).length, 2, "Check " + token + " in " + ext);
      script = script.replace(token, value);
    }
    assert.doesNotMatch(script, /__[A-Z0-9_]+__/);
    files.set("install." + ext, script);
  }
  // The live agent guide and toolkit can advance without modifying published app archives.
  const archived = ["v0.1.0-preview.1", "v0.1.0-preview.2", "v0.1.0-preview.3"].includes(release.version) && "scripts/release/" + release.version + "/";
  files.set("llms.txt", read(archived ? archived + "llms.txt" : "scripts/llms.txt"));
  files.set("SKILL.md", Buffer.from(read(archived ? archived + "SKILL.md" : "skills/brandprism/SKILL.md")));
  files.set("brandprism-skill.zip", skillArchive(files.get("SKILL.md")));
  for (const [file, bytes] of files) checksums.push(sha256(bytes) + "  " + file);
  files.set("SHA256SUMS", checksums.join("\n") + "\n");
  for (const [file, bytes] of files) writeFileSync(resolve(output, file), bytes);
}

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { writeToolkit } from "../brandprism-toolkit.mjs";

const packager = new URL("../brandprism-toolkit.mjs", import.meta.url);
const entries = [
  "LICENSE", "scripts/llms.txt", "AGENTS.md", "SKILL.md", "compose.brandprism.yaml", "docker/brandprism/image.txt", "docker/brandprism/release.json",
  "docker/brandprism/release-history/v0.1.0-preview.1.json", "docker/brandprism/release-history/v0.1.0-preview.1.yaml",
  "docker/brandprism/release-history/v0.1.0-preview.2.json", "docker/brandprism/release-history/v0.1.0-preview.2.yaml",
  "docker/brandprism/release-history/v0.1.0-preview.3.json", "docker/brandprism/release-history/v0.1.0-preview.3.yaml",
  "docker/brandprism/release-history/v0.1.0-preview.4.json", "docker/brandprism/release-history/v0.1.0-preview.4.yaml",
  "scripts/brandprism.mjs", "scripts/installation.mjs", "scripts/recovery-volume.mjs",
  ...["agent", "connect", "discover", "docker", "grid", "import", "local", "mcp", "pair", "scan", "stdio", "storage-check", "verify", "zip"]
    .map(name => "scripts/brandprism-" + name + ".mjs"),
].sort();

// fixture extracts the toolkit outside the checkout with no installed dependencies.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "brandprism toolkit "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const output = join(root, "downloads");
  const kit = writeToolkit(output);
  execFileSync("unzip", ["-q", kit.archive, "-d", root], { env: {} });
  return { output, cwd: join(root, "brandprism"), ...kit };
}

test("the agent download contains only reviewed runtime files and runs independently of the checkout", async t => {
  const { cwd, output, archive, checksum, sha256 } = fixture(t);
  const files = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8", env: {} });
  assert.deepEqual(files.trimEnd().split("\n"), entries.map(file => "brandprism/" + file));
  assert.deepEqual(readdirSync(output).sort(), ["brandprism-agent.zip", "brandprism-agent.zip.sha256"]);
  assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), sha256);
  assert.equal(readFileSync(checksum, "utf8"), sha256 + "  brandprism-agent.zip\n");
  assert.equal(readFileSync(join(cwd, "AGENTS.md"), "utf8"),
    readFileSync(new URL("../AGENTS.md", import.meta.url), "utf8").replaceAll("\r\n", "\n"));
  assert.equal(readFileSync(join(cwd, "SKILL.md"), "utf8"),
    readFileSync(new URL("../../skills/brandprism/SKILL.md", import.meta.url), "utf8").replaceAll("\r\n", "\n"));

  const help = execFileSync("./scripts/brandprism-agent.mjs", ["--help"], {
    cwd, env: { PATH: dirname(process.execPath) }, encoding: "utf8",
  });
  assert.match(help, /brandprism/i);
  const plan = JSON.parse(execFileSync("./scripts/brandprism-agent.mjs", ["storage", "s3"], {
    cwd, env: { PATH: dirname(process.execPath) }, encoding: "utf8",
  }));
  assert.equal(plan.state, "storage_plan");
  assert.equal(plan.quick_install, false);
  assert.equal(plan.applied, false);
  for (const file of entries.filter(path => path.endsWith(".mjs"))) {
    await import(pathToFileURL(join(cwd, file)));
  }
  const { manifest } = await import(pathToFileURL(join(cwd, "scripts/brandprism.mjs")));
  const release = JSON.parse(readFileSync(join(cwd, "docker/brandprism/release.json")));
  const compose = manifest({ release, volume: "brandprism-local_library" });
  assert.ok(compose.includes("image: brandprism-local:" + release.index.slice(7)));
  assert.match(compose, /127\.0\.0\.1:2342:2342/);
});

test("the CLI reproduces archive bytes despite checkout metadata, ZIP options, extra files and stale downloads", t => {
  const { cwd, archive, output, checksum, sha256 } = fixture(t);
  const original = readFileSync(archive);
  const script = "scripts/brandprism-toolkit.mjs";
  copyFileSync(packager, join(cwd, script));
  const skill = join(cwd, "skills/brandprism");
  mkdirSync(skill, { recursive: true });
  renameSync(join(cwd, "AGENTS.md"), join(cwd, "scripts/AGENTS.md"));
  renameSync(join(cwd, "SKILL.md"), join(skill, "SKILL.md"));
  const cli = join(cwd, "scripts/brandprism-agent.mjs");
  writeFileSync(cli, readFileSync(cli, "utf8").replaceAll("\n", "\r\n"));
  chmodSync(cli, 0o600);
  for (const path of ["AGENTS.md", ".env", "brandprism.json", "scripts/brandprism-private.mjs", "docker/brandprism/release-history/extra.json"]) {
    writeFileSync(join(cwd, path), "private fixture");
  }
  execFileSync("zip", ["-q", archive, ".env"], { cwd, env: {} });
  const env = { TZ: "Pacific/Honolulu", ZIPOPT: "-j", ZIP: "-j", BRANDPRISM_MCP_TOKEN: "private fixture" };
  const result = execFileSync(process.execPath, [script, output], { cwd, env });
  assert.deepEqual(JSON.parse(result), { archive, checksum, sha256 });
  assert.deepEqual(readFileSync(archive), original);

  renameSync(cli, cli + ".bak");
  symlinkSync(join(cwd, ".env"), cli);
  const failure = spawnSync(process.execPath, [script, output], { cwd, env, encoding: "utf8" });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /regular toolkit input/);
  assert.deepEqual(readFileSync(archive), original);
  assert.deepEqual(readdirSync(output).sort(), ["brandprism-agent.zip", "brandprism-agent.zip.sha256"]);
});

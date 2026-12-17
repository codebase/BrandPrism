import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const filename = "brandprism-agent.zip";
const stamp = new Date("2026-12-13T14:49:10Z");

// Keep the runtime allowlist independent of the checkout's other files and release downloads.
const files = [
  "LICENSE",
  "scripts/llms.txt",
  "scripts/AGENTS.md",
  "skills/brandprism/SKILL.md",
  "compose.brandprism.yaml",
  "docker/brandprism/image.txt",
  "docker/brandprism/release.json",
  "docker/brandprism/release-history/v0.1.0-preview.1.json",
  "docker/brandprism/release-history/v0.1.0-preview.1.yaml",
  "docker/brandprism/release-history/v0.1.0-preview.2.json",
  "docker/brandprism/release-history/v0.1.0-preview.2.yaml",
  "docker/brandprism/release-history/v0.1.0-preview.3.json",
  "docker/brandprism/release-history/v0.1.0-preview.3.yaml",
  "docker/brandprism/release-history/v0.1.0-preview.4.json",
  "docker/brandprism/release-history/v0.1.0-preview.4.yaml",
  "scripts/brandprism-agent.mjs",
  "scripts/brandprism-connect.mjs",
  "scripts/brandprism-discover.mjs",
  "scripts/brandprism-docker.mjs",
  "scripts/brandprism-grid.mjs",
  "scripts/brandprism-import.mjs",
  "scripts/brandprism-local.mjs",
  "scripts/brandprism-mcp.mjs",
  "scripts/brandprism-pair.mjs",
  "scripts/brandprism-scan.mjs",
  "scripts/brandprism-stdio.mjs",
  "scripts/brandprism-storage-check.mjs",
  "scripts/brandprism-verify.mjs",
  "scripts/brandprism-zip.mjs",
  "scripts/brandprism.mjs",
  "scripts/installation.mjs",
  "scripts/recovery-volume.mjs",
];

// stageFile normalizes the text, Unix mode and DOS timestamp recorded in the ZIP.
function stageFile(directory, name) {
  const source = join(root, name);
  if (!lstatSync(source).isFile() || realpathSync(source) !== source) {
    throw new Error("Expected a regular toolkit input at " + name);
  }
  const text = readFileSync(source, "utf8").replaceAll("\r\n", "\n");
  const entry = "brandprism/" + (name.endsWith(".md") ? basename(name) : name);
  const target = join(directory, entry);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text);
  chmodSync(target, text.startsWith("#!") ? 0o755 : 0o644);
  utimesSync(target, stamp, stamp);
  return entry;
}

// writeToolkit builds a fresh agent ZIP and its standalone SHA-256 checksum.
export function writeToolkit(outputDir) {
  const output = resolve(outputDir);
  mkdirSync(output, { recursive: true });
  const cwd = mkdtempSync(join(output, ".brandprism-toolkit-"));
  try {
    const entries = files.map(name => stageFile(cwd, name)).sort();
    // Info-ZIP normally merges with an existing archive and honors ZIPOPT.
    execFileSync("zip", ["-q", "-X", "-MM", filename, ...entries], {
      cwd, env: { TZ: "UTC", LC_ALL: "C", COPYFILE_DISABLE: "1" },
    });
    const staged = join(cwd, filename);
    const sha256 = createHash("sha256").update(readFileSync(staged)).digest("hex");
    writeFileSync(staged + ".sha256", sha256 + "  " + filename + "\n");
    const archive = join(output, filename);
    const checksum = archive + ".sha256";
    renameSync(staged, archive);
    renameSync(staged + ".sha256", checksum);
    return { archive, checksum, sha256 };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const [output, ...extra] = process.argv.slice(2);
  if (!output || output.startsWith("-") || extra.length) {
    console.error("Usage: node scripts/brandprism-toolkit.mjs <output-directory>");
    process.exitCode = 1;
  } else {
    console.log(JSON.stringify(writeToolkit(output)));
  }
}

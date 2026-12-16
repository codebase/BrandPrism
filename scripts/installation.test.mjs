import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeFile, installationFiles, installerTemplate } from "./installation.mjs";

test("the new volume checks ship from Preview 4 without changing earlier release downloads", () => {
  for (const ext of ["sh", "ps1"]) {
    const active = readFileSync(new URL("./brandprism-install." + ext, import.meta.url), "utf8").replaceAll("\r\n", "\n");
    assert.match(active, /Missing data volume/);
    for (const version of ["v0.1.0-preview.4", "v0.1.0-preview.10", "v0.1.0"]) {
      assert.equal(installerTemplate(version, ext), active);
    }
    for (const patch of [1, 2, 3]) {
      assert.notEqual(installerTemplate("v0.1.0-preview." + patch, ext), active);
    }
  }
});

test("the published library requires a pinned image and keeps private local defaults", () => {
  const name = "ghcr.io/codebase/brandprism";
  const image = name + "@sha256:" + "7".repeat(64);
  for (const invalid of [name + ":latest", image + "\n  other: test", image.replace("codebase","other")]) {
    assert.throws(() => composeFile(invalid, "archives"));
  }
  const compose = composeFile(image, "archives");
  assert.ok(compose.includes("image: brandprism-local:" + "7".repeat(64)));
  assert.match(compose, /pull_policy: never/);
  assert.ok(composeFile(image, "registry").includes("image: " + image));
  assert.throws(() => composeFile(image, "unknown"));
  assert.match(compose, /127\.0\.0\.1:2342:2342/);
  assert.doesNotMatch(compose, /BRANDPRISM_PORT|build:|PHOTOPRISM_ADMIN_PASSWORD:/);
  assert.match(compose, /PHOTOPRISM_PUBLIC: "false"/);
  assert.match(compose, /PHOTOPRISM_AUTH_MODE: password/);
  assert.match(compose, /library:\/data/);
  for (const path of ["photos", "assets"]) assert.ok(compose.includes("/api/v1/" + path + "?count=1"));
});

test("installers, checksums and portable agent skill agree with the actual downloads", t => {
  const out = mkdtempSync(join(tmpdir(), "brandprism-downloads-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  installationFiles(out);
  const read = file => readFileSync(join(out, file));
  const hash = file => createHash("sha256").update(read(file)).digest("hex");
  const sums = read("SHA256SUMS").toString().trim().split("\n");
  const release = JSON.parse(readFileSync(new URL("../docker/brandprism/release.json", import.meta.url), "utf8"));
  if (release.version === "v0.1.0-preview.3") {
    assert.equal(hash("SHA256SUMS"), "6be056b3ffbabd473de4222e74cdf1a26ceb150633c05d2f83eaf05a478fa087");
    assert.ok(read("SKILL.md").includes(release.version) && read("llms.txt").includes(release.version));
  }
  if (release.version === "v0.1.0-preview.1") {
    assert.equal(hash("SHA256SUMS"), "277c672dc22116ab93882acede7de2b1ffbbd86297051ac54583c14e6776e2ab");
  }
  if (release.version === "v0.1.0-preview.2") {
    assert.equal(hash("SHA256SUMS"), "ee0318134d8caf90738009041b01822f49546f94e0dbde74e9a6dd8ef4e7cabb");
    assert.ok(read("SKILL.md").includes(release.version) && read("llms.txt").includes(release.version));
  }
  for (const file of ["compose.yaml", "SKILL.md", "brandprism-skill.zip", "llms.txt", "install.sh", "install.ps1"]) {
    assert.ok(sums.includes(hash(file) + "  " + file));
  }
  for (const file of ["install.sh", "install.ps1"]) {
    assert.ok(read(file).includes(hash("compose.yaml")));
    assert.doesNotMatch(read(file).toString(), /__[A-Z0-9_]+__/);
    for (const arch of ["amd64", "arm64"]) {
      const sum = sums.find(line => line.endsWith("  brandprism-linux-" + arch + ".tar.gz"));
      assert.ok(read(file).includes(sum.slice(0, 64)));
    }
  }
  assert.deepEqual(execFileSync("unzip", ["-p", join(out, "brandprism-skill.zip"), "brandprism/SKILL.md"]), read("SKILL.md"));
});

// Assemble a new catalog only from already verified archive sidecars.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { installationFiles } from "./installation.mjs";
import { writeToolkit } from "./brandprism-toolkit.mjs";

export function catalog(version, index, read) {
  assert.match(version, /^v\d+\.\d+\.\d+(-preview\.\d+)?$/);
  assert.match(index, /^sha256:[a-f0-9]{64}$/);
  const release = { version, delivery: "archives", index };
  for (const arch of ["amd64", "arm64"]) {
    const file = "brandprism-linux-" + arch + ".tar.gz";
    assert.equal(read(file + ".index"), index + "\n");
    const id = read(file + ".id").trimEnd();
    const sha256 = read(file + ".sha256").slice(0, 64);
    assert.match(id, /^sha256:[0-9a-f]{64}$/);
    assert.match(sha256, /^[0-9a-f]{64}$/);
    assert.equal(read(file + ".sha256"), sha256 + "  " + file + "\n");
    release[arch] = { id, sha256 };
  }
  assert.notEqual(release.amd64.id, release.arm64.id);
  assert.notEqual(release.amd64.sha256, release.arm64.sha256);
  return release;
}

// Run in the disposable release checkout only. Never advance the live catalog here.
if (import.meta.main) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.GITHUB_REPOSITORY, "codebase/BrandPrism");
  assert.equal(process.env.GITHUB_REF, "refs/heads/main");
  const { RELEASE, INDEX, RUNNER_TEMP } = process.env;
  const release = catalog(RELEASE, INDEX, name => readFileSync(join(RUNNER_TEMP, "sidecars", name), "utf8"));
  const out = join(RUNNER_TEMP, "downloads");
  mkdirSync(out);
  for (const dir of ["docker/brandprism", out]) {
    writeFileSync(join(dir, "image.txt"), "ghcr.io/codebase/brandprism@" + INDEX + "\n");
    writeFileSync(join(dir, "release.json"), JSON.stringify(release, null, 2) + "\n");
  }
  installationFiles(out);
  writeToolkit(out);
}

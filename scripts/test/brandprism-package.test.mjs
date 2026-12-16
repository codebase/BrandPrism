import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../brandprism-package.mjs";

test("draft packaging rejects mixed releases, architectures and malformed sidecars", () => {
  const tag = "v0.1.0-preview.4";
  const index = "sha256:" + "0".repeat(64);
  const files = {};
  for (const [arch, hex] of [["arm64", "a"], ["amd64", "b"]]) {
    const file = "brandprism-linux-" + arch + ".tar.gz";
    files[file + ".id"] = "sha256:" + hex.repeat(64) + "\n";
    files[file + ".sha256"] = hex.repeat(64) + "  " + file + "\n";
    files[file + ".index"] = index + "\n";
  }
  const render = (overrides = {}) => catalog(tag, index, key => ({ ...files, ...overrides })[key]);
  assert.equal(render().arm64.sha256, "a".repeat(64));
  const name = "brandprism-linux-arm64.tar.gz";
  for (const [suffix, value] of [["index", "sha256:" + "c".repeat(64) + "\n"], ["id", "invalid"],
    ["id", "sha256:" + "b".repeat(64)], ["sha256", "a".repeat(64) + "  other\n"], ["sha256", ""]]) {
    assert.throws(() => render({ [name + "." + suffix]: value }));
  }
  assert.throws(() => catalog("main", index, key => files[key]));
  assert.throws(() => catalog(tag, "latest", key => files[key]));
});

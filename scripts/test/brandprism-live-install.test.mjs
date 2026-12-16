import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { composeFile } from "../installation.mjs";
import { fixtureInstaller, verifyEmptyEngine } from "./brandprism-live-install.mjs";

const image = "sha256:" + "1".repeat(64);
const index = "2".repeat(64);
const tag = "brandprism-local:" + index;
const compose = composeFile("ghcr.io/codebase/brandprism@sha256:" + index, "archives");

// The preflight must use read-only probes, including stopped containers.
function engine(replies = {}) {
  const answers = {
    "context inspect --format {{.Endpoints.docker.Host}}": "unix:///var/run/docker.sock",
    "ps -aq": "", "volume ls -q": "", "network ls --format {{.Name}}": "none\nhost\nbridge",
    "info --format {{.OSType}}/{{.Architecture}}": "linux/x86_64",
    ["image inspect --format {{.Id}} {{.Os}}/{{.Architecture}} " + image]: image + " linux/amd64",
    ["image ls -q " + tag]: "",
    ...replies,
  };
  return (...args) => {
    const key = args.join(" ");
    assert.ok(Object.hasOwn(answers, key), "Unexpected Docker command");
    return answers[key];
  };
}

test("live installer preflight accepts local Linux engines only when their architecture matches the trusted image", () => {
  assert.equal(verifyEmptyEngine(engine(), image, tag), "amd64");
  assert.equal(verifyEmptyEngine(engine({
    "context inspect --format {{.Endpoints.docker.Host}}": "npipe:////./pipe/docker_engine",
    "info --format {{.OSType}}/{{.Architecture}}": "linux/aarch64",
    ["image inspect --format {{.Id}} {{.Os}}/{{.Architecture}} " + image]: image + " linux/arm64",
  }), image, tag), "arm64");
  assert.throws(() => verifyEmptyEngine(engine(), "latest", tag), /full local image ID/);
  for (const endpoint of ["ssh://host", "tcp://host:2376", "npipe:////remote/pipe/docker_engine", "unix://remote", ""]) {
    assert.throws(() => verifyEmptyEngine(engine({
      "context inspect --format {{.Endpoints.docker.Host}}": endpoint,
    }), image, tag), /local Docker context/);
  }
  for (const platform of ["linux/arm64", "windows/amd64", "linux/386"]) {
    assert.throws(() => verifyEmptyEngine(engine({
      "info --format {{.OSType}}/{{.Architecture}}": platform,
    }), image, tag), /architecture/);
  }
});

test("live installer refuses occupied engines and tag collisions before touching anything", () => {
  for (const replies of [
    { "ps -aq": "stopped" }, { "volume ls -q": "unrelated" },
    { "network ls --format {{.Name}}": "none\nhost\nbridge\nother" },
  ]) assert.throws(() => verifyEmptyEngine(engine(replies), image, tag), /disposable engine/);
  assert.throws(() => verifyEmptyEngine(engine({ ["image ls -q " + tag]: "existing" }), image, tag), /already exists/);
});

for (const ext of ["ps1", "sh"]) {
  test("live " + ext + " template keeps pinned Compose and ID checks and uses only the loopback fixture", () => {
    const script = fixtureInstaller(ext, image, tag, compose, 24716);
    const hash = createHash("sha256").update(compose).digest("hex");
    assert.ok(script.includes(hash) && script.includes(tag) && script.includes(image));
    assert.ok(compose.includes("image: " + tag + "\n    pull_policy: never"));
    assert.ok(script.includes("'http://127.0.0.1:24716'"));
    assert.match(script, /\$release_?[Uu]rl\/compose\.yaml/);
    assert.doesNotMatch(script, /--max-redirs 5|-MaximumRedirection 5/);
    assert.match(script, ext === "sh" ? /--proto '=http' --noproxy '\*'/ : /Invoke-WebRequest -NoProxy/);
    assert.doesNotMatch(script, /github\.com|https:\/\/brandprism\.app\/compose\.yaml|docker (?:volume rm|rm |system prune)/);
    assert.throws(() => fixtureInstaller(ext, image, tag, compose, "other.host"));
  });
}

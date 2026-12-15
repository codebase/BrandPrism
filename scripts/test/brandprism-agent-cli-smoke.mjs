// Only called with a disposable library and the synthetic owner from agent-smoke.
// Test the helper as an external process. No admin credentials enter its environment.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";

async function launch(entry, args, test) {
  const child = spawn(process.execPath, [entry, ...args], {
    timeout: 45000, killSignal: "SIGKILL", stdio: "pipe",
    env: { PATH: process.env.PATH, HOME: tmpdir(), SystemRoot: process.env.SystemRoot },
  });
  const done = once(child, "exit");
  function reader(input) {
    const lines = createInterface({ input })[Symbol.asyncIterator]();
    return async () => {
      const { value } = await lines.next();
      assert.ok(value, "Agent process closed before returning a result");
      return JSON.parse(value);
    };
  }
  try {
    await test(reader(child.stdout), reader(child.stderr), data => child.stdin.write(JSON.stringify(data) + "\n"));
    child.stdin.end();
    assert.deepEqual(await done, [0, null]);
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
  }
}

async function smokeImport(dir, read, send) {
  // Verify that the published installer includes scoped duplicate checks.
  let cursor, upload;
  do {
    send({ op: "tools", cursor });
    const { result } = await read();
    upload = result.tools.find(tool => tool.name === "upload_asset");
    cursor = result.nextCursor;
  } while (!upload && cursor);
  assert.ok(upload);
  assert.equal(upload.inputSchema.properties.import_path?.type, "string");

  const source = join(dir, "artwork");
  await mkdir(join(source, "Media"), { recursive: true });
  const files = ["Label.svg", "Media/Logo.svg"];
  for (const [index, name] of files.entries()) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="${index + 8}"/></svg>`;
    await writeFile(join(source, name), svg);
  }
  const request = { op: "import", source, folder: "Test/Launch" };
  send(request);
  const { result: preview } = await read();
  assert.equal(preview.state, "preview");
  assert.match(preview.plan, /^[0-9a-f]{64}$/);
  assert.deepEqual(preview.files.map(item => item.path), files);
  assert.deepEqual(preview.files.map(item => item.destination), files.map(name => request.folder + "/" + name));
  assert.deepEqual(preview.skipped, []);

  async function submit(journal, duplicate) {
    send({ ...request, plan: preview.plan, submit: true, journal: join(dir, journal) });
    const { result } = await read();
    assert.equal(result.state, "complete");
    assert.deepEqual(result.receipts.map(item => item.path), files);
    for (const receipt of result.receipts) {
      assert.equal(receipt.approval_state, "in_review");
      assert.equal(receipt.duplicate, duplicate);
      send({ op: "status", receipt });
      assert.equal((await read()).result.approval_state, "in_review");
    }
    return result.receipts.map(({ uid, version_uid }) => ({ uid, version_uid }));
  }
  const originals = await submit("first", false);
  assert.notEqual(originals[0].uid, originals[1].uid);
  // A new journal forces a second trip to the library instead of replaying local receipts.
  assert.deepEqual(await submit("repeat", true), originals);
  console.log("Verified nested folder preview, human review receipts and duplicate detection across journals.");
}

export async function smokeCLI(entry, { profile, url, kit, approve, file }) {
  const dir = await mkdtemp(join(tmpdir(), "brandprism-profile-"));
  const path = join(dir, "brandprism.json");
  async function handoff(message, saved) {
    assert.equal(message.state, "owner_required");
    assert.equal(message.url, url);
    assert.match(message.owner_url, /^http:\/\/127\.0\.0\.1:\d+\/connect\/[\w-]+$/);
    const owner = new URL(message.owner_url);
    const page = await fetch(owner);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Connect your agent/);
    const response = await fetch(owner, {
      method: "POST", redirect: "manual", headers: { Origin: owner.origin },
      body: new URLSearchParams(saved ? {} : { profile: JSON.stringify(profile) }),
    });
    assert.equal(response.status, 303);
    const redirect = response.headers.get("location");
    assert.ok(redirect.startsWith(url + "api/v1/oauth/authorize?"));
    await approve(redirect);
  }
  try {
    await launch(entry, ["start", "--url", url, "--session", "--colors", "--save-profile", path], async (read, errors, send) => {
      await handoff(await read());
      const result = await read();
      assert.equal(result.state, "connected");
      assert.equal(result.brand_uid, kit.UID);
      assert.equal(result.colors.primary, "#1AB7FF");
      assert.deepEqual(JSON.parse(await readFile(path, "utf8")), profile);
      send({ name: "list_brands" });
      assert.deepEqual((await read()).result.items.map(b => b.uid), [kit.UID]);
      send({ op: "submit", file, fields: { title: "CLI proof", expected_kit_revision: result.kit_revision } });
      const { result: receipt } = await read();
      assert.equal(receipt?.approval_state, "in_review");
      send({ op: "status", receipt });
      assert.equal((await read()).result.approval_state, "in_review");
      await smokeImport(dir, read, send);
      send({ op: "close" });
    });
    await launch(entry, ["stdio", "--profile", path], async (read, errors, send) => {
      const rpc = (id, method, params = {}) => send({ jsonrpc: "2.0", id, method, params });
      rpc(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fixture", version: "1" } });
      assert.ok((await read()).result.capabilities.tools);
      rpc(undefined, "notifications/initialized");
      rpc(2, "tools/list");
      await handoff(await errors(), true);
      const { result } = await read();
      assert.ok(result.tools.some(tool => tool.name === "get_brand_kit" && tool.inputSchema.properties.brand_uid));
      rpc(3, "tools/call", { name: "get_brand_kit", arguments: { brand_uid: kit.UID } });
      assert.equal((await read()).result.structuredContent.primary_color, "#1AB7FF");
    });
    console.log("Verified owner handoff, CLI session, review receipt, saved profile and fresh MCP stdio discovery.");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectBrandPrism } from "../brandprism-mcp.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const endpoint = "http://127.0.0.1:2342/api/v1/mcp";
const size = 128 * 1024;
const payload = Buffer.alloc(size + 3, 42);
const asset = { uid: "asset", current_version_uid: "version", size_bytes: payload.length };

async function fixture(t, handler) {
  const dir = mkdtempSync(join(tmpdir(), "brandprism-transfer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.href, endpoint);
    assert.equal(options.redirect, "error");
    assert.equal(options.headers.Authorization, "Bearer fixture");
    if (options.method === "DELETE") return new Response(null, { status: 204 });
    const { id, method, params } = JSON.parse(options.body);
    if (method === "initialize") {
      return Response.json({ id, result: { protocolVersion: "2025-03-26" } }, { headers: { "mcp-session-id": "session" } });
    }
    assert.equal(options.headers["Mcp-Session-Id"], "session");
    if (method === "notifications/initialized") return new Response(null, { status: 202 });
    const result = method === "tools/list" ? { tools: [{ name: "download_asset" }] } :
      { structuredContent: handler(params.name, params.arguments) };
    return new Response("event: message\ndata: " + JSON.stringify({ id, result }) + "\n\n");
  });
  return { file: join(dir, "draft.png"), client: await connectBrandPrism(endpoint, "fixture") };
}

test("rejects insecure remote endpoints, embedded credentials, queries and non-MCP paths before sending tokens", async t => {
  const network = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected network call"));
  for (const value of ["http://remote.example/api/v1/mcp", "https://user:pass@remote.example/api/v1/mcp", endpoint + "?q=x", endpoint + "/bad"]) {
    await assert.rejects(connectBrandPrism(value, "fixture"), /trusted HTTPS/);
  }
  assert.equal(network.mock.callCount(), 0);
});

function chunk(offset) {
  return { version_uid: "version", size_bytes: payload.length, sha256: hash(payload),
    next_offset: offset ? 0 : size, data_base64: payload.subarray(offset, offset + size).toString("base64") };
}

test("a download verifies every offset and the full hash, then writes once", async t => {
  const { file, client } = await fixture(t, (name, input) => {
    assert.equal(name, "download_asset");
    assert.equal(input.version_uid, "version");
    return chunk(input.offset);
  });
  assert.deepEqual(await client.tools(), ["download_asset"]);
  assert.deepEqual(await client.download(asset, file), { bytes: payload.length, sha256: hash(payload) });
  assert.deepEqual(readFileSync(file), payload);
  await assert.rejects(client.download(asset, file), { code: "EEXIST" });
  await client.close();
});

for (const bad of [{ version_uid: "later" }, { next_offset: 5 }, { sha256: "0".repeat(64) }]) {
  test("no partial output when the server changes " + Object.keys(bad)[0], async t => {
    const { file, client } = await fixture(t, (_, input) => ({ ...chunk(input.offset), ...bad }));
    await assert.rejects(client.download(asset, file), /changed|SHA-256/);
    assert(!existsSync(file));
  });
}

test("pinned versions use the upload continuation and require a review receipt", async t => {
  let offset = 0;
  const { file, client } = await fixture(t, (name, input) => {
    assert.equal(name, "create_asset_version");
    assert.equal(input.uid, "asset");
    assert.equal(input.expected_version_uid, "version");
    assert.equal(input.file_name, "draft.png");
    assert.equal(input.sha256, hash(payload));
    assert.equal(input.offset, offset);
    assert.equal(input.upload_id, offset ? "transfer" : undefined);
    const data = Buffer.from(input.data_base64, "base64");
    assert.deepEqual(data, payload.subarray(offset, offset + size));
    offset += data.length;
    return input.more ? { next_offset: offset, upload_id: "transfer" } :
      { uid: "asset", version_uid: "new", approval_state: "in_review" };
  });
  writeFileSync(file, payload);
  await assert.rejects(client.submit(file, { uid: "asset" }), /both/);
  const receipt = await client.submit(file, { uid: "asset", expected_version_uid: "version" });
  assert.equal(receipt.version_uid, "new");
  assert.equal(offset, payload.length);
  await client.close();
});

test("an approved response is never treated as a submission for review", async t => {
  const { file, client } = await fixture(t, () => ({ uid: "asset", version_uid: "new", approval_state: "approved" }));
  writeFileSync(file, "draft");
  await assert.rejects(client.submit(file, { title: "Homepage" }), /review receipt/);
});

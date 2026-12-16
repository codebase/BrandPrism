import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { PassThrough, Readable, Writable } from "node:stream";
import test from "node:test";
import { connectBrandPrism } from "../brandprism-mcp.mjs";
import { frames, serveStdio } from "../brandprism-stdio.mjs";

const clientInfo = { name: "fixture", version: "1.0" };
const init = { protocolVersion: "2025-11-25", capabilities: {}, clientInfo };
const kit = {
  name: "get_brand_kit", description: "Read the assigned kit.",
  inputSchema: { type: "object", required: ["brand_uid"], properties: { brand_uid: { type: "string" } } },
  outputSchema: { type: "object" }, annotations: { readOnlyHint: true },
};
const preview = { name: "preview_asset", description: "Inspect a PNG.", inputSchema: { type: "object" } };
const source = { uid: "a000000000000001", version_uid: "v000000000000001" };
const meta = { ...source, mime_type: "image/png", width: 1, height: 1 };
const image = {
  type: "image", mimeType: "image/png",
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
};

// line encodes a request or notification as a single stdio frame.
function line(id, method, params) {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
}

const ready = line(0, "initialize", init) + line(undefined, "notifications/initialized");

// exchange collects only complete JSON-RPC responses and checks for accidental diagnostics.
async function exchange(client, ...chunks) {
  let text = "";
  const output = new Writable({
    write(chunk, encoding, done) {
      text += chunk;
      done();
    },
  });
  await serveStdio(client, { input: Readable.from(chunks), output });
  assert.doesNotMatch(text, /private|Bearer|session-id|Authorization|_meta/i);
  if (!text) {
    return [];
  }
  assert.ok(text.endsWith("\n"));
  return text.slice(0, -1).split("\n").map(value => JSON.parse(value));
}

// fixture exercises the real HTTP client against an in-memory JSON and SSE endpoint.
async function fixture(t, respond) {
  const requests = [], deleted = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "DELETE") {
      deleted.push(options.headers["Mcp-Session-Id"]);
      return new Response(null, { status: 204 });
    }
    const { id, method, params } = JSON.parse(options.body);
    if (method === "initialize") {
      return Response.json({ id, result: { protocolVersion: "2025-03-26" } }, { headers: { "mcp-session-id": "private-session" } });
    }
    if (method === "notifications/initialized") {
      return new Response(null, { status: 202 });
    }
    requests.push({ method, params });
    const result = respond(method, params);
    if (result instanceof Response) {
      return result;
    }
    return new Response("event: message\ndata: " + JSON.stringify({ id, result }) + "\n\n");
  });
  const client = await connectBrandPrism("https://library.example/api/v1/mcp", "private-token");
  return { client, requests, deleted };
}

test("negotiates tools only, avoids HTTP before discovery and closes on EOF", async t => {
  const client = { toolPage: t.mock.fn(), callTool: t.mock.fn(), close: t.mock.fn() };
  const replies = await exchange(client,
    line(1, "server/discover"), line(2, "ping"), line(3, "tools/list"), line(4, "initialize", {}),
    line(5, "initialize", { ...init, protocolVersion: "future" }), line(6, "tools/list"),
    line(undefined, "notifications/initialized"), line(7, "initialize", init),
    line(undefined, "tools/call", { name: "upload_asset" }), line(8, "resources/list"),
    line(9, "prompts/get"), line("ok", "ping"));
  assert.deepEqual(replies.map(item => item.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, "ok"]);
  assert.deepEqual(replies.map(item => item.error?.code),
    [-32601, undefined, -32002, -32602, undefined, -32002, -32600, -32601, -32601, undefined]);
  assert.deepEqual(replies[4].result, {
    protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "brandprism", version: "1.0" },
  });
  assert.deepEqual(replies.at(-1), { jsonrpc: "2.0", id: "ok", result: {} });
  assert.equal(client.toolPage.mock.callCount(), 0);
  assert.equal(client.callTool.mock.callCount(), 0);
  assert.equal(client.close.mock.callCount(), 1);
});

test("forwards granted descriptors, opaque cursors and exact arguments without credentials or host metadata", async t => {
  const args = { brand_uid: "b000000000000001" };
  const content = [{ type: "text", text: "Studio\nBlue" }];
  const structuredContent = { revision: 2, primary_color: "#1255EE" };
  const _meta = { request: "private" };
  const { client, requests, deleted } = await fixture(t, (method, params) => {
    if (method === "tools/list") {
      return params.cursor ? { tools: [preview] } : { tools: [{ ...kit, _meta }], nextCursor: "opaque/1==", _meta };
    }
    return { content: [{ ...content[0], _meta }], structuredContent, _meta };
  });
  const replies = await exchange(client,
    line(0, "initialize", { ...init, protocolVersion: "2025-03-26" }), line(undefined, "notifications/initialized"),
    line(1, "tools/list", { _meta }), line(2, "tools/list", { cursor: "opaque/1==", _meta }),
    line("kit", "tools/call", { name: kit.name, arguments: args, _meta }),
    line(4, "tools/call", { name: "upload_asset", arguments: {} }),
    line(5, "tools/call", { name: "close" }), line(6, "tools/list", { cursor: "unissued" }));
  assert.equal(replies[0].result.protocolVersion, "2025-03-26");
  assert.deepEqual(replies[1].result, { tools: [kit], nextCursor: "opaque/1==" });
  assert.deepEqual(replies[2].result, { tools: [preview] });
  assert.deepEqual(replies[3], { jsonrpc: "2.0", id: "kit", result: { content, structuredContent } });
  assert.deepEqual(replies.slice(4).map(item => item.error.code), [-32602, -32602, -32602]);
  assert.deepEqual(requests, [
    { method: "tools/list", params: {} }, { method: "tools/list", params: { cursor: "opaque/1==" } },
    { method: "tools/call", params: { name: kit.name, arguments: args } },
  ]);
  assert.deepEqual(deleted, ["private-session"]);
});

test("discovers before direct calls and emits only the pinned, validated native PNG", async t => {
  let count = 0;
  const { client, requests } = await fixture(t, (method, params) => {
    if (method === "tools/list") {
      return params.cursor ? { tools: [preview] } : { tools: [], nextCursor: "more" };
    }
    count++;
    return { content: [count === 1 ? image : { ...image, data: "private-invalid" }], structuredContent: { ...meta, note: "private" } };
  });
  const call = { name: preview.name, arguments: source };
  const replies = await exchange(client, ready, line(1, "tools/call", call), line(2, "tools/call", call),
    line(3, "tools/call", { ...call, arguments: { ...source, path: "private" } }));
  assert.deepEqual(replies[1].result, { content: [image], structuredContent: meta });
  assert.ok(replies[2].result.isError && replies[3].result.isError);
  assert.deepEqual(requests.map(item => item.method), ["tools/list", "tools/list", "tools/call", "tools/call"]);
  assert.deepEqual(requests[2].params, call);
});

test("fails closed on withdrawn access, refused calls and invalid content without retries or leaked diagnostics", async t => {
  const results = [
    new Response("private details", { status: 403 }),
    { isError: true, content: [{ type: "text", text: "private" }] },
    { content: [{ type: "resource_link", uri: "https://private.example/" }] },
    new Response('{"private":invalid}'),
    { structuredContent: { revision: 9 } },
  ];
  let listed = false;
  const { client, requests } = await fixture(t, method => {
    if (method === "tools/list") {
      const tools = listed ? [] : [kit];
      listed = true;
      return { tools };
    }
    return results.shift();
  });
  const call = { name: kit.name };
  const replies = await exchange(client, ready, line(1, "tools/list"),
    ...results.map((_, index) => line(index + 2, "tools/call", call)), line(7, "tools/list"), line(8, "tools/call", call));
  for (const item of replies.slice(2, 6)) {
    assert.equal(item.result.isError, true);
  }
  assert.deepEqual(replies[6].result, { structuredContent: { revision: 9 }, content: [{ type: "text", text: '{"revision":9}' }] });
  assert.deepEqual(replies[7].result, { tools: [] });
  assert.equal(replies[8].error.code, -32602);
  assert.equal(requests.filter(item => item.method === "tools/call").length, 5);
});

test("rejects malformed, oversized or incomplete input and recovers at a UTF-8 frame boundary", async t => {
  const client = { toolPage: t.mock.fn(), close: t.mock.fn() };
  const ping = Buffer.from(line("末", "ping").replaceAll("\n", "\r\n"));
  const split = ping.indexOf("末") + 1;
  const replies = await exchange(client, ready,
    Buffer.alloc(256 * 1024, 32), "x".repeat(4096), line(5, "tools/list"),
    Buffer.from([0xff, 10]), '{"private":bad}\n[]\n', line(null, "ping"), line(6, "tools/call", { name: kit.name, arguments: [] }),
    ping.subarray(0, split), ping.subarray(split), line(7, "tools/list").trimEnd());
  assert.deepEqual(replies.map(item => item.error?.code), [undefined, -32600, -32700, -32700, -32600, -32600, -32602, undefined]);
  assert.equal(replies.at(-1).id, "末");
  assert.equal(client.toolPage.mock.callCount(), 0);
  assert.equal(client.close.mock.callCount(), 1);
});

test("terminates cyclic discovery without calling a tool", async t => {
  const { client, requests } = await fixture(t, () => ({ tools: [], nextCursor: "repeat" }));
  const replies = await exchange(client, ready, line(1, "tools/call", { name: kit.name }));
  assert.ok(replies[1].result.isError);
  assert.deepEqual(requests.map(item => item.method), ["tools/list", "tools/list"]);
});

test("rejects invalid tool pages and cursors before they can be used", async t => {
  const pages = [{ tools: [kit], nextCursor: 3 }, {}, { tools: [{ name: "private" }] }];
  const { client, requests } = await fixture(t, () => pages.shift());
  await assert.rejects(client.toolPage({}), /cursor/);
  assert.deepEqual(requests, []);
  const replies = await exchange(client, ready, line(1, "tools/list"), line(2, "tools/list"), line(3, "tools/list"));
  assert.deepEqual(replies.slice(1).map(item => item.error.code), [-32603, -32603, -32603]);
});

test("passes through an authorized 128 KiB upload chunk with its revision pin exactly once", async t => {
  const upload = { name: "upload_asset", inputSchema: { type: "object" } };
  const args = { data_base64: Buffer.alloc(128 * 1024, 13).toString("base64"), more: true, expected_kit_revision: 8 };
  const { client, requests } = await fixture(t, method => method === "tools/list" ? { tools: [upload] } :
    { structuredContent: { next_offset: 128 * 1024 } });
  const call = line(1, "tools/call", { name: upload.name, arguments: args });
  const replies = await exchange(client, ready, call.slice(0, 65536), call.slice(65536));
  assert.equal(replies[1].result.structuredContent.next_offset, 128 * 1024);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].params, { name: upload.name, arguments: args });
});

test("breaking the shared frame reader closes an open input without waiting for EOF", async () => {
  const input = new PassThrough();
  input.write('{"op":"close"}\n{"op":"ignored"}\n');
  for await (const frame of frames(input)) {
    assert.equal(frame.toString(), '{"op":"close"}');
    break;
  }
  assert.equal(input.destroyed, true);
});

test("releases the session exactly once on a broken output pipe", async t => {
  const client = { close: t.mock.fn() };
  const output = new Writable({
    write(chunk, encoding, done) {
      done(Object.assign(new Error("private"), { code: "EPIPE" }));
    },
  });
  await serveStdio(client, { input: Readable.from([ready]), output });
  assert.equal(client.close.mock.callCount(), 1);
});

test("termination during discovery cancels the pending invocation and buffered calls", () => {
  const adapter = new URL("../brandprism-stdio.mjs", import.meta.url);
  const fixture = `
    import { serveStdio } from ${JSON.stringify(adapter.href)};
    let calls = 0, closes = 0, aborts = 0;
    await serveStdio({
      async toolPage() {
        process.emit("SIGTERM");
        return { tools: [{ name: "upload_asset", inputSchema: { type: "object" } }] };
      },
      async callTool() { calls++; return { content: [] }; },
      abort() { aborts++; },
      async close() { closes++; },
    });
    if (calls !== 0 || closes !== 1 || aborts !== 1) process.exitCode = 1;
  `;
  const call = { name: "upload_asset" };
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", fixture], {
    input: ready + line(1, "tools/call", call) + line(2, "tools/call", call), encoding: "utf8", timeout: 5000,
  });
  assert.equal(child.status, 0);
  assert.equal(child.stderr, "");
  assert.equal(JSON.parse(child.stdout).id, 0);
});

test("closing a stdio host interrupts pending consent and releases the session", () => {
  const adapter = new URL("../brandprism-stdio.mjs", import.meta.url);
  const fixture = `
    import { serveStdio } from ${JSON.stringify(adapter.href)};
    const controller = new AbortController();
    let pending = false, closes = 0, aborts = 0;
    await serveStdio({
      async toolPage() {
        pending = true;
        await new Promise((_, reject) => controller.signal.addEventListener("abort", reject));
      },
      abort() { aborts++; controller.abort(); },
      async close() { closes++; },
    });
    if (!pending || closes !== 1 || aborts !== 1) process.exitCode = 1;
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "--eval", fixture], {
    input: ready + line(1, "tools/list"), encoding: "utf8", timeout: 5000,
  });
  assert.equal(child.status, 0);
  assert.equal(child.stderr, "");
  assert.equal(JSON.parse(child.stdout).id, 0);
});

test("suppresses private stream and session cleanup diagnostics", async t => {
  const client = { close: t.mock.fn() };
  const input = new PassThrough();
  const serving = serveStdio(client, { input, output: new PassThrough() });
  input.destroy(new Error("private"));
  await assert.rejects(serving, { message: "MCP transport stopped." });
  assert.equal(client.close.mock.callCount(), 1);
  await assert.rejects(exchange({ close: () => Promise.reject(new Error("private")) }), {
    message: "Could not end MCP session.",
  });
});

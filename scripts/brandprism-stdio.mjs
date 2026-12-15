// The agent speaks newline-delimited JSON-RPC. Only the authorized HTTP client
// knows the library address, credentials and session ID.
import { pipeline } from "node:stream/promises";

const versions = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const maxRequest = 256 * 1024; // Match the library's MaxMCPRequestBytes.

// frames yields one temporary byte view per complete line, or null for an oversized line.
// Reuse the buffer only after the consumer requests the next frame.
export async function* frames(input) {
  const frame = Buffer.allocUnsafe(maxRequest);
  let length = 0;
  for await (const chunk of input) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    for (let start = 0; start < bytes.length;) {
      const newline = bytes.indexOf(10, start);
      const end = newline < 0 ? bytes.length : newline;
      if (length <= maxRequest) {
        if (length + end - start > maxRequest) {
          length = maxRequest + 1;
          yield null;
        } else {
          frame.set(bytes.subarray(start, end), length);
          length += end - start;
          if (newline >= 0 && length) {
            yield frame.subarray(0, length);
          }
        }
      }
      if (newline < 0) {
        break;
      }
      length = 0;
      start = end + 1;
    }
  }
}

// record distinguishes JSON objects from arrays and null.
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// failure returns a fixed diagnostic without echoing request or response bodies.
function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

// descriptor exposes the library's actual schemas and hints without transport metadata.
function descriptor({ name, title, description, inputSchema, outputSchema, annotations }) {
  if (typeof name !== "string" || !name || inputSchema?.type !== "object") {
    throw new Error("Invalid tool descriptor.");
  }
  return { name, title, description, inputSchema, outputSchema, annotations };
}

// discover tracks granted names for hosts that call before requesting every page.
async function discover(client, session, cursor) {
  if (!cursor) {
    session.names.clear();
    session.cursors.clear();
    session.next = undefined;
  }
  const page = await client.toolPage(cursor);
  const tools = page.tools.map(descriptor);
  const nextCursor = page.nextCursor || undefined;
  if (nextCursor) {
    if (typeof nextCursor !== "string" || nextCursor === cursor ||
        (session.cursors.has(nextCursor) && session.cursors.get(nextCursor) !== cursor) || session.cursors.size >= 16) {
      throw new Error("Invalid tool cursor.");
    }
    session.cursors.set(nextCursor, cursor);
  }
  session.next = nextCursor ?? null;
  for (const tool of tools) {
    session.names.add(tool.name);
  }
  return { tools, nextCursor };
}

// invoke passes tool arguments only. Never dispatch to local file or session helpers by name.
async function invoke(client, name, args) {
  const { content, structuredContent, isError } = await client.callTool(name, args);
  if (isError) {
    throw new Error("Tool refused.");
  }
  if (name === "preview_asset") {
    return { content, structuredContent };
  }
  if (content === undefined && record(structuredContent)) {
    return { content: [{ type: "text", text: JSON.stringify(structuredContent) }], structuredContent };
  }
  if (!Array.isArray(content) || content.some(item => item?.type !== "text" || typeof item.text !== "string")) {
    throw new Error("Invalid tool result.");
  }
  return { content: content.map(({ type, text }) => ({ type, text })), structuredContent };
}

// dispatch handles the host handshake locally and forwards only authorized tool operations.
async function dispatch(client, session, request) {
  if (!record(request) || request.jsonrpc !== "2.0" || typeof request.method !== "string" ||
      "result" in request || "error" in request) {
    return failure(null, -32600, "Invalid request.");
  }
  const { id, method, params = {} } = request;
  if (id === undefined) {
    if (method === "notifications/initialized" && session.phase === "initializing" && record(params)) {
      session.phase = "ready";
    }
    return;
  }
  if (typeof id !== "string" && !Number.isSafeInteger(id)) {
    return failure(null, -32600, "Invalid request ID.");
  }
  const invalid = failure(id, -32602, "Invalid parameters.");
  if (!record(params)) {
    return invalid;
  }
  const response = { jsonrpc: "2.0", id, result: {} };
  if (method === "ping") {
    return response;
  }
  if (method === "initialize") {
    if (session.phase !== "new") {
      return failure(id, -32600, "Already initialized.");
    }
    const { protocolVersion, clientInfo, capabilities } = params;
    if (typeof protocolVersion !== "string" || !protocolVersion || !record(capabilities) ||
        typeof clientInfo?.name !== "string" || typeof clientInfo.version !== "string") {
      return invalid;
    }
    session.phase = "initializing";
    response.result = {
      protocolVersion: versions.includes(protocolVersion) ? protocolVersion : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "brandprism", version: "1.0" },
    };
    return response;
  }
  if (method !== "tools/list" && method !== "tools/call") {
    return failure(id, -32601, "Method not found.");
  }
  if (session.phase !== "ready") {
    return failure(id, -32002, "Server not initialized.");
  }
  if (method === "tools/list") {
    const { cursor } = params;
    if (cursor !== undefined && !session.cursors.has(cursor)) {
      return invalid;
    }
    try {
      response.result = await discover(client, session, cursor);
      return response;
    } catch {
      return failure(id, -32603, "Could not list tools. Check the connection and permissions.");
    }
  }
  const { name, arguments: args = {} } = params;
  if (typeof name !== "string" || !/^[a-zA-Z0-9_.-]{1,128}$/.test(name) || !record(args)) {
    return invalid;
  }
  try {
    // A host may call before listing, or before it has requested all pages.
    // The server independently checks the current grant on every invocation.
    while (!session.names.has(name) && session.next !== null) {
      await discover(client, session, session.next);
      if (session.signal.aborted) {
        return;
      }
    }
    if (!session.names.has(name)) {
      return failure(id, -32602, "Tool unavailable.");
    }
    response.result = await invoke(client, name, args);
  } catch {
    response.result = { isError: true, content: [{ type: "text", text: "Tool refused or unavailable. Check the connection and permissions." }] };
  }
  return response;
}

// serveStdio owns a connected client until EOF, pipe failure or termination.
export async function serveStdio(client, { input = process.stdin, output = process.stdout } = {}) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const stop = new AbortController();
  let failed = false;
  // shutdown cancels pending browser consent and prevents any queued tool calls.
  function shutdown() {
    if (!stop.signal.aborted) {
      stop.abort();
      client.abort?.();
    }
  }
  if (input === process.stdin) {
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
    if (client.abort) {
      input.once("end", shutdown);
      input.once("close", shutdown);
    }
  }
  try {
    await pipeline(input, async function* (source, { signal }) {
      const session = { phase: "new", names: new Set(), cursors: new Map(), signal };
      for await (const frame of frames(source)) {
        if (signal.aborted) {
          return;
        }
        if (!frame) {
          yield JSON.stringify(failure(null, -32600, "Request exceeds 256 KiB.")) + "\n";
          continue;
        }
        let request;
        try {
          request = JSON.parse(decoder.decode(frame));
        } catch {
          yield JSON.stringify(failure(null, -32700, "Parse error.")) + "\n";
          continue;
        }
        const response = await dispatch(client, session, request);
        if (response && !signal.aborted) {
          yield JSON.stringify(response) + "\n";
        }
      }
    }, output, { end: false, signal: stop.signal });
  } catch (error) {
    failed = !stop.signal.aborted && error?.code !== "EPIPE";
  } finally {
    process.off("SIGINT", shutdown);
    process.off("SIGTERM", shutdown);
    input.off?.("end", shutdown);
    input.off?.("close", shutdown);
  }
  try {
    await client.close();
  } catch {
    throw new Error("Could not end MCP session.");
  }
  if (failed) {
    throw new Error("MCP transport stopped.");
  }
}

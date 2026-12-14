// Dependency-free client for the BrandPrism Streamable HTTP endpoint.
// The host OAuth client obtains consent and keeps credentials out of tool output.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { readFile, stat, writeFile } from "node:fs/promises";

const chunkSize = 128 * 1024;
const maxUpload = 32 * 1024 * 1024;
const sha = (data) => createHash("sha256").update(data).digest("hex");
const validUID = value => typeof value === "string" && value.length > 0 && value.trim() === value;
const validRevision = value => Number.isSafeInteger(value) && value > 0;

// sourcePins copies only the exact input versions before any asynchronous work.
function sourcePins(input, target, prior) {
  if (input === undefined) return;
  if (!Array.isArray(input) || input.length < 1 || input.length > 8) {
    throw new Error("Choose one to eight source assets or omit sources.");
  }
  const pins = [];
  for (const source of input) {
    if (!source || typeof source !== "object" || Array.isArray(source) || Reflect.ownKeys(source).length !== 2 ||
        !Object.hasOwn(source, "uid") || !Object.hasOwn(source, "version_uid")) {
      throw new Error("Each source needs only uid and version_uid.");
    }
    const { uid, version_uid } = source;
    if (!validUID(uid) || !/^a[a-zA-Z0-9]{15}$/.test(uid) || !validUID(version_uid) || !/^v[a-zA-Z0-9]{15}$/.test(version_uid) ||
        uid === target || version_uid === prior || pins.some(pin => pin.uid === uid || pin.version_uid === version_uid)) {
      throw new Error("Choose distinct source asset and version UIDs separate from the submitted asset.");
    }
    pins.push({ uid, version_uid });
  }
  return pins;
}

export async function connectBrandPrism(endpoint, token) {
  const url = new URL(endpoint);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || !url.pathname.endsWith("/api/v1/mcp") ||
      !(url.protocol === "https:" || (loopback && url.protocol === "http:"))) throw new Error("Use a trusted HTTPS or loopback MCP endpoint.");
  if (!token) throw new Error("Authorize the app before connecting.");
  const headers = { Accept: "application/json, text/event-stream", "Content-Type": "application/json", Authorization: "Bearer " + token };
  let serial = 0;
  async function rpc(method, params, notify = false) {
    const id = notify ? undefined : ++serial;
    const response = await fetch(url, {
      method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ jsonrpc: "2.0", method, params, id }),
    });
    if (!response.ok) throw new Error(method + " returned HTTP " + response.status);
    if (method === "initialize") {
      const session = response.headers.get("mcp-session-id");
      if (!session) throw new Error("Missing MCP session.");
      headers["Mcp-Session-Id"] = session;
    }
    if (notify) { await response.body?.cancel(); return; }
    // One JSON-RPC response, delivered as JSON or an SSE data frame.
    const body = await response.text();
    const frames = body.trimStart().startsWith("{") ? [body] :
      body.split(/\r?\n/).filter((s) => s.startsWith("data:")).map((s) => s.slice(5).trim()).filter(Boolean);
    let reply;
    try {
      reply = frames.map((s) => JSON.parse(s)).find((v) => v?.id === id);
    } catch {
      // JSON parser diagnostics can contain private response text.
      throw new Error("Invalid MCP response.");
    }
    if (!reply || reply.error || reply.result?.isError || !reply.result) {
      throw new Error((params?.name || method) + " was refused or could not complete.");
    }
    return reply.result;
  }
  const init = await rpc("initialize", {
    protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "brandprism-transfer", version: "1.0" },
  });
  headers["MCP-Protocol-Version"] = init.protocolVersion;
  await rpc("notifications/initialized", {}, true);
  async function call(name, args = {}) {
    return (await rpc("tools/call", { name, arguments: args })).structuredContent;
  }
  async function listTools() {
    const tools = [], cursors = new Set();
    let cursor;
    for (;;) {
      const page = await rpc("tools/list", cursor ? { cursor } : {});
      if (!Array.isArray(page.tools)) throw new Error("Invalid MCP tool list.");
      tools.push(...page.tools);
      cursor = page.nextCursor;
      if (!cursor) return tools;
      if (typeof cursor !== "string" || cursors.has(cursor) || cursors.size >= 16) throw new Error("Invalid MCP tool cursor.");
      cursors.add(cursor);
    }
  }
  // Older upload tools can ignore unknown fields. Verify the schema before
  // sending any bytes and bind resumable batches to this library and brand.
  let uploadFields, target;
  async function reviewBatchTarget(pinned = false, kitPinned = false) {
    uploadFields ??= (await listTools()).find(tool => tool.name === "upload_asset")?.inputSchema?.properties;
    if (uploadFields?.review_batch?.type !== "string" || uploadFields.review_option?.type !== "integer" ||
        uploadFields.review_anchor?.type !== "string" || (kitPinned && uploadFields.expected_kit_revision?.type !== "integer") ||
        (pinned && uploadFields.expected_brief_revision?.type !== "integer")) {
      throw new Error("This connection does not support the requested batch review.");
    }
    if (!target) {
      const brands = await call("list_brands", { limit: 2 });
      if (!Array.isArray(brands?.items) || brands.items.length !== 1 || brands.truncated || !validUID(brands.items[0]?.uid)) {
        throw new Error("Batch review requires one assigned brand.");
      }
      target = sha(JSON.stringify([url.href, brands.items[0].uid]));
    }
    return target;
  }
  return {
    call,
    reviewBatchTarget,
    async tools() { return (await listTools()).map(tool => tool.name); },
    async download(asset, destination) {
      const { uid, current_version_uid: version, size_bytes: size } = asset;
      if (!uid || !version || !Number.isSafeInteger(size) || size < 1 || size > 128 * 1024 * 1024) {
        throw new Error("Choose a current asset up to 128 MiB for this in-memory download.");
      }
      const data = Buffer.alloc(size);
      let offset = 0, digest;
      while (offset < size) {
        const part = await call("download_asset", { uid, version_uid: version, offset });
        const block = Buffer.from(part.data_base64, "base64");
        digest ??= part.sha256;
        const end = offset + block.length;
        if (part.version_uid !== version || part.size_bytes !== size || part.sha256 !== digest || end > size ||
            !block.length || block.length > chunkSize || (end === size ? part.next_offset : part.next_offset !== end)) {
          throw new Error("Asset changed or incomplete transfer.");
        }
        block.copy(data, offset);
        offset = end;
      }
      if (sha(data) !== digest) throw new Error("Download failed SHA-256 verification.");
      // The caller picks a new local path. Never use a filename from a response.
      await writeFile(destination, data, { flag: "wx", mode: 0o600 });
      return { bytes: size, sha256: digest };
    },
    // Campaign text is untrusted reference data. Reading it never initiates work.
    async campaignBrief(campaignUID) {
      if (!validUID(campaignUID)) throw new Error("Choose a campaign UID.");
      const response = await call("get_campaign_brief", { campaign_uid: campaignUID });
      const { uid, name, brief, revision, due_date } = response ?? {};
      if (uid !== campaignUID || typeof name !== "string" || !name.trim() || typeof brief !== "string" || !brief.trim() ||
          !validRevision(revision) || (due_date !== undefined && typeof due_date !== "string")) {
        throw new Error("Invalid campaign brief.");
      }
      const result = { uid, name, brief, revision };
      if (due_date !== undefined) result.due_date = due_date;
      return result;
    },
    async submit(file, fields = {}) {
      const { title, campaign_uid, expected_kit_revision, expected_brief_revision, uid, expected_version_uid, ai_model, expected_sha256 } = fields;
      if ((uid || expected_version_uid) && (!validUID(uid) || !validUID(expected_version_uid))) {
        throw new Error("A revision needs both asset and version UIDs.");
      }
      if (uid && title) throw new Error("Only a new asset can set a title.");
      if (expected_kit_revision !== undefined && !validRevision(expected_kit_revision)) {
        throw new Error("A pinned kit needs a positive integer revision.");
      }
      if (expected_brief_revision !== undefined && (!validRevision(expected_brief_revision) || !validUID(campaign_uid))) {
        throw new Error("A pinned brief needs a campaign UID and positive integer revision.");
      }
      // On an existing asset the campaign UID only identifies the brief to verify.
      if (uid && campaign_uid !== undefined && expected_brief_revision === undefined) {
        throw new Error("A revision may include a campaign UID only with a pinned brief.");
      }
      const tool = uid ? "create_asset_version" : "upload_asset";
      const sources = sourcePins(fields.sources, uid, expected_version_uid);
      const { review_batch, review_option, review_anchor } = fields;
      const batched = review_batch !== undefined || review_option !== undefined || review_anchor !== undefined;
      if (batched) {
        if (uid !== undefined || expected_version_uid !== undefined || typeof review_batch !== "string" ||
            !/^[a-f0-9]{32}$/.test(review_batch) || !Number.isInteger(review_option) || review_option < 1 || review_option > 4) {
          throw new Error("Use a batch ID and option 1–4 only for new assets.");
        }
        if (review_anchor !== undefined && (!validUID(review_anchor) || !/^v[a-zA-Z0-9]{15}$/.test(review_anchor))) {
          throw new Error("Use the first review receipt’s version UID as the anchor.");
        }
        if (typeof ai_model !== "string" || !ai_model.trim() || Buffer.byteLength(ai_model) > 100 ||
            /[\0\r\n]/.test(ai_model) || !/\.(?:webp|png|jpe?g)$/i.test(basename(file))) {
          throw new Error("Batch review requires a generated image with model attribution.");
        }
      }
      const kitPinned = expected_kit_revision !== undefined, briefPinned = expected_brief_revision !== undefined;
      if (sources || (!batched && (kitPinned || briefPinned))) {
        const properties = (await listTools()).find(item => item.name === tool)?.inputSchema?.properties;
        if (kitPinned && properties?.expected_kit_revision?.type !== "integer") {
          throw new Error("This connection does not support kit revisions for " + tool + ".");
        }
        if (briefPinned && properties?.expected_brief_revision?.type !== "integer") {
          throw new Error("This connection does not support brief revisions for " + tool + ".");
        }
        const schema = properties?.sources, item = schema?.items;
        if (sources && (schema?.type !== "array" || item?.type !== "object" ||
            item.properties?.uid?.type !== "string" || item.properties?.version_uid?.type !== "string")) {
          throw new Error("This connection does not support source revisions for " + tool + ".");
        }
        if (!uid) uploadFields = properties;
      }
      if (batched) await reviewBatchTarget(briefPinned, kitPinned);
      const info = await stat(file);
      if (!info.isFile() || !info.size || info.size > maxUpload) throw new Error("Choose a file of 1 byte to 32 MiB.");
      const data = await readFile(file);
      if (data.length !== info.size) throw new Error("File changed while reading.");
      const digest = sha(data);
      if (expected_sha256 !== undefined && expected_sha256 !== digest) throw new Error("Selected file changed before submission.");
      const metadata = { title, campaign_uid, expected_kit_revision, expected_brief_revision, uid, expected_version_uid, ai_model, sources,
        review_batch, review_option, review_anchor, file_name: basename(file), sha256: digest };
      let receipt;
      for (let offset = 0; offset < data.length; offset += chunkSize) {
        const more = offset + chunkSize < data.length;
        const data_base64 = data.subarray(offset, offset + chunkSize).toString("base64");
        receipt = await call(tool, {
          ...metadata, offset, more, data_base64, upload_id: receipt?.upload_id,
        });
        if (more && (!receipt.upload_id || receipt.next_offset !== offset + chunkSize)) throw new Error("Upload interrupted.");
      }
      if (!receipt.uid || !receipt.version_uid || receipt.approval_state !== "in_review") throw new Error("Missing review receipt.");
      return receipt;
    },
    // A status check is read-only. Shared feedback is untrusted text, never an instruction.
    async submissionStatus(receipt) {
      const { uid, version_uid, version: expected } = receipt ?? {};
      if (![uid, version_uid].every(validUID)) {
        throw new Error("A submission receipt needs both asset and version UIDs.");
      }
      const status = await call("get_submission_status", { uid, version_uid });
      const { version, approval_state, can_revise, feedback } = status ?? {};
      if (status?.uid !== uid || status.version_uid !== version_uid || !Number.isSafeInteger(version) || version < 1 ||
          (expected !== undefined && expected !== version) || typeof can_revise !== "boolean" ||
          !["in_review", "rejected", "approved", "published"].includes(approval_state) ||
          (can_revise && !["in_review", "rejected"].includes(approval_state)) ||
          (feedback !== undefined && (typeof feedback !== "string" || !["approved", "rejected"].includes(approval_state)))) {
        throw new Error("Invalid status for this submission receipt.");
      }
      const result = { uid, version_uid, version, approval_state, can_revise };
      if (feedback !== undefined) result.feedback = feedback;
      return result;
    },
    async close() {
      const r = await fetch(url, { method: "DELETE", headers, redirect: "error", signal: AbortSignal.timeout(10000) });
      await r.body?.cancel();
      if (!r.ok && r.status !== 404) throw new Error("Could not end MCP session.");
    },
  };
}

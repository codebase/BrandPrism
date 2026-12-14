// Local client only. The generation service never receives a BrandPrism token or library data.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { connectBrandPrism } from "./brandprism-mcp.mjs";

const base = "https://api.aipowergrid.io/v1/";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const maxFile = 32 * 1024 * 1024;
const requireValue = (valid, message) => { if (!valid) throw new Error(message); };
const save = (path, bytes) => writeFileSync(path, bytes, { flag: "wx", mode: 0o600, flush: true });
const saveRecord = (path, value) => save(path, JSON.stringify(value, null, 2) + "\n");
const load = path => JSON.parse(readFileSync(path, "utf8"));
const validModel = model => typeof model === "string" && /^[a-zA-Z0-9][a-zA-Z0-9 ._:/+-]{0,74}$/.test(model);
const jobID = id => typeof id === "string" && /^[a-zA-Z0-9_-]{8,100}$/.test(id);

async function readBounded(response, limit) {
  requireValue(response.body && Number(response.headers.get("content-length") || 0) <= limit, "Unexpected response size.");
  const chunks = [];
  let bytes = 0;
  for await (const part of response.body) {
    bytes += part.length;
    requireValue(bytes <= limit, "Response exceeded the size limit.");
    chunks.push(part);
  }
  return Buffer.concat(chunks);
}

async function grid(path, key, body) {
  requireValue(typeof key === "string" && key.trim(), "Authorize AI Power Grid locally.");
  const response = await fetch(base + path, {
    method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(body ? 120000 : 30000),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (response.status === 404 && !body) return {};
  requireValue(response.ok, "Grid request was not accepted. Check the saved job before trying again.");
  return JSON.parse((await readBounded(response, 1024 * 1024)).toString("utf8"));
}

function validate(job) {
  requireValue(validModel(job.model) && Number.isSafeInteger(job.max_cost_micro_usd) && job.max_cost_micro_usd > 0 &&
    Number.isSafeInteger(job.n) && job.n >= 1 && job.n <= 4 && /^[0-9a-f]{32}$/.test(job.progress_token), "Check the model, count and approved cost ceiling.");
}

// A fresh directory is compulsory. Even if the connection drops after dispatch,
// a second start in this directory cannot create another paid request.
export async function startBatch(dir, brief, key) {
  const { model, prompt, size, n, max_cost_micro_usd } = brief;
  const job = { model, n, max_cost_micro_usd, progress_token: randomBytes(16).toString("hex") };
  validate(job);
  requireValue(typeof prompt === "string" && prompt.trim() && prompt.length <= 4096 &&
    typeof size === "string" && /^[1-9]\d{2,3}x[1-9]\d{2,3}$/.test(size), "Choose a short prompt and image dimensions.");
  requireValue(typeof key === "string" && key.trim(), "Authorize AI Power Grid locally.");
  mkdirSync(dir, { mode: 0o700 });
  saveRecord(join(dir, "request.json"), job);
  // Intentionally omit seed. Only the selected public brief leaves the client.
  const reply = await grid("images/generations", key, { ...job, prompt, size, response_format: "url" });
  if (jobID(reply.grid?.job_id)) saveRecord(join(dir, "job.json"), { id: reply.grid.job_id });
  return { status: "submitted" };
}

async function verifiedMedia(item) {
  const url = new URL(item.url);
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.port &&
    ["images.aipg.art", "media.aipg.art"].includes(url.hostname), "Unexpected Grid media origin.");
  const response = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30000) });
  requireValue(response.ok, "Grid output is unavailable.");
  const data = await readBounded(response, maxFile);
  requireValue(data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP" &&
    data.readUInt32LE(4) === data.length - 8 && sha(data) === item.sha256, "Invalid WebP file or SHA-256 mismatch.");
  return data;
}

// This path issues GETs only. The synchronous response is never used as a
// substitute for the receipt containing final cost, model and content hashes.
export async function collectBatch(dir, key) {
  const job = load(join(dir, "request.json"));
  validate(job);
  const done = join(dir, "batch.json");
  if (existsSync(done)) return { status: "saved", count: job.n };
  const handle = join(dir, "job.json");
  const id = existsSync(handle) ? load(handle).id : undefined;
  requireValue(id === undefined || jobID(id), "Invalid job reference.");
  const result = await grid("media/results?" + new URLSearchParams(id ? { job_id: id } : { client_ref: job.progress_token }), key);
  if (result.job_id !== undefined) {
    requireValue(jobID(result.job_id) && (!id || result.job_id === id), "Mismatched job reference.");
    if (!id) saveRecord(handle, { id: result.job_id });
  }
  requireValue(!["closed_without_result", "failed", "cancelled", "canceled"].includes(result.state), "Grid closed the job without a usable result.");
  if (!result.result?.media) return { status: "pending" };
  const { model, media } = result.result;
  requireValue(jobID(result.job_id) && model === job.model && Array.isArray(media) && media.length === job.n &&
    Number.isSafeInteger(result.actual_micro) && result.actual_micro >= 0 && result.actual_micro <= job.max_cost_micro_usd,
    "Check the job receipt, model, output count and charge.");
  const files = [];
  for (const [i, item] of media.entries()) {
    const name = "option-" + (i + 1) + ".webp";
    const path = join(dir, name);
    const bytes = await verifiedMedia(item);
    if (!existsSync(path)) save(path, bytes);
    requireValue(lstatSync(path).isFile() && sha(readFileSync(path)) === item.sha256, "Output changed or incomplete.");
    files.push({ name, sha256: item.sha256 });
  }
  saveRecord(done, { model, files, actual_micro: result.actual_micro, job_id: result.job_id });
  return { status: "saved", count: files.length, actual_micro: result.actual_micro };
}

// Upload one explicitly selected, verified image. Use a local marker in case
// the transfer commits but the process loses the receipt before writing it.
export async function submitSelection(dir, choice, fields, agent) {
  const batch = load(join(dir, "batch.json"));
  const job = load(join(dir, "request.json"));
  validate(job);
  requireValue(batch.model === job.model && jobID(batch.job_id) && batch.job_id === load(join(dir, "job.json")).id &&
    Number.isSafeInteger(batch.actual_micro) && batch.actual_micro >= 0 && batch.actual_micro <= job.max_cost_micro_usd &&
    batch.files.length === job.n && Number.isInteger(choice) && choice > 0 && choice <= job.n, "Check the receipt and selected option.");
  const item = batch.files[choice - 1];
  const name = "option-" + choice + ".webp";
  const path = join(dir, name);
  const info = lstatSync(path);
  requireValue(item.name === name && info.isFile() && info.size <= maxFile && sha(readFileSync(path)) === item.sha256, "Selected image has changed.");
  const allowed = ["title", "campaign_uid", "expected_brief_revision", "uid", "expected_version_uid"];
  requireValue(fields && Object.keys(fields).every(key => allowed.includes(key)), "Check the selection fields.");
  const { title, campaign_uid, uid, expected_version_uid, expected_brief_revision } = fields;
  const present = value => typeof value === "string" && value.length > 0 && value.trim() === value;
  const pinned = Object.hasOwn(fields, "expected_brief_revision");
  requireValue(campaign_uid === undefined || present(campaign_uid), "Choose an existing campaign.");
  requireValue(uid === undefined ? present(title) && expected_version_uid === undefined :
    present(uid) && present(expected_version_uid) && title === undefined && (campaign_uid === undefined || pinned),
    "Choose a title or pin the prior version.");
  const pin = {};
  if (pinned) {
    requireValue(present(campaign_uid) && Number.isSafeInteger(expected_brief_revision) && expected_brief_revision > 0,
      "Choose a campaign and a positive brief revision.");
    // This is a BrandPrism-only read. Never pass campaign content to Grid or the local receipt.
    let current;
    try { current = await agent.campaignBrief(campaign_uid); }
    catch { throw new Error("Cannot verify the campaign brief. Check sharing and agent access."); }
    requireValue(current?.uid === campaign_uid && current.revision === expected_brief_revision,
      "Campaign brief changed. Review the selected artwork again.");
    pin.campaign_uid = campaign_uid;
    pin.expected_brief_revision = expected_brief_revision;
  }
  saveRecord(join(dir, "submission-" + choice + ".json"), { sha256: item.sha256, ...pin });
  const receipt = await agent.submit(path, {
    title, campaign_uid, uid, expected_version_uid, ...pin,
    ai_model: "AI Power Grid · " + batch.model, expected_sha256: item.sha256,
  });
  requireValue(receipt.approval_state === "in_review", "Missing review receipt.");
  saveRecord(join(dir, "review-" + choice + ".json"), receipt);
  return receipt;
}

if (import.meta.main) {
  try {
    const [command, directory, arg, config] = process.argv.slice(2);
    const dir = resolve(directory);
    let result;
    if (command === "generate" && config === "--confirm-cost") {
      result = await startBatch(dir, load(arg), process.env.AIPG_API_KEY);
    } else if (command === "collect") {
      result = await collectBatch(dir, process.env.AIPG_API_KEY);
    } else if (command === "review") {
      const agent = await connectBrandPrism(process.env.BRANDPRISM_MCP_ENDPOINT, process.env.BRANDPRISM_MCP_TOKEN);
      try { result = await submitSelection(dir, Number(arg), load(config), agent); }
      finally { await agent.close(); }
    } else {
      throw new Error("Invalid Grid operation.");
    }
    console.log(JSON.stringify(result));
  } catch {
    console.error("Grid operation stopped. Check local permissions and receipts before retrying. Use collect for an existing job.");
    process.exitCode = 1;
  }
}

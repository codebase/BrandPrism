// Local client only. The generation service never receives a BrandPrism token or library data.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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

function isWebP(data) {
  return data.length >= 12 && data.subarray(0, 4).toString() === "RIFF" && data.subarray(8, 12).toString() === "WEBP" &&
    data.readUInt32LE(4) === data.length - 8;
}

async function verifiedMedia(item) {
  const url = new URL(item.url);
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.port &&
    ["images.aipg.art", "media.aipg.art"].includes(url.hostname), "Unexpected Grid media origin.");
  const response = await fetch(url, { redirect: "error", credentials: "omit", signal: AbortSignal.timeout(30000) });
  requireValue(response.ok, "Grid output is unavailable.");
  const data = await readBounded(response, maxFile);
  requireValue(isWebP(data) && sha(data) === item.sha256, "Invalid WebP file or SHA-256 mismatch.");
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

function savedBatch(dir) {
  const batch = load(join(dir, "batch.json"));
  const job = load(join(dir, "request.json"));
  validate(job);
  requireValue(batch.model === job.model && jobID(batch.job_id) && batch.job_id === load(join(dir, "job.json")).id &&
    Number.isSafeInteger(batch.actual_micro) && batch.actual_micro >= 0 && batch.actual_micro <= job.max_cost_micro_usd &&
    Array.isArray(batch.files) && batch.files.length === job.n, "Check the saved Grid receipt.");
  return batch;
}

function optionFile(dir, batch, choice) {
  const item = batch.files[choice - 1];
  const name = "option-" + choice + ".webp";
  requireValue(Number.isInteger(choice) && choice >= 1 && item?.name === name, "Check the selected option.");
  const path = join(dir, name);
  const info = lstatSync(path);
  requireValue(info.isFile() && info.nlink === 1 && info.size > 0 && info.size <= maxFile, "Selected image has changed.");
  const bytes = readFileSync(path);
  requireValue(isWebP(bytes) && sha(bytes) === item.sha256, "Selected image has changed.");
  return { name, path, sha256: item.sha256, choice, marker: join(dir, "submission-" + choice + ".json"), review: join(dir, "review-" + choice + ".json") };
}

function selection(fields, group = false) {
  const allowed = ["title", "campaign_uid", "expected_kit_revision", "expected_brief_revision"];
  if (!group) allowed.push("uid", "expected_version_uid");
  requireValue(fields && Object.keys(fields).every(key => allowed.includes(key)), "Check the selection fields.");
  const { title, campaign_uid, uid, expected_version_uid, expected_brief_revision } = fields;
  const present = value => typeof value === "string" && value.length > 0 && value.trim() === value;
  const pinned = Object.hasOwn(fields, "expected_brief_revision");
  requireValue(campaign_uid === undefined || (present(campaign_uid) && (!group || /^c[a-zA-Z0-9]{15}$/.test(campaign_uid))),
    "Choose an existing campaign.");
  requireValue(uid === undefined ? present(title) && expected_version_uid === undefined :
    !group && present(uid) && present(expected_version_uid) && title === undefined && (campaign_uid === undefined || pinned),
    "Choose a title or pin the prior version.");
  if (pinned) {
    requireValue(present(campaign_uid) && Number.isSafeInteger(expected_brief_revision) && expected_brief_revision > 0,
      "Choose a campaign and a positive brief revision.");
  }
  const pin = pinned ? { campaign_uid, expected_brief_revision } : {};
  if (Object.hasOwn(fields, "expected_kit_revision")) {
    requireValue(Number.isSafeInteger(fields.expected_kit_revision) && fields.expected_kit_revision > 0,
      "Choose a positive kit revision.");
    pin.expected_kit_revision = fields.expected_kit_revision;
  }
  return { title, campaign_uid, uid, expected_version_uid, pin };
}

async function verifyBrief(agent, pin) {
  if (!pin.expected_brief_revision) return;
  // This is a BrandPrism-only read. Never pass campaign content to Grid or the local receipt.
  let current;
  try { current = await agent.campaignBrief(pin.campaign_uid); }
  catch { throw new Error("Cannot verify the campaign brief. Check sharing and agent access."); }
  requireValue(current?.uid === pin.campaign_uid && current.revision === pin.expected_brief_revision,
    "Campaign brief changed. Review the selected artwork again.");
}

// Serialize single and group submissions, including an explicit resume.
async function withReviewLock(dir, fn) {
  const lock = join(dir, "review.lock");
  saveRecord(lock, { pid: process.pid });
  try { return await fn(); }
  finally { unlinkSync(lock); }
}

export async function submitSelection(dir, choice, fields, agent) {
  return withReviewLock(dir, async () => {
    requireValue(!existsSync(join(dir, "review-batch.json")), "This directory is reserved for batch review.");
    const batch = savedBatch(dir);
    const file = optionFile(dir, batch, choice);
    const { title, campaign_uid, uid, expected_version_uid, pin } = selection(fields);
    await verifyBrief(agent, pin);
    saveRecord(file.marker, { sha256: file.sha256, ...pin });
    const receipt = await agent.submit(file.path, {
      title, campaign_uid, uid, expected_version_uid, ...pin,
      ai_model: "AI Power Grid · " + batch.model, expected_sha256: file.sha256,
    });
    requireValue(receipt.approval_state === "in_review", "Missing review receipt.");
    saveRecord(file.review, receipt);
    return receipt;
  });
}

// Never copy response text or private provider data into a review report.
function newAssetReceipt(value, files) {
  const { uid, version_uid, version, approval_state } = value || {};
  requireValue(typeof uid === "string" && /^a[a-zA-Z0-9]{15}$/.test(uid) &&
    typeof version_uid === "string" && /^v[a-zA-Z0-9]{15}$/.test(version_uid) &&
    approval_state === "in_review" && (version === undefined || version === 1) &&
    !files.some(file => file.receipt?.uid === uid || file.receipt?.version_uid === version_uid), "Check the draft receipt.");
  return { uid, version_uid, version, approval_state };
}

// Each send has a write-once reservation. A missing receipt never proves
// that the server did not commit, even if the client observed an error.
export async function submitBatch(dir, fields, agent, { resume = false } = {}) {
  return withReviewLock(dir, async () => {
    const batch = savedBatch(dir);
    requireValue(batch.files.length >= 2, "Batch review requires two to four saved options.");
    const { title, campaign_uid, pin } = selection(fields, true);
    const files = batch.files.map((_, i) => optionFile(dir, batch, i + 1));
    for (const file of files) {
      file.title = title + " · Option " + file.choice;
      requireValue(!/[\0\r\n]/.test(file.title) && Buffer.byteLength(file.title) <= 255, "Choose a shorter single-line title.");
    }
    const plan = join(dir, "review-batch.json");
    const saved = existsSync(plan) ? load(plan) : null;
    requireValue(saved || !resume, "No batch review to resume.");
    const target = await agent.reviewBatchTarget(!!pin.expected_brief_revision, !!pin.expected_kit_revision);
    requireValue(typeof target === "string" && /^[a-f0-9]{64}$/.test(target), "Check the batch review destination.");
    const review_batch = saved ? saved.review_batch : randomBytes(16).toString("hex");
    const fingerprint = sha(JSON.stringify([review_batch, target, title, campaign_uid, pin.expected_brief_revision,
      batch.model, files.map(f => f.sha256), ...(pin.expected_kit_revision ? [pin.expected_kit_revision] : [])]));
    requireValue(!saved || (typeof review_batch === "string" && /^[a-f0-9]{32}$/.test(review_batch) &&
      saved.fingerprint === fingerprint), "Batch, selection or destination changed.");
    for (const file of files) {
      file.group = { review_batch, review_option: file.choice };
      if (existsSync(file.marker)) {
        const marker = load(file.marker);
        requireValue(saved && marker.review_batch === review_batch && marker.review_option === file.choice &&
          marker.sha256 === file.sha256 && marker.fingerprint === fingerprint &&
          marker.review_anchor === files[0].receipt?.version_uid, "Another submission already used this batch.");
        file.attempted = true;
        if (existsSync(file.review)) file.receipt = newAssetReceipt(load(file.review), files);
      } else {
        requireValue(!existsSync(file.review), "Review receipt without its submission marker.");
      }
    }

    const report = (stopped = false) => ({
      status: !stopped && files.every(f => f.receipt) ? "complete" : "partial",
      review_batch,
      receipts: files.filter(f => f.receipt).map(f => ({ file: f.name, review_option: f.choice, ...f.receipt })),
      uncertain: files.filter(f => f.attempted && !f.receipt).map(f => f.name),
      remaining: files.filter(f => !f.attempted).map(f => f.name),
    });
    if ((saved && !resume) || files.every(f => f.attempted)) return report();

    // All later options, including on resume, are anchored to the first
    // receipt so the server can verify the original assignment and grant.
    if (resume && files.some(f => f.attempted)) {
      requireValue(files[0].receipt, "No confirmed receipt. Reconcile the first transfer with the reviewer.");
    }
    await verifyBrief(agent, pin);
    if (!saved) saveRecord(plan, { review_batch, fingerprint });
    let first = true;
    for (const file of files) {
      if (file.attempted) continue;
      try {
        if (!first) await verifyBrief(agent, pin);
        first = false;
        // Recheck the saved bytes after any prior uploads. submit also checks
        // the exact digest on the bytes it sends, before its first chunk.
        optionFile(dir, batch, file.choice);
        if (file.choice > 1) file.group.review_anchor = files[0].receipt.version_uid;
        saveRecord(file.marker, { sha256: file.sha256, ...pin, ...file.group, fingerprint });
        file.attempted = true;
        const result = await agent.submit(file.path, {
          title: file.title, campaign_uid, ...pin, ...file.group,
          ai_model: "AI Power Grid · " + batch.model, expected_sha256: file.sha256,
        });
        file.receipt = newAssetReceipt(result, files);
        saveRecord(file.review, file.receipt);
      } catch {
        return report(true);
      }
    }
    return report();
  });
}

if (import.meta.main) {
  try {
    const [command, directory, arg, config, ...extra] = process.argv.slice(2);
    const dir = resolve(directory);
    let result;
    if (command === "generate" && config === "--confirm-cost") {
      result = await startBatch(dir, load(arg), process.env.AIPG_API_KEY);
    } else if (command === "collect") {
      result = await collectBatch(dir, process.env.AIPG_API_KEY);
    } else if (command === "review" || command === "review-batch") {
      const group = command === "review-batch";
      requireValue(!extra.length && (!group || config === undefined || config === "--resume"), "Check review arguments.");
      const fields = load(group ? arg : config);
      const agent = await connectBrandPrism(process.env.BRANDPRISM_MCP_ENDPOINT, process.env.BRANDPRISM_MCP_TOKEN);
      try {
        result = group ? await submitBatch(dir, fields, agent, { resume: config === "--resume" }) :
          await submitSelection(dir, Number(arg), fields, agent);
        if (result.status === "partial") {
          console.error("Partial review. Check receipts and reconcile uncertain files before using --resume for untouched options.");
          process.exitCode = 1;
        }
      } finally {
        try { await agent.close(); }
        catch {
          console.error("Could not close the BrandPrism session. Check your saved receipts.");
          process.exitCode = 1;
        }
      }
    } else {
      throw new Error("Invalid Grid operation.");
    }
    console.log(JSON.stringify(result));
  } catch {
    if (process.argv[2] === "review-batch") {
      console.error("Batch review stopped. Check the files, selection, brief, original access and batch support. Preserve all receipts and markers.");
    } else {
      console.error("Grid operation stopped. Check local permissions and receipts before retrying. Use collect for an existing job.");
    }
    process.exitCode = 1;
  }
}

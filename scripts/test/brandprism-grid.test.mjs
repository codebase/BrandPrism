import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startBatch, collectBatch, submitSelection } from "../brandprism-grid.mjs";

const brief = { model: "MOSS Image SFT BF16", n: 4, size: "1024x1024", prompt: "Test image", max_cost_micro_usd: 40000 };
const job_id = "fixture-job";
const media = Buffer.from("RIFF\x08\x00\x00\x00WEBPTEST", "binary");
const sha256 = createHash("sha256").update(media).digest("hex");
const item = { url: "https://images.aipg.art/asset?signature=private", sha256 };
const receipt = () => ({ job_id, actual_micro: 40000, result: { model: brief.model, media: Array(4).fill(item) } });

function fixture(t, replies) {
  const tmp = mkdtempSync(join(tmpdir(), "grid-check-"));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = join(tmp, "batch");
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    if (String(url) === item.url) {
      assert.equal(options.headers?.Authorization, undefined);
      return new Response(media);
    }
    assert.equal(new URL(url).origin, "https://api.aipowergrid.io");
    assert.equal(options.headers.Authorization, "Bearer test-only");
    requests.push({ url, options });
    const value = replies.shift();
    if (value instanceof Error) throw value;
    return Response.json(value);
  });
  return { dir, requests };
}

test("four unseeded options, one selected draft, no prompt or signed URL in local state", async t => {
  const { dir, requests } = fixture(t, [{ grid: { job_id } }, receipt()]);
  await startBatch(dir, brief, "test-only");
  const body = JSON.parse(requests[0].options.body);
  assert.equal(body.n, 4);
  assert.equal(body.max_cost_micro_usd, 40000);
  assert(!("seed" in body));
  assert.equal((await collectBatch(dir, "test-only")).count, 4);
  assert.match(requests[1].url, /media\/results\?job_id=fixture-job/);
  assert.equal(requests[1].options.method, "GET");
  for (const file of ["request.json", "job.json", "batch.json"]) {
    assert.doesNotMatch(readFileSync(join(dir, file), "utf8"), /signature|Test image|test-only/);
  }
  let sends = 0;
  const agent = { async submit(path, fields) {
    assert.equal(fields.ai_model, "AI Power Grid · MOSS Image SFT BF16");
    assert.equal(fields.expected_sha256, sha256);
    assert.equal(path, join(dir, "option-3.webp"));
    sends++;
    return { approval_state: "in_review", uid: "asset", version_uid: "revision" };
  }};
  const pick = () => submitSelection(dir, 3, { title: "Concept" }, agent);
  assert.equal((await pick()).approval_state, "in_review");
  await assert.rejects(pick(), { code: "EEXIST" });
  assert.equal(sends, 1);
  assert.equal(requests.length, 2);
  writeFileSync(join(dir, "option-2.webp"), "changed");
  await assert.rejects(submitSelection(dir, 2, { title: "Concept" }, agent), /changed/);
});

test("a lost response only permits recovery by client reference, never a duplicate charge", async t => {
  const { dir, requests } = fixture(t, [new Error("timeout"), {}, receipt()]);
  await assert.rejects(startBatch(dir, brief, "test-only"), /timeout/);
  await assert.rejects(startBatch(dir, brief, "test-only"), { code: "EEXIST" });
  assert.equal((await collectBatch(dir, "test-only")).status, "pending");
  assert.equal((await collectBatch(dir, "test-only")).status, "saved");
  assert.equal(requests.filter(r => r.options.method === "POST").length, 1);
  assert(requests.slice(1).every(r => r.url.endsWith("client_ref=" + JSON.parse(requests[0].options.body).progress_token)));
});

test("rejects unsafe jobs before dispatch", async t => {
  const { dir, requests } = fixture(t, []);
  for (const change of [{ model: "" }, { n: 5 }, { prompt: "" }, { max_cost_micro_usd: 0 }, { max_cost_micro_usd: 0.1 }]) {
    await assert.rejects(startBatch(dir, { ...brief, ...change }, "test-only"));
  }
  assert.equal(requests.length, 0);
});

for (const [label, mutate] of [
  ["charge", r => r.actual_micro++],
  ["model", r => r.result.model = "other"],
  ["job", r => r.job_id = "unexpected-job"],
  ["count", r => r.result.media.pop()],
  ["host", r => r.result.media[0] = { ...item, url: "https://example.org/asset" }],
  ["digest", r => r.result.media[0] = { ...item, sha256: "f".repeat(64) }],
]) {
  test("withholds batch on incorrect " + label, async t => {
    const result = receipt();
    mutate(result);
    const { dir } = fixture(t, [{ grid: { job_id } }, result]);
    await startBatch(dir, brief, "test-only");
    await assert.rejects(collectBatch(dir, "test-only"));
    assert(!existsSync(join(dir, "batch.json")));
  });
}

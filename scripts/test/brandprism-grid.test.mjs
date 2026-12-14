import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

const campaign = { uid: "c000000000000001", name: "Homepage", revision: 7, brief: "Private campaign copy", due_date: "2027-04-15" };
const previous = { uid: "a000000000000001", expected_version_uid: "v000000000000001" };

for (const [mode, fields] of [["draft", { title: "Concept" }], ["revision", previous]]) {
  test("a " + mode + " checks the shared brief before reserving the selection and sends only its UID and revision", async t => {
    const { dir } = fixture(t, [{ grid: { job_id } }, receipt()]);
    await startBatch(dir, brief, "test-only");
    await collectBatch(dir, "test-only");
    const networkCalls = globalThis.fetch.mock.callCount();
    const marker = join(dir, "submission-2.json");
    const reviews = join(dir, "review-2.json");
    const pin = { campaign_uid: campaign.uid, expected_brief_revision: campaign.revision };
    const reads = [], submissions = [];
    let current;
    const agent = {
      async campaignBrief(uid) {
        reads.push(uid);
        assert(!existsSync(marker));
        if (!current) throw new Error(campaign.brief);
        return current;
      },
      async submit(path, metadata) {
        submissions.push({ path, metadata });
        assert(existsSync(marker));
        return { approval_state: "in_review", uid: previous.uid, version_uid: "v000000000000002" };
      },
    };
    const refused = async input => {
      await assert.rejects(submitSelection(dir, 2, { ...fields, ...input }, agent), error =>
        !error.message.includes(campaign.brief) && !error.message.includes(campaign.due_date));
      assert(!existsSync(marker) && !existsSync(reviews));
      assert.equal(submissions.length, 0);
    };
    for (const expected_brief_revision of [0, -1, 1.5, "7", true, null, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      await refused({ ...pin, expected_brief_revision });
    }
    for (const campaign_uid of [undefined, null, "", " ", 7]) await refused({ ...pin, campaign_uid });
    await refused({ ...pin, brief: campaign.brief });
    if (fields.uid) await refused({ campaign_uid: campaign.uid });
    assert.deepEqual(reads, []);

    for (current of [undefined, { ...campaign, revision: 8 }, { ...campaign, uid: "c000000000000002" }]) {
      await refused(pin);
    }
    current = campaign;
    const result = await submitSelection(dir, 2, { ...fields, ...pin }, agent);
    assert.equal(result.approval_state, "in_review");
    assert.deepEqual(reads, Array(4).fill(campaign.uid));
    assert.equal(submissions.length, 1);
    assert.equal(submissions[0].path, join(dir, "option-2.webp"));
    assert.deepEqual(JSON.parse(JSON.stringify(submissions[0].metadata)), {
      ...fields, ...pin, expected_sha256: sha256, ai_model: "AI Power Grid · " + brief.model,
    });
    assert.deepEqual(JSON.parse(readFileSync(marker, "utf8")), { sha256, ...pin });
    assert.deepEqual(JSON.parse(readFileSync(reviews, "utf8")), result);
    for (const text of [JSON.stringify(result), ...readdirSync(dir).map(name => readFileSync(join(dir, name), "utf8"))]) {
      assert(!text.includes(campaign.brief) && !text.includes(campaign.due_date));
    }
    assert.equal(globalThis.fetch.mock.callCount(), networkCalls);
  });
}

test("an unpinned campaign draft and an ordinary revision need no campaign brief lookup", async t => {
  const { dir } = fixture(t, [{ grid: { job_id } }, receipt()]);
  await startBatch(dir, brief, "test-only");
  await collectBatch(dir, "test-only");
  const networkCalls = globalThis.fetch.mock.callCount();
  const sent = [];
  const agent = { async submit(path, metadata) {
    sent.push(metadata);
    return { approval_state: "in_review", uid: previous.uid, version_uid: "v000000000000002" };
  }};
  await submitSelection(dir, 1, { title: "Concept", campaign_uid: campaign.uid }, agent);
  await submitSelection(dir, 3, previous, agent);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].campaign_uid, campaign.uid);
  assert.equal(sent[0].title, "Concept");
  assert.equal(sent[1].uid, previous.uid);
  assert.equal(sent[1].expected_version_uid, previous.expected_version_uid);
  assert.equal(sent[1].campaign_uid, undefined);
  assert(sent.every(fields => fields.expected_brief_revision === undefined));
  assert.equal(globalThis.fetch.mock.callCount(), networkCalls);
});

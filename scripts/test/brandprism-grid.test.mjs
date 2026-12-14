import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startBatch, collectBatch, submitSelection, submitBatch } from "../brandprism-grid.mjs";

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
    const pin = { campaign_uid: campaign.uid, expected_brief_revision: campaign.revision, expected_kit_revision: 3 };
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
      await refused({ ...pin, expected_kit_revision: expected_brief_revision });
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

const pinnedGroup = { title: "Homepage", expected_kit_revision: 4, campaign_uid: campaign.uid, expected_brief_revision: campaign.revision };
const draft = i => ({ uid: "a00000000000000" + i, version_uid: "v00000000000000" + i, version: 1, approval_state: "in_review" });
const record = (dir, name) => JSON.parse(readFileSync(join(dir, name), "utf8"));

async function saved(t, n = 4) {
  const result = receipt();
  result.result.media = result.result.media.slice(0, n);
  const { dir } = fixture(t, [{ grid: { job_id } }, result]);
  await startBatch(dir, { ...brief, n }, "test-only");
  await collectBatch(dir, "test-only");
  const sends = [], reads = [], networkCalls = globalThis.fetch.mock.callCount();
  const agent = {
    async reviewBatchTarget() { return "a".repeat(64); },
    async campaignBrief(uid) { reads.push(uid); return campaign; },
    async submit(path, fields) {
      sends.push({ path, fields });
      return { ...draft(fields.review_option), internal: "private server text" };
    },
  };
  t.after(() => assert.equal(globalThis.fetch.mock.callCount(), networkCalls));
  return { agent, dir, sends, reads };
}

for (const [n, fields] of [[2, { title: "Homepage" }], [3, { title: "Homepage", campaign_uid: campaign.uid }], [4, pinnedGroup]]) {
  test("review-batch creates " + n + " separate, sequential review receipts with one independent ID", async t => {
    const { dir, agent, sends, reads } = await saved(t, n);
    const original = agent.submit;
    let active = false;
    agent.submit = async (path, metadata) => {
      assert(!active);
      active = true;
      assert(existsSync(join(dir, "review-batch.json")));
      assert(existsSync(join(dir, "submission-" + metadata.review_option + ".json")));
      const response = await original(path, metadata);
      active = false;
      return response;
    };
    const result = await submitBatch(dir, fields, agent);
    assert.equal(result.status, "complete");
    assert.deepEqual(result.remaining, []);
    assert.deepEqual(result.uncertain, []);
    assert.equal(result.receipts.length, n);
    assert.equal(sends.length, n);
    assert.deepEqual(reads, fields.expected_brief_revision ? Array(n).fill(campaign.uid) : []);
    const { review_batch } = record(dir, "review-batch.json");
    assert.match(review_batch, /^[a-f0-9]{32}$/);
    assert.notEqual(review_batch, record(dir, "request.json").progress_token);
    assert.equal(result.review_batch, review_batch);
    for (let i = 1; i <= n; i++) {
      const file = "option-" + i + ".webp";
      assert.equal(sends[i - 1].path, join(dir, file));
      assert.deepEqual(JSON.parse(JSON.stringify(sends[i - 1].fields)), {
        ...fields, title: "Homepage · Option " + i, review_batch, review_option: i,
        ...(i > 1 ? { review_anchor: draft(1).version_uid } : {}), expected_sha256: sha256, ai_model: "AI Power Grid · " + brief.model,
      });
      assert.deepEqual(result.receipts[i - 1], { file, review_option: i, ...draft(i) });
      assert.deepEqual(record(dir, "review-" + i + ".json"), draft(i));
    }
    const logs = readdirSync(dir).filter(name => /^(review|submission)-/.test(name)).map(name => readFileSync(join(dir, name), "utf8"));
    for (const text of [...logs, JSON.stringify(result), JSON.stringify(sends)]) {
      assert.doesNotMatch(text, /private server|fixture-job|Test image|test-only|signature|progress_token|Private campaign|2027-04/);
    }
    assert.deepEqual(await submitBatch(dir, fields, agent), result);
    assert.deepEqual(await submitBatch(dir, fields, agent, { resume: true }), result);
    await assert.rejects(submitSelection(dir, 1, fields, agent), /reserved/);
    assert.equal(sends.length, n);
  });
}

test("a single saved file stays on the original one-option path", async t => {
  const { dir, agent, sends } = await saved(t, 1);
  await assert.rejects(submitBatch(dir, pinnedGroup, agent), /two to four/);
  assert.equal(sends.length, 0);
  assert(!existsSync(join(dir, "review-batch.json")));
});

test("batch review rejects malformed selections, stale briefs and unsupported tools before reserving any file", async t => {
  const { dir, agent, sends } = await saved(t);
  for (const fields of [
    {}, previous, { ...pinnedGroup, ...previous }, { ...pinnedGroup, title: "x".repeat(246) },
    { ...pinnedGroup, title: "Bad\nTitle" }, { ...pinnedGroup, review_batch: "a".repeat(32) },
    { ...pinnedGroup, expected_brief_revision: "7" }, { ...pinnedGroup, expected_brief_revision: 0 },
    { title: "Missing campaign", expected_brief_revision: 7 }, { ...pinnedGroup, prompt: "never send" },
    { title: "Bad campaign", campaign_uid: "not-a-campaign-id" },
  ]) await assert.rejects(submitBatch(dir, fields, agent));
  await assert.rejects(submitBatch(dir, pinnedGroup, agent, { resume: true }), /No batch/);
  await assert.rejects(submitBatch(dir, pinnedGroup, { ...agent, reviewBatchTarget: async () => { throw new Error("Unsupported"); } }), /Unsupported/);
  for (const bad of [undefined, { ...campaign, revision: 6 }, { ...campaign, uid: "other" }]) {
    await assert.rejects(submitBatch(dir, pinnedGroup, { ...agent, campaignBrief: async () => bad }), /brief changed/);
  }
  assert.equal(sends.length, 0);
  assert(!readdirSync(dir).some(name => /^(review|submission)/.test(name)));
});

test("a changed final option or a prior single selection blocks the entire group", async t => {
  const { dir, agent, sends } = await saved(t);
  writeFileSync(join(dir, "option-4.webp"), "changed");
  await assert.rejects(submitBatch(dir, pinnedGroup, agent), /image has changed/);
  assert.equal(sends.length, 0);
  writeFileSync(join(dir, "option-4.webp"), media);
  await submitSelection(dir, 4, pinnedGroup, agent);
  await assert.rejects(submitBatch(dir, pinnedGroup, agent), /already used/);
  assert.equal(sends.length, 1);
  assert(!existsSync(join(dir, "review-batch.json")));
});

test("a lost receipt stops immediately and only explicit resume can send untouched options", async t => {
  const { dir, agent, sends } = await saved(t);
  const original = agent.submit;
  agent.submit = async (path, fields) => {
    const response = await original(path, fields);
    if (fields.review_option === 2) throw new Error("private timeout");
    return response;
  };
  const first = await submitBatch(dir, pinnedGroup, agent);
  assert.equal(first.status, "partial");
  assert.deepEqual(first.receipts, [{ file: "option-1.webp", review_option: 1, ...draft(1) }]);
  assert.deepEqual(first.uncertain, ["option-2.webp"]);
  assert.deepEqual(first.remaining, ["option-3.webp", "option-4.webp"]);
  assert(!JSON.stringify(first).includes("private timeout"));
  assert(existsSync(join(dir, "submission-2.json")));
  assert(!existsSync(join(dir, "review-2.json")));
  assert.deepEqual(await submitBatch(dir, pinnedGroup, agent), first);
  const resume = { resume: true };
  for (const change of [{ title: "Renamed" }, { title: "Homepage", campaign_uid: campaign.uid }, { ...pinnedGroup, expected_brief_revision: 8 }, { ...pinnedGroup, expected_kit_revision: 5 }]) {
    await assert.rejects(submitBatch(dir, change, agent, resume), /changed/);
  }
  await assert.rejects(submitBatch(dir, pinnedGroup, { ...agent, reviewBatchTarget: async () => "b".repeat(64) }, resume), /changed/);
  assert.equal(sends.length, 2);
  const next = await submitBatch(dir, pinnedGroup, agent, resume);
  assert.equal(next.status, "partial");
  assert.deepEqual(next.uncertain, first.uncertain);
  assert.deepEqual(next.remaining, []);
  assert.deepEqual(next.receipts.map(r => r.uid), [1, 3, 4].map(i => draft(i).uid));
  assert(sends.slice(1).every(({ fields }) => fields.review_anchor === draft(1).version_uid));
  assert(sends.every(({ fields }) => fields.review_batch === first.review_batch));
  assert.deepEqual(await submitBatch(dir, pinnedGroup, agent, resume), next);
  assert.deepEqual(sends.map(s => s.fields.review_option), [1, 2, 3, 4]);
});

test("the first send losing its receipt cannot authorize another request", async t => {
  const { dir, agent, sends } = await saved(t, 2);
  const result = await submitBatch(dir, pinnedGroup, { ...agent, submit: async () => { throw new Error("timeout"); } });
  assert.equal(result.status, "partial");
  assert.deepEqual(result.uncertain, ["option-1.webp"]);
  assert.deepEqual(result.remaining, ["option-2.webp"]);
  await assert.rejects(submitBatch(dir, pinnedGroup, agent, { resume: true }), /No confirmed receipt/);
  assert.equal(sends.length, 0);
});

test("a changed brief between sends leaves the next option untouched until the pin is verified", async t => {
  const { dir, agent, sends } = await saved(t, 2);
  const stale = { ...agent, campaignBrief: async () => sends.length ? { ...campaign, revision: 8 } : campaign };
  const first = await submitBatch(dir, pinnedGroup, stale);
  assert.equal(first.status, "partial");
  assert.deepEqual(first.remaining, ["option-2.webp"]);
  assert.deepEqual(first.uncertain, []);
  assert(!existsSync(join(dir, "submission-2.json")));
  await assert.rejects(submitBatch(dir, pinnedGroup, stale, { resume: true }), /brief changed/);
  const final = await submitBatch(dir, pinnedGroup, agent, { resume: true });
  assert.equal(final.status, "complete");
  assert.deepEqual(sends.map(s => s.fields.review_option), [1, 2]);
});

test("a concurrent review cannot reserve a batch and an invalid second receipt stays uncertain", async t => {
  const { dir, agent, sends } = await saved(t);
  const original = agent.submit;
  agent.submit = async (path, fields) => {
    await assert.rejects(submitBatch(dir, pinnedGroup, agent, { resume: true }), { code: "EEXIST" });
    await assert.rejects(submitSelection(dir, 3, pinnedGroup, agent), { code: "EEXIST" });
    await original(path, fields);
    return draft(1);
  };
  const result = await submitBatch(dir, pinnedGroup, agent);
  assert.deepEqual(result.uncertain, ["option-2.webp"]);
  assert.deepEqual(result.receipts.map(r => r.uid), [draft(1).uid]);
  assert.equal(sends.length, 2);
  assert(!existsSync(join(dir, "review.lock")));
});

test("an option changed between sends is left unattempted and recovery verifies the entire original batch", async t => {
  const { dir, agent, sends } = await saved(t, 2);
  const next = join(dir, "option-2.webp");
  const outcome = await submitBatch(dir, pinnedGroup, { ...agent, async submit(path, fields) {
    writeFileSync(next, "changed");
    return agent.submit(path, fields);
  } });
  assert.equal(outcome.status, "partial");
  assert.deepEqual(outcome.remaining, ["option-2.webp"]);
  assert.deepEqual(outcome.uncertain, []);
  assert(!existsSync(join(dir, "submission-2.json")));
  await assert.rejects(submitBatch(dir, pinnedGroup, agent, { resume: true }), /changed/);
  assert.equal(sends.length, 1);
  writeFileSync(next, media);
  const marker = record(dir, "submission-1.json");
  writeFileSync(join(dir, "submission-1.json"), JSON.stringify({ ...marker, review_batch: "b".repeat(32) }));
  await assert.rejects(submitBatch(dir, pinnedGroup, agent, { resume: true }), /already used/);
  assert.equal(sends.length, 1);
});

test("the CLI reports confirmed drafts on failure and sends only remaining options on explicit resume", async t => {
  const { dir } = await saved(t, 3);
  const selection = join(dir, "selection.json");
  writeFileSync(selection, JSON.stringify({ title: "Homepage" }));
  // Install a transport stub before the CLI entry point. All requests are local fixtures.
  const mock = `
    import assert from "node:assert/strict";
    globalThis.fetch = async (url, request) => {
      assert.equal(url.href, process.env.BRANDPRISM_MCP_ENDPOINT);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      const { method, params, id } = JSON.parse(request.body);
      if (method === "initialize") return Response.json({ id, result: { protocolVersion: "2025-03-26" } },
        { headers: { "mcp-session-id": "fixture" } });
      if (method === "notifications/initialized") return new Response(null, { status: 202 });
      if (method === "tools/list") return Response.json({ id, result: { tools: [{ name: "upload_asset", inputSchema: {
        properties: { review_batch: { type: "string" }, review_option: { type: "integer" }, review_anchor: { type: "string" } },
      } }] } });
      if (params.name === "list_brands") return Response.json({ id, result: { structuredContent: { items: [{ uid: "brand" }] } } });
      assert.equal(params.name, "upload_asset");
      const input = params.arguments;
      const n = input.review_option;
      if (n === 2) throw new Error("private transfer details");
      assert.equal(n, process.argv.includes("--resume") ? 3 : 1);
      assert.equal(input.review_anchor, n === 1 ? undefined : "v000000000000001");
      const result = { uid: "a00000000000000" + n, version_uid: "v00000000000000" + n, version: 1, approval_state: "in_review" };
      return Response.json({ id, result: { structuredContent: result } });
    };
  `;
  const run = (...args) => {
    const result = spawnSync(process.execPath, [
      "--import", "data:text/javascript;base64," + Buffer.from(mock).toString("base64"),
      fileURLToPath(new URL("../brandprism-grid.mjs", import.meta.url)), "review-batch", dir, selection, ...args,
    ], { encoding: "utf8", env: { BRANDPRISM_MCP_ENDPOINT: "https://library.invalid/api/v1/mcp", BRANDPRISM_MCP_TOKEN: "mock-token" } });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Partial review/);
    assert.doesNotMatch(result.stdout + result.stderr, /private transfer|mock-token|fixture-job|Test image/);
    return JSON.parse(result.stdout);
  };
  const first = run();
  assert.deepEqual(first.receipts.map(r => r.uid), [draft(1).uid]);
  assert.deepEqual(first.uncertain, ["option-2.webp"]);
  assert.deepEqual(first.remaining, ["option-3.webp"]);
  assert.deepEqual(run(), first);
  const resumed = run("--resume");
  assert.equal(resumed.review_batch, first.review_batch);
  assert.deepEqual(resumed.receipts.map(r => r.uid), [draft(1).uid, draft(3).uid]);
  assert.deepEqual(resumed.remaining, []);
  assert.deepEqual(resumed.uncertain, first.uncertain);
});

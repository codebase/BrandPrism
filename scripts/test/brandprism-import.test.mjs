import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { test } from "node:test";
import { ImportError, importSource } from "../brandprism-import.mjs";
import { connectBrandPrism } from "../brandprism-mcp.mjs";

const windows = process.platform === "win32";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => JSON.parse(readFileSync(file, "utf8"));
const scope = { folder: "Brand/2026", campaign: "c000000000000001", briefRevision: 4 };
const pending = { uid: "a000000000000001", version_uid: "v000000000000001", version: 1, approval_state: "in_review" };

// fixture keeps the real filesystem and journal logic but uses a local, credential-free client.
function fixture(t, count = 3) {
  const root = mkdtempSync(join(tmpdir(), "brandprism import "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "Originals"), journal = join(root, "Receipts");
  mkdirSync(source);
  const paths = ["Logos/Mark.pdf", "Posters/Hero.pdf", "Rights/License.pdf"].slice(0, count);
  const data = paths.map(path => Buffer.from("%PDF-1.7\nOriginal content for " + path));
  for (const [i, path] of paths.entries()) {
    const file = join(source, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, data[i]);
  }
  const client = {
    importReady: t.mock.fn(async () => true),
    submit: t.mock.fn(async (_name, _fields, transfer) => {
      await transfer.beforeCommit();
      return { ...pending, uid: "a" + sha(transfer.bytes).slice(0, 15), privateData: "omit-me" };
    }),
  };
  const context = {
    client, endpoint: "https://studio.example/api/v1/mcp", client_id: "profile", brand_uid: "b000000000000001", kit_revision: 5,
    progress: t.mock.fn(),
  };
  // plan previews the exact options that will be submitted.
  async function plan(options = {}) {
    const input = { source, ...options };
    return { ...input, plan: (await importSource(input)).plan, submit: true, journal };
  }
  const submitted = () => client.submit.mock.calls.map(call => call.arguments[2].importPath);
  const record = (i, ext = ".json") => join(journal, sha(data[i]) + ext);
  return { root, source, journal, paths, data, context, client, plan, submitted, record };
}

test("preview is local and stable, preserves folders and counts only unique bytes", async t => {
  const { source, context, client, paths, data, journal } = fixture(t);
  writeFileSync(join(source, "Same.pdf"), data[0]);
  writeFileSync(join(source, "Notes.txt"), "not an asset");
  const preview = await importSource({ source, ...scope }, context);
  assert.equal(preview.state, "preview");
  assert.equal(preview.kind, "folder");
  assert.match(preview.plan, /^[a-f0-9]{64}$/);
  assert.equal(preview.bytes, Buffer.concat(data).length);
  assert.deepEqual(preview.files, paths.map((path, i) => ({
    path, destination: scope.folder + "/" + path, size: data[i].length, sha256: sha(data[i]),
  })));
  assert.deepEqual(preview.skipped, [
    { path: "Notes.txt", reason: "unsupported_type" },
    { path: "Same.pdf", reason: "duplicate", matches: paths[0] },
  ]);
  assert.deepEqual(await importSource({ source, ...scope, plan: preview.plan }), preview);
  assert.equal(client.importReady.mock.callCount(), 0);
  assert.equal(client.submit.mock.callCount(), 0);
  assert.equal(existsSync(journal), false);
});

test("a preview cannot authorize a changed source, SHA, layout, campaign, brief or destination", async t => {
  const { source, context, client, journal, paths, data, plan } = fixture(t, 1);
  const input = await plan(scope);
  const other = fixture(t, 1);
  for (const changed of [
    { source: other.source }, { plan: "0".repeat(64) }, { folder: "Elsewhere" }, { flat: true },
    { campaign: "c000000000000002" }, { briefRevision: 5 },
  ]) {
    await assert.rejects(importSource({ ...input, ...changed }, context), /Preview it again/);
  }
  const changed = Buffer.from(data[0]);
  changed[changed.length - 1] ^= 1;
  writeFileSync(join(source, paths[0]), changed);
  await assert.rejects(importSource(input, context), /Preview it again/);
  assert.equal(client.importReady.mock.callCount(), 0);
  assert.equal(existsSync(journal), false);
});

test("invalid plans, scopes and transfer controls fail before creating a journal", async t => {
  const { source, journal, client, context, plan } = fixture(t, 1);
  const input = await plan();
  for (const options of [
    { submit: true }, { submit: true, journal }, { submit: true, plan: input.plan }, { journal }, { resume: true },
    { limit: 1 }, { flat: "true" }, { campaign: "../x" }, { campaign: "summer" }, { briefRevision: 1 }, { ...scope, briefRevision: -1 },
    { ...input, limit: 0 }, { ...input, limit: 1.2 }, { ...input, limit: 10001 }, { ...input, resume: "yes" },
    ...["../x", "x//y", "x/.env", "x/NUL", "/absolute", "x\\y", "a/".repeat(31) + "b"].map(folder => ({ folder })),
  ]) {
    await assert.rejects(importSource({ source, ...options }, context), ImportError);
  }
  const empty = fixture(t, 0);
  await assert.rejects(importSource(await empty.plan(), context), /No importable files/);
  for (const invalid of [{ kit_revision: 0 }, { brand_uid: "bad!" }, { endpoint: "" }, { client_id: "" }]) {
    await assert.rejects(importSource(input, { ...context, ...invalid }), /owner-approved/);
  }
  client.importReady.mock.mockImplementation(async () => false);
  await assert.rejects(importSource(input, context), /owner-approved/);
  assert.equal(client.submit.mock.callCount(), 0);
  assert.equal(existsSync(journal), false);
});

test("flat import sends exact bytes and revision pins, saves private receipts and accepts approved duplicates", async t => {
  const { source, context, client, journal, paths, data, plan, record } = fixture(t);
  writeFileSync(join(source, "Same.pdf"), data[0]);
  client.submit.mock.mockImplementationOnce(async (_name, _fields, transfer) => {
    await transfer.beforeCommit();
    return { ...pending, approval_state: "approved", duplicate: true };
  });
  const input = await plan({ ...scope, flat: true });
  const result = await importSource(input, context);
  assert.equal(result.state, "complete");
  assert.equal(result.receipts.length, paths.length);
  assert.equal(result.receipts[0].duplicate, true);
  assert.equal(result.receipts[0].approval_state, "approved");
  assert.equal(result.skipped[0].reason, "duplicate");
  assert.equal(client.submit.mock.callCount(), paths.length);
  for (const [i, path] of paths.entries()) {
    const [name, fields, transfer] = client.submit.mock.calls[i].arguments;
    assert.equal(name, posix.basename(path));
    assert.equal(transfer.importPath, scope.folder + "/" + name);
    assert.deepEqual(transfer.bytes, data[i]);
    assert.deepEqual(fields, {
      expected_sha256: sha(data[i]), expected_kit_revision: context.kit_revision,
      campaign_uid: scope.campaign, expected_brief_revision: scope.briefRevision,
    });
    assert.deepEqual(read(record(i)), result.receipts[i]);
    assert.equal(result.receipts[i].sha256, sha(data[i]));
  }
  assert.deepEqual(context.progress.mock.calls.map(call => call.arguments[0].completed), [1, 2, 3]);
  if (!windows) {
    assert.equal(statSync(journal).mode & 0o077, 0);
  }
  for (const name of readdirSync(journal)) {
    const file = join(journal, name);
    if (!windows) {
      assert.equal(statSync(file).mode & 0o077, 0);
    }
    assert.doesNotMatch(readFileSync(file, "utf8"), /omit-me|studio\.example|Original content|profile/);
  }
});

test("bounded resumes retain earlier receipts and reject a different target, profile, brand, kit or plan", async t => {
  const { plan, paths, context, submitted } = fixture(t);
  const input = await plan();
  const partial = await importSource({ ...input, limit: 1 }, context);
  assert.equal(partial.state, "paused");
  assert.equal(partial.remaining, 2);
  await assert.rejects(importSource(input, context), /new private journal/);
  const resume = { ...input, resume: true, limit: 1 };
  for (const change of [
    { endpoint: "https://other.example/api/v1/mcp" }, { client_id: "other" }, { brand_uid: "b000000000000002" }, { kit_revision: 6 },
  ]) {
    await assert.rejects(importSource(resume, { ...context, ...change }), /Journal mismatch/);
  }
  await assert.rejects(importSource({ ...await plan(scope), resume: true }, context), /Journal mismatch/);
  assert.deepEqual(submitted(), paths.slice(0, 1));
  const next = await importSource(resume, context);
  assert.equal(next.remaining, 1);
  assert.deepEqual(next.receipts[0], partial.receipts[0]);
  const done = await importSource(resume, context);
  assert.equal(done.state, "complete");
  assert.deepEqual(await importSource(resume, context), done);
  assert.deepEqual(submitted(), paths);
});

test("failure before the final chunk leaves the file retryable without repeating a verified upload", async t => {
  const { plan, paths, client, context, record, submitted } = fixture(t);
  client.submit.mock.mockImplementationOnce(async () => {
    throw new Error("private failure");
  }, 1);
  const input = await plan();
  const partial = await importSource(input, context);
  assert.equal(partial.state, "interrupted");
  assert.equal(partial.failed, paths[1]);
  assert.equal(partial.remaining, 2);
  assert.deepEqual(partial.uncertain, []);
  assert.equal(existsSync(record(1, ".sending")), false);
  assert.doesNotMatch(JSON.stringify(partial), /private failure/);
  assert.equal((await importSource({ ...input, resume: true }, context)).state, "complete");
  assert.deepEqual(submitted(), [paths[0], paths[1], paths[1], paths[2]]);
});

test("a lost response after beforeCommit stays uncertain across resumes and never triggers a replay", async t => {
  const { plan, paths, client, context, record, data, submitted } = fixture(t);
  let marker;
  client.submit.mock.mockImplementationOnce(async (_name, _fields, transfer) => {
    await transfer.beforeCommit();
    marker = read(record(1, ".sending"));
    throw new Error("lost response");
  }, 1);
  const input = await plan();
  const interrupted = await importSource(input, context);
  assert.deepEqual(marker, { sha256: sha(data[1]) });
  assert.equal(existsSync(record(1)), false);
  assert.equal(interrupted.state, "interrupted");
  assert.deepEqual(interrupted.uncertain, [paths[1]]);
  assert.equal(interrupted.remaining, 1);
  for (let i = 0; i < 2; i++) {
    const result = await importSource({ ...input, resume: true }, context);
    assert.equal(result.state, "interrupted");
    assert.equal(result.remaining, 0);
    assert.deepEqual(result.uncertain, [paths[1]]);
    assert.deepEqual(result.receipts.map(row => row.path), [paths[0], paths[2]]);
  }
  assert.deepEqual(submitted(), paths);
});

test("a crash during a boundary marker or final receipt write never replays uncertain files", async t => {
  for (const ext of [".sending", ".json"]) {
    const { plan, paths, record, context, submitted } = fixture(t, 2);
    const input = await plan();
    await importSource({ ...input, limit: 1 }, context);
    if (ext === ".sending") {
      rmSync(record(0));
    }
    for (const content of ["", '{"sha256":"abc']) {
      writeFileSync(record(0, ext), content);
      const result = await importSource({ ...input, resume: true }, context);
      assert.equal(result.state, "interrupted");
      assert.deepEqual(result.uncertain, [paths[0]]);
      assert.deepEqual(result.receipts.map(row => row.path), [paths[1]]);
      assert.equal(result.remaining, 0);
      assert.deepEqual(submitted(), paths);
    }
  }
});

test("missing beforeCommit and invalid review receipts cannot produce confirmed uploads", async t => {
  for (const reply of [null, { version: 0 }, { version_uid: "" }, { uid: "../x" }, { uid: pending.version_uid }, { version_uid: pending.uid },
    { approval_state: "approved" }, { approval_state: "rejected", duplicate: true }, { duplicate: "true" }]) {
    const { client, context, plan, paths, record } = fixture(t, 1);
    client.submit.mock.mockImplementationOnce(async (_name, _fields, transfer) => {
      if (reply) {
        await transfer.beforeCommit();
      }
      return { ...pending, ...reply };
    });
    const result = await importSource(await plan(), context);
    assert.equal(result.state, "interrupted");
    assert.equal(result.receipts.length, 0);
    assert.equal(existsSync(record(0)), false);
    assert.deepEqual(result.uncertain, reply ? paths : []);
    assert.equal(result.failed, reply ? undefined : paths[0]);
  }
});

test("a source changed after verification fails on read before upload", async t => {
  const { source, paths, client, plan, context } = fixture(t, 1);
  const input = await plan();
  client.importReady.mock.mockImplementationOnce(async () => {
    writeFileSync(join(source, paths[0]), "%PDF-1.7\nnew contents");
    return true;
  });
  const result = await importSource(input, context);
  assert.equal(result.failed, paths[0]);
  assert.equal(client.submit.mock.callCount(), 0);
});

test("a damaged or mismatched receipt stops resume before any further transfer", async t => {
  const { plan, context, record, submitted, paths } = fixture(t);
  const input = await plan();
  await importSource({ ...input, limit: 1 }, context);
  const file = record(0), valid = read(file);
  for (const change of [{ path: "other.pdf" }, { destination: "other.pdf" }, { sha256: "0".repeat(64) },
    { approval_state: "rejected" }, { version_uid: "bad!" }]) {
    writeFileSync(file, JSON.stringify({ ...valid, ...change }));
    await assert.rejects(importSource({ ...input, resume: true }, context), ImportError);
  }
  writeFileSync(file, "{");
  rmSync(record(0, ".sending"));
  await assert.rejects(importSource({ ...input, resume: true }, context));
  rmSync(file);
  writeFileSync(join(input.journal, "plan.json"), "malformed");
  await assert.rejects(importSource({ ...input, resume: true }, context));
  assert.deepEqual(submitted(), paths.slice(0, 1));
});

test("reject journals in the source and unsafe directories, links and receipt permissions", { skip: windows }, async t => {
  const { source, journal, root, record, paths, plan, context, submitted } = fixture(t);
  const input = await plan();
  await assert.rejects(importSource({ ...input, journal: join(source, "results") }, context), /outside the source/);
  await importSource({ ...input, limit: 1 }, context);
  const resume = { ...input, resume: true };
  const alias = join(root, "alias");
  symlinkSync(journal, alias);
  await assert.rejects(importSource({ ...resume, journal: alias }, context), /private directory/);
  chmodSync(journal, 0o755);
  await assert.rejects(importSource(resume, context), /private directory/);
  chmodSync(journal, 0o700);
  const file = record(0);
  chmodSync(file, 0o644);
  await assert.rejects(importSource(resume, context), /journal file/);
  chmodSync(file, 0o600);
  linkSync(file, file + ".alias");
  await assert.rejects(importSource(resume, context), /journal file/);
  rmSync(file + ".alias");
  renameSync(file, file + ".real");
  symlinkSync(file + ".real", file);
  await assert.rejects(importSource(resume, context), /journal file/);
  assert.deepEqual(submitted(), paths.slice(0, 1));
});

test("a ZIP preview expands members unless archive mode explicitly pins the original bytes", async t => {
  const { root, context, client, plan } = fixture(t, 0);
  // Single stored member, Kit/Guide.pdf containing "%PDF-1.7\\nBrand guide".
  const bytes = Buffer.from("UEsDBBQAAAAAAAAAAAB/W11QFAAAABQAAAANAAAAS2l0L0d1aWRlLnBkZiVQREYtMS43CkJyYW5kIGd1aWRl" +
    "UEsBAhQAFAAAAAAAAAAAAH9bXVAUAAAAFAAAAA0AAAAAAAAAAAAAAAAAAAAAAEtpdC9HdWlkZS5wZGZQSwUGAAAAAAEAAQA7AAAAPwAAAAAA", "base64");
  const source = join(root, "Brand Kit.zip");
  writeFileSync(source, bytes);
  const expanded = await importSource({ source });
  assert.equal(expanded.kind, "zip");
  assert.equal(expanded.files[0].path, "Kit/Guide.pdf");
  assert.equal(expanded.notice, undefined);
  const preview = await importSource({ source, asArchive: true });
  assert.equal(preview.kind, "archive");
  assert.match(preview.notice, /requires archive uploads/i);
  assert.equal(preview.files.length, 1);
  const input = await plan({ source, asArchive: true });
  await assert.rejects(importSource({ ...input, plan: expanded.plan }, context), /Preview it again/);
  const result = await importSource(input, context);
  assert.equal(result.state, "complete");
  assert.equal(result.receipts[0].sha256, sha(bytes));
  const [name, , transfer] = client.submit.mock.calls[0].arguments;
  assert.equal(name, "Brand Kit.zip");
  assert.deepEqual(transfer.bytes, bytes);
});

test("the MCP client sends only the relative name and writes the boundary marker just before the last chunk", async t => {
  const { source, journal, paths, context, plan } = fixture(t, 1);
  const bytes = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(128 * 1024, 65)]);
  writeFileSync(join(source, paths[0]), bytes);
  const marker = join(journal, sha(bytes) + ".sending"), chunks = [];
  const properties = { import_path: { type: "string" }, expected_kit_revision: { type: "integer" } };
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    const { id, method, params } = JSON.parse(body);
    let result = {};
    if (method === "tools/list") {
      result = { tools: [{ name: "upload_asset", inputSchema: { properties } }] };
    } else if (method === "tools/call") {
      const args = params.arguments;
      const chunk = Buffer.from(args.data_base64, "base64");
      chunks.push({ args, chunk, marked: existsSync(marker) });
      result = { structuredContent: args.more ? { upload_id: "part", next_offset: args.offset + chunk.length } : pending };
    }
    return Response.json({ jsonrpc: "2.0", id, result }, { headers: { "mcp-session-id": "test-session" } });
  });
  const client = await connectBrandPrism(context.endpoint, "test-only");
  const result = await importSource(await plan({ folder: "Press" }), { ...context, client });
  assert.equal(result.state, "complete");
  assert.deepEqual(chunks.map(c => [c.args.more, c.marked]), [[true, false], [false, true]]);
  assert.deepEqual(Buffer.concat(chunks.map(c => c.chunk)), bytes);
  for (const { args } of chunks) {
    assert.equal(args.file_name, "Mark.pdf");
    assert.equal(args.import_path, "Press/" + paths[0]);
    assert.equal(args.sha256, sha(bytes));
    assert.equal(args.expected_kit_revision, context.kit_revision);
    assert.equal(JSON.stringify(args).includes(source), false);
  }
});

test("the standalone import command previews without connecting, registering or writing a journal", t => {
  const { source, root, journal } = fixture(t);
  const run = (...options) => spawnSync(process.execPath, [
    fileURLToPath(new URL("../brandprism-agent.mjs", import.meta.url)), "import", "--source", source,
    "--folder", "Launch", "--flat", ...options,
  ], { cwd: root, encoding: "utf8", timeout: 5000 });
  const preview = run();
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(preview.stderr, "");
  const result = JSON.parse(preview.stdout);
  assert.equal(result.state, "preview");
  assert.deepEqual(result.files.map(item => item.destination), ["Launch/Mark.pdf", "Launch/Hero.pdf", "Launch/License.pdf"]);
  assert.equal(preview.stdout.includes(source), false);
  for (const bad of [["--submit"], ["--submit", "--journal", journal], ["--resume"], ["--open"]]) {
    const failure = run(...bad);
    assert.equal(failure.status, 1);
    assert.equal(failure.stdout, "");
  }
  assert.deepEqual(readdirSync(root), ["Originals"]);
});

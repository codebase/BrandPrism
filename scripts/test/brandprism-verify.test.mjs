import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { verifyBackup } from "../brandprism-verify.mjs";

const script = fileURLToPath(new URL("../brandprism-verify.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const id = (prefix, n) => prefix + String(n).padStart(15, "0");
const brand = id("b", 1), campaign = id("c", 1), asset = id("a", 1), alternate = id("a", 2);
const version = n => id("v", n);
const payloads = [Buffer.alloc(512 * 1024 + 1, 51), Buffer.from("revision"), Buffer.from("archived")];
const entry = n => "managed/files/" + String(n).padStart(8, "0") + ".bin";
const counts = { managed_assets: 2, managed_versions: 4, managed_files: 3 };
const brandCounts = { schema: 1, brands: 2, campaigns: 1, assets: 2 };

function fixture(t, includeBrands = true) {
  const home = mkdtempSync(join(tmpdir(), "brandprism-private-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = join(home, "extracted");
  const path = file => join(root, file);
  const write = (file, bytes) => writeFileSync(path(file), bytes);
  mkdirSync(path("managed/files"), { recursive: true });
  for (const [i, bytes] of payloads.entries()) write(entry(i + 1), bytes);
  const row = (number, n) => ({
    asset_uid: asset, version_uid: version(number), version_number: number, current: false,
    asset_approval_state: "approved", original_name: "Private résumé.svg", type: "vector", mime_type: "image/svg+xml",
    created_at: "2026-02-02T00:00:00Z", entry: entry(n), size_bytes: payloads[n - 1].length,
    sha256: createHash("sha256").update(payloads[n - 1]).digest("hex"),
  });
  const manifest = { format: "BrandPrism library v1", ...counts, originals: 2, restore: "private" };
  const rows = {
    manifest: [
      row(1, 1),
      { ...row(3, 2), source_version_uid: version(1) },
      { ...row(4, 1), source_version_uid: version(1), current: true },
      { ...row(5, 3), asset_uid: alternate, current: true, archived: true },
    ],
  };
  if (includeBrands) {
    manifest.brand_records = { ...brandCounts };
    rows.manifest[0].ai_model = "private model";
    rows.manifest[0].ai_generated = true;
    rows.brands = [
      { uid: brand, name: "Private", revision: 3, archived: false, logo_asset_uid: asset,
        logo_variants: [{ name: "Retired", asset_uid: alternate }] },
      { uid: id("b", 2), name: "Other", revision: 1, logo_asset_uid: "" },
    ];
    rows.campaigns = [{ uid: campaign, brand_uid: brand, name: "Launch", revision: 2, brief: "Do not print this" }];
    rows.assets = [
      { uid: asset, version_uid: version(4), brand_uid: brand, campaign_uid: campaign, license: "Private rights" },
      { uid: alternate, version_uid: version(5), brand_uid: brand, campaign_uid: "" },
    ];
  }
  const save = () => {
    write("manifest.json", JSON.stringify(manifest, null, 2));
    for (const [name, values] of Object.entries(rows)) {
      write("managed/" + name + ".jsonl", values.map(value => JSON.stringify(value) + "\n").join(""));
    }
  };
  save();
  return { home, root, path, write, save, manifest, rows };
}

test("CLI reads restored, overwritten and archived revisions once per blob and reports only counts", t => {
  const f = fixture(t);
  const before = readFileSync(f.path("managed/manifest.jsonl"));
  const result = run(f.root);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, ...counts, brand_records: brandCounts });
  assert.deepEqual(readFileSync(f.path("managed/manifest.jsonl")), before);
});

test("default export needs no brand records and media-only backups can have an empty or absent managed index", t => {
  const f = fixture(t, false);
  assert.deepEqual(verifyBackup(f.root), { ok: true, ...counts });
  const empty = { managed_assets: 0, managed_versions: 0, managed_files: 0 };
  Object.assign(f.manifest, empty);
  f.rows.manifest = [];
  f.save();
  rmSync(f.path("managed/files"), { recursive: true });
  assert.deepEqual(verifyBackup(f.root), { ok: true, ...empty });
  rmSync(f.path("managed"), { recursive: true });
  assert.deepEqual(verifyBackup(f.root), { ok: true, ...empty });
  f.manifest.brand_records = { ...brandCounts, assets: 0 };
  f.write("manifest.json", JSON.stringify(f.manifest));
  assert.throws(() => verifyBackup(f.root));
});

test("private rights support legacy records, inclusive UTC days, open dates and UTF-8 byte limits", t => {
  const f = fixture(t);
  const legacy = f.rows.assets[0];
  for (const rights of [
    {}, { expires_at: "2020-01-01" }, { starts_at: "2040-12-31", delivery: "no_links" },
    { rights_owner: "", credit_line: "", starts_at: "", expires_at: "", delivery: "" },
    { rights_owner: "é".repeat(127) + "x", credit_line: "🎨".repeat(128),
      starts_at: "2032-02-29", expires_at: "2032-02-29", delivery: "team_only" },
  ]) {
    f.rows.assets[0] = { ...legacy, ...rights };
    f.save();
    assert.deepEqual(verifyBackup(f.root), { ok: true, ...counts, brand_records: brandCounts });
  }
  const result = run(f.root);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, ...counts, brand_records: brandCounts });
});

test("invalid private rights fail without disclosing the record, including on archived assets", t => {
  const f = fixture(t);
  const archived = f.rows.assets[1];
  for (const bad of [
    { rights_owner: "é".repeat(128) }, { credit_line: "🎨".repeat(128) + "x" },
    { rights_owner: null }, { credit_line: 123 }, { rights_owner: "a\0b" }, { credit_line: "\ud800" },
    { starts_at: "2031-03-01", expires_at: "2031-02-28" }, { starts_at: "2031-02-29" },
    { starts_at: "2031-2-08" }, { starts_at: "2031-02-01T00:00:00Z" }, { starts_at: null },
    { expires_at: "2031-04-31" }, { expires_at: "2031-13-01" }, { expires_at: "2031-00-01" },
    { expires_at: false }, { delivery: null }, { delivery: ["no_links"] }, { delivery: "private-policy-value" },
  ]) {
    f.rows.assets[1] = { ...archived, ...bad };
    f.save();
    assert.throws(() => verifyBackup(f.root), /Invalid asset rights/);
  }
  const result = run(f.root);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.deepEqual(JSON.parse(result.stderr), { ok: false, error: "Invalid asset rights metadata." });
});

test("asset rights stay out of both manifests, including on standard backups", t => {
  const f = fixture(t, false);
  for (const record of [f.manifest, f.rows.manifest[0]]) {
    for (const key of ["license", "rights_owner", "credit_line", "starts_at", "expires_at", "delivery"]) {
      record[key] = "private";
      f.save();
      assert.throws(() => verifyBackup(f.root), /Unexpected private asset rights/);
      delete record[key];
    }
  }
});

test("unassigned assets, empty optional references and UTF-8 split across chunks are valid", t => {
  const f = fixture(t);
  f.rows.brands[0].logo_variants = [];
  f.rows.assets[1].brand_uid = "";
  f.save();
  const prefix = JSON.stringify(f.rows.brands[0]).slice(0, -1) + ',"guidelines":"';
  f.write("managed/brands.jsonl", prefix + "x".repeat(128 * 1024 - Buffer.byteLength(prefix) - 1) +
    '🌈"}\r\n' + JSON.stringify(f.rows.brands[1]));
  assert.deepEqual(verifyBackup(f.root).brand_records, brandCounts);
});

test("incorrect schema, counts, extra metadata, missing records and unsafe paths fail closed", t => {
  const f = fixture(t);
  const good = structuredClone(f.manifest);
  for (const bad of [
    { format: "Unknown" }, { managed_versions: -1 }, { managed_versions: 5 }, { managed_versions: 3 },
    { managed_assets: 1 }, { managed_files: 4 }, { managed_files: "3" }, { brand_records: null },
    { brand_records: { ...brandCounts, schema: 2 } }, { brand_records: { ...brandCounts, brands: 0 } },
    { brand_records: { ...brandCounts, assets: 1 } }, { brand_records: undefined },
  ]) {
    f.write("manifest.json", JSON.stringify({ ...good, ...bad }));
    assert.throws(() => verifyBackup(f.root));
  }
  for (const file of ["manifest", "assets", "campaigns", "brands"]) {
    f.save();
    rmSync(f.path("managed/" + file + ".jsonl"));
    assert.throws(() => verifyBackup(f.root));
  }
  f.save();
  f.write("managed/files/untracked.bin", "private");
  assert.throws(() => verifyBackup(f.root));
});

test("revision identity, lineage, latest current flag, entry numbering and shared metadata must agree", t => {
  const f = fixture(t, false);
  const good = f.rows.manifest;
  for (const [index, bad] of [
    [0, { current: true }], [2, { current: false }], [1, { version_number: 1 }], [1, { version_uid: version(1) }],
    [1, { source_version_uid: version(4) }], [3, { source_version_uid: version(1) }], [2, { source_version_uid: version(3) }],
    [2, { size_bytes: 1 }], [2, { sha256: "f".repeat(64) }], [2, { archived: true }], [0, { original_name: "../private" }],
    [0, { entry: "managed/files/../secret" }], [0, { entry: "managed\\files\\00000001.bin" }], [0, { entry: entry(3) }],
    [0, { ai_generated: "yes" }], [0, { ai_model: {} }], [3, { version_uid: "legacy" }],
  ]) {
    f.rows.manifest = structuredClone(good);
    Object.assign(f.rows.manifest[index], bad);
    f.save();
    assert.throws(() => verifyBackup(f.root), JSON.stringify(bad));
  }
});

function reviewFixture(t, includeBrands = true) {
  const f = fixture(t, includeBrands);
  const [first, next] = f.rows.manifest;
  const base = { current: true, version_number: 1, original_name: "Concept.png", type: "image",
    mime_type: "image/png", ai_generated: true, ai_model: "Private", review_set: 1 };
  f.rows.manifest = [
    { ...first, ...base, review_option: 4 },
    { ...next, ...base, asset_uid: alternate, source_version_uid: undefined, review_option: 1 },
  ];
  Object.assign(f.manifest, { managed_files: 2, managed_versions: 2 });
  rmSync(f.path(entry(3)));
  if (includeBrands) {
    f.rows.brands[0].logo_variants = [];
    f.rows.assets[0].version_uid = first.version_uid;
    Object.assign(f.rows.assets[1], { version_uid: next.version_uid, campaign_uid: campaign });
  }
  f.save();
  return f;
}

test("private review sets preserve sparse options and require valid distinct slots in first-seen order", t => {
  const f = reviewFixture(t);
  assert.deepEqual(verifyBackup(f.root).brand_records, brandCounts);
  const second = f.rows.manifest[1];
  for (const bad of [
    { review_set: undefined }, { review_option: undefined }, { review_option: 4 }, { review_option: 0 },
    { review_option: 5 }, { review_option: 1.5 }, { review_option: "2" }, { review_set: 0 }, { review_set: 3 },
    { review_set: null }, { review_batch_key: "hidden" }, { review_brand_id: brand }, { review_campaign_id: campaign },
    { ai_model: " " }, { ai_generated: false }, { version_number: 2 }, { current: false },
    { type: "vector" }, { mime_type: "image/svg+xml" },
  ]) {
    f.rows.manifest[1] = { ...second, ...bad };
    f.save();
    assert.throws(() => verifyBackup(f.root), /review/i);
  }
  f.rows.manifest[1] = { ...second, review_set: 2, review_option: 4 };
  f.rows.assets[1].campaign_uid = "";
  f.save();
  assert.equal(verifyBackup(f.root).ok, true);
  const standard = reviewFixture(t, false);
  assert.throws(() => verifyBackup(standard.root), /review/i);
});

test("all options in a review set require the same nonempty brand and optional campaign", t => {
  const f = reviewFixture(t);
  f.rows.assets[1].campaign_uid = "";
  f.save();
  assert.throws(() => verifyBackup(f.root), /review set assignment/);
  f.rows.assets[0].campaign_uid = "";
  f.save();
  assert.equal(verifyBackup(f.root).ok, true);
  for (const value of [id("b", 2), ""]) {
    f.rows.assets[1].brand_uid = value;
    f.save();
    assert.throws(() => verifyBackup(f.root), /review set assignment/);
  }
});

test("same-sized corruption, short files and missing blobs are detected", t => {
  const f = fixture(t);
  const changed = Buffer.from(payloads[0]);
  changed[changed.length - 1] ^= 1;
  f.write(entry(1), changed);
  assert.throws(() => verifyBackup(f.root), /SHA-256/);
  f.write(entry(1), "short");
  assert.throws(() => verifyBackup(f.root), /size/);
  rmSync(f.path(entry(1)));
  assert.throws(() => verifyBackup(f.root));
});

test("dangling, free-text, duplicate, stale and cross-brand records are rejected", t => {
  const f = fixture(t);
  const good = structuredClone(f.rows);
  for (const [kind, index, bad] of [
    ["brands", 1, { uid: brand }], ["brands", 0, { logo_asset_uid: id("a", 9) }],
    ["brands", 1, { logo_asset_uid: asset }], ["brands", 0, { logo_variants: [{ name: "Legacy", asset_uid: id("a", 8) }] }],
    ["campaigns", 0, { brand_uid: id("b", 8) }], ["campaigns", 0, { brand_uid: id("b", 2) }],
    ["assets", 0, { version_uid: version(3) }], ["assets", 0, { campaign_uid: "Legacy" }],
    ["assets", 0, { campaign_uid: id("c", 9) }], ["assets", 0, { brand_uid: "" }], ["assets", 1, { brand_uid: "Other" }],
    ["assets", 1, { brand_uid: id("b", 2) }], ["assets", 1, { uid: asset, version_uid: version(4) }],
  ]) {
    f.rows[kind] = structuredClone(good[kind]);
    Object.assign(f.rows[kind][index], bad);
    f.save();
    assert.throws(() => verifyBackup(f.root), JSON.stringify(bad));
    f.rows[kind] = good[kind];
  }
});

test("symlinks, directory junctions and multiply linked files are not followed", t => {
  const f = fixture(t);
  for (const path of [f.root, f.path("managed"), f.path("managed/files")]) {
    const target = join(f.home, "moved");
    renameSync(path, target);
    symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");
    assert.throws(() => verifyBackup(f.root));
    rmSync(path);
    renameSync(target, path);
  }
  for (const file of ["manifest.json", "managed/manifest.jsonl", "managed/brands.jsonl", entry(1)]) {
    const path = f.path(file), target = join(f.home, "linked");
    renameSync(path, target);
    if (process.platform !== "win32") {
      symlinkSync(target, path);
      assert.throws(() => verifyBackup(f.root));
      rmSync(path);
    }
    linkSync(target, path);
    assert.throws(() => verifyBackup(f.root));
    rmSync(path);
    renameSync(target, path);
  }
});

test("CLI never echoes paths, metadata or JSON parser diagnostics on errors", t => {
  const f = fixture(t);
  f.write("managed/brands.jsonl", 'PRIVATE-DO-NOT-PRINT:{"uid":"private"}');
  for (const args of [[], [f.root, "private"], [f.path("private")], [f.root]]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /private|do-not-print|uid|stack/i);
    const failure = JSON.parse(result.stderr);
    assert.deepEqual(Object.keys(failure), ["ok", "error"]);
    assert.equal(failure.ok, false);
    assert.ok(failure.error.length > 0);
  }
  f.write("managed/brands.jsonl", Buffer.from([0xff, 0xff]));
  assert.throws(() => verifyBackup(f.root), /UTF-8/);
  f.write("managed/brands.jsonl", "x".repeat(2 * 1024 * 1024));
  assert.throws(() => verifyBackup(f.root), /too large/);
});

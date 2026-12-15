import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync, linkSync, mkdirSync, mkdtempSync, realpathSync, readdirSync, readFileSync, renameSync,
  rmSync, symlinkSync, truncateSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { scanSource } from "../brandprism-scan.mjs";

const windows = process.platform === "win32";
const png = Buffer.from("89504e470d0a1a0a0102030405", "hex");
const jpeg = Buffer.from("ffd8ff000102030405", "hex");
const hash = data => createHash("sha256").update(data).digest("hex");

// fixture creates an isolated source and private directory outside the selected folder.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "brandprism scan "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, "Release assets");
  mkdirSync(folder);
  // add writes only synthetic fixture bytes in the selected tree.
  function add(name, bytes = png) {
    const file = join(folder, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bytes);
    return file;
  }
  return { root, folder, add };
}

test("recursive scan preserves NFC paths, duplicate basenames, duplicate bytes and stable ordering", async t => {
  const { folder, add } = fixture(t);
  add("Été/Images/logo.PNG");
  add("A/Pho\u0301tos/logo.PNG", png);
  add("C/Another/logo.PNG");
  add("B/日本 💡/photo.JPEG", jpeg);
  const progress = [];
  const scan = await scanSource(folder, { onProgress: event => progress.push(event) });
  assert.equal(scan.kind, "folder");
  assert.equal(scan.root, realpathSync(folder));
  assert.deepEqual(scan.entries.map(entry => entry.path), ["A/Phótos/logo.PNG", "B/日本 💡/photo.JPEG", "C/Another/logo.PNG", "Été/Images/logo.PNG"]);
  assert.deepEqual(scan.skipped, []);
  assert.deepEqual(scan.entries.map(entry => [entry.size, entry.sha256]), [png, jpeg, png, png].map(data => [data.length, hash(data)]));
  assert.deepEqual(progress.at(-1), { scanned: 4, total: 4, accepted: 4, skipped: 0 });
  assert.deepEqual(progress.map(event => event.scanned), [1, 2, 3, 4]);
  const bytes = await scan.entries[0].read();
  bytes.fill(0);
  assert.deepEqual(await scan.entries[0].read(), png);
  await scan.close();
  await scan.close();
  await assert.rejects(scan.entries[0].read(), /closed/);
});

test("hidden trees, metadata, unapproved extensions, empty files and oversized files are skipped without reading", async t => {
  const { add, folder } = fixture(t);
  add(".secret/hidden-name.png");
  add(".photo.png");
  add("@eaDir/hidden.png");
  add("__MACOSX/hidden.png");
  add("nested/._photo.png");
  add("nested/other.zip");
  add("launch.js");
  add("empty.png", "");
  add("wrong.jpg", "plain text");
  add("nonportable%name.png");
  add("safe.png");
  truncateSync(add("giant.png"), 32 * 1024 * 1024 + 1);
  const scan = await scanSource(folder);
  assert.deepEqual(scan.entries.map(e => e.path), ["safe.png"]);
  assert.deepEqual(scan.skipped.map(e => e.reason).sort(), [
    "empty", "hidden", "hidden", "hidden", "invalid_header", "metadata", "metadata",
    "too_large", "unsafe_name", "unsupported_type", "unsupported_type",
  ]);
  assert.doesNotMatch(JSON.stringify(scan.skipped), /hidden-name|hidden\.png|nonportable%/);
  await scan.close();
});

test("screen each permitted type with a lightweight signature and reject obvious mismatches", async t => {
  const { add, folder } = fixture(t);
  const samples = {
    jpeg, jpg: jpeg, png, webp: "RIFF0000WEBPVP8", gif: "GIF89a", avif: "0000ftypavif",
    svg: '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>', pdf: "%PDF-1.7",
    mp4: "0000ftypisom", webm: Buffer.from("1a45dfa3", "hex"), mov: "0000wide",
    mp3: "ID3v2", wav: "RIFF0000WAVE",
  };
  for (const [extension, bytes] of Object.entries(samples)) {
    add("ok." + extension, bytes);
    add("bad." + extension, "wrong type");
  }
  const scan = await scanSource(folder);
  assert.deepEqual(scan.entries.map(e => e.path), Object.keys(samples).map(ext => "ok." + ext).sort());
  assert.equal(scan.skipped.length, Object.keys(samples).length);
  assert.ok(scan.skipped.every(row => row.reason === "invalid_header"));
  await scan.close();
});

test("a changed, replaced or removed file cannot be read with an earlier plan", async t => {
  const { add, folder } = fixture(t);
  const file = add("test.png");
  const scan = await scanSource(folder);
  const [{ read }] = scan.entries;
  const changed = Buffer.from(png);
  changed[changed.length - 1]++;
  writeFileSync(file, changed);
  await assert.rejects(read(), /changed/);
  renameSync(file, file + ".old");
  add("test.png");
  await assert.rejects(read(), /changed/);
  rmSync(file);
  await assert.rejects(read());
  await scan.close();
});

test("links, FIFOs and unsafe local names cannot expose data outside the folder", { skip: windows }, async t => {
  const { folder, root, add } = fixture(t);
  const outside = join(root, "outside.png");
  writeFileSync(outside, png);
  symlinkSync(outside, join(folder, "file.png"));
  symlinkSync(root, join(folder, "directory"));
  linkSync(outside, join(folder, "linked.png"));
  execFileSync("mkfifo", [join(folder, "pipe.png")]);
  for (const name of ["notes\nphoto.png", "unsafe\\name.png", "CON.png", "a\u202eb.png"]) {
    add(name);
  }
  const scan = await scanSource(folder);
  assert.equal(scan.entries.length, 0);
  assert.deepEqual(scan.skipped.map(e => e.reason).sort(), [
    "hardlink", "special", "symlink", "symlink", "unsafe_name", "unsafe_name", "unsafe_name", "unsafe_name",
  ]);
  assert.ok(scan.skipped.every(e => !/[\n\\\u202e]/u.test(e.path)));
  await scan.close();
});

test("changing a parent directory into a symlink after scan invalidates even identical file bytes", { skip: windows }, async t => {
  const { add, root, folder } = fixture(t);
  add("images/proofs/logo.png");
  const scan = await scanSource(folder);
  const prior = join(folder, "images");
  const moved = join(root, "moved");
  renameSync(prior, moved);
  symlinkSync(moved, prior);
  await assert.rejects(scan.entries[0].read(), /changed/);
  await assert.rejects(scanSource(prior), /without links/);
  await assert.rejects(scanSource(join(prior, "proofs")), /without links/);
  await scan.close();
});

test("reject ambiguous folder names on case-sensitive filesystems", async t => {
  const { add, folder } = fixture(t);
  add("Brand/one.png");
  if (existsSync(join(folder, "brand"))) {
    t.skip("case-insensitive filesystem");
    return;
  }
  add("brand/two.png");
  await assert.rejects(scanSource(folder), /conflict/);
});

test("bound depth and aggregate size before reading the first file", async t => {
  const { add, folder } = fixture(t);
  for (let i = 0; i < 65; i++) {
    truncateSync(add(i + ".png"), 32 * 1024 * 1024);
  }
  await assert.rejects(scanSource(folder, { onProgress: () => assert.fail("read before size check") }), /2 GiB/);
  add("x/".repeat(32) + "image.png");
  await assert.rejects(scanSource(folder), /deeper than 32/);
});

test("unsupported source types, invalid paths and malformed archives fail closed", async t => {
  const { add } = fixture(t);
  for (const source of [undefined, {}, "", "\0", add("one.png"), add("photos.tar"), add("bogus.zip")]) {
    await assert.rejects(scanSource(source));
  }
});

test("ZIP and folder scans agree on usable content and never extract members", { skip: windows }, async t => {
  const { add, root, folder } = fixture(t);
  add("social/square.png");
  add("press/square.png");
  add("photo.jpg", jpeg);
  add("social/.private.png");
  add("notes.txt", "archive notes");
  const archive = join(root, "assets.ZIP");
  execFileSync("zip", ["-q", "-X", "-r", archive, "social", "press", "photo.jpg", "notes.txt"], { cwd: folder, env: {} });
  const local = await scanSource(folder);
  const zip = await scanSource(archive);
  assert.equal(zip.kind, "zip");
  assert.equal(zip.root, realpathSync(archive));
  assert.deepEqual(zip.skipped, local.skipped);
  assert.deepEqual(zip.entries.map(({ path, sha256 }) => [path, sha256]), local.entries.map(({ path, sha256 }) => [path, sha256]));
  assert.deepEqual(await zip.entries[0].read(), jpeg);
  assert.deepEqual(readdirSync(root).sort(), ["Release assets", "assets.ZIP"]);
  assert.deepEqual(readdirSync(folder).sort(), ["notes.txt", "photo.jpg", "press", "social"]);
  renameSync(archive, archive + ".old");
  await assert.rejects(zip.entries[0].read());
  await zip.close();
  await local.close();
  await assert.rejects(zip.entries[0].read(), /closed/);
});

test("archive mode pins one original ZIP including safe non-image files, without re-encoding", { skip: windows }, async t => {
  const { add, folder, root } = fixture(t);
  add("logos/brand.png");
  add("brief.txt", "For review");
  const archive = join(root, "Campaign.zip");
  execFileSync("zip", ["-q", "-X", "-r", archive, "logos", "brief.txt"], { cwd: folder, env: {} });
  const bytes = readFileSync(archive);
  const progress = [];
  const result = await scanSource(archive, { asArchive: true, onProgress: event => progress.push(event) });
  assert.equal(result.kind, "archive");
  assert.equal(result.entries.length, 1);
  assert.deepEqual(result.skipped, []);
  const [entry] = result.entries;
  assert.equal(entry.path, "Campaign.zip");
  assert.equal(entry.size, bytes.length);
  assert.equal(entry.sha256, hash(bytes));
  assert.deepEqual(await entry.read(), bytes);
  assert.deepEqual(progress, [{ scanned: 1, total: 1, accepted: 1, skipped: 0 }]);
  bytes[bytes.length - 1] ^= 1;
  writeFileSync(archive, bytes);
  await assert.rejects(entry.read(), /changed/);
  await result.close();
  await assert.rejects(entry.read(), /closed/);
});

test("archive mode validates even unrecognized members and fails closed on corrupt or oversized data", { skip: windows }, async t => {
  const { add, folder, root } = fixture(t);
  const options = { asArchive: true };
  await assert.rejects(scanSource(folder, options), /ZIP/);
  await assert.rejects(scanSource(folder, { asArchive: "true" }));
  const archive = join(root, "Campaign.zip");
  const payload = "Fixture content";
  add("brief.txt", payload);
  execFileSync("zip", ["-0", "-q", "-X", archive, "brief.txt"], { cwd: folder, env: {} });
  const bytes = readFileSync(archive);
  const bad = join(root, "bad%name.zip");
  writeFileSync(bad, bytes);
  await assert.rejects(scanSource(bad, options), /portable name/);
  const i = bytes.indexOf(payload);
  assert.ok(i > 0);
  bytes[i] ^= 1;
  writeFileSync(archive, bytes);
  await assert.rejects(scanSource(archive, options), /CRC/);
  truncateSync(archive, 32 * 1024 * 1024 + 1);
  await assert.rejects(scanSource(archive, options), /32 MiB/);
  const oversized = join(root, "oversized.zip");
  truncateSync(add("huge.txt"), 32 * 1024 * 1024 + 1);
  execFileSync("zip", ["-q", "-X", oversized, "huge.txt"], { cwd: folder, env: {} });
  await assert.rejects(scanSource(oversized, options), /32 MiB/);
  const hidden = join(root, "hidden.zip");
  add(".env", "Do not upload");
  execFileSync("zip", ["-q", "-X", hidden, ".env"], { cwd: folder, env: {} });
  await assert.rejects(scanSource(hidden, options), /hidden/);
});

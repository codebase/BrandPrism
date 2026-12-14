// Run offline on a private, stationary extraction of BrandPrism-library.zip.
// This checks managed data against the supplied inventory. It cannot establish
// the archive's origin, verify originals or restore a running workspace.
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join, resolve } from "node:path";

class InvalidBackup extends Error {}
function check(valid, reason) {
  if (!valid) throw new InvalidBackup(reason);
}

const integer = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => integer(n) && n > 0;
const uid = (value, prefix) => typeof value === "string" && value.startsWith(prefix) && /^[a-zA-Z0-9]{16}$/.test(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const optionalFlag = value => value === undefined || typeof value === "boolean";
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const countsError = "Managed counts do not match the inventory.";
const referenceError = "Unresolved or cross-brand reference. Review legacy brand and campaign assignments.";
const unsafe = "Missing or unsafe file or directory. Use a fresh extraction without links.";

// Only open fixed paths and internally numbered files. No archived filename,
// UID, free text or entry field is ever passed to a filesystem function.
function* chunks(path, expectedSize) {
  const before = lstatSync(path);
  check(before.isFile() && before.nlink === 1 && integer(before.size), unsafe);
  check(expectedSize === undefined || expectedSize === before.size, "Managed file size mismatch.");
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd);
    check(opened.isFile() && opened.dev === before.dev && opened.ino === before.ino && opened.nlink === 1, unsafe);
    const buffer = Buffer.allocUnsafe(Math.min(before.size, 128 * 1024));
    let left = before.size;
    while (left) {
      const n = readSync(fd, buffer, 0, Math.min(left, buffer.length), null);
      check(n > 0, "File truncated during verification.");
      left -= n;
      yield buffer.subarray(0, n);
    }
    const after = fstatSync(fd);
    check(after.size === before.size && after.mtimeMs === before.mtimeMs, "File changed during verification.");
  } finally {
    closeSync(fd);
  }
}

function inspectDirectory(path, visit) {
  check(lstatSync(path).isDirectory(), unsafe);
  const dir = opendirSync(path);
  try {
    for (let entry; (entry = dir.readSync());) visit(entry);
  } finally {
    dir.closeSync();
  }
}

function record(raw) {
  const row = JSON.parse(raw);
  check(object(row), "Expected a JSON object.");
  return row;
}

// Bound a single JSON document or JSONL row, never the whole record stream.
function* records(path, count, single = false) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "", seen = 0;
  for (const chunk of chunks(path)) {
    pending += decoder.decode(chunk, { stream: true });
    let end;
    while (!single && (end = pending.indexOf("\n")) >= 0) {
      check(++seen <= count, countsError);
      yield record(pending.slice(0, end));
      pending = pending.slice(end + 1);
    }
    check(pending.length <= 1024 * 1024, "Metadata record is too large.");
  }
  pending += decoder.decode();
  if (pending.length) {
    check(++seen <= count, countsError);
    yield record(pending);
  }
  check(seen === count, countsError);
}

// Portable rights belong only to optional private asset records, never
// to the library summary or the inventory of individual file revisions.
function noAssetRights(row) {
  check(["license", "rights_owner", "credit_line", "starts_at", "expires_at", "delivery"].every(key => !Object.hasOwn(row, key)),
    "Unexpected private asset rights in manifest.");
}

function manifest(root) {
  const [m] = [...records(join(root, "manifest.json"), 1, true)];
  noAssetRights(m);
  check(m.format === "BrandPrism library v1", "Unsupported library backup format.");
  const { managed_assets, managed_versions, managed_files, brand_records: meta } = m;
  check([managed_assets, managed_versions, managed_files].every(integer) &&
    managed_assets <= managed_files && managed_files <= managed_versions, countsError);
  const result = { ok: true, managed_assets, managed_versions, managed_files };
  if (meta !== undefined) {
    check(object(meta) && meta.schema === 1 && integer(meta.brands) && integer(meta.campaigns) &&
      meta.assets === managed_assets, "Unsupported or inconsistent brand record manifest.");
    result.brand_records = { schema: 1, brands: meta.brands, campaigns: meta.campaigns, assets: meta.assets };
  }
  return result;
}

const fileName = index => String(index).padStart(8, "0") + ".bin";

function inspectLayout(dir, counts) {
  const expected = new Set(["manifest.jsonl"]);
  if (counts.brand_records) for (const file of ["brands.jsonl", "campaigns.jsonl", "assets.jsonl"]) expected.add(file);
  let files = false;
  inspectDirectory(dir, item => {
    if (item.name === "files") {
      check(item.isDirectory(), unsafe);
      files = true;
    } else {
      check(item.isFile() && expected.delete(item.name), "Unexpected or unsafe managed record file.");
    }
  });
  check(!expected.size && (files || !counts.managed_files), unsafe);
  if (!files) return;
  let total = 0;
  inspectDirectory(join(dir, "files"), item => {
    const index = Number(item.name.slice(0, -4));
    check(item.isFile() && positive(index) && index <= counts.managed_files && item.name === fileName(index), unsafe);
    total++;
  });
  check(total === counts.managed_files, countsError);
}

// The first occurrence assigns the archive-local number. A set may contain a
// single option or have gaps when other submissions moved or were replaced.
function reviewGroup(row, sets) {
  const { review_set: n, review_option: option } = row;
  check(row.review_batch_key === undefined && row.review_batch === undefined &&
    row.review_brand_id === undefined && row.review_campaign_id === undefined, "Unexpected private review metadata.");
  if (n === undefined && option === undefined) return;
  check(sets && positive(n) && n <= sets.size + 1 && positive(option) && option <= 4 &&
    row.current && row.version_number === 1 && row.ai_generated === true && text(row.ai_model) &&
    row.type === "image" && ["image/png", "image/jpeg", "image/webp"].includes(row.mime_type),
  "Invalid review set or option metadata.");
  if (!sets.has(n)) sets.set(n, { slots: new Set() });
  const group = sets.get(n);
  check(!group.slots.has(option), "Duplicate review option in a set.");
  group.slots.add(option);
  return group;
}

function managedInventory(dir, counts) {
  const assets = new Map(), versions = new Map(), files = new Map();
  const reviewSets = counts.brand_records && new Map();
  for (const row of records(join(dir, "manifest.jsonl"), counts.managed_versions)) {
    noAssetRights(row);
    const { asset_uid: id, version_uid: version, version_number: number, current, archived = false,
      source_version_uid: source = "", size_bytes: size, sha256, entry, original_name: name } = row;
    check(uid(id, "a") && uid(version, "v") && !versions.has(version) && positive(number) &&
      typeof current === "boolean" && typeof archived === "boolean" && positive(size) &&
      typeof sha256 === "string" && /^[a-fA-F0-9]{64}$/.test(sha256) &&
      text(name) && Buffer.byteLength(name) <= 255 && !name.startsWith(".") &&
      !/[\\/:|"?*%<>{}~$\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(name) &&
      text(row.type) && text(row.mime_type) && text(row.asset_approval_state) && text(row.created_at) &&
      optionalFlag(row.ai_generated) && (row.ai_model === undefined || typeof row.ai_model === "string"),
    "Invalid managed revision metadata or duplicate version.");

    // The export is ordered by asset and version. Overwrite mode can leave gaps.
    const previous = assets.get(id);
    check(!previous || (!previous.current && number > previous.number && archived === previous.archived &&
      previous.state === row.asset_approval_state), "Inconsistent version order or current revision.");
    const parent = versions.get(source);
    check(source === "" || parent?.id === id, "Missing or unrelated source revision.");
    const group = reviewGroup(row, reviewSets);

    const hash = sha256.toLowerCase();
    const file = files.get(entry);
    if (file) {
      // A restore reuses its source's immutable bytes. An ordinary new version
      // may also have a source, but stores its own file.
      check(parent?.entry === entry && file.hash === hash && file.size === size, "Inconsistent shared managed file.");
    } else {
      const fixed = fileName(files.size + 1);
      check(entry === "managed/files/" + fixed && files.size < counts.managed_files, "Invalid managed file entry.");
      const digest = createHash("sha256");
      for (const bytes of chunks(join(dir, "files", fixed), size)) digest.update(bytes);
      check(digest.digest("hex") === hash, "Managed file SHA-256 mismatch.");
      files.set(entry, { hash, size });
    }
    versions.set(version, { id, entry });
    assets.set(id, { version, number, current, archived, state: row.asset_approval_state, group });
  }
  check(assets.size === counts.managed_assets && files.size === counts.managed_files, countsError);
  for (const asset of assets.values()) check(asset.current, "Missing current managed revision.");
  return assets;
}

function rightsText(value, maxBytes) {
  return value === undefined || (typeof value === "string" && value.isWellFormed() &&
    !value.includes("\0") && Buffer.byteLength(value) <= maxBytes);
}

// Round-trip in UTC to catch dates JavaScript normalizes, such as February 30.
function rightsDate(value) {
  if (value === undefined || value === "") return true;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value + "T00:00:00Z");
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function verifyRights({ rights_owner, credit_line, starts_at, expires_at, delivery = "" }) {
  check(rightsText(rights_owner, 255) && rightsText(credit_line, 512) &&
    ["", "no_links", "team_only"].includes(delivery) && rightsDate(starts_at) && rightsDate(expires_at) &&
    (!starts_at || !expires_at || starts_at <= expires_at), "Invalid asset rights metadata.");
}

function verifyBrands(dir, meta, assets) {
  const brands = new Map(), campaigns = new Map();
  for (const b of records(join(dir, "brands.jsonl"), meta.brands)) {
    check(uid(b.uid, "b") && !brands.has(b.uid) && text(b.name) && positive(b.revision) && optionalFlag(b.archived),
      "Invalid or duplicate brand.");
    const logos = [];
    if (b.logo_asset_uid !== undefined && b.logo_asset_uid !== "") logos.push(b.logo_asset_uid);
    if (b.logo_variants !== undefined) {
      check(Array.isArray(b.logo_variants), "Invalid logo variants.");
      for (const logo of b.logo_variants) {
        check(object(logo) && text(logo.name) && uid(logo.asset_uid, "a"), "Invalid logo variant.");
        logos.push(logo.asset_uid);
      }
    }
    brands.set(b.uid, logos);
  }
  for (const c of records(join(dir, "campaigns.jsonl"), meta.campaigns)) {
    check(uid(c.uid, "c") && !campaigns.has(c.uid) && text(c.name) && positive(c.revision) && optionalFlag(c.archived),
      "Invalid or duplicate campaign.");
    check(brands.has(c.brand_uid), referenceError);
    campaigns.set(c.uid, c.brand_uid);
  }
  for (const row of records(join(dir, "assets.jsonl"), meta.assets)) {
    verifyRights(row);
    const asset = assets.get(row.uid);
    check(asset && asset.brand === undefined && row.version_uid === asset.version, "Missing, duplicate or stale asset record.");
    const { brand_uid: brand = "", campaign_uid: campaign = "" } = row;
    check((brand === "" || brands.has(brand)) && (campaign === "" || campaigns.get(campaign) === brand), referenceError);
    if (asset.group) {
      const group = asset.group;
      check(brand && (group.brand === undefined || (group.brand === brand && group.campaign === campaign)),
        "Missing brand or inconsistent review set assignment.");
      group.brand = brand;
      group.campaign = campaign;
    }
    asset.brand = brand;
  }
  for (const [brand, logos] of brands) {
    for (const id of logos) check(assets.get(id)?.brand === brand, "Missing or cross-brand logo asset.");
  }
}

export function verifyBackup(directory) {
  try {
    check(text(directory), "Specify the extracted library directory.");
    const root = resolve(directory);
    check(lstatSync(root).isDirectory(), unsafe);
    const counts = manifest(root);
    const dir = join(root, "managed");
    // An export with no connected index can contain just ordinary media.
    if (!lstatSync(dir, { throwIfNoEntry: false })) {
      check(!counts.managed_versions && !counts.brand_records, unsafe);
      return counts;
    }
    inspectLayout(dir, counts);
    const assets = managedInventory(dir, counts);
    if (counts.brand_records) verifyBrands(dir, counts.brand_records, assets);
    return counts;
  } catch (error) {
    // File system and parser diagnostics can contain private paths or data.
    if (error instanceof InvalidBackup) throw error;
    throw new InvalidBackup(error instanceof SyntaxError ? "Invalid JSON in backup metadata." :
      "Cannot read backup. Check extraction, permissions and UTF-8 metadata.");
  }
}

if (import.meta.main) {
  try {
    check(process.argv.length === 3, "Usage: node scripts/brandprism-verify.mjs <extracted-root>");
    console.log(JSON.stringify(verifyBackup(process.argv[2])));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, error: error instanceof InvalidBackup ? error.message : "Verification failed." }));
    process.exitCode = 1;
  }
}

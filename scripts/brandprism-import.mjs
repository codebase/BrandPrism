// Local-only bulk transfers. No remote MCP tool accepts a filesystem path.
// On disk keep hashes and review receipts only, never credentials or file bytes.
import { createHash } from "node:crypto";
import { lstat, mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { scanSource } from "./brandprism-scan.mjs";

const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const positive = value => Number.isSafeInteger(value) && value > 0;
const uid = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const planError = "The source or destination has changed. Preview it again before submitting.";

export class ImportError extends Error {}

// Check the complete display path even when a caller adds a destination prefix.
function portable(path) {
  const parts = path.split("/");
  return parts.length <= 33 && Buffer.byteLength(path) <= 1024 && parts.every(name =>
    name && name.trim() === name && !name.endsWith(".") && Buffer.byteLength(name) <= 255 &&
    !/[\\|"?*%<>{}:~$\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) && !/^(?:[.@]|_\.|__)/.test(name) &&
    !/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name));
}

function preview(scan, { folder = "", campaign, briefRevision, flat = false }) {
  if (typeof folder !== "string" || !folder.isWellFormed() || (folder && !portable(folder + "/x")) ||
      typeof flat !== "boolean" || (campaign !== undefined && (!uid(campaign) || !/^c[a-zA-Z0-9]{15}$/.test(campaign))) ||
      (briefRevision !== undefined && (!positive(briefRevision) || !campaign))) {
    throw new ImportError("Check the relative destination folder, campaign UID and brief revision.");
  }
  folder = folder.normalize("NFC");
  const seen = new Map(), files = [], skipped = [...scan.skipped];
  let bytes = 0;
  for (const { path, size, sha256 } of scan.entries) {
    const destination = (folder ? folder + "/" : "") + (flat ? posix.basename(path) : path);
    if (!portable(destination)) {
      throw new ImportError("An import path is too long or not portable. Try a shorter folder or --flat.");
    }
    if (seen.has(sha256)) {
      skipped.push({ path, reason: "duplicate", matches: seen.get(sha256) });
      continue;
    }
    seen.set(sha256, path);
    files.push({ path, destination, size, sha256 });
    bytes += size;
  }
  const result = { kind: scan.kind, folder, campaign, briefRevision, flat, files, bytes, skipped };
  return { state: "preview", ...(scan.kind === "archive" ? {
    notice: "A whole ZIP requires archive uploads to be enabled by the library owner.",
  } : {}), plan: hash([scan.root, result]), ...result };
}

async function store(file, record) {
  await writeFile(file, JSON.stringify(record) + "\n", { mode: 0o600, flag: "wx", flush: true });
}

// Never follow a journal symlink or trust a world-writable receipt.
async function load(file, marker = false) {
  const info = await lstat(file).catch(error => {
    if (error.code === "ENOENT") {
      return null;
    }
    throw error;
  });
  if (!info) {
    return null;
  }
  if (!info.isFile() || info.nlink !== 1 || info.size > 32768 || !privateMode(info)) {
    throw new ImportError("Invalid import journal file.");
  }
  // Even an empty marker means a previous transfer reached the final chunk.
  if (marker) {
    return true;
  }
  const value = JSON.parse(await readFile(file, "utf8"));
  if (!value || typeof value !== "object") {
    throw new ImportError("Invalid import receipt.");
  }
  return value;
}

function privateMode(info) {
  return process.platform === "win32" || (!(info.mode & 0o077) && info.uid === process.getuid());
}

async function openJournal(root, { journal, resume }, identity) {
  const path = resolve(journal);
  const dir = join(await realpath(dirname(path)), basename(path));
  const rel = relative(root, dir);
  if (!rel || (!isAbsolute(rel) && !rel.startsWith(".." + sep) && rel !== "..")) {
    throw new ImportError("Choose a private journal outside the source.");
  }
  if (!resume) {
    try {
      await mkdir(dir, { mode: 0o700 });
    } catch {
      throw new ImportError("Choose a new private journal folder or use --resume for the same import.");
    }
  }
  const info = await lstat(dir);
  if (!info.isDirectory() || !privateMode(info)) {
    throw new ImportError("The journal must be a private directory.");
  }
  const file = join(dir, "plan.json");
  if (!resume) {
    await store(file, { identity });
  }
  if ((await load(file))?.identity !== identity) {
    throw new ImportError("Journal mismatch. Check source, profile, brand, revisions and destination.");
  }
  return dir;
}

function receipt(file, result) {
  const { uid: asset, version_uid, version, approval_state, duplicate = false } = result ?? {};
  if (!uid(asset) || !/^a[a-zA-Z0-9]{15}$/.test(asset) || !uid(version_uid) ||
      !/^v[a-zA-Z0-9]{15}$/.test(version_uid) || !positive(version) || typeof duplicate !== "boolean" ||
      !(approval_state === "in_review" || (duplicate && ["approved", "published"].includes(approval_state)))) {
    throw new ImportError("Invalid review receipt.");
  }
  return { ...file, uid: asset, version_uid, version, approval_state, duplicate };
}

async function submit(scan, manifest, options, context) {
  const { client, brand_uid, kit_revision, endpoint, client_id, progress } = context;
  const { limit = Infinity, resume, campaign, briefRevision } = options;
  if (!client || !uid(brand_uid) || !positive(kit_revision) || !endpoint || !client_id || !await client.importReady()) {
    throw new ImportError("Use a Preview 3 or newer library and an owner-approved upload connection.");
  }
  const identity = hash([manifest.plan, endpoint, client_id, brand_uid, kit_revision]);
  const dir = await openJournal(scan.root, options, identity);
  const entries = new Map(scan.entries.map(item => [item.path, item]));
  const receipts = [], uncertain = [];
  let attempted = 0, failed;
  for (const file of manifest.files) {
    const name = join(dir, file.sha256);
    let saved;
    if (resume) {
      try {
        saved = await load(name + ".json");
      } catch (error) {
        // If interrupted mid-receipt the draft may exist. Quarantine this one
        // file and let the rest continue. Invalid paths remain fatal.
        if (!(error instanceof SyntaxError) || !await load(name + ".sending", true)) {
          throw error;
        }
        uncertain.push(file.path);
        continue;
      }
    }
    if (saved) {
      if (saved.sha256 !== file.sha256 || saved.path !== file.path || saved.destination !== file.destination) {
        throw new ImportError("A receipt does not match the import plan.");
      }
      receipts.push(receipt(file, saved));
      continue;
    }
    if (resume && await load(name + ".sending", true)) {
      uncertain.push(file.path);
      continue;
    }
    if (attempted >= limit) {
      continue;
    }
    let sending = false;
    try {
      const bytes = await entries.get(file.path).read();
      const result = await client.submit(posix.basename(file.path), {
        expected_sha256: file.sha256, expected_kit_revision: kit_revision,
        campaign_uid: campaign, expected_brief_revision: briefRevision,
      }, {
        bytes, importPath: file.destination,
        // A failed final response may already have created a draft. Record that
        // boundary durably and never replay it on an unattended resume.
        async beforeCommit() {
          await store(name + ".sending", { sha256: file.sha256 });
          sending = true;
        },
      });
      if (!sending) {
        throw new Error();
      }
      const verified = receipt(file, result);
      await store(name + ".json", verified);
      receipts.push(verified);
      attempted++;
      progress?.({ state: "importing", completed: receipts.length, total: manifest.files.length });
    } catch {
      if (sending) {
        uncertain.push(file.path);
      } else {
        failed = file.path;
      }
      break;
    }
  }
  const remaining = manifest.files.length - receipts.length - uncertain.length;
  const state = failed || uncertain.length ? "interrupted" : remaining ? "paused" : "complete";
  return { state, plan: manifest.plan, brand_uid, kit_revision, receipts, skipped: manifest.skipped,
    uncertain, failed, remaining, ...(state === "interrupted" ? {
      next: "Check uncertain files in the library. Resume with the same journal to skip them and all verified receipts." +
        (failed ? " A partial transfer can take up to five minutes to expire before another large upload." : ""),
    } : {}) };
}

export async function importSource(options, context = {}) {
  const { source, submit: send = false, plan, resume, journal, limit, asArchive } = options;
  if (typeof send !== "boolean" || (resume !== undefined && typeof resume !== "boolean") ||
      (limit !== undefined && (!positive(limit) || limit > 10000)) ||
      (send && (!plan || typeof journal !== "string" || !journal.trim())) ||
      (!send && (resume || limit || journal))) {
    throw new ImportError("Preview first. To submit, specify --submit, --plan and a new --journal directory.");
  }
  const scan = await scanSource(source, { asArchive, onProgress: context.onProgress });
  try {
    const manifest = preview(scan, options);
    if (plan !== undefined && plan !== manifest.plan) {
      throw new ImportError(planError);
    }
    if (!send) {
      return manifest;
    }
    if (!manifest.files.length) {
      throw new ImportError("No importable files in this source.");
    }
    return await submit(scan, manifest, options, context);
  } finally {
    await scan.close();
  }
}

// Local, read-only inventory. Only the owner-selected root and directory entries
// supply filesystem paths. ZIP member names never become filesystem operations.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { isUtf8 } from "node:buffer";

const maxFile = 32 * 1024 * 1024;
const maxBytes = 2 * 1024 ** 3;
const maxEntries = 10000;
const changed = "The selected source changed or became inaccessible. Scan it again.";
const unsafe = "Choose a local folder or ZIP without links.";
const limits = "Split the source into smaller folders or ZIPs (10,000 entries and 2 GiB maximum).";
const statOptions = { bigint: true };
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

// These are conservative header checks, not decoders. The server verifies each
// type independently with agentFileMatches in internal/api/mcp_files.go.
const signatures = {
  ".jpg": /^\xff\xd8\xff/,
  ".jpeg": /^\xff\xd8\xff/,
  ".png": "\x89PNG\r\n\x1a\n",
  ".gif": /^GIF8[79]a/,
  ".webp": /^RIFF.{4}WEBP/s,
  ".avif": /^.{4}ftypavi[fs]/s,
  ".svg": /<svg[\s/>]/i,
  ".pdf": /^(?:\xef\xbb\xbf|\n)?%PDF-/,
  ".mp4": /^.{4}ftyp/s,
  ".webm": "\x1a\x45\xdf\xa3",
  ".mov": /^.{4}(?:ftyp|moov|mdat|free|skip|pnot|wide)/s,
  ".mp3": /^ID3|\xff[\xe0-\xff]/,
  ".wav": /^RIFF.{4}WAVE/s,
};

// nameIssue shares the library's hidden and portable naming rules, plus Windows devices.
function nameIssue(name) {
  if (!name || name.trim() !== name || name.endsWith(".") || Buffer.byteLength(name) > 255 ||
      /[\\|"?*%<>{}:~$\p{Cc}\u2028-\u202e\u2066-\u2069]/u.test(name) ||
      /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(name)) {
    return "unsafe_name";
  }
  if (/^__MACOSX$/i.test(name) || /^@eaDir$/i.test(name)) {
    return "metadata";
  }
  return /^(?:[.@]|_\.|__)/.test(name) ? "hidden" : undefined;
}

// canonical compares filesystem spellings without accepting links under the source.
function canonical(path) {
  if (process.platform === "darwin") {
    // The OS maps /tmp and /var to their counterparts in /private.
    return path.replace(/^\/(tmp|var)(?=\/|$)/, "/private/$1").normalize("NFC");
  }
  return process.platform === "win32" ? path.toLowerCase() : path;
}

// matches pins the filesystem object, plus size and modification time for files.
function matches(current, original) {
  return current.dev === original.dev && current.ino === original.ino &&
    (original.isDirectory() ? current.isDirectory() : current.isFile() && current.nlink === 1n &&
      current.size === original.size && current.mtimeNs === original.mtimeNs && current.ctimeNs === original.ctimeNs);
}

// verify checks the current path including every selected ancestor before trusting a file.
async function verify(item) {
  for (let node = item; node; node = node.parent) {
    if (!matches(await lstat(node.file, statOptions), node.info)) {
      throw new Error(changed);
    }
  }
  if (canonical(await realpath(item.file)) !== canonical(item.file)) {
    throw new Error(changed);
  }
}

// readLocal reads at most the planned byte count and detects replacement during the read.
async function readLocal(item) {
  await verify(item);
  const file = await open(item.file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    if (!matches(await file.stat(statOptions), item.info)) {
      throw new Error(changed);
    }
    const bytes = Buffer.allocUnsafe(Number(item.info.size));
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (!bytesRead) {
        throw new Error(changed);
      }
      offset += bytesRead;
    }
    if (!matches(await file.stat(statOptions), item.info)) {
      throw new Error(changed);
    }
    await verify(item);
    return bytes;
  } finally {
    await file.close();
  }
}

// walk inventories folders iteratively, bounding even skipped names and directory markers.
async function walk(source) {
  const items = [], dirs = [source];
  let count = 0;
  for (const parent of dirs) {
    await verify(parent);
    const siblings = new Set();
    const folder = await opendir(parent.file, { encoding: "buffer" });
    for await (const child of folder) {
      if (++count > maxEntries) {
        throw new Error(limits);
      }
      const name = isUtf8(child.name) ? child.name.toString() : "";
      const issue = nameIssue(name);
      const safe = issue === "unsafe_name" ? "[unsafe-name-" + sha(child.name).slice(0, 12) + "]" : name.normalize("NFC");
      const path = parent.path ? parent.path + "/" + safe : safe;
      if (path.split("/").length > 32 || Buffer.byteLength(path) > 1024) {
        throw new Error("The source contains a path deeper than 32 levels or longer than 1,024 bytes.");
      }
      if (issue) {
        items.push({ path, reason: issue });
        continue;
      }
      const key = safe.toUpperCase().normalize("NFC");
      if (siblings.has(key)) {
        throw new Error("Two names conflict when normalized. Rename one and rescan.");
      }
      siblings.add(key);
      const file = join(parent.file, name);
      const info = await lstat(file, statOptions);
      const item = { file, info, parent, path };
      if (info.isDirectory()) {
        dirs.push(item);
      } else if (info.isSymbolicLink() || !info.isFile() || info.nlink !== 1n) {
        items.push({ path, reason: info.isSymbolicLink() ? "symlink" : info.isFile() ? "hardlink" : "special" });
      } else {
        items.push({ path, size: Number(info.size), read: () => readLocal(item) });
      }
    }
    await verify(parent);
  }
  return items;
}

// readChecked reads a single candidate and verifies its length and any previously pinned digest.
async function readChecked(item, scan, digest) {
  if (scan.closed) {
    throw new Error("The source is closed.");
  }
  if (scan.archive) {
    await verify(scan.source);
  }
  const bytes = await item.read();
  if (!Buffer.isBuffer(bytes) || bytes.length !== item.size || (digest && sha(bytes) !== digest)) {
    throw new Error(changed);
  }
  return bytes;
}

// fingerprint retains only the file identity and hash once the current buffer is released.
async function fingerprint(item, scan, signature) {
  const data = await readChecked(item, scan);
  if (signature) {
    const header = data.toString("latin1", 0, 8192);
    if (!(typeof signature === "string" ? header.startsWith(signature) : signature.test(header))) {
      return null;
    }
  }
  const sha256 = sha(data);
  return { path: item.path, size: item.size, sha256, read: () => readChecked(item, scan, sha256) };
}

// skipReason filters unsupported names and sizes before reading any file contents.
function skipReason({ path, size, reason }) {
  const problem = reason ?? path.split("/").map(nameIssue).find(Boolean);
  if (problem) {
    return problem;
  }
  if (!Object.hasOwn(signatures, extname(path).toLowerCase())) {
    return "unsupported_type";
  }
  if (!size) {
    return "empty";
  }
  return size > maxFile ? "too_large" : undefined;
}

// wholeArchive verifies every member before returning the original opaque ZIP as a single asset.
async function wholeArchive(scan) {
  const { source, archive } = scan;
  if (!archive.entries.length || archive.entries.some(item => item.size > maxFile)) {
    throw new Error("Choose a ZIP containing files no larger than 32 MiB each.");
  }
  for (const member of archive.entries) {
    if (member.path.split("/").some(nameIssue)) {
      throw new Error("Remove hidden or nonportable files before storing the entire ZIP.");
    }
    await member.read();
  }
  await archive.close();
  scan.archive = undefined;
  const path = basename(source.file).normalize("NFC");
  return fingerprint({ path, size: Number(source.info.size), read: () => readLocal(source) }, scan);
}

// scanSource inventories one local folder or ZIP in stable path order without extracting files.
export async function scanSource(source, { onProgress, asArchive = false } = {}) {
  if (typeof source !== "string" || !source.trim() || !source.isWellFormed() || source.includes("\0")) {
    throw new Error(unsafe);
  }
  const selected = resolve(source);
  const info = await lstat(selected, statOptions);
  if (info.isSymbolicLink() || !(info.isDirectory() || (info.isFile() && info.nlink === 1n && /\.zip$/i.test(selected)))) {
    throw new Error(unsafe);
  }
  const root = await realpath(selected);
  if (canonical(root) !== canonical(selected) || !basename(root) || /^(?:[.@]|_\.|__)/.test(basename(root))) {
    throw new Error(unsafe);
  }
  if (typeof asArchive !== "boolean" || (asArchive && (!info.isFile() || info.size > BigInt(maxFile) || nameIssue(basename(root))))) {
    throw new Error("Storing an archive requires a ZIP with a portable name and a maximum size of 32 MiB.");
  }
  const kind = asArchive ? "archive" : info.isDirectory() ? "folder" : "zip";
  const scan = { source: { file: root, info, path: "" }, closed: false };
  // close releases any archive handle and invalidates all queued reads.
  async function close() {
    if (!scan.closed) {
      scan.closed = true;
      await scan.archive?.close();
    }
  }
  try {
    let items;
    if (kind !== "folder") {
      const { openZip } = await import("./brandprism-zip.mjs");
      scan.archive = await openZip(root);
      await verify(scan.source);
      if (asArchive) {
        const entry = await wholeArchive(scan);
        await onProgress?.({ scanned: 1, total: 1, accepted: 1, skipped: 0 });
        return { kind, root, entries: [entry], skipped: [], close };
      }
      items = scan.archive.entries;
    } else {
      items = await walk(scan.source);
    }
    const entries = [], skipped = [];
    const planned = items.map(item => ({ item, reason: skipReason(item) }));
    const totalBytes = planned.reduce((sum, { item, reason }) => reason ? sum : sum + item.size, 0);
    if (totalBytes > maxBytes) {
      throw new Error(limits);
    }
    planned.sort((a, b) => a.item.path < b.item.path ? -1 : a.item.path > b.item.path ? 1 : 0);
    for (const { item, reason } of planned) {
      const { path } = item;
      if (reason) {
        skipped.push({ path, reason });
      } else {
        const entry = await fingerprint(item, scan, signatures[extname(path).toLowerCase()]);
        if (entry) {
          entries.push(entry);
        } else {
          skipped.push({ path, reason: "invalid_header" });
        }
      }
      await onProgress?.({ scanned: entries.length + skipped.length, total: items.length,
        accepted: entries.length, skipped: skipped.length });
    }
    return { kind, root, entries, skipped, close };
  } catch (error) {
    await close();
    throw error;
  }
}

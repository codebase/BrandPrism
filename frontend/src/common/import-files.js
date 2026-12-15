// Inspect browser-selected files locally. Member paths are labels only, never
// filesystem names, URLs or work queued for the server.
const MiB = 1024 * 1024;
const maxFile = 32 * MiB, maxTotal = 2048 * MiB, maxCount = 10000;
const maxMetadata = 16 * MiB;
const invalid = "Choose a valid, unencrypted ZIP using stored or deflated files.";
const unsafe = "The selection contains unsafe, duplicate or conflicting paths.";
const limit = "Split the import into smaller sets of up to 10,000 items and 2 GiB.";
const damaged = "The contents changed or failed verification. Select the files again.";
const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const formats = new Set([
  "ai", "eps", "svg", "svgz", "psd", "psb", "indd", "idml", "fig", "sketch", "xd", "afdesign", "afphoto", "cdr", "xcf",
  "jpg", "jpeg", "jpe", "jfif", "jxl", "jp2", "png", "apng", "webp", "gif", "bmp", "ico", "avif", "heic", "heif", "tif", "tiff",
  "dng", "raw", "cr2", "cr3", "nef", "arw", "orf", "raf", "rw2", "pef", "srw", "exr", "hdr",
  "pdf", "txt", "md", "rtf", "doc", "docx", "odt", "xls", "xlsx", "csv", "ods", "ppt", "pptx", "odp", "key", "pages", "numbers",
  "css", "json", "xml", "xmp", "ase", "aco", "ttf", "otf", "woff", "woff2", "srt", "vtt",
  "mp4", "m4v", "mov", "webm", "avi", "mkv", "mpeg", "mpg", "m2ts", "3gp", "wmv", "flv", "ogv", "mxf",
  "mp3", "wav", "flac", "m4a", "aac", "aif", "aiff", "ogg", "oga", "opus",
]);
const archives = new Set(["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst"]);
const images = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif" };

// check rejects invalid metadata without reflecting untrusted filenames.
function check(condition, message = invalid) {
  if (!condition) {
    throw new Error(message);
  }
}

// register rejects aliases including implicit directory prefixes and file/directory collisions.
function register(tree, name, directory = false) {
  const parts = name.split("/");
  const path = name.normalize("NFC");
  check(parts.length <= 32 && encoder.encode(path).length <= 1024, limit);
  for (const [index, part] of parts.entries()) {
    const clean = part.normalize("NFC");
    check(clean && clean === clean.trim() && !clean.endsWith(".") && encoder.encode(clean).length <= 255 &&
      !/[\p{Cc}\p{Cf}\p{Cs}\u2028\u2029<>:"\\|?*]/u.test(clean) &&
      !/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(clean), unsafe);
    const key = clean.toLowerCase().toUpperCase().normalize("NFC");
    const last = index === parts.length - 1;
    const folder = directory || !last;
    if (!tree.has(key)) {
      tree.set(key, { part, folder, explicit: false, children: folder ? new Map() : null });
    }
    const node = tree.get(key);
    check(node.part === part && node.folder === folder && !(last && node.explicit), unsafe);
    if (last) {
      node.explicit = true;
    }
    tree = node.children;
  }
  return path;
}

// skipReason classifies names before opening any associated payload.
function skipReason(path, size) {
  for (const part of path.split("/")) {
    if (/^(?:__MACOSX|@eaDir|\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(part) || part.startsWith("._")) {
      return "metadata";
    }
    if (/^(?:[.@]|_\.|__)/.test(part)) {
      return "hidden";
    }
    if (/[%{}~$]/.test(part)) {
      return "unsafe_name";
    }
  }
  const ext = /\.([^./]+)$/.exec(path)?.[1].toLowerCase();
  if (archives.has(ext)) {
    return "archive";
  }
  if (!formats.has(ext)) {
    return "unsupported_type";
  }
  if (!size) {
    return "empty";
  }
  return size > maxFile ? "too_large" : undefined;
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  for (let bit = 0; bit < 8; bit++) {
    value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return value;
});

// crc32 computes the checksum over uncompressed bytes.
function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  }
  return ~crc >>> 0;
}

// readAt bounds each range before allocating, including on repeated upload reads.
async function readAt(file, offset, length, signal) {
  signal?.throwIfAborted();
  check(offset >= 0 && length >= 0 && offset + length <= file.size && length <= maxFile + MiB);
  const buffer = await file.slice(offset, offset + length).arrayBuffer();
  signal?.throwIfAborted();
  check(buffer.byteLength === length, damaged);
  return new Uint8Array(buffer);
}

// record provides little-endian access to a fixed range without copying the entry payload.
function record(bytes, start = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.byteLength - start);
  return { u16: pos => view.getUint16(pos, true), u32: pos => view.getUint32(pos, true) };
}

// checkExtras rejects alternate names, link metadata, ZIP64 and encrypted records.
function checkExtras(bytes, raw) {
  const { u16, u32 } = record(bytes);
  for (let pos = 0; pos < bytes.length;) {
    check(pos + 4 <= bytes.length);
    const id = u16(pos), n = u16(pos + 2);
    pos += 4;
    check(pos + n <= bytes.length && ![0x0001, 0x0017, 0x9901, 0x756e].includes(id) && !(id === 0x000d && n > 12));
    if (id === 0x7075) {
      check(n === raw.length + 5 && bytes[pos] === 1 && u32(pos + 1) === crc32(raw) &&
        raw.every((value, i) => value === bytes[pos + 5 + i]), unsafe);
    }
    pos += n;
  }
}

// directory reads the central directory only after verifying the single-disk end record.
async function directory(file, budget, signal) {
  const length = Math.min(file.size, 65535 + 22);
  const tail = await readAt(file, file.size - length, length, signal);
  const { u16, u32 } = record(tail);
  let end = -1;
  for (let i = length - 22; i >= 0; i--) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === length) {
      check(end === -1);
      end = i;
    }
  }
  check(end >= 0 && u32(end + 4) === 0);
  const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16);
  check(count === u16(end + 8) && start + size === file.size - length + end);
  check((budget.count -= count) >= 0 && (budget.central -= size) >= 0, limit);
  return { count, start, data: await readAt(file, start, size, signal) };
}

// records validates paths and declared sizes before reading local headers.
function records({ data, count, start }, prefix, tree, budget) {
  const rows = [];
  let pos = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= data.length);
    const { u16, u32 } = record(data, pos);
    check(u32(0) === 0x02014b50 && u16(34) === 0);
    const version = u16(6), flags = u16(8), method = u16(10);
    const crc = u32(16), packed = u32(20), size = u32(24);
    const n = u16(28), extra = u16(30), attrs = u32(38), mode = (attrs >>> 16) & 0xf000, offset = u32(42);
    const nameAt = pos + 46;
    pos = nameAt + n + extra + u16(32);
    check(pos <= data.length && n && n <= 1024 && version <= 20 && !(flags & ~0x080e));
    check(method === 0 ? packed === size && !(flags & 6) : method === 8 && packed > 0);
    check((budget.bytes -= size) >= 0, limit);
    const raw = data.subarray(nameAt, nameAt + n);
    const folder = raw.at(-1) === 47;
    check(!(attrs & 0x0448) && (!mode || mode === (folder ? 0x4000 : 0x8000)), unsafe);
    check(folder ? !size && !crc : !(attrs & 0x10), unsafe);
    const name = decoder.decode(raw);
    const path = register(tree, prefix + (folder ? name.slice(0, -1) : name), folder);
    checkExtras(data.subarray(nameAt + n, nameAt + n + extra), raw);
    rows.push({ path, raw, folder, offset, version, flags, method, crc, packed, size });
  }
  rows.sort((a, b) => a.offset - b.offset);
  check(pos === data.length && (rows[0]?.offset ?? start) === 0);
  return rows;
}

// localData verifies the local name, byte ranges, CRC metadata and optional stream descriptor.
async function localData(file, row, next, budget, signal) {
  const { raw, offset, flags, method, crc, packed, size } = row;
  check(offset + 30 <= next);
  const { u16, u32 } = record(await readAt(file, offset, 30, signal));
  check(u32(0) === 0x04034b50 && u16(4) === row.version && u16(6) === flags && u16(8) === method && u16(26) === raw.length);
  const sizes = [crc, packed, size];
  check(sizes.every((value, i) => u32(14 + i * 4) === value || (flags & 8 && !u32(14 + i * 4))));
  const meta = raw.length + u16(28), position = offset + 30 + meta, trailer = next - position - packed;
  check(flags & 8 ? trailer === 12 || trailer === 16 : trailer === 0);
  check((budget.local -= meta + 30) >= 0, limit);
  const details = await readAt(file, offset + 30, meta, signal);
  check(raw.every((value, i) => details[i] === value));
  checkExtras(details.subarray(raw.length), raw);
  if (trailer) {
    const descriptor = record(await readAt(file, next - trailer, trailer, signal));
    check((trailer === 12 || descriptor.u32(0) === 0x08074b50) &&
      sizes.every((value, i) => descriptor.u32(trailer - 12 + i * 4) === value));
  }
  return { path: row.path, file, position, method, crc, packed, size };
}

// inflate feeds small chunks and stops immediately if the declared output is exceeded.
async function inflate(bytes, size, signal) {
  const output = new Uint8Array(size);
  let input = 0, offset = 0;
  const source = new ReadableStream({
    pull(controller) {
      if (input >= bytes.length) {
        controller.close();
      } else {
        controller.enqueue(bytes.subarray(input, input + 2048));
        input += 2048;
      }
    },
  });
  const reader = source.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) {
        check(offset === size, damaged);
        return output;
      }
      check(offset + value.byteLength <= size, damaged);
      output.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

// contents verifies a single member without retaining other members in memory.
async function contents(row, signal) {
  const { file, size, method, position = 0, packed = size } = row;
  check(size <= maxFile && packed <= maxFile + MiB && size <= Math.max(MiB, packed * 200), limit);
  const bytes = await readAt(file, position, packed, signal);
  const data = method === 8 ? await inflate(bytes, size, signal) : bytes;
  signal?.throwIfAborted();
  check(data.length === size && (method === undefined || crc32(data) === row.crc), damaged);
  return data;
}

// appendZip inventories exactly one archive, with no recursion into member files.
async function appendZip(items, file, prefix, tree, budget, signal) {
  const central = await directory(file, budget, signal);
  const rows = records(central, prefix, tree, budget);
  for (const [index, row] of rows.entries()) {
    const item = await localData(file, row, rows[index + 1]?.offset ?? central.start, budget, signal);
    if (!row.folder) {
      items.push(item);
    } else if (row.method === 8) {
      await contents(item, signal);
    }
  }
}

// digest hashes the exact bytes shown in the selection.
async function digest(bytes) {
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

// selected returns a lazy reader that revalidates the original bytes before upload.
function selected(row, sha256) {
  const { path, size } = row;
  return { path, size, sha256, async read(signal) {
    const data = await contents(row, signal);
    check(await digest(data) === sha256, damaged);
    signal?.throwIfAborted();
    const name = path.split("/").at(-1);
    const type = images[name.split(".").at(-1).toLowerCase()] || "application/octet-stream";
    return new File([data], name, { type, lastModified: row.file.lastModified });
  } };
}

// inspectFiles lists a local selection in stable path order and hashes one eligible file at a time.
export async function inspectFiles(files, { signal, onProgress } = {}) {
  signal?.throwIfAborted();
  check(globalThis.crypto?.subtle, "Use HTTPS or localhost to verify files before importing.");
  check(files.length <= maxCount, limit);
  const budget = { count: maxCount, bytes: maxTotal, central: maxMetadata, local: maxMetadata };
  const tree = new Map(), items = [];
  let bytes = maxTotal;
  for (const input of files) {
    signal?.throwIfAborted();
    const file = input.file ?? input;
    const name = input.path ?? (file.webkitRelativePath || file.name);
    check(typeof name === "string" && typeof file.name === "string" && name.split("/").at(-1) === file.name, unsafe);
    check(Number.isSafeInteger(file.size) && file.size >= 0 && (bytes -= file.size) >= 0, limit);
    if (name === file.name && /\.zip$/i.test(name) && skipReason(name, file.size) === "archive") {
      register(new Map(), name);
      const prefix = files.length === 1 ? "" : name.slice(0, -4) + "/";
      if (prefix) {
        register(tree, prefix.slice(0, -1), true);
      }
      await appendZip(items, file, prefix, tree, budget, signal);
    } else {
      check(--budget.count >= 0 && (budget.bytes -= file.size) >= 0, limit);
      items.push({ file, path: register(tree, name), size: file.size });
    }
  }
  items.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const output = [];
  for (const row of items) {
    signal?.throwIfAborted();
    const { path, size } = row;
    const reason = skipReason(path, size);
    if (reason) {
      output.push({ path, size, reason });
    } else {
      try {
        const sha256 = await digest(await contents(row, signal));
        signal?.throwIfAborted();
        output.push(selected(row, sha256));
      } catch {
        signal?.throwIfAborted();
        output.push({ path, size, reason: "unreadable" });
      }
    }
    await onProgress?.({ scanned: output.length, total: items.length });
  }
  signal?.throwIfAborted();
  return output;
}

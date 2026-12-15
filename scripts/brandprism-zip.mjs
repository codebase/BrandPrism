// Read ordinary single-disk ZIPs without extracting archive paths to the filesystem.
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";
import { crc32, inflateRawSync } from "node:zlib";

const MiB = 1024 * 1024;
const maxEntry = 32 * MiB;
const maxTotal = 2048 * MiB;
const maxMetadata = 16 * MiB;
const invalid = "Invalid or unsupported ZIP. Choose a single, unencrypted ZIP with stored or deflated files.";
const unsafe = "The ZIP contains unsafe, duplicate or conflicting paths.";
const limit = "ZIP import limits exceeded. Split the archive into smaller sets.";
const changed = "The ZIP changed during import. Check the original and start a new scan.";
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// check stops before returning any unverified bytes or disclosing untrusted metadata.
function check(condition, message = invalid) {
  if (!condition) {
    throw new Error(message);
  }
}

// readAt reads an exact, already bounded range, including across short reads.
async function readAt(file, start, length) {
  const data = Buffer.allocUnsafe(length);
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await file.read(data, offset, length - offset, start + offset);
    check(bytesRead > 0, changed);
    offset += bytesRead;
  }
  return data;
}

// verifySource binds all readers to one unchanged, regular file.
async function verifySource(file, before) {
  const now = await file.stat({ bigint: true });
  check(now.isFile() && now.dev === before.dev && now.ino === before.ino && now.size === before.size &&
    now.mtimeNs === before.mtimeNs && now.ctimeNs === before.ctimeNs, changed);
}

// registerPath tracks implicit directories too, so a file cannot alias a parent folder.
function registerPath(tree, name, directory) {
  const parts = (directory ? name.slice(0, -1) : name).split("/");
  check(parts.length <= 32 && Buffer.byteLength(name) <= 1024, limit);
  for (const [index, part] of parts.entries()) {
    check(part && part === part.trim() && !part.endsWith(".") && Buffer.byteLength(part) <= 255 &&
      !/[\p{Cc}\p{Cf}<>:"\\|?*]/u.test(part) &&
      !/^(?:con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(?:\.|$)/i.test(part), unsafe);
    const key = part.normalize("NFC").toUpperCase().normalize("NFC");
    const last = index === parts.length - 1;
    const folder = directory || !last;
    let node = tree.get(key);
    if (!node) {
      node = { part, folder, explicit: false, children: new Map() };
      tree.set(key, node);
    }
    check(node.part === part && node.folder === folder && !(last && node.explicit), unsafe);
    if (last) {
      node.explicit = true;
    }
    tree = node.children;
  }
  return name.normalize("NFC");
}

// checkExtras refuses alternate names, link targets, encryption and ZIP64 fields.
function checkExtras(extra, raw) {
  for (let i = 0; i < extra.length;) {
    check(i + 4 <= extra.length);
    const id = extra.readUInt16LE(i);
    const size = extra.readUInt16LE(i + 2);
    i += 4;
    check(i + size <= extra.length);
    check(![0x0001, 0x0017, 0x9901, 0x756e].includes(id) && !(id === 0x000d && size > 12));
    if (id === 0x7075) {
      check(size >= 5 && extra[i] === 1 && extra.readUInt32LE(i + 1) === crc32(raw) &&
        extra.subarray(i + 5, i + size).equals(raw), unsafe);
    }
    i += size;
  }
}

// directoryRecords validates central metadata before any payload is read.
function directoryRecords(data, count) {
  const records = [], tree = new Map();
  let pos = 0, total = 0;
  for (let i = 0; i < count; i++) {
    check(pos + 46 <= data.length && data.readUInt32LE(pos) === 0x02014b50);
    const header = data.subarray(pos, pos + 46);
    const version = header.readUInt16LE(6), flags = header.readUInt16LE(8), method = header.readUInt16LE(10);
    const crc = header.readUInt32LE(16), packed = header.readUInt32LE(20), size = header.readUInt32LE(24);
    const nameLen = header.readUInt16LE(28), extraLen = header.readUInt16LE(30);
    const attrs = header.readUInt32LE(38), mode = (attrs >>> 16) & 0xf000;
    const offset = header.readUInt32LE(42);
    const start = pos + 46;
    pos = start + nameLen + extraLen + header.readUInt16LE(32);
    check(pos <= data.length && nameLen > 0 && nameLen <= 1024 && header.readUInt16LE(34) === 0);
    // Only UTF-8, a trailing data descriptor and ordinary deflate speed flags are understood.
    check(version <= 20 && (flags & ~0x080e) === 0);
    check(method === 0 ? size === packed && !(flags & 6) : method === 8 && packed > 0);
    total += size;
    check(total <= maxTotal, limit);
    const raw = data.subarray(start, start + nameLen);
    const directory = raw.at(-1) === 0x2f;
    // macOS ditto sets attribute 0x4000 on ordinary entries. ZIP encryption is in flags.
    check(!(attrs & 0x0448) && (!mode || mode === (directory ? 0x4000 : 0x8000)), unsafe);
    check(directory ? !size && !crc : !(attrs & 0x10), unsafe);
    const path = registerPath(tree, decoder.decode(raw), directory);
    checkExtras(data.subarray(start + nameLen, start + nameLen + extraLen), raw);
    records.push({ offset, raw, path, directory, version, flags, method, crc, packed, size });
  }
  check(pos === data.length);
  return records.sort((a, b) => a.offset - b.offset);
}

// directory reads the end record and central directory from the end of a bounded archive.
async function directory(file, length) {
  const tail = await readAt(file, Math.max(0, length - 65557), Math.min(length, 65557));
  let end = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50 && i + 22 + tail.readUInt16LE(i + 20) === tail.length) {
      check(end === -1);
      end = i;
    }
  }
  check(end >= 0 && tail.readUInt32LE(end + 4) === 0);
  const count = tail.readUInt16LE(end + 10), bytes = tail.readUInt32LE(end + 12), start = tail.readUInt32LE(end + 16);
  check(count <= 10000 && bytes <= maxMetadata, limit);
  check(count === tail.readUInt16LE(end + 8) && start + bytes === length - tail.length + end);
  const records = directoryRecords(await readAt(file, start, bytes), count);
  check((records[0]?.offset ?? start) === 0);
  return { records, start };
}

// checkSizes matches CRC and lengths in each copy of the metadata.
function checkSizes(data, start, row, optional = false) {
  for (const [i, value] of [row.crc, row.packed, row.size].entries()) {
    const actual = data.readUInt32LE(start + 4 * i);
    check(actual === value || (optional && actual === 0));
  }
}

// localData matches each local header and optional data descriptor to one complete range.
async function localData(file, row, next, budget) {
  const { offset, raw, flags, method, packed } = row;
  check(offset + 30 <= next);
  const header = await readAt(file, offset, 30);
  check(header.readUInt32LE(0) === 0x04034b50 && header.readUInt16LE(4) === row.version &&
    header.readUInt16LE(6) === flags && header.readUInt16LE(8) === method && header.readUInt16LE(26) === raw.length);
  checkSizes(header, 14, row, Boolean(flags & 8));
  const metadata = raw.length + header.readUInt16LE(28);
  const position = offset + 30 + metadata;
  const trailer = next - position - packed;
  check(flags & 8 ? trailer === 12 || trailer === 16 : trailer === 0);
  check(metadata <= budget, limit);
  const details = await readAt(file, offset + 30, metadata);
  check(details.subarray(0, raw.length).equals(raw));
  checkExtras(details.subarray(raw.length), raw);
  if (trailer) {
    const data = await readAt(file, position + packed, trailer);
    check(trailer === 12 || data.readUInt32LE(0) === 0x08074b50);
    checkSizes(data, trailer - 12, row);
  }
  return position;
}

// readEntry limits compressed input and decompressed output independently of the declared size.
async function readEntry(file, before, position, { size, packed, method, crc }) {
  check(size <= maxEntry && packed <= maxEntry + MiB && size <= Math.max(MiB, packed * 200), limit);
  await verifySource(file, before);
  let data = await readAt(file, position, packed);
  await verifySource(file, before);
  if (method === 8) {
    const { buffer, engine } = inflateRawSync(data, { info: true, maxOutputLength: Math.max(1, size) });
    check(engine.bytesWritten === packed);
    data = buffer;
  }
  check(data.length === size && crc32(data) === crc, "ZIP entry failed its length or CRC check.");
  return data;
}

// openZip lists safe relative names and supplies lazy entry readers until close().
export async function openZip(path) {
  const before = await lstat(path, { bigint: true });
  check(before.isFile() && before.nlink === 1n, unsafe);
  check(before.size <= BigInt(maxTotal), limit);
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    await verifySource(file, before);
    const { records, start } = await directory(file, Number(before.size));
    const entries = [];
    let budget = maxMetadata;
    for (const [index, row] of records.entries()) {
      const position = await localData(file, row, records[index + 1]?.offset ?? start, budget);
      budget -= position - row.offset;
      const read = () => readEntry(file, before, position, row);
      if (!row.directory) {
        entries.push({ path: row.path, size: row.size, read });
      } else if (row.method === 8) {
        await read();
      }
    }
    await verifySource(file, before);
    return { entries, close: () => file.close() };
  } catch (error) {
    await file.close();
    throw error;
  }
}

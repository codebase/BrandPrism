import assert from "node:assert/strict";
import { appendFileSync, linkSync, mkdtempSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { openZip } from "../brandprism-zip.mjs";

const MiB = 1024 * 1024;

// fixture writes synthetic archives only in a fresh test directory.
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "brandprism-zip-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "Campaign.zip");
  return { dir, file, open: bytes => {
    writeFileSync(file, bytes);
    return openZip(file);
  } };
}

// extra builds one length-prefixed metadata field.
function extra(id, payload) {
  const header = Buffer.alloc(4);
  header.writeUInt16LE(id);
  header.writeUInt16LE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

// archive builds small independent fixtures with optional signed or unsigned stream descriptors.
function archive(rows, comment = Buffer.alloc(0)) {
  const files = [], index = [];
  let offset = 0;
  for (const row of rows) {
    const name = Buffer.from(row.name ?? "photo.png");
    const data = Buffer.from(row.data ?? "");
    const method = row.method ?? 0;
    const packed = row.packed ?? (method === 8 ? deflateRawSync(data) : data);
    const fields = row.extra ?? Buffer.alloc(0);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(row.version ?? 20);
    common.writeUInt16LE((row.flags ?? 0) | (row.descriptor ? 8 : 0), 2);
    common.writeUInt16LE(method, 4);
    common.writeUInt32LE(row.crc ?? crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(row.size ?? data.length, 18);
    common.writeUInt16LE(name.length, 22);
    common.writeUInt16LE(fields.length, 24);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(0x0314, 4);
    common.copy(central, 6);
    central.writeUInt32LE(row.attrs ?? 0, 38);
    central.writeUInt32LE(offset, 42);
    index.push(central, name, fields);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    common.copy(local, 4);
    const descriptor = Buffer.alloc(row.descriptor ?? 0);
    if (descriptor.length) {
      descriptor.writeUInt32LE(0x08074b50);
      common.copy(descriptor, descriptor.length - 12, 10, 22);
      local.fill(0, 14, 26);
    }
    files.push(local, name, fields, packed, descriptor);
    offset += local.length + name.length + fields.length + packed.length + descriptor.length;
  }
  const table = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(rows.length, 8);
  end.writeUInt16LE(rows.length, 10);
  end.writeUInt32LE(table.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...files, table, end, comment]);
}

test("stored, deflated, UTF-8 and streamed entries are lazy restartable readers without extraction", async t => {
  const { open, dir } = fixture(t);
  const logo = Buffer.from("Brand/Cafe\u0301.svg");
  const unicode = Buffer.alloc(5);
  unicode[0] = 1;
  unicode.writeUInt32LE(crc32(logo), 1);
  const data = Buffer.from("Artwork".repeat(900));
  const zip = await open(archive([
    { name: logo, flags: 0x800, attrs: 0x81a44000, extra: extra(0x7075, Buffer.concat([unicode, logo])), data },
    { name: "Brand/", attrs: 0x41ed4000 },
    { name: "Brand/images/", method: 8, descriptor: 16 },
    { name: "Brand/images/1.png", data, method: 8, descriptor: 16, flags: 6 },
    { name: "Brand/images/2.png", data, method: 8, descriptor: 12 },
    { name: "Brand/images/3.png", data, descriptor: 12 },
    { name: "Brand/notes.txt" },
  ], Buffer.alloc(65535)));
  assert.deepEqual(zip.entries.map(row => row.path), ["Brand/Café.svg", "Brand/images/1.png", "Brand/images/2.png",
    "Brand/images/3.png", "Brand/notes.txt"]);
  for (const index of [2, 0, 1, 3, 1]) {
    assert.equal(zip.entries[index].size, data.length);
    assert.deepEqual(await zip.entries[index].read(), data);
  }
  assert.equal((await zip.entries.at(-1).read()).length, 0);
  assert.deepEqual(readdirSync(dir), ["Campaign.zip"]);
  await zip.close();
  await assert.rejects(zip.entries[0].read());
  const empty = await open(archive([]));
  assert.deepEqual(empty.entries, []);
  await empty.close();
});

test("names are portable, unambiguous and cannot represent special files or escape paths", async t => {
  const { open } = fixture(t);
  for (const name of ["", ".", "./logo.png", "a/../logo", "/logo", "a//b", "a\\b", "Z:/x", "x:stream", "prn.jpg",
    "LPT2.png", "COM¹.svg", "AUX .pdf", "bad./art", "x /a", " logo", "x\u0000y", "a\u202Egnp.jpg", "a\nb",
    "a".repeat(256), "x/".repeat(32) + "a", "x".repeat(250).concat("/").repeat(5), Buffer.of(0xff)]) {
    await assert.rejects(open(archive([{ name }])));
  }
  for (const names of [["a", "a"], ["Brand/Icon", "brand/icon"], ["Logo.svg", "LOGO.SVG"], ["a/", "a/"],
    ["a", "a/b"], ["a/b", "a"], ["a/", "a"], ["a/b", "A/c"], ["Café", "Cafe\u0301"]]) {
    await assert.rejects(open(archive(names.map(name => ({ name })))), /conflicting paths/);
  }
  for (const attrs of [0xa1ff0000, 0x60000000, 0x10000000, 0x41ed4000, 0x400, 0x40, 0x10, 8]) {
    await assert.rejects(open(archive([{ attrs }])), /conflicting paths/);
  }
  await assert.rejects(open(archive([{ name: "folder/", data: "hidden" }])));
});

test("encryption, unsupported methods, ambiguous headers and exceptional fields fail closed", async t => {
  const { open } = fixture(t);
  for (const entry of [{ method: 99 }, { method: 12 }, { flags: 1 }, { flags: 2 }, { flags: 0x40 }, { flags: 0x2000 },
    { version: 45 }, { extra: Buffer.alloc(2) }, { extra: Buffer.from([1, 1, 1, 1]) },
    ...[0x0001, 0x000d, 0x0017, 0x9901, 0x756e, 0x7075].map(id => ({ extra: extra(id, Buffer.alloc(13)) }))]) {
    await assert.rejects(open(archive([entry])));
  }
  const zip = archive([{ name: "a", data: "b", descriptor: 16 }, { name: "c", data: "d" }]);
  const second = 30 + 1 + 1 + 16;
  const central = second + 30 + 1 + 1;
  const end = zip.length - 22;
  for (const pos of [0, 4, 6, 8, 14, 18, 22, 26, 28, 30, 32, 36, 40, 44,
    central, central + 28, central + 30, central + 32, central + 34, central + 42, central + 47 + 42,
    end, end + 4, end + 8, end + 10, end + 12, end + 16, end + 20]) {
    const bad = Buffer.from(zip);
    bad[pos] ^= 64;
    await assert.rejects(open(bad), "Offset " + pos);
  }
  for (const malformed of [zip.subarray(9), zip.subarray(0, -1), Buffer.alloc(0), Buffer.alloc(100),
    Buffer.concat([zip, Buffer.from("trailer")]), Buffer.concat([zip, archive([])])]) {
    await assert.rejects(open(malformed));
  }
});

test("CRC, deflate termination, declared size and output limits apply before returning bytes", async t => {
  const { open } = fixture(t);
  const stream = deflateRawSync("Testing");
  const rows = [
    { name: "1", data: "abc", crc: 0 },
    { name: "2", method: 8, data: "Testing", packed: Buffer.concat([stream, Buffer.of(1)]) },
    { name: "3", method: 8, data: "Testing", packed: stream.subarray(0, -1) },
    { name: "4", method: 8, data: "Testing", size: 6 },
    { name: "5", method: 8, data: "Testing", size: 9 },
    { name: "6", method: 8, data: Buffer.alloc(2 * MiB), size: 64 },
    { name: "7", method: 8, data: Buffer.alloc(2 * MiB) },
    { name: "8", method: 8, size: 32 * MiB + 1 },
  ];
  const zip = await open(archive(rows));
  assert.equal(zip.entries.length, rows.length);
  assert.equal(zip.entries.at(-1).size, 32 * MiB + 1);
  for (const entry of zip.entries) {
    await assert.rejects(entry.read());
  }
  await zip.close();
});

test("size, directory and entry limits are checked on the inventory before payloads", async t => {
  const { open, file } = fixture(t);
  const count = archive([]);
  count.writeUInt16LE(10001, 10);
  await assert.rejects(open(count), /limits/);
  const large = archive([]);
  large.writeUInt32LE(16 * MiB + 1, 12);
  await assert.rejects(open(large), /limits/);
  await assert.rejects(open(archive([{ name: "a", method: 8, size: 2048 * MiB }, { data: "x" }])), /limits/);
  truncateSync(file, 2048 * MiB + 1);
  await assert.rejects(openZip(file), /limits/);
});

test("file replacement, in-place edits, links and non-files never bypass source checks", async t => {
  const { dir, file, open } = fixture(t);
  const zip = await open(archive([{ data: "original" }]));
  appendFileSync(file, "extra");
  await assert.rejects(zip.entries[0].read(), /changed/);
  await zip.close();
  await assert.rejects(openZip(dir), /unsafe/);
  if (process.platform !== "win32") {
    symlinkSync(file, join(dir, "link"));
    await assert.rejects(openZip(join(dir, "link")), /unsafe/);
    linkSync(file, join(dir, "alias"));
    await assert.rejects(openZip(file), /unsafe/);
  }
});

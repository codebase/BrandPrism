import { Buffer } from "node:buffer";
import { crc32 } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logos, templates } from "common/brand-art";
import { brandGuidelines, brandSummary, kitArchive } from "common/brand-kit";
import { gettext } from "common/gettext";
import { brandFonts, brandPalette } from "options/brand-palette";

// Read the central directory as a ZIP reader would, then check each uncompressed
// member against its local header and a CRC calculated independently by zlib.
async function unpack(section, count) {
  const archive = kitArchive(section);
  expect(archive.type).toBe("application/zip");
  const bytes = Buffer.from(await archive.arrayBuffer());
  const decode = new TextDecoder("utf-8", { fatal: true });
  const end = bytes.length - 22;
  expect(bytes.readUInt32LE(end)).toBe(0x06054b50);
  expect(bytes.readUInt16LE(end + 8)).toBe(count);
  expect(bytes.readUInt16LE(end + 10)).toBe(count);
  expect(bytes.readUInt16LE(end + 20)).toBe(0);
  const directory = bytes.readUInt32LE(end + 16);
  expect(directory + bytes.readUInt32LE(end + 12)).toBe(end);

  const files = new Map();
  let entry = directory;
  let nextLocal = 0;
  for (let i = 0; i < count; i++) {
    expect(bytes.readUInt32LE(entry)).toBe(0x02014b50);
    const local = bytes.readUInt32LE(entry + 42);
    expect(local).toBe(nextLocal);
    expect(bytes.readUInt32LE(local)).toBe(0x04034b50);
    // Both headers describe the same version, flags, method, timestamps, CRC,
    // byte lengths, filename length and empty extra field.
    expect(bytes.subarray(local + 4, local + 30)).toEqual(bytes.subarray(entry + 6, entry + 32));
    expect(bytes.readUInt16LE(local + 6)).toBe(0x0800); // UTF-8, no encryption or data descriptor.
    expect(bytes.readUInt16LE(local + 8)).toBe(0); // Stored.
    const length = bytes.readUInt32LE(local + 18);
    expect(bytes.readUInt32LE(local + 22)).toBe(length);
    const nameLength = bytes.readUInt16LE(local + 26);
    expect(bytes.readUInt16LE(local + 28)).toBe(0);
    const data = local + 30 + nameLength;
    const name = decode.decode(bytes.subarray(entry + 46, entry + 46 + nameLength));
    expect(decode.decode(bytes.subarray(local + 30, data))).toBe(name);
    expect(files.has(name)).toBe(false);
    nextLocal = data + length;
    const payload = bytes.subarray(data, nextLocal);
    expect(crc32(payload)).toBe(bytes.readUInt32LE(local + 14));
    files.set(name, decode.decode(payload));
    entry += 46 + nameLength + bytes.readUInt16LE(entry + 32);
  }
  expect(nextLocal).toBe(directory);
  expect(entry).toBe(end);
  return files;
}

describe("BrandPrism ZIP downloads", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["logos", 4, logos, []],
    ["templates", 3, templates, []],
    ["kits", 9, [...logos, ...templates], ["BrandPrism.css", "Guidelines.txt"]],
    ["press", 6, logos, ["About BrandPrism.txt", "Guidelines.txt"]],
  ])("includes only the expected files and intact SVGs in %s", async (section, count, artwork, extras) => {
    const files = await unpack(section, count);
    const filenames = artwork.map(({ id }) => "BrandPrism-" + id + ".svg");
    expect([...files.keys()].sort()).toEqual([...filenames, ...extras].sort());
    artwork.forEach(({ svg }, index) => expect(files.get(filenames[index])).toBe(svg));
  });

  it.each([["kits", 9], ["press", 6]])("preserves translated guidelines and byte offsets in %s", async (section, count) => {
    const prefix = "Café · 日本語 🎨 ";
    vi.spyOn(gettext, "$gettext").mockImplementation((message) => prefix + message);
    const files = await unpack(section, count);
    const guidelines = files.get("Guidelines.txt");
    expect(guidelines).toContain(prefix);
    for (const { title, text } of brandGuidelines()) {
      expect(guidelines).toContain(title);
      expect(guidelines).toContain(text);
    }
  });

  it("exports the displayed color and font tokens in the design kit", async () => {
    const files = await unpack("kits", 9);
    const css = files.get("BrandPrism.css");
    expect(css).toContain(":root {");
    for (const { name, hex } of brandPalette) {
      expect(css).toContain("--bp-" + name.toLowerCase() + ": " + hex + ";");
    }
    expect(css).toContain("--bp-font-sans: " + brandFonts[0].stack + ";");
    expect(css).toContain("--bp-font-mono: " + brandFonts[1].stack + ";");
  });

  it("includes the published introduction and website in the press kit", async () => {
    const files = await unpack("press", 6);
    const about = files.get("About BrandPrism.txt");
    expect(about).toContain(brandSummary);
    expect(about).toContain("https://brandprism.app/");
  });
});

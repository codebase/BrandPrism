import { Buffer } from "node:buffer";
import { createHash, webcrypto } from "node:crypto";
import { DecompressionStream, ReadableStream } from "node:stream/web";
import { crc32, deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { zipArchive } from "common/brand-kit";
import { inspectFiles } from "common/import-files";

const MiB = 1024 * 1024;
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

// stored builds an archive using the application's real export writer.
function stored(files, name = "Campaign.zip") {
  return new File([zipArchive(files)], name, { type: "application/zip" });
}

// streamed writes a deflated member with a trailing descriptor, like a streaming ZIP producer.
function streamed({ name = "Studio/Logo.svg", data = "<svg/>", size, signature = true, crc, flags = 8, mode = 0x81a44000 } = {}) {
  const path = Buffer.from(name);
  const compressed = deflateRawSync(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(flags, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(path.length, 26);
  const descriptor = Buffer.alloc(signature ? 16 : 12);
  descriptor.writeUInt32LE(0x08074b50);
  descriptor.writeUInt32LE(crc ?? crc32(data), descriptor.length - 12);
  descriptor.writeUInt32LE(compressed.length, descriptor.length - 8);
  descriptor.writeUInt32LE(size ?? Buffer.byteLength(data), descriptor.length - 4);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(0x0314, 4);
  header.copy(central, 6, 4);
  descriptor.copy(central, 16, descriptor.length - 12);
  central.writeUInt32LE(mode, 38);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + path.length, 12);
  end.writeUInt32LE(header.length + path.length + compressed.length + descriptor.length, 16);
  return new File([header, path, compressed, descriptor, central, path, end], "Artwork.ZIP");
}

describe("Private local file selection", () => {
  beforeEach(() => {
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("ReadableStream", ReadableStream);
    vi.stubGlobal("DecompressionStream", DecompressionStream);
  });

  afterEach(() => vi.unstubAllGlobals());

  it("keeps folders and versions human-readable, sorts paths and preserves equal content for selection", async () => {
    const logo = new File(["artwork"], "Cafe\u0301.ai");
    Object.defineProperty(logo, "webkitRelativePath", { value: "Studio/Cafe\u0301.ai" });
    const progress = vi.fn();
    const result = await inspectFiles([
      logo,
      { file: new File(["artwork"], "poster.psd"), path: "Art/print/poster.psd" },
      new File(["brief"], "Pitch.pdf"),
    ], { onProgress: progress });
    expect(result.map(item => item.path)).toEqual(["Art/print/poster.psd", "Pitch.pdf", "Studio/Café.ai"]);
    expect(result.map(item => item.sha256)).toEqual([sha("artwork"), sha("brief"), sha("artwork")]);
    expect(progress.mock.calls.map(([event]) => event)).toEqual([1, 2, 3].map(scanned => ({ scanned, total: 3 })));
    const file = await result[2].read();
    expect(file.name).toBe("Café.ai");
    expect(await file.text()).toBe("artwork");
  });

  it("expands a single ZIP directly, verifies stored bytes and never descends into member archives", async () => {
    const result = await inspectFiles([stored({
      "Summer/": "", "Summer/promo.JPG": "jpeg", "Summer/edits.fig": "Design",
      "Summer/other.zip": "nested", "Summer/readme.txt": "Read me", "__MACOSX/file": "hidden",
    })]);
    expect(result.map(item => [item.path, item.reason])).toEqual([
      ["Summer/edits.fig", undefined], ["Summer/other.zip", "archive"], ["Summer/promo.JPG", undefined],
      ["Summer/readme.txt", undefined], ["__MACOSX/file", "metadata"],
    ]);
    expect(result[2].sha256).toBe(sha("jpeg"));
    const file = await result[2].read();
    expect(file.name).toBe("promo.JPG");
    expect(file.type).toBe("image/jpeg");
    expect(await file.text()).toBe("jpeg");
    expect(result[1]).not.toHaveProperty("read");
    expect(result[4]).not.toHaveProperty("sha256");
  });

  it("separates multiple archives and does not expand a ZIP found in a selected folder", async () => {
    const rows = await inspectFiles([
      stored({ "1.png": "sun" }, "Summer.zip"),
      stored({ "1.png": "snow" }, "Winter.zip"),
      { file: new File(["unopened"], "extra.zip"), path: "Misc/extra.zip" },
    ]);
    expect(rows.map(item => item.path)).toEqual(["Misc/extra.zip", "Summer/1.png", "Winter/1.png"]);
    expect(rows[0].reason).toBe("archive");
    expect(await (await rows[1].read()).text()).toBe("sun");
    expect(await (await rows[2].read()).text()).toBe("snow");
  });

  it.each([true, false])("checks raw deflate with streamed descriptors, signed %s", async signature => {
    const data = "Design résumé 🌈".repeat(250);
    const [row] = await inspectFiles([streamed({ signature, data })]);
    expect(row).toMatchObject({ path: "Studio/Logo.svg", size: Buffer.byteLength(data), sha256: sha(data) });
    expect(await (await row.read()).text()).toBe(data);
    expect(await (await row.read()).text()).toBe(data);
  });

  it("never reads skipped names, oversized files, unsupported formats or empty members", async () => {
    const large = new File([], "Large.mov");
    Object.defineProperty(large, "size", { value: 32 * MiB + 1 });
    const slice = vi.spyOn(large, "slice");
    const result = await inspectFiles([large, stored({
      "Empty.gif": "", "index.exe": "program", "Bad%.psd": "unsafe", ".secret/data.txt": "sensitive", "._index": "metadata",
    })]);
    expect(result.map(row => row.reason).sort()).toEqual(["empty", "hidden", "metadata", "too_large", "unsafe_name", "unsupported_type"]);
    expect(result.every(row => !row.read && !row.sha256)).toBe(true);
    expect(slice).not.toHaveBeenCalled();
  });

  it("protects against unsafe paths, aliases, mixed file/directory names, links, encryption and exceptional limits", async () => {
    for (const name of ["../Logo.svg", "/root/file", "path//file", "D:/file", "x\\file", "CON.txt", "a\u202e.jpg", "a./x", "x/".repeat(33) + "b"]) {
      await expect(inspectFiles([stored({ [name]: "bad" })])).rejects.toThrow();
    }
    for (const files of [{ "Name.jpg": "a", "name.JPG": "b" }, { A: "a", "A/b": "b" }, { "á.pdf": "a", "a\u0301.pdf": "b" }]) {
      await expect(inspectFiles([stored(files)])).rejects.toThrow();
    }
    for (const zip of [streamed({ flags: 9 }), streamed({ mode: 0xa1ff0000 }), streamed({ size: 2 ** 31 + 1 })]) {
      await expect(inspectFiles([zip])).rejects.toThrow();
    }
    const file = new File(["data"], "poster.jpg");
    await expect(inspectFiles([{ file, path: "../poster.jpg" }])).rejects.toThrow();
    await expect(inspectFiles([{ file, path: "other.png" }])).rejects.toThrow();
    await expect(inspectFiles(Array(10001).fill(file))).rejects.toThrow();
    Object.defineProperty(file, "size", { value: 2 ** 31 + 1 });
    await expect(inspectFiles([file])).rejects.toThrow();
  });

  it("does not return unverified bytes for corrupt CRCs, oversized inflation or altered input", async () => {
    for (const zip of [streamed({ crc: 0 }), streamed({ size: 1, data: Buffer.alloc(MiB) }),
      streamed({ size: 7 }), streamed({ data: Buffer.alloc(2 * MiB) })]) {
      const [row] = await inspectFiles([zip]);
      expect(row.reason).toBe("unreadable");
      expect(row.read).toBeUndefined();
    }
    const original = new File(["ABCDE"], "file.txt");
    const [row] = await inspectFiles([original]);
    vi.spyOn(original, "slice").mockReturnValue(new Blob(["12345"]));
    await expect(row.read()).rejects.toThrow(/changed/);
  });

  it("rejects mismatched headers, extra trailers, corrupt descriptors and fake ZIPs", async () => {
    const data = Buffer.from(await streamed().arrayBuffer());
    const central = data.readUInt32LE(data.length - 6);
    for (const pos of [0, 6, 8, 14, 26, 28, 30, central - 16, central - 12, central, central + 34, central + 42,
      data.length - 22, data.length - 10, data.length - 6]) {
      const changed = Buffer.from(data);
      changed[pos] ^= 64;
      await expect(inspectFiles([new File([changed], "altered.zip")])).rejects.toThrow();
    }
    await expect(inspectFiles([new File(["x"], "bad.zip")])).rejects.toThrow();
    await expect(inspectFiles([new File([data, "end"], "hidden.zip")])).rejects.toThrow();
  });

  it("stops promptly on cancellation and refuses to claim an unverified selection", async () => {
    const controller = new AbortController();
    const { signal } = controller;
    const onProgress = vi.fn(() => controller.abort());
    const file = stored({ "a.png": "one", "b.png": "two" });
    await expect(inspectFiles([file], { signal, onProgress })).rejects.toMatchObject({ name: "AbortError" });
    expect(onProgress).toHaveBeenCalledTimes(1);
    await expect(inspectFiles([file], { signal })).rejects.toMatchObject({ name: "AbortError" });
    const [row] = await inspectFiles([file]);
    await expect(row.read(signal)).rejects.toMatchObject({ name: "AbortError" });
    vi.stubGlobal("crypto", {});
    await expect(inspectFiles([file])).rejects.toThrow(/HTTPS/);
  });
});

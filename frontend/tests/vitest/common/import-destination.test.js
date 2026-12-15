import { afterEach, describe, expect, it, vi } from "vitest";
import $api from "common/api";
import { collections, destinations, droppedFiles, findDuplicates, importFile } from "common/import-destination";

const sha256 = "a".repeat(64);
const assignment = { brandID: "studio", campaignID: "summer" };

afterEach(() => vi.restoreAllMocks());

describe("Managed import destinations", () => {
  it("paginates collection choices within one brand and rejects cross-brand entries", async () => {
    const page = Array.from({ length: 500 }, (_, i) => ({ UID: "c" + i, Name: "Print " + i, BrandID: "a" }));
    const get = vi.spyOn($api, "get").mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ data: [] });
    expect(await collections({ brandID: "a" })).toEqual(page);
    expect(get.mock.calls[1][1].params).toEqual({ count: 500, offset: 500, brand_id: "a" });
    get.mockResolvedValueOnce({ data: page });
    await expect(collections({ brandID: "b" })).rejects.toThrow("Invalid collection list");
  });

  it("includes each parent once and distinguishes browsing all folders from an unassigned destination", async () => {
    const get = vi.spyOn($api, "get").mockResolvedValue({ data: ["Print/A4/Exports", "Art", "Print/A4", "Print/A3"] });
    const { signal } = new AbortController();
    expect(await destinations()).toEqual(["Art", "Print", "Print/A3", "Print/A4", "Print/A4/Exports"]);
    await destinations({ brandID: "", campaignID: "", signal });
    await destinations({ brandID: "studio" });
    const urls = get.mock.calls.map(([url, config]) => $api.getUri({ url, ...config }));
    expect(urls[0]).toMatch(/assets\/import\/folders$/);
    expect(urls[1]).toBe(urls[0] + "?brand_id=&campaign_id=");
    expect(urls[2]).toBe(urls[0] + "?brand_id=studio");
    expect(get.mock.calls[1][1].signal).toBe(signal);
  });

  it("rejects malformed folder responses before presenting choices", async () => {
    const get = vi.spyOn($api, "get");
    for (const data of [null, {}, [""], ["Print", 3]]) {
      get.mockResolvedValueOnce({ data });
      await expect(destinations()).rejects.toThrow("Invalid destination list");
    }
  });
});

describe("Duplicate checks", () => {
  it("sends only unique eligible digests, one batch of at most 250 at a time", async () => {
    const hashes = Array.from({ length: 251 }, (_, i) => i.toString(16).padStart(64, "0"));
    const entries = hashes.map(hash => ({ sha256: hash, path: "private/file.jpg" }));
    const { signal } = new AbortController();
    const first = Promise.withResolvers();
    const post = vi.spyOn($api, "post").mockReturnValueOnce(first.promise).mockResolvedValueOnce({ data: [hashes[250]] });
    const result = findDuplicates([...entries, entries[0], { reason: "hidden" }], { ...assignment, signal });
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("assets/import/check", { BrandID: "studio", CampaignID: "summer", Hashes: hashes.slice(0, 250) }, { signal });
    first.resolve({ data: [hashes[1], hashes[1]] });
    expect(await result).toEqual(new Set([hashes[1], hashes[250]]));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenLastCalledWith("assets/import/check", { BrandID: "studio", CampaignID: "summer", Hashes: [hashes[250]] }, { signal });
  });

  it("skips empty selections and validates all fingerprints before asking the server", async () => {
    const post = vi.spyOn($api, "post");
    expect(await findDuplicates([{ reason: "unsupported_type" }])).toEqual(new Set());
    for (const invalid of [undefined, "a", sha256.toUpperCase()]) {
      await expect(findDuplicates([{ sha256 }, { sha256: invalid }])).rejects.toThrow("Missing file fingerprint");
    }
    expect(post).not.toHaveBeenCalled();
  });

  it("checks the exact blank assignment and rejects matches outside the submitted batch", async () => {
    const post = vi.spyOn($api, "post");
    for (const data of [null, {}, ["b".repeat(64)]]) {
      post.mockResolvedValueOnce({ data });
      await expect(findDuplicates([{ sha256 }])).rejects.toThrow("Invalid duplicate check");
    }
    expect(post.mock.calls[0][1]).toEqual({ BrandID: "", CampaignID: "", Hashes: [sha256] });
  });
});

describe("Managed file uploads", () => {
  const file = new File(["artwork"], "Proof.pdf", { type: "application/pdf" });
  const folder = "Launch/Print";

  it("submits inspected bytes and their assignment with progress and cancellation, then checks the receipt", async () => {
    const { signal } = new AbortController();
    const onUploadProgress = vi.fn();
    const post = vi.spyOn($api, "post").mockResolvedValue({ data: { UID: "draft", FileHash: sha256, Folder: folder } });
    const result = await importFile(file, { ...assignment, folder, sha256, signal, onUploadProgress });
    expect(result).toEqual({ duplicate: false, uid: "draft" });
    const [route, form, options] = post.mock.calls[0];
    expect(route).toBe("assets");
    expect(options).toEqual({ signal, onUploadProgress });
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("file").name).toBe(file.name);
    expect(await form.get("file").text()).toBe("artwork");
    expect(Object.fromEntries(form)).toEqual({ file: expect.any(File), ImportSHA256: sha256, Folder: folder, BrandID: "studio", CampaignID: "summer" });
  });

  it("submits empty metadata explicitly for unassigned files in the root", async () => {
    const post = vi.spyOn($api, "post").mockResolvedValue({ data: { UID: "root", FileHash: sha256 } });
    expect(await importFile(file, { sha256 })).toEqual({ duplicate: false, uid: "root" });
    expect(Object.fromEntries(post.mock.calls[0][1])).toMatchObject({ Folder: "", BrandID: "", CampaignID: "" });
  });

  it("recognizes a duplicate in a different folder from either response header shape", async () => {
    const post = vi.spyOn($api, "post");
    for (const headers of [new Headers({ "X-Import-Duplicate": "true" }), { "x-import-duplicate": "true" }]) {
      post.mockResolvedValueOnce({ headers, data: { UID: "existing", FileHash: sha256, Folder: "Earlier" } });
      expect(await importFile(file, { sha256, folder })).toEqual({ duplicate: true, uid: "existing" });
    }
  });

  it("blocks missing fingerprints and orphan campaigns, then stops on incomplete or contradictory receipts", async () => {
    const post = vi.spyOn($api, "post");
    await expect(importFile(file, {})).rejects.toThrow("Invalid file or destination");
    await expect(importFile(file, { sha256, campaignID: "summer" })).rejects.toThrow("Invalid file or destination");
    expect(post).not.toHaveBeenCalled();
    for (const data of [null, { FileHash: sha256 }, { UID: "other", FileHash: "b".repeat(64) }, { UID: "draft", FileHash: sha256, Folder: "Other" }]) {
      post.mockResolvedValueOnce({ data });
      await expect(importFile(file, { sha256 })).rejects.toThrow("Verify the imported file");
    }
    expect(post).toHaveBeenCalledTimes(4);
  });
});

function directory(name, ...pages) {
  const readEntries = vi.fn(resolve => resolve(pages.shift() || []));
  return { name, isDirectory: true, createReader: vi.fn(() => ({ readEntries })) };
}

function droppedFile(name) {
  const file = new File([name], name);
  return { name, isFile: true, file: resolve => resolve(file) };
}

describe("Dropped folder traversal", () => {
  it("drains multiple browser pages, keeps nested paths and never opens hidden or metadata folders", async () => {
    const hidden = directory(".private");
    const metadata = directory("__MACOSX");
    const photos = Array.from({ length: 100 }, (_, index) => droppedFile(index + ".jpg"));
    const root = directory("Summer", photos, [directory("Print", [droppedFile("Proof.pdf")]), hidden, metadata, droppedFile("last.jpg")]);
    const files = await droppedFiles([root]);
    expect(files).toHaveLength(102);
    expect(files.map(entry => entry.path)).toEqual(expect.arrayContaining(["Summer/0.jpg", "Summer/99.jpg", "Summer/last.jpg", "Summer/Print/Proof.pdf"]));
    expect(files.every(entry => entry.path.endsWith("/" + entry.file.name))).toBe(true);
    expect(root.createReader).toHaveBeenCalledTimes(1);
    expect(hidden.createReader).not.toHaveBeenCalled();
    expect(metadata.createReader).not.toHaveBeenCalled();
  });

  it("bounds the queue and depth, and rejects invalid entries or path separators", async () => {
    for (const entry of [null, { name: "" }, droppedFile("a/b"), droppedFile("a\\b")]) {
      await expect(droppedFiles([entry])).rejects.toThrow("Invalid dropped folder");
    }
    const nested = count => Array.from({ length: count }).reduce(child => directory("a", [child]), droppedFile("Art.jpg"));
    expect(await droppedFiles([nested(32)])).toHaveLength(1);
    await expect(droppedFiles([nested(33)])).rejects.toThrow("Invalid dropped folder");
    await expect(droppedFiles([directory("Large", Array(10000).fill(null))])).rejects.toThrow("Too many files");
  });

  it("surfaces directory and file access errors without reporting a partial selection", async () => {
    const denied = new Error("Access denied");
    const fail = (_, reject) => reject(denied);
    for (const entry of [
      { name: "Art", isDirectory: true, createReader: () => ({ readEntries: fail }) },
      { name: "Proof.pdf", isFile: true, file: fail },
    ]) {
      await expect(droppedFiles([droppedFile("first.png"), entry])).rejects.toBe(denied);
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import $api from "common/api";
import ImportDialog from "component/asset/import-dialog.vue";
import { inspectFiles } from "common/import-files";
import { collections, destinations, droppedFiles, findDuplicates, importFile } from "common/import-destination";
import "../../fixtures";

vi.mock("common/import-files", () => ({ inspectFiles: vi.fn() }));
vi.mock("common/import-destination", () => ({
  collections: vi.fn(), destinations: vi.fn(), droppedFiles: vi.fn(), findDuplicates: vi.fn(), importFile: vi.fn(),
}));

const brands = [
  { UID: "brand-a", Name: "Studio", Campaigns: [
    { UID: "summer", Name: "Summer", BrandID: "brand-a" },
    { UID: "hidden", Name: "Hidden", DeletedAt: "2026-01-01" },
    { UID: "other", Name: "Wrong brand", BrandID: "brand-b" },
  ] },
  { UID: "brand-b", Name: "Agency" },
  { UID: "old", Name: "Archived", DeletedAt: "2026-01-01" },
];

// item supplies lazy bytes that remain unread until the user starts an import.
function item(path, hash) {
  return { path, size: 2048, sha256: hash.repeat(64), read: vi.fn(async () => new File([hash], path.split("/").at(-1))) };
}

describe("collection import requests", () => {
  afterEach(() => vi.restoreAllMocks());

  it("distinguishes browsing all collections from unassigned and rejects other brands", async () => {
    const api = await vi.importActual("common/import-destination");
    const data = [{ UID: "kit", Name: "Launch", BrandID: "brand-a" }];
    const get = vi.spyOn($api, "get").mockResolvedValue({ data });
    expect(await api.collections()).toEqual(data);
    expect(get.mock.calls[0][1].params.brand_id).toBeUndefined();
    await expect(api.collections({ brandID: "" })).rejects.toThrow("Invalid collection list");
    expect(get.mock.calls[1][1].params.brand_id).toBe("");
  });

  it("sends exclusive collection fields and verifies the assignment header", async () => {
    const api = await vi.importActual("common/import-destination");
    const sha256 = "a".repeat(64);
    const file = new File(["data"], "Logo.png");
    const data = { UID: "draft", FileHash: sha256 };
    const post = vi.spyOn($api, "post").mockResolvedValue({ data, headers: { "x-import-collection": "kit" } });
    const created = await api.importFile(file, { sha256, newCollection: "Launch" });
    expect(created.collectionID).toBe("kit");
    await api.importFile(file, { sha256, collectionID: created.collectionID });
    expect(post.mock.calls.map(([, form]) => [form.get("NewCollection"), form.get("CollectionID")])).toEqual([
      ["Launch", null], [null, "kit"],
    ]);
    await expect(api.importFile(file, { sha256, collectionID: "kit", newCollection: "Launch" })).rejects.toThrow();
    expect(post).toHaveBeenCalledTimes(2);
    await expect(api.importFile(file, { sha256, collectionID: "other" })).rejects.toThrow("Verify the imported collection");
    post.mockResolvedValueOnce({ data, headers: { "x-import-duplicate": "true" } });
    expect(await api.importFile(file, { sha256, newCollection: "Launch" })).toEqual({ duplicate: true, uid: "draft" });
  });
});

describe("managed import dialog", () => {
  let wrapper, files, assets, opener;
  const dialogs = HTMLDialogElement.prototype;
  const original = { showModal: dialogs.showModal, close: dialogs.close };

  beforeEach(() => {
    vi.resetAllMocks();
    dialogs.showModal = function () {
      this.open = true;
    };
    dialogs.close = vi.fn();
    opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    files = [new File(["archive"], "Studio.zip")];
    assets = [item("Launch/Logo.svg", "a"), item("Launch/Print/Ad.png", "b"), item("Press/Logo.svg", "c")];
    inspectFiles.mockResolvedValue(assets);
    destinations.mockResolvedValue(["Print", "Print/Summer"]);
    collections.mockImplementation(async ({ brandID }) => brandID === "brand-a"
      ? [{ UID: "album", Name: "Press Kit", BrandID: brandID }] : []);
    findDuplicates.mockResolvedValue(new Set());
    importFile.mockResolvedValue({ duplicate: false, uid: "draft" });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = undefined;
    opener.remove();
    for (const [key, value] of Object.entries(original)) {
      if (value) {
        dialogs[key] = value;
      } else {
        delete dialogs[key];
      }
    }
  });

  // render attaches the modal to test focus restoration as well as its actual inputs.
  async function render(props) {
    wrapper = mount(ImportDialog, {
      attachTo: document.body,
      props: { brands, files, ...props },
    });
    await flushPromises();
  }

  // choose locates a checkbox by its path to avoid ambiguity between duplicate basenames.
  function choose(path) {
    return wrapper.get('input[aria-label="Select ' + path + '"]');
  }

  it("offers separate folder and ZIP pickers, handles cancel and returns focus to the opener", async () => {
    await render({ files: [] });
    expect(wrapper.get("dialog").element.open).toBe(true);
    expect(wrapper.find("input[webkitdirectory]").exists()).toBe(true);
    expect(inspectFiles).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(wrapper.get(".close").element);
    const input = wrapper.get("input[type=file]:not([webkitdirectory])");
    Object.defineProperty(input.element, "files", { value: files });
    await input.trigger("change");
    await flushPromises();
    expect(wrapper.text()).toContain("Studio.zip");
    expect(importFile).not.toHaveBeenCalled();
    await wrapper.get("dialog").trigger("cancel");
    expect(wrapper.emitted("close")).toHaveLength(1);
    wrapper.unmount();
    wrapper = null;
    expect(document.activeElement).toBe(opener);
  });

  it("filters duplicate and skipped files, expands nested folders and propagates partial selections", async () => {
    assets.push(item("Press/Copy.svg", "a"), { path: "Press/.secret", reason: "hidden" });
    findDuplicates.mockResolvedValue(new Set([assets[2].sha256]));
    await render();
    expect(wrapper.get(".select-all").text()).toContain("2 duplicates");
    expect(wrapper.get(".select-all").text()).toContain("1 skipped");
    expect(wrapper.get("footer").text()).toContain("2 selected");
    expect(wrapper.get("footer").text()).toContain("4 KB");
    expect(choose("Press").element.disabled).toBe(true);
    await wrapper.findAll(".disclosure")[0].trigger("keydown", { key: "ArrowRight" });
    await wrapper.findAll(".disclosure")[1].trigger("click");
    await choose("Launch/Print/Ad.png").setValue(false);
    expect(choose("Launch").element.indeterminate).toBe(true);
    expect(choose("Launch/Print").element.checked).toBe(false);
    expect(wrapper.get(".select-all input").element.indeterminate).toBe(true);
    await choose("Launch").setValue(true);
    expect(choose("Launch/Print/Ad.png").element.checked).toBe(true);
    await choose("Launch").setValue(false);
    expect(wrapper.get(".start").element.disabled).toBe(true);
    expect(assets[0].read).not.toHaveBeenCalled();
    await wrapper.get(".select-all input").setValue(true);
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(importFile).toHaveBeenCalledTimes(2);
    expect(assets[2].read).not.toHaveBeenCalled();
    expect(assets[3].read).not.toHaveBeenCalled();
  });

  it("keeps a saved destination, pinned brand and selected structure for each upload", async () => {
    await render({ brandId: "brand-a", campaignId: "summer", lockedBrand: true, folder: "Existing" });
    expect(wrapper.get("[name=brand]").element.disabled).toBe(true);
    expect(wrapper.get("[name=campaign]").element.value).toBe("summer");
    expect(wrapper.get("[name=folder]").element.value).toBe("Existing");
    expect(wrapper.text()).not.toMatch(/Wrong brand|Archived|Hidden/);
    expect(destinations).toHaveBeenCalledWith(expect.objectContaining({ brandID: "brand-a", campaignID: "summer" }));
    await wrapper.get("[name=folder]").setValue("Print/Summer");
    await choose("Press").setValue(false);
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(importFile.mock.calls.map(([, params]) => params.folder)).toEqual(["Print/Summer/Launch", "Print/Summer/Launch/Print"]);
    expect(importFile.mock.calls[0][1]).toMatchObject({ brandID: "brand-a", campaignID: "summer", sha256: assets[0].sha256 });
    expect(wrapper.emitted("complete")).toEqual([[{ brandID: "brand-a", campaignID: "summer", folder: "Print/Summer", count: 2 }]]);
  });

  it("keeps a saved collection in the same brand without narrowing the duplicate check", async () => {
    await render({ brandId: "brand-a", collectionId: "album" });
    expect(wrapper.get("[name=collection]").element.value).toBe("album");
    expect(collections).toHaveBeenCalledWith(expect.objectContaining({ brandID: "brand-a" }));
    await wrapper.get("[name=campaign]").setValue("summer");
    await flushPromises();
    expect(wrapper.get("[name=collection]").element.value).toBe("album");
    expect(findDuplicates.mock.calls.at(-1)[1]).not.toHaveProperty("collectionID");
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(importFile.mock.calls.every(([, params]) => params.collectionID === "album" && !params.newCollection)).toBe(true);
    expect(wrapper.emitted("complete")[0][0].collectionID).toBe("album");
  });

  it("rejects unavailable collections and clears the current selection on brand change", async () => {
    await render({ brandId: "brand-a", collectionId: "missing" });
    expect(wrapper.get(".start").element.disabled).toBe(true);
    await wrapper.get("[name=collection]").setValue("album");
    expect(wrapper.get(".start").element.disabled).toBe(false);
    await wrapper.get("[name=brand]").setValue("brand-b");
    await flushPromises();
    expect(wrapper.get("[name=collection]").element.value).toBe("");
    expect(wrapper.text()).not.toContain("Press Kit");
    expect(collections).toHaveBeenLastCalledWith(expect.objectContaining({ brandID: "brand-b" }));
  });

  it("creates one named collection on the first accepted file and pins its ID for later files", async () => {
    importFile.mockResolvedValueOnce({ duplicate: true })
      .mockResolvedValue({ duplicate: false, collectionID: "new-album" });
    await render();
    await wrapper.get("[name=collection]").setValue("/");
    const name = wrapper.get("[name=new-collection]");
    expect(document.activeElement).toBe(name.element);
    for (const invalid of ["", ".", "..", "   ", "Folder/Name", "Back\\Slash", "Logo\u200f", "ä".repeat(65)]) {
      await name.setValue(invalid);
      expect(wrapper.get(".start").element.disabled).toBe(true);
    }
    await name.setValue("  Launch  ");
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(importFile.mock.calls.map(([, params]) => [params.collectionID, params.newCollection])).toEqual([
      ["", "Launch"], ["", "Launch"], ["new-album", ""],
    ]);
    expect(wrapper.emitted("complete")[0][0]).toMatchObject({ count: 2, collectionID: "new-album" });
  });

  it("creates a new nested destination, rejects invalid paths and can flatten selected folders", async () => {
    await render();
    await wrapper.get("[name=folder]").setValue("/");
    const target = wrapper.get("[name=new-folder]");
    expect(document.activeElement).toBe(target.element);
    for (const invalid of ["", "../Brand", "/absolute", "bad\\name", "A//B", "Folder/.hidden", "Logo/CON", "__MACOSX", "Brand/.env", "A/".repeat(33) + "F", "ä".repeat(128)]) {
      await target.setValue(invalid);
      expect(wrapper.get(".start").element.disabled).toBe(true);
    }
    await target.setValue("Autumn/Press Kit");
    await wrapper.get("[name=preserve]").setValue(false);
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(importFile).toHaveBeenCalledTimes(3);
    expect(importFile.mock.calls.every(([, params]) => params.folder === "Autumn/Press Kit")).toBe(true);
    expect(wrapper.emitted("complete")[0][0].folder).toBe("Autumn/Press Kit");
  });

  it("rejects unavailable saved destinations and invalidates stale duplicate checks on brand changes", async () => {
    const deferred = Promise.withResolvers();
    findDuplicates.mockReturnValueOnce(deferred.promise);
    await render({ brandId: "brand-a", campaignId: "summer", folder: "Private" });
    expect(wrapper.find(".start").exists()).toBe(false);
    const signal = findDuplicates.mock.calls[0][1].signal;
    await wrapper.get("[name=brand]").setValue("brand-b");
    await flushPromises();
    expect(signal.aborted).toBe(true);
    expect(findDuplicates.mock.calls[1][1]).toMatchObject({ brandID: "brand-b", campaignID: "" });
    deferred.resolve(new Set(assets.map(row => row.sha256)));
    await flushPromises();
    expect(wrapper.get("[name=folder]").element.value).toBe("");
    expect(wrapper.get(".start").element.disabled).toBe(false);
    await wrapper.setProps({ brands: [] });
    expect(wrapper.get(".start").element.disabled).toBe(true);
    expect(importFile).not.toHaveBeenCalled();
  });

  it("pauses after the active file and checks outstanding hashes before continuing", async () => {
    const active = Promise.withResolvers();
    importFile.mockReturnValueOnce(active.promise);
    await render();
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    importFile.mock.calls[0][1].onUploadProgress({ progress: 0.6 });
    await flushPromises();
    expect(wrapper.get("progress").element.value).toBeCloseTo(0.2);
    await wrapper.get(".pause").trigger("click");
    expect(importFile).toHaveBeenCalledTimes(1);
    active.resolve({ duplicate: false });
    await flushPromises();
    expect(wrapper.text()).toContain("Import paused");
    expect(assets[1].read).not.toHaveBeenCalled();
    await wrapper.get(".resume").trigger("click");
    await flushPromises();
    expect(findDuplicates.mock.calls[1][0].map(row => row.path)).toEqual(assets.slice(1).map(row => row.path));
    expect(importFile).toHaveBeenCalledTimes(3);
    expect(wrapper.emitted("complete")[0][0].count).toBe(3);
  });

  it("keeps the import resumable after a full storage error", async () => {
    importFile.mockRejectedValueOnce({ response: { status: 507, data: { details: "storage_full" } } });
    await render();
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(wrapper.get("[role=alert]").text()).toContain("Server storage is full");
    expect(importFile).toHaveBeenCalledTimes(1);
    await wrapper.get(".resume").trigger("click");
    await flushPromises();
    expect(findDuplicates).toHaveBeenCalledTimes(2);
    expect(wrapper.emitted("complete")[0][0].count).toBe(3);
  });

  it("recovers an uncertain response by rechecking without replaying an accepted file", async () => {
    importFile.mockRejectedValueOnce(new Error("private server error"));
    await render();
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    expect(wrapper.get("[role=alert]").text()).not.toContain("private server error");
    findDuplicates.mockResolvedValueOnce(new Set([assets[0].sha256]));
    importFile.mockResolvedValueOnce({ duplicate: true });
    await wrapper.get(".resume").trigger("click");
    await flushPromises();
    expect(assets[0].read).toHaveBeenCalledTimes(1);
    expect(importFile).toHaveBeenCalledTimes(3);
    expect(wrapper.emitted("complete")[0][0].count).toBe(1);
  });

  it("retains partial successes when stopping after an interrupted transfer", async () => {
    importFile.mockRejectedValueOnce(new Error("network"));
    await render();
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    importFile.mockResolvedValueOnce({ duplicate: false }).mockRejectedValueOnce(new Error("network"));
    await wrapper.get(".resume").trigger("click");
    await flushPromises();
    await wrapper.get(".cancel").trigger("click");
    expect(wrapper.emitted("complete")[0][0].count).toBe(1);
    expect(wrapper.emitted("close")).toBeUndefined();
    expect(assets[2].read).not.toHaveBeenCalled();
  });

  it("never uploads before successful destination checks, including retries", async () => {
    destinations.mockRejectedValueOnce(new Error("unavailable"));
    await render();
    expect(wrapper.find(".start").exists()).toBe(false);
    expect(wrapper.get("[role=alert]").text()).toContain("destination");
    await wrapper.get(".retry").trigger("click");
    await flushPromises();
    expect(wrapper.get(".start").element.disabled).toBe(false);
    const read = Promise.withResolvers();
    assets[0].read.mockReturnValueOnce(read.promise);
    await wrapper.get(".start").trigger("click");
    await flushPromises();
    const signal = assets[0].read.mock.calls[0][0];
    wrapper.unmount();
    wrapper = null;
    expect(signal.aborted).toBe(true);
    read.resolve(files[0]);
    await flushPromises();
    expect(importFile).not.toHaveBeenCalled();
  });

  it("handles dropped directories and recovers from malformed archives or disallowed paths", async () => {
    const dir = { isDirectory: true };
    droppedFiles.mockResolvedValue([{ file: files[0], path: "Campaign/Studio.zip" }]);
    inspectFiles.mockRejectedValueOnce(new Error("untrusted file content"));
    await render({ files: [] });
    await wrapper.get("dialog").trigger("drop", { dataTransfer: { items: [{ webkitGetAsEntry: () => dir }] } });
    await flushPromises();
    expect(droppedFiles).toHaveBeenCalledWith([dir]);
    expect(wrapper.get("[role=alert]").text()).not.toContain("untrusted file content");
    await wrapper.get("dialog").trigger("drop", { dataTransfer: { files } });
    await flushPromises();
    expect(wrapper.get(".source").text()).toContain("Studio.zip");
    await wrapper.get(".link").trigger("click");
    expect(wrapper.find(".choose-folder").exists()).toBe(true);
  });
});

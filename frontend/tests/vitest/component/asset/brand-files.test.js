import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import { pageSize } from "common/managed-assets";
import saveAs from "file-saver";
import BrandFiles from "component/asset/brand-files.vue";
import ManagedThumbnail from "component/asset/managed-thumbnail.vue";

vi.mock("file-saver", () => ({ default: vi.fn() }));

const brand = { UID: "studio" };
const file = {
  UID: "release", VersionUID: "v3", Version: 3, Title: "Spring launch", FileName: "press.pdf",
  Type: "document", FileSize: 4, MimeType: "application/pdf", BrandID: brand.UID, ApprovalState: "approved",
  Keywords: "launch, PRESS-kit ,studio", CanDownload: true, License: "Editorial only",
  RightsOwner: "Studio", CreditLine: "By Jo", Delivery: "team_only",
};
const misses = Array.from({ length: pageSize }, (_, i) => ({
  ...file, UID: "miss" + i, Keywords: "press-kits", Title: "Press-kit",
}));

describe("Saved brand templates and press kits", () => {
  let get, wrapper;

  beforeEach(() => {
    get = vi.spyOn(api, "get").mockResolvedValue({ data: [file] });
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
    saveAs.mockReset();
  });

  async function render({ props, values = {}, demo = false, scoped = false, allow = () => true, feature = true, download } = {}) {
    wrapper = mount(BrandFiles, {
      props: { brand, tag: "press-kit", ...props },
      global: {
        stubs: { RouterLink: RouterLinkStub, ManagedThumbnail: true },
        mocks: {
          $staticDemo: demo,
          $session: { hasScope: () => scoped },
          $config: { values, allow, feature: () => feature, getSettings: () => ({ download }) },
        },
      },
    });
    await flushPromises();
  }

  async function click(selector) {
    await wrapper.get(selector).trigger("click");
    await flushPromises();
  }

  it("queries approved files by brand and tag, then requires the exact comma-delimited keyword and current rights", async () => {
    const excluded = [
      { Keywords: "press-kits, news" }, { Keywords: "our press-kit" }, { Keywords: undefined, FileName: "press-kit.zip" },
      { Keywords: ["press-kit"] }, { BrandID: "other" }, { ApprovalState: "in_review" }, { ApprovalState: "published" },
      { VersionUID: "" }, { DeletedAt: "yesterday" }, { StartsAt: "2999-12-01" }, { ExpiresAt: "2000-01-01" },
      { Delivery: "unknown" }, { License: 1 }, { UID: ".." }, { StartsAt: "2001-02-29" }, { ExpiresAt: "unknown" },
    ];
    get.mockResolvedValue({ data: [file, null, ...excluded.map((patch, i) => ({ ...file, UID: "other" + i, ...patch }))] });
    await render();

    expect(get).toHaveBeenCalledExactlyOnceWith("assets", {
      params: { q: "press-kit", brand_id: brand.UID, approval_state: "approved", offset: 0, count: pageSize },
      signal: expect.any(AbortSignal),
    });
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { panel: "managed", brand: brand.UID } });
    expect(wrapper.text()).toContain("before sharing with the press");
    expect(wrapper.findAll("li")).toHaveLength(1);
    expect(wrapper.get("li small").text()).toContain("press.pdf · v3 · 1 KB");
    for (const text of ["Studio", "By Jo", "Editorial only", "Team only"]) {
      expect(wrapper.get("details").text()).toContain(text);
    }
  });

  it.each(["", file.FileName])("shows the filename only once for a file with title %j", async Title => {
    get.mockResolvedValueOnce({ data: [{ ...file, Title }] });
    await render();
    expect(wrapper.get("li strong").text()).toBe(file.FileName);
    expect(wrapper.get("li small").text()).toBe("v3 · 1 KB");
  });

  it.each([
    { props: { brand: {} } }, { props: { brand: { ...brand, DeletedAt: "today" } } }, { props: { tag: "" } },
    { demo: true }, { values: { demo: true } }, { values: { public: true } }, { scoped: true },
    { allow: resource => resource !== "brands" }, { allow: resource => resource !== "assets" },
  ])("never starts an unscoped or unauthorized catalog search (%#)", async options => {
    await render(options);
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.find("section").exists()).toBe(false);
  });

  it.each([
    { feature: false }, { download: { originals: false } }, { download: { disabled: true } }, { canDownload: false },
    { allow: (_, action) => action !== "download" }, { allow: (resource, action) => resource !== "assets" || action !== "view" },
  ])("keeps permitted metadata visible without downloading or previewing restricted files (%#)", async ({ canDownload = true, ...options }) => {
    get.mockResolvedValue({ data: [{ ...file, CanDownload: canDownload }] });
    await render(options);
    expect(wrapper.get("li").text()).toContain(file.Title);
    expect(wrapper.find(".download-resource").exists()).toBe(false);
    expect(wrapper.getComponent(ManagedThumbnail).props("asset").CanDownload).toBeFalsy();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("includes the entire approved UTC day and removes expired files at midnight", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-02-10T23:59:59.000Z"));
    get.mockResolvedValue({ data: [{ ...file, StartsAt: "2026-02-10", ExpiresAt: "2026-02-10" }] });
    await render();
    expect(wrapper.find(".download-resource").exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(wrapper.find("li").exists()).toBe(false);
    expect(wrapper.get(".empty").text()).toContain("press-kit");
  });

  it("skips full pages of partial matches and stops at the first hit, counting every candidate", async () => {
    get.mockResolvedValueOnce({ data: misses }).mockResolvedValueOnce({ data: [file, ...misses.slice(1)] });
    await render();
    expect(get.mock.calls.map(([, { params }]) => params.offset)).toEqual([0, pageSize]);
    expect(wrapper.findAll("li")).toHaveLength(1);
    get.mockResolvedValueOnce({ data: [{ ...file, Title: "Revised title" }, { ...file, UID: "second", VersionUID: "v4" }] });
    await click(".more");
    expect(get.mock.lastCall[1].params.offset).toBe(2 * pageSize);
    expect(wrapper.findAll("li")).toHaveLength(2);
    expect(wrapper.get("li").text()).toContain("Revised title");
    expect(wrapper.find(".more").exists()).toBe(false);
  });

  it("bounds automatic scans and offers a way to search further without announcing an empty collection", async () => {
    get.mockResolvedValue({ data: misses });
    await render();
    expect(get).toHaveBeenCalledTimes(4);
    expect(wrapper.find(".empty").exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toContain("Load more");
    expect(wrapper.get(".more").text()).toBe("Load More");
    get.mockResolvedValueOnce({ data: [file] });
    await click(".more");
    expect(get.mock.lastCall[1].params.offset).toBe(4 * pageSize);
    expect(wrapper.get("li").text()).toContain(file.Title);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it("retries the failed page and retains earlier matches", async () => {
    get.mockResolvedValueOnce({ data: [file, ...misses.slice(1)] }).mockResolvedValueOnce({ data: misses })
      .mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce({ data: [] });
    await render();
    await click(".more");
    expect(wrapper.get('[role="alert"]').text()).toContain("Could not load");
    expect(wrapper.get(".more").text()).toBe("Try Again");
    await click(".more");
    expect(get.mock.calls.map(([, { params }]) => params.offset)).toEqual([0, pageSize, 2 * pageSize, 2 * pageSize]);
    expect(wrapper.get("li").text()).toContain(file.Title);
    expect(wrapper.find('[role="alert"], .more').exists()).toBe(false);
  });

  it("pins downloads to the approved revision, rechecks metadata and sanitizes the filename", async () => {
    const record = { ...file, FileName: "../press\u202e.pdf" };
    const blob = new Blob(["data"]);
    get.mockResolvedValueOnce({ data: [record] }).mockResolvedValueOnce({ data: record })
      .mockResolvedValueOnce({ data: blob }).mockResolvedValueOnce({ data: record });
    await render();
    await click(".download-resource");
    expect(get.mock.calls.map(([path]) => path)).toEqual(["assets", "assets/release", "assets/release/download", "assets/release"]);
    expect(get.mock.calls[2][1]).toMatchObject({ params: { approved: true, version: file.VersionUID }, responseType: "blob" });
    expect(saveAs).toHaveBeenCalledExactlyOnceWith(blob, "_press.pdf");
  });

  it("stops before requesting bytes if a tag was removed", async () => {
    get.mockResolvedValueOnce({ data: [file] }).mockResolvedValueOnce({ data: { ...file, Keywords: "press-kit-old" } });
    await render();
    await click(".download-resource");
    expect(get).toHaveBeenCalledTimes(2);
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("File unavailable");
  });

  it.each([
    { BrandID: "other" }, { Keywords: "unrelated" }, { CanDownload: false }, { ApprovalState: "in_review" },
    { VersionUID: "v4" }, { UID: "second" }, { FileName: "other.pdf" }, { FileHash: "other" }, { FileSize: 2 },
    { License: "Print only" }, { RightsOwner: "Another" }, { CreditLine: "By Sheena" }, { Delivery: "" },
    { StartsAt: "2020-01-01" }, { ExpiresAt: "2999-12-01" }, { DeletedAt: "now" },
  ])("rejects changed access, identity or usage terms after transfer (%j)", async patch => {
    get.mockResolvedValueOnce({ data: [file] }).mockResolvedValueOnce({ data: file })
      .mockResolvedValueOnce({ data: new Blob(["data"]) }).mockResolvedValueOnce({ data: { ...file, ...patch } });
    await render();
    await click(".download-resource");
    expect(get).toHaveBeenCalledTimes(4);
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("File unavailable");
    expect(wrapper.get(".download-resource").attributes("disabled")).toBeUndefined();
  });

  it("does not save partial downloads", async () => {
    get.mockResolvedValueOnce({ data: [file] }).mockResolvedValueOnce({ data: file })
      .mockResolvedValueOnce({ data: new Blob(["cut"]) }).mockResolvedValueOnce({ data: file });
    await render();
    await click(".download-resource");
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("File unavailable");
  });

  it("aborts stale searches and resets paging when the brand or tag changes", async () => {
    const pending = Promise.withResolvers();
    const next = Promise.withResolvers();
    get.mockResolvedValueOnce({ data: [file, ...misses.slice(1)] }).mockReturnValueOnce(pending.promise).mockReturnValueOnce(next.promise);
    await render();
    await click(".more");
    await wrapper.setProps({ brand: { UID: "other" } });
    expect(get.mock.calls[1][1].signal.aborted).toBe(true);
    expect(get.mock.lastCall[1].params).toMatchObject({ brand_id: "other", q: "press-kit", offset: 0 });
    pending.resolve({ data: [file] });
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain("Loading");
    expect(wrapper.find("li").exists()).toBe(false);
    get.mockResolvedValueOnce({ data: [{ ...file, BrandID: "other", Keywords: "Template", Title: "Event poster" }] });
    await wrapper.setProps({ tag: "template" });
    next.reject(new Error("Late error"));
    await flushPromises();
    expect(get.mock.calls[2][1].signal.aborted).toBe(true);
    expect(get.mock.lastCall[1].params).toMatchObject({ brand_id: "other", q: "template", offset: 0 });
    expect(wrapper.get("li").text()).toContain("Event poster");
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("before sharing with the press");
  });

  it("stops scanning when unmounted, even if the catalog still returns a full page", async () => {
    const pending = Promise.withResolvers();
    get.mockReturnValueOnce(pending.promise);
    await render();
    wrapper.unmount();
    wrapper = null;
    pending.resolve({ data: misses });
    await flushPromises();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get.mock.lastCall[1].signal.aborted).toBe(true);
  });

  it.each(["navigate", "unmount"])("discards late bytes and avoids further requests on %s", async action => {
    const pending = Promise.withResolvers();
    get.mockResolvedValueOnce({ data: [file] }).mockResolvedValueOnce({ data: file }).mockReturnValueOnce(pending.promise);
    await render();
    await click(".download-resource");
    expect(wrapper.get(".download-resource").attributes("disabled")).toBeDefined();
    if (action === "unmount") {
      wrapper.unmount();
      wrapper = null;
    } else {
      await wrapper.setProps({ tag: "template" });
    }
    expect(get.mock.calls[2][1].signal.aborted).toBe(true);
    pending.resolve({ data: new Blob(["data"]) });
    await flushPromises();
    expect(get).toHaveBeenCalledTimes(action === "unmount" ? 3 : 4);
    expect(saveAs).not.toHaveBeenCalled();
  });
});

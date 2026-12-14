import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import ManagedLibrary from "component/asset/managed-library.vue";
import "../../fixtures";

const options = [1, 2, 3, 4].map(n => ({
  UID: "a" + n, VersionUID: "v" + n, Version: 1, Title: "Concept " + n, FileName: n + ".webp",
  FileSize: 410, Type: "image", MimeType: "image/webp", BrandID: "Studio", CampaignID: "Launch",
  CanCompare: true, CanApprove: true, CanDownload: true, ApprovalState: "in_review",
}));
const anchor = options[1];
const png = { status: 200, data: new Blob(["sample"], { type: "image/png" }) };

describe("managed review options", () => {
  let wrapper, get, preview, detail, create, revoke, rows, results;
  const dialogs = HTMLDialogElement.prototype;
  const original = { showModal: dialogs.showModal, close: dialogs.close };

  beforeEach(() => {
    rows = [anchor];
    results = options;
    preview = vi.fn().mockResolvedValue(png);
    detail = vi.fn(async path => ({ data: options.find(item => path === "assets/" + item.UID) }));
    get = vi.spyOn(api, "get").mockImplementation(async (path, config) => {
      if (path === "brands") {
        return { data: [] };
      }
      if (path === "assets") {
        return { data: config.params.options_for ? results : rows };
      }
      return path.endsWith("/thumbnail") ? preview(path, config) : detail(path, config);
    });
    vi.spyOn(api, "put").mockResolvedValue({});
    vi.spyOn(api, "post").mockResolvedValue({});
    let next = 0;
    create = vi.fn(() => "blob:option-" + ++next);
    revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
    dialogs.showModal = function () {
      this.open = true;
    };
    dialogs.close = vi.fn();
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    for (const [key, value] of Object.entries(original)) {
      if (value) {
        dialogs[key] = value;
      } else {
        delete dialogs[key];
      }
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function render(values = {}) {
    wrapper = mount(ManagedLibrary, {
      attachTo: document.body,
      global: {
        mocks: { $staticDemo: false, $config: { values, allow: () => true, getSettings: () => ({ features: {} }) } },
        stubs: { ManagedThumbnail: true, ManagedLinks: true, RouterLink: RouterLinkStub },
      },
    });
    await flushPromises();
  }

  async function compare() {
    await render();
    await wrapper.get(".compare-options").trigger("click");
    await flushPromises();
  }

  it("keeps distinguishing labels visible when a long shared title would truncate them", async () => {
    const common = "Summer launch artwork for the international homepage";
    results = options.map((item, i) => ({ ...item, Title: common + " · Option " + (i + 1) }));
    rows = [results[1]];
    await compare();
    expect(wrapper.get(".review-options h2").text()).toBe(common);
    const cards = wrapper.findAll(".option-card");
    expect(cards.map(card => card.text())).toEqual(["Option 1", "Option 2", "Option 3", "Option 4"]);
    expect(cards[1].attributes("aria-label")).toContain(results[1].Title);
    await cards[1].trigger("click");
    expect(wrapper.get(".option-caption strong").text()).toBe(results[1].Title);
  });

  it("uses only the visible anchor and current version, preserving server order and handing off without a decision", async () => {
    await compare();
    expect(get).toHaveBeenCalledWith("assets", {
      params: { options_for: "a2", options_version: "v2", count: 4 }, signal: expect.any(AbortSignal),
    });
    expect(wrapper.findAll(".option-card").map(card => card.text())).toEqual(options.map(item => item.Title));
    for (const item of options) {
      expect(preview).toHaveBeenCalledWith("assets/" + item.UID + "/thumbnail", expect.objectContaining({
        params: { version: item.VersionUID, size: 720 }, signal: expect.any(AbortSignal), responseType: "blob",
      }));
    }
    await wrapper.get(".option-card").trigger("click");
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get(".option-grid-back").element);
    await wrapper.get(".review-options").trigger("keydown", { key: "ArrowLeft" });
    expect(wrapper.get(".option-caption").text()).toContain("Concept 4");
    await wrapper.get(".option-next").trigger("click");
    await wrapper.get(".review-options").trigger("keydown", { key: "ArrowRight" });
    await wrapper.get(".option-grid-back").trigger("click");
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.findAll(".option-card")[1].element);
    await wrapper.findAll(".option-card")[1].trigger("click");
    await wrapper.get(".option-previous").trigger("click");
    await wrapper.get(".review-option").trigger("click");
    await flushPromises();
    expect(detail).toHaveBeenCalledExactlyOnceWith("assets/a1", expect.any(Object));
    expect(wrapper.find(".review-options").exists()).toBe(false);
    expect(wrapper.get(".managed-inspector h2").text()).toBe("Concept 1");
    expect(wrapper.get("[data-tab=review]").text()).toBe("Review");
    expect(wrapper.get("[data-tab=review]").attributes("aria-pressed")).toBe("true");
    expect(wrapper.get(".managed-inspector img").attributes("src")).toBe("blob:option-5");
    expect(wrapper.get(".option-rights").text()).toContain("No terms recorded");
    expect(wrapper.get(".approve").exists()).toBe(true);
    expect(api.put).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledTimes(4);
    await wrapper.get(".managed-inspector .icon").trigger("click");
    expect(revoke).toHaveBeenCalledWith("blob:option-5");
  });

  it("omits comparison for ungrouped, expired, and restricted rows", async () => {
    rows = [{ CanCompare: false }, { CanDownload: false }, { ExpiresAt: "2021-01-01" }, { VersionUID: "" }]
      .map((change, i) => ({ ...options[i], ...change }));
    await render();
    expect(wrapper.findAll(".file-open")).toHaveLength(4);
    expect(wrapper.find(".compare-options").exists()).toBe(false);
  });

  it("does not compare files in demo mode", async () => {
    await render({ demo: true });
    expect(wrapper.find(".compare-options").exists()).toBe(false);
  });

  it("respects read-only access when presenting the inspector action", async () => {
    await render({ readonly: true });
    await wrapper.get(".compare-options").trigger("click");
    await flushPromises();
    await wrapper.get(".option-card").trigger("click");
    expect(wrapper.get(".review-option").text()).toBe("View Details");
  });

  it.each([
    [anchor], options.slice(2), [anchor, anchor], [...options, anchor],
    [anchor, { ...options[0], CampaignID: "Other" }], [options[0], { ...anchor, VersionUID: "changed" }],
  ].map(items => ({ items })))("stops before requesting previews for invalid or unmatched options %#", async ({ items }) => {
    results = items;
    await compare();
    expect(wrapper.get(".review-options [role=alert]").text()).toContain("no longer available");
    expect(preview).not.toHaveBeenCalled();
  });

  it.each([
    { UID: "other" }, { VersionUID: "changed" }, { BrandID: "other" }, { CampaignID: "" },
    { CanCompare: false }, { CanDownload: false }, { ApprovalState: "approved" }, { StartsAt: "2099-01-01" },
  ])("discards stale detail and releases the images if %o changed", async change => {
    detail.mockResolvedValue({ data: { ...options[0], ...change } });
    await compare();
    await wrapper.get(".option-card").trigger("click");
    await wrapper.get(".review-option").trigger("click");
    await flushPromises();
    expect(wrapper.find(".managed-inspector").exists()).toBe(false);
    expect(wrapper.get(".review-options [role=alert]").text()).toContain("no longer available");
    expect(revoke).toHaveBeenCalledTimes(4);
  });

  it("limits concurrency and cancels pending images on Escape, restoring focus", async () => {
    const pending = Promise.withResolvers();
    preview.mockResolvedValueOnce(png).mockReturnValue(pending.promise);
    await compare();
    expect(preview).toHaveBeenCalledTimes(3);
    await wrapper.get(".review-options").trigger("keydown", { key: "Escape" });
    expect(document.activeElement).toBe(wrapper.get(".compare-options").element);
    expect(preview.mock.calls[2][1].signal.aborted).toBe(true);
    pending.resolve(png);
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:option-1");
  });

  it("keeps available previews usable without downloading originals or rendering unexpected bytes", async () => {
    preview.mockResolvedValueOnce({ status: 204 }).mockResolvedValueOnce({ status: 200, data: new Blob(["bad"], { type: "text/html" }) });
    await compare();
    await wrapper.get(".option-card img").trigger("error");
    expect(wrapper.findAll(".option-card:disabled")).toHaveLength(3);
    expect(wrapper.get(".review-options [role=status]").text()).toContain("Some previews are unavailable");
    expect(create).toHaveBeenCalledTimes(2);
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(detail).not.toHaveBeenCalled();
    await wrapper.get(".option-close").trigger("click");
    expect(revoke).toHaveBeenCalledTimes(2);
  });

  it("ignores late review responses after navigating away and back", async () => {
    const pending = Promise.withResolvers();
    detail.mockReturnValue(pending.promise);
    await compare();
    await wrapper.get(".option-card").trigger("click");
    await wrapper.get(".review-option").trigger("click");
    await wrapper.get(".option-next").trigger("click");
    await wrapper.get(".option-previous").trigger("click");
    expect(detail.mock.calls[0][1].signal.aborted).toBe(true);
    pending.resolve({ data: options[0] });
    await flushPromises();
    expect(wrapper.find(".managed-inspector").exists()).toBe(false);
    expect(wrapper.get(".review-option").attributes("disabled")).toBeUndefined();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import saveAs from "file-saver";
import BrandLogoLibrary from "component/asset/brand-logo-library.vue";

vi.mock("file-saver", () => ({ default: vi.fn() }));

const kit = {
  UID: "studio", Name: "Studio", Revision: 3, LogoAssetID: "logo",
  LogoVariants: [{ AssetID: "wide", Name: "Wide" }],
};
const logo = {
  UID: "logo", Type: "vector", BrandID: "studio", ApprovalState: "approved", CanDownload: true,
  VersionUID: "v2", Version: 2, FileSize: 4, FileName: "symbol.svg", MimeType: "image/svg+xml",
  License: "Use for print only.", CreditLine: "By Rae", Delivery: "no_links",
};
const wide = { ...logo, UID: "wide", VersionUID: "v1", Version: 1, Type: "image", FileName: "wide.png", MimeType: "image/png", ApprovalState: "published" };
const bytes = () => ({ data: new Blob(["data"]) });

describe("Logos from a saved identity", () => {
  let wrapper, get, create, revoke, assets, brand;
  beforeEach(() => {
    assets = { logo, wide };
    brand = kit;
    get = vi.spyOn(api, "get").mockImplementation(async path => {
      if (path === "brands/studio") {
        return { data: brand };
      }
      if (path.endsWith("/download")) {
        return bytes();
      }
      return { data: assets[path.split("/")[1]] };
    });
    let n = 0;
    create = vi.fn(() => "blob:logo-" + ++n);
    revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
  });

  afterEach(() => {
    wrapper?.unmount();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    saveAs.mockReset();
  });

  async function render({ values = {}, demo = false, feature = true, allow = () => true, download } = {}) {
    wrapper = mount(BrandLogoLibrary, {
      props: { brand },
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: { $staticDemo: demo, $config: { values, feature: () => feature, allow, getSettings: () => ({ download }) } },
      },
    });
    await flushPromises();
  }

  it("guides an empty identity to Managed Files for that brand", async () => {
    brand = { ...kit, LogoAssetID: "", LogoVariants: [] };
    await render();
    expect(wrapper.text()).toContain("official logo");
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { panel: "managed", brand: kit.UID } });
    expect(get).not.toHaveBeenCalled();
  });

  it("previews only the selected logo and keeps the backdrop without loading any extra files", async () => {
    await render();
    expect(wrapper.get("h2").text()).toBe("Official Logo");
    expect(wrapper.get(".format").text()).toContain("SVG · v2");
    expect(wrapper.get(".option-rights").text()).toContain("By Rae");
    expect(wrapper.get(".option-rights").text()).toContain("Use for print only");
    expect(wrapper.get("img").attributes("src")).toBe("blob:logo-1");
    expect(create.mock.calls[0][0].type).toBe("image/svg+xml");
    expect(wrapper.find("svg, object, iframe").exists()).toBe(false);
    await wrapper.get('[aria-label="Charcoal Background"]').trigger("click");
    expect(wrapper.get(".stage").classes()).toContain("charcoal");
    expect(get.mock.calls.map(([path]) => path)).toEqual(["assets/logo", "assets/logo/download"]);
    expect(get.mock.calls[1][1].params).toEqual({ version: "v2", approved: true });
    await wrapper.findAll(".choices button")[1].trigger("click");
    await flushPromises();
    expect(wrapper.get("h2").text()).toBe("Wide");
    expect(wrapper.get(".stage").classes()).toContain("charcoal");
    expect(wrapper.get("img").attributes("src")).toBe("blob:logo-2");
    expect(revoke).toHaveBeenCalledWith("blob:logo-1");
    expect(get.mock.calls[3][1].params).toEqual({ version: "v1", approved: true, allow_published: true });
    wrapper.unmount();
    expect(revoke).toHaveBeenCalledWith("blob:logo-2");
    expect(saveAs).not.toHaveBeenCalled();
  });

  it("rechecks the assignment, terms and exact approved revision around an explicit download", async () => {
    await render();
    get.mockClear();
    await wrapper.get(".get-logo").trigger("click");
    await flushPromises();
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      "brands/studio", "assets/logo", "assets/logo/download", "assets/logo", "brands/studio",
    ]);
    expect(get.mock.calls[2][1].params).toEqual({ version: "v2", approved: true });
    expect(saveAs).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ size: 4, type: "application/octet-stream" }), "symbol.svg");
  });

  it.each(["revision", "assignment", "terms", "version"])("withholds the file when its %s changes", async change => {
    await render();
    if (change === "revision") {
      brand = { ...kit, Revision: 4 };
    } else if (change === "assignment") {
      brand = { ...kit, LogoAssetID: "" };
    } else {
      assets.logo = { ...logo, ...(change === "terms" ? { CreditLine: "New credit" } : { VersionUID: "v3" }) };
    }
    await wrapper.get(".get-logo").trigger("click");
    await flushPromises();
    expect(saveAs).not.toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith("blob:logo-1");
    expect(wrapper.find(".get-logo").exists()).toBe(false);
    expect(wrapper.get("[role=alert]").text()).toContain("Refresh");
  });

  it.each([{ demo: true }, { values: { public: true } }, { allow: () => false }])("never queries private files without brand access", async settings => {
    await render(settings);
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.find("img, .choices").exists()).toBe(false);
  });

  it.each([
    { feature: false }, { allow: (_, action) => action !== "download" }, { download: { disabled: true } },
    { download: { originals: false } }, { restricted: true },
  ])("keeps metadata visible without fetching an original when downloads are disabled", async settings => {
    if (settings.restricted) {
      assets.logo = { ...logo, CanDownload: false };
    }
    await render(settings);
    expect(get).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).toContain("By Rae");
    expect(wrapper.find(".get-logo, img").exists()).toBe(false);
  });

  it.each([
    { BrandID: "foreign" }, { UID: "other" }, { ApprovalState: "draft" }, { ExpiresAt: "2000-01-01" },
    { StartsAt: "2999-01-01" }, { DeletedAt: "2026-01-05" }, { Type: "video" }, { VersionUID: "" },
  ])("discards metadata of a mismatched or inaccessible logo", async fields => {
    assets.logo = { ...logo, ...fields };
    await render();
    expect(get).toHaveBeenCalledTimes(1);
    expect(wrapper.text()).not.toContain("By Rae");
    expect(wrapper.find(".get-logo, img").exists()).toBe(false);
  });

  it.each([{ MimeType: "text/html" }, { FileName: "mark.html" }, { FileSize: 200 * 1024 * 1024 }])("routes unsupported originals to Managed Files", async fields => {
    assets.logo = { ...logo, ...fields };
    await render();
    expect(get).toHaveBeenCalledTimes(1);
    expect(wrapper.find(".get-logo, img").exists()).toBe(false);
    expect(wrapper.getComponent(RouterLinkStub).props("to").query.brand).toBe(kit.UID);
  });

  it("avoids large eager loads and can select the first variant without an official logo", async () => {
    brand = { ...kit, LogoAssetID: "" };
    assets.wide = { ...wide, FileSize: 22 * 1024 * 1024 };
    await render();
    expect(wrapper.get("h2").text()).toBe("Wide");
    expect(wrapper.find("img").exists()).toBe(false);
    expect(wrapper.find(".get-logo").exists()).toBe(true);
    expect(get).toHaveBeenCalledExactlyOnceWith("assets/wide", expect.any(Object));
  });

  it("aborts a late preview when the user switches brand kits", async () => {
    let finish;
    get.mockResolvedValueOnce({ data: logo }).mockReturnValueOnce(new Promise(resolve => {
      finish = resolve;
    }));
    await render();
    const signal = get.mock.calls[1][1].signal;
    await wrapper.setProps({ brand: { ...kit, UID: "other", LogoAssetID: "", LogoVariants: [] } });
    expect(signal.aborted).toBe(true);
    finish(bytes());
    await flushPromises();
    expect(create).not.toHaveBeenCalled();
    expect(wrapper.find("img, .get-logo").exists()).toBe(false);
  });

  it("drops a pending download if the active variant changes", async () => {
    await render();
    let finish;
    get.mockReturnValueOnce(new Promise(resolve => {
      finish = resolve;
    }));
    await wrapper.get(".get-logo").trigger("click");
    await wrapper.findAll(".choices button")[1].trigger("click");
    finish({ data: kit });
    await flushPromises();
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get("h2").text()).toBe("Wide");
    expect(wrapper.get("img").attributes("src")).toBe("blob:logo-2");
    expect(wrapper.get(".get-logo").element.disabled).toBe(false);
  });

  it("withholds a truncated preview", async () => {
    get.mockResolvedValueOnce({ data: logo }).mockResolvedValueOnce({ data: new Blob(["x"]) });
    await render();
    expect(wrapper.find("img, .get-logo").exists()).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });

  it("revokes a preview when its rights expire at midnight UTC", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(new Date("2030-12-31T23:59:59.000Z"));
    assets.logo = { ...logo, ExpiresAt: "2030-12-31" };
    await render();
    expect(wrapper.find("img").exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(revoke).toHaveBeenCalledWith("blob:logo-1");
    expect(wrapper.find("img, .get-logo").exists()).toBe(false);
  });
});

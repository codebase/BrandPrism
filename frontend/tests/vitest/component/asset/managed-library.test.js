import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { mount, flushPromises, RouterLinkStub } from "@vue/test-utils";
import $api from "common/api";
import saveAs from "file-saver";
import { assetBlob, assetFilters, approvedKit, archiveLimit, eligibleForKit, expired, fileName, updateAsset, uploadAsset } from "common/managed-assets";
import ManagedLibrary from "component/asset/managed-library.vue";
import "../../fixtures";

vi.mock("file-saver", () => ({ default: vi.fn() }));

const row = {
  UID: "asset1", Title: "Launch", FileName: "launch.pdf", FileSize: 3, Version: 2, VersionUID: "ver2",
  BrandID: "Spectrum", CampaignID: "Launch", Keywords: "logo, ad", ApprovalState: "draft",
  CanDownload: true, CanEdit: true, CanApprove: true, CanRestore: true,
  Versions: [
    { UID: "ver2", VersionNumber: 2, FileName: "launch.pdf", FileSize: 3 },
    { UID: "ver1", VersionNumber: 1, FileName: "early.pdf", FileSize: 2 },
  ],
};
const approved = { ...row, ApprovalState: "approved" };

describe("managed asset library", () => {
  let wrapper, list, get, post, put;
  const dialogs = HTMLDialogElement.prototype;
  const original = { showModal: dialogs.showModal, close: dialogs.close };

  async function openHistory() {
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    await wrapper.get("[data-tab=history]").trigger("click");
  }

  // openReview loads the current version through the same inspector as a reviewer.
  async function openReview(changes = {}) {
    list = [{ ...row, ApprovalState: "in_review", ReviewAgent: "Studio Assistant", ...changes }];
    await render();
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    await wrapper.get("[data-tab=review]").trigger("click");
    return wrapper.get("[name=ReviewNote]");
  }

  async function render({ props = {}, allow = true, readonly = false, demo = false, publicMode = false, features = {}, mocks = {} } = {}) {
    wrapper = mount(ManagedLibrary, {
      props,
      global: {
        mocks: {
          $staticDemo: demo,
          $config: { values: { public: publicMode, readonly }, allow: () => allow, getSettings: () => ({ features }) },
          ...mocks,
        },
        stubs: { ManagedLinks: true, RouterLink: RouterLinkStub },
      },
    });
    await flushPromises();
  }

  beforeEach(() => {
    list = [row];
    get = vi.spyOn($api, "get").mockImplementation(async (url) => ({ data: url === "assets" ? list : url === "brands" ? [] : list[0] }));
    post = vi.spyOn($api, "post").mockResolvedValue({ data: row });
    put = vi.spyOn($api, "put").mockImplementation(async (_, changes) => ({ data: { ...row, ...changes } }));
    dialogs.showModal = vi.fn();
    dialogs.close = vi.fn();
  });

  afterEach(() => {
    wrapper?.unmount();
    for (const [key, value] of Object.entries(original)) {
      if (value) {
        dialogs[key] = value;
      } else {
        delete dialogs[key];
      }
    }
    wrapper = null;
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it.each([{ demo: true }, { publicMode: true }, { allow: false }])("makes no API requests when blocked (%o)", async (options) => {
    await render({ ...options, props: { photo: { UID: "photo" } } });
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.find(".upload").exists()).toBe(false);
  });

  it("flags only changed references and retains the approval state", async () => {
    list = [{ ...approved, ReferencesChanged: true }, { ...row, UID: "unchanged" }];
    await render();
    const [changed, current] = wrapper.findAll(".file-open");
    expect(changed.get(".reference-warning").text()).toBe("References Changed");
    expect(current.find(".reference-warning").exists()).toBe(false);
    expect(wrapper.get(".status.approved").text()).toBe("Approved");
  });

  describe("agent submission links", () => {
    const submission = "a000000000000001";
    const revision = "v000000000000002";
    const query = { panel: "managed", submission, revision };
    const target = { ...row, UID: submission, VersionUID: revision, Submission: { Agent: "Studio Assistant" }, ApprovalState: "in_review" };

    it("opens the exact pending revision outside the current page and clears its link on close", async () => {
      const replace = vi.fn();
      get.mockImplementation(async url => ({ data: url === "assets/" + submission ? target : [] }));
      await render({ mocks: { $route: { query }, $router: { replace } } });
      expect(wrapper.get("[data-tab=review]").attributes("aria-pressed")).toBe("true");
      expect(wrapper.get("dialog").text()).toContain("Studio Assistant");
      expect(get.mock.calls.some(([url]) => url.includes("/download"))).toBe(false);
      expect(put).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
      await wrapper.get("dialog header button").trigger("click");
      expect(replace).toHaveBeenCalledWith({ query: { panel: "managed" } });
    });

    it("opens details when the same submission has already been decided", async () => {
      list = [{ ...target, ApprovalState: "approved", CanApprove: false }];
      await render({ mocks: { $route: { query } } });
      expect(wrapper.get("[data-tab=details]").attributes("aria-pressed")).toBe("true");
      expect(put).not.toHaveBeenCalled();
    });

    it.each([{ UID: row.UID }, { VersionUID: "v000000000000003" }, { DeletedAt: "2026-01-10" }, { Submission: null }])(
      "refuses a different or unavailable submission %o", async change => {
        list = [{ ...target, ...change }];
        await render({ mocks: { $route: { query } } });
        expect(wrapper.find("dialog").exists()).toBe(false);
        expect(wrapper.get('[role="alert"]').text()).toContain("no longer current");
        expect(put).not.toHaveBeenCalled();
      }
    );

    it.each([{ submission: "../test" }, { revision: undefined }, { submission: [submission] }, { revision: [revision] }])(
      "does not request malformed submission links %o", async change => {
        await render({ mocks: { $route: { query: { ...query, ...change } } } });
        expect(get.mock.calls.every(([url]) => url === "assets" || url === "brands")).toBe(true);
        expect(wrapper.find("dialog").exists()).toBe(false);
        expect(wrapper.get('[role="alert"]').text()).toContain("incomplete");
      }
    );

    it("ignores a late submission response once the route changes", async () => {
      const route = reactive({ query: { ...query } });
      let complete;
      get.mockImplementation(url => url === "assets/" + submission
        ? new Promise(resolve => {
          complete = resolve;
        })
        : Promise.resolve({ data: [] }));
      await render({ mocks: { $route: route } });
      route.query = { panel: "managed" };
      await flushPromises();
      complete({ data: target });
      await flushPromises();
      expect(wrapper.find("dialog").exists()).toBe(false);
    });
  });

  it("applies incoming kit filters and forwards search changes", async () => {
    await render({ props: { query: { q: " logo ", status: "approved", brand: "Studio", campaign: "Wave" } } });
    expect(get.mock.calls[0][1].params).toEqual({ q: "logo", approval_state: "approved", brand_id: "Studio", campaign_id: "Wave", count: 50, offset: 0 });
    await wrapper.get("[name=q]").setValue("packaging");
    await wrapper.get(".search-tools").trigger("submit");
    expect(wrapper.emitted("filter")[0][0].q).toBe("packaging");
    expect(assetFilters({ q: [], status: "unknown", brand: null })).toEqual({ q: "", status: "", brand: "", campaign: "" });
  });

  describe("filtered uploads", () => {
    const north = { UID: "b000000000000001", Name: "North Studio", Campaigns: [{ UID: "c000000000000001", Name: "Spring" }] };
    const south = { UID: "b000000000000002", Name: "South Studio" };
    const selected = { brand: north.UID, campaign: north.Campaigns[0].UID };
    const file = new File(["logo"], "logo.svg");
    const drop = (...files) => wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });

    async function filtered(query, brands = [north, south]) {
      get.mockImplementation(async path => ({ data: path === "brands" ? await brands : list }));
      await render({ props: { query } });
    }

    async function pick() {
      const input = wrapper.get("input[type=file]");
      Object.defineProperty(input.element, "files", { value: [file] });
      await input.trigger("change");
      await flushPromises();
    }

    it("names the saved destination and assigns both IDs at creation without a follow-up edit", async () => {
      await filtered(selected);
      expect(wrapper.get(".upload-row").text()).toContain("North Studio / Spring");
      expect(wrapper.find(".setup-action, .setup-back").exists()).toBe(false);
      post.mockResolvedValueOnce({ data: { ...row, BrandID: selected.brand, CampaignID: selected.campaign } });
      await wrapper.get(".upload").trigger("click");
      await pick();
      expect(post).toHaveBeenCalledTimes(1);
      const [path, form] = post.mock.calls[0];
      expect(path).toBe("assets");
      expect(form.get("BrandID")).toBe(north.UID);
      expect(form.get("CampaignID")).toBe(selected.campaign);
      expect(put).not.toHaveBeenCalled();
      expect(wrapper.find("dialog").exists()).toBe(true);
    });

    it("clears a previous campaign when switching brands, then clears the destination with the filters", async () => {
      await filtered(selected);
      await wrapper.get("[name=brand]").setValue(south.UID);
      expect(wrapper.get(".upload-row").text()).toContain("South Studio");
      expect(wrapper.get(".upload-row").text()).not.toContain("Spring");
      await drop(file, file);
      await flushPromises();
      expect(post).toHaveBeenCalledTimes(2);
      for (const [, form] of post.mock.calls) {
        expect(form.get("BrandID")).toBe(south.UID);
        expect(form.has("CampaignID")).toBe(false);
      }
      await wrapper.get(".search-tools .clear").trigger("click");
      expect(wrapper.find(".upload-row").exists()).toBe(false);
      await drop(file);
      await flushPromises();
      expect([...post.mock.lastCall[1].keys()]).toEqual(["file"]);
    });

    it("never guesses by name or falls back to the only saved kit", async () => {
      await filtered({ brand: north.Name, campaign: "Spring" }, [north]);
      expect(wrapper.get(".upload-row").text()).toContain("Text filters");
      await drop(file);
      await flushPromises();
      expect([...post.mock.lastCall[1].keys()]).toEqual(["file"]);
    });

    it("assigns the known brand alone when the campaign filter is a text label", async () => {
      await filtered({ brand: north.UID, campaign: "Spring" });
      expect(wrapper.get(".upload-row").text()).toContain("North Studio · No campaign");
      await drop(file);
      await flushPromises();
      expect(post.mock.lastCall[1].get("BrandID")).toBe(north.UID);
      expect(post.mock.lastCall[1].has("CampaignID")).toBe(false);
    });

    it("blocks uploads until a filtered destination resolves", async () => {
      const pending = Promise.withResolvers();
      await filtered(selected, pending.promise);
      expect(wrapper.get(".upload").element.disabled).toBe(true);
      await drop(file);
      expect(post).not.toHaveBeenCalled();
      pending.resolve([north]);
      await flushPromises();
      expect(wrapper.get(".upload").element.disabled).toBe(false);
      expect(wrapper.get(".upload-row").text()).toContain("North Studio / Spring");
    });

    it.each([
      { brand: "b000000000000404" }, { brand: south.UID, campaign: selected.campaign }, { campaign: selected.campaign },
    ])("refuses a missing or unrelated saved destination (%o)", async query => {
      await filtered(query);
      expect(wrapper.get(".upload-row").text()).toContain("unavailable");
      expect(wrapper.get(".upload").element.disabled).toBe(true);
      await drop(file);
      expect(post).not.toHaveBeenCalled();
    });

    it("does not retarget a native file picker when navigation changes the brand", async () => {
      await filtered(selected);
      await wrapper.get(".upload").trigger("click");
      await wrapper.setProps({ query: { brand: south.UID } });
      await pick();
      expect(wrapper.get(".upload-row").text()).toContain("South Studio");
      expect(post).not.toHaveBeenCalled();
    });

    it("does not upload to a saved ID without access to the brand catalog", async () => {
      await render({ props: { query: selected }, mocks: {
        $config: { values: {}, allow: resource => resource !== "brands" },
      } });
      expect(get.mock.calls.every(([path]) => path === "assets")).toBe(true);
      expect(wrapper.get(".upload").element.disabled).toBe(true);
      await drop(file);
      expect(post).not.toHaveBeenCalled();
    });

    it("ignores a late result after switching away from its destination", async () => {
      await filtered(selected);
      const pending = Promise.withResolvers();
      post.mockReturnValueOnce(pending.promise);
      await drop(file);
      await wrapper.get("[name=brand]").setValue(south.UID);
      pending.resolve({ data: { ...row, BrandID: selected.brand, CampaignID: selected.campaign } });
      await flushPromises();
      expect(wrapper.find("dialog").exists()).toBe(false);
    });

    it("stops the remaining batch if the campaign changes during an upload", async () => {
      await filtered(selected);
      const pending = Promise.withResolvers();
      post.mockReturnValueOnce(pending.promise);
      await drop(file, file);
      expect(post.mock.calls[0][1].get("CampaignID")).toBe(selected.campaign);
      await wrapper.get("[name=campaign]").setValue("");
      expect(post.mock.calls[0][2].signal.aborted).toBe(true);
      pending.resolve({ data: row });
      await flushPromises();
      expect(post).toHaveBeenCalledTimes(1);
      expect(wrapper.find("dialog").exists()).toBe(false);
    });
  });

  describe("guided brand uploads", () => {
    const logo = { ...approved, UID: "a000000000000001", Type: "vector", License: "Owned by the studio" };
    const kits = [{ UID: "Other", Name: "Other Studio" }, { UID: row.BrandID, Name: "North Studio" }];
    const drop = (...files) => wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });
    const file = new File(["logo"], "logo.svg");

    async function guide({ brand = row.BrandID, asset, detail = logo, admin = true, canView = true } = {}) {
      const route = reactive({ query: { panel: "managed", setup: "guide", brand, asset } });
      get.mockImplementation(async (path) => ({ data: path === "brands" ? kits : path === "assets" ? list : detail }));
      await render({ mocks: {
        $route: route,
        $config: {
          values: {}, feature: () => true, allow: (resource, action) => canView || resource !== "assets" || action !== "view",
          isPublic: () => false, isDemo: () => false, isPortal: () => false, insufficientStorage: () => false,
        },
        $session: { user: { UID: "owner" }, isAdmin: () => admin, isAuthenticated: () => true, hasScope: () => false },
      } });
      return route;
    }

    it("pins a named saved brand for all new files and keeps the destination when clearing filters", async () => {
      list = [];
      await guide();
      expect(wrapper.get(".setup-row").text()).toContain("North Studio");
      expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { setup: "guide", brand: row.BrandID } });
      expect(get.mock.calls[0][0]).toBe("brands");
      expect(get.mock.calls[1][1].params.brand_id).toBe(row.BrandID);
      await wrapper.get("[name=q]").setValue("search");
      await wrapper.get(".search-tools .clear").trigger("click");
      await wrapper.get(".search-tools").trigger("submit");
      expect(wrapper.emitted("filter")[0][0]).toMatchObject({ brand: row.BrandID, q: "" });
      await drop(file, file);
      await flushPromises();
      expect(post).toHaveBeenCalledTimes(2);
      for (const [path, form] of post.mock.calls) {
        expect(path).toBe("assets");
        expect([...form.keys()]).toEqual(["file", "BrandID"]);
        expect(form.get("BrandID")).toBe(row.BrandID);
      }
      expect(put).not.toHaveBeenCalled();
    });

    it.each(["unknown", "", ["Spectrum"]])("does not infer a fallback brand for %j", async brand => {
      await guide({ brand, asset: logo.UID });
      expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { setup: "guide" } });
      expect(wrapper.find(".upload, .setup-row, dialog").exists()).toBe(false);
      await drop(file);
      expect(get.mock.calls.map(([path]) => path)).toEqual(["brands"]);
      expect(post).not.toHaveBeenCalled();
    });

    it("stops a batch when the destination changes and never retargets a pending file", async () => {
      const route = await guide();
      const pending = Promise.withResolvers();
      post.mockReturnValueOnce(pending.promise);
      await drop(file, file);
      expect(post.mock.calls[0][1].get("BrandID")).toBe(row.BrandID);
      route.query.brand = "Other";
      await flushPromises();
      expect(post.mock.calls[0][2].signal.aborted).toBe(true);
      pending.resolve({ data: row });
      await flushPromises();
      await drop(file);
      expect(wrapper.find(".upload, dialog, .setup-row").exists()).toBe(false);
      expect(post).toHaveBeenCalledTimes(1);
    });

    it("does not drop the brand assignment when setup ends during a native file picker", async () => {
      const route = await guide();
      await wrapper.get(".upload").trigger("click");
      delete route.query.setup;
      await flushPromises();
      const input = wrapper.get("input[type=file]");
      Object.defineProperty(input.element, "files", { value: [file] });
      await input.trigger("change");
      expect(post).not.toHaveBeenCalled();
    });

    it("discards a late permission-checked detail after a destination change", async () => {
      const route = await guide();
      const pending = Promise.withResolvers();
      get.mockReturnValueOnce(pending.promise);
      route.query.asset = logo.UID;
      await flushPromises();
      expect(get.mock.lastCall[0]).toBe("assets/" + logo.UID);
      route.query.brand = "Other";
      await flushPromises();
      expect(get.mock.lastCall[1].signal.aborted).toBe(true);
      pending.resolve({ data: logo });
      await flushPromises();
      expect(wrapper.find("dialog, .setup-action").exists()).toBe(false);
    });

    it("opens an off-page file by visible detail and offers a return to the same kit", async () => {
      list = [];
      await guide({ asset: logo.UID });
      expect(get.mock.calls.map(([path]) => path)).toContain("assets/" + logo.UID);
      expect(wrapper.get("dialog h2").text()).toBe(logo.Title);
      await wrapper.get('dialog button[aria-label="Close"]').trigger("click");
      expect(wrapper.get(".setup-row").getComponent(RouterLinkStub).props("to")).toEqual({
        name: "brand_kits", query: { setup: "guide", brand: row.BrandID, choose: "logo" },
      });
      expect(put).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it.each([{ UID: "other" }, { BrandID: "Other" }, { DeletedAt: "2020-02-01" }, { VersionUID: "" }])(
      "rejects unavailable or mismatched file details (%o)", async change => {
        list = [];
        await guide({ asset: logo.UID, detail: { ...logo, ...change, Title: "Hidden file" } });
        expect(wrapper.find("dialog, .setup-action").exists()).toBe(false);
        expect(wrapper.text()).not.toContain("Hidden file");
      }
    );

    it.each([{ admin: false }, { canView: false }, { asset: ".." }, { asset: [logo.UID] }])(
      "does not follow ineligible or malformed deep links (%o)", async options => {
        await guide({ asset: logo.UID, ...options });
        expect(get.mock.calls.every(([path]) => ["assets", "brands"].includes(path))).toBe(true);
        expect(wrapper.find("dialog").exists()).toBe(false);
        if (options.admin === false) {
          expect(wrapper.find(".setup-row, .setup-back").exists()).toBe(false);
        }
      }
    );

    it("lets the owner enter missing usage terms without changing the file", async () => {
      list = [{ ...logo, License: " " }];
      await guide({ detail: list[0] });
      expect(wrapper.get(".setup-action").text()).toContain("Add usage rights");
      await wrapper.get(".setup-action").trigger("click");
      await flushPromises();
      expect(wrapper.find("dialog [name=License]").exists()).toBe(true);
      expect(put).not.toHaveBeenCalled();
      expect(post).not.toHaveBeenCalled();
    });

    it("offers logo selection only for an eligible current revision", async () => {
      list = [
        { ...logo, ApprovalState: "draft" }, { ...logo, UID: "b", Type: "document" },
        { ...logo, UID: "c", ExpiresAt: "2000-01-01" }, { ...logo, UID: "d", BrandID: "Other" },
      ];
      await guide();
      expect(wrapper.find(".setup-action").exists()).toBe(false);
      list = [{ ...logo, ApprovalState: "published" }];
      await wrapper.vm.load();
      expect(wrapper.get(".setup-action").text()).toContain("Choose official logo");
    });

    it("never assigns a free-text label or changes a destination during a version upload", async () => {
      await render({ props: { query: { brand: row.BrandID } } });
      await drop(file);
      await flushPromises();
      expect(post.mock.calls[0][1].has("BrandID")).toBe(false);
      await uploadAsset(file, { asset: row, brandID: row.BrandID, campaignID: row.CampaignID });
      expect(post.mock.lastCall[0]).toBe("assets/asset1/versions");
      expect(post.mock.lastCall[1].has("BrandID")).toBe(false);
      expect(post.mock.lastCall[1].has("CampaignID")).toBe(false);
    });
  });

  it("allows permitted published previews without relaxing rights, history or ZIP rules", async () => {
    const published = { ...approved, ApprovalState: "published" };
    expect(eligibleForKit([published])).toBe(false);
    for (const item of [{ ...published, CanDownload: false }, { ...published, ExpiresAt: "2000-01-01" }, row]) {
      await expect(assetBlob(item, undefined, null, true)).rejects.toThrow();
    }
    await expect(assetBlob({ ...published, CanDownloadHistory: true }, undefined, row.Versions[1], true)).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    await assetBlob(published, undefined, null, true);
    expect(get.mock.lastCall[1].params).toEqual({ version: row.VersionUID, approved: true, allow_published: true });
  });

  it("opens an indexed asset if it is already linked and never posts another record", async () => {
    await render({ props: { photo: { UID: "photo" } } });
    expect(get.mock.calls[1][1].params.photo_uid).toBe("photo");
    expect(wrapper.get(".managed-inspector h2").text()).toBe("Launch");
    expect(post).not.toHaveBeenCalled();
  });

  it("requests a link only on an explicit click, sending only the photo ID", async () => {
    list = [];
    await render({ props: { photo: { UID: "photo", FileName: "a.png" } } });
    expect(post).not.toHaveBeenCalled();
    await wrapper.get(".link-asset").trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("assets", { PhotoUID: "photo" }, expect.anything());
    expect(wrapper.find(".managed-inspector").exists()).toBe(true);
  });

  it("opens a dropped ZIP for selection before sending any files", async () => {
    await render();
    const files = [new File(["invalid archive"], "pack.zip")];
    await wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });
    await flushPromises();
    expect(wrapper.find(".import-dialog").exists()).toBe(true);
    expect(post).not.toHaveBeenCalled();
  });

  it("can browse an imported folder and its children after closing the picker", async () => {
    await render();
    await wrapper.get(".open-import").trigger("click");
    expect(wrapper.find(".import-dialog").exists()).toBe(true);
    wrapper.vm.imported({ brandID: "", campaignID: "", collectionID: "launch", folder: "Summer/Print", count: 3 });
    await wrapper.vm.$nextTick();
    wrapper.vm.applyFilters();
    await flushPromises();
    expect(wrapper.find(".import-dialog").exists()).toBe(false);
    expect(wrapper.get(".folder-path").text()).toContain("Print");
    expect(get).toHaveBeenCalledWith("assets", expect.objectContaining({ params: expect.objectContaining({ folder: "Summer/Print", collection_id: "launch" }) }));
    expect(wrapper.get("[role=status]").text()).toContain("3 imported");
  });

  it("stops the queue when the server fills up and counts only completed files", async () => {
    await render();
    post.mockRejectedValueOnce({ response: { status: 507, data: { details: "storage_full" } } });
    const files = ["first.pdf", "second.pdf", "third.pdf"].map((name) => new File(["test"], name));
    await wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(1);
    expect(wrapper.get("[role=alert]").text()).toContain("first.pdf — Server storage is full");
    expect(wrapper.get("[role=status]").text()).toContain("0 uploaded · 2 skipped");
    expect(wrapper.get(".file-open").element.disabled).toBe(false);
  });

  it("keeps confirmed uploads and waits for the other active file when storage fills up", async () => {
    await render();
    let finish;
    post.mockResolvedValueOnce({ data: row });
    post.mockRejectedValueOnce({ response: { status: 507, data: { details: "storage_full" } } });
    post.mockReturnValueOnce(new Promise((resolve) => {
      finish = resolve;
    }));
    const files = ["first.pdf", "second.pdf", "third.pdf", "fourth.pdf"].map((name) => new File(["test"], name));
    await wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });
    await flushPromises();
    finish({ data: row });
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(3);
    expect(wrapper.get("[role=alert]").text()).toContain("second.pdf");
    expect(wrapper.get("[role=status]").text()).toContain("2 uploaded · 1 skipped");
  });

  it("accepts binary multi-file uploads, preserving successes on partial failure", async () => {
    await render();
    post.mockRejectedValueOnce({ response: { status: 413 } });
    const files = [new File(["big"], "big.pdf"), new File(["text"], "brief.txt")];
    await wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });
    await flushPromises();
    expect(post.mock.calls.map(([, body]) => body.get("file").name)).toEqual(["big.pdf", "brief.txt"]);
    expect(wrapper.get("[role=alert]").text()).toContain("big.pdf");
    expect(wrapper.get("[role=status]").text()).toContain("1 uploaded");
  });

  it("shows the active revision's AI model and keeps generation details private", async () => {
    const active = { ...row.Versions[0], AIGenerated: true, AIModel: "MOSS Image", AIPrompt: "private-prompt", CreatedBy: "private-agent", SourceVersionID: "private-source" };
    list = [{ ...row, Versions: [row.Versions[1], active] }];
    await render();
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    expect(wrapper.get(".managed-inspector dl").text()).toContain("AI-generated with MOSS Image");
    expect(wrapper.get(".managed-inspector").html()).not.toContain("private-");
    await wrapper.get("[data-tab=history]").trigger("click");
    const [human, generated] = wrapper.findAll(".managed-inspector article");
    expect(human.text()).not.toContain("AI-generated");
    expect(generated.text()).toContain("AI-generated with MOSS Image");
    expect(wrapper.get(".managed-inspector").html()).not.toContain("private-");
  });

  it("keeps a generated revision without a model in history only when the current file is human-made", async () => {
    list = [{ ...row, Versions: [{ ...row.Versions[1], AIGenerated: true }, row.Versions[0]] }];
    await render();
    await openHistory();
    expect(wrapper.get(".managed-inspector article small:last-of-type").text()).toBe("AI-generated");
    await wrapper.get("[data-tab=details]").trigger("click");
    expect(wrapper.get(".managed-inspector dl").text()).not.toContain("Origin");
  });

  describe("usage rights", () => {
    const terms = {
      RightsOwner: "Design Studio", CreditLine: "Photograph by Alex", Delivery: "no_links",
      License: "Editorial only", StartsAt: "2020-02-29", ExpiresAt: "2099-04-21",
    };

    async function inspect(fields = {}, config = {}) {
      list = [{ ...row, ...fields }];
      await render(config);
      await wrapper.get(".file-open").trigger("click");
      await flushPromises();
    }

    it("saves only rights changes on the current version and supports clearing each restriction", async () => {
      await inspect();
      expect(wrapper.get("[name=Delivery]").element.value).toBe("");
      for (const [key, value] of Object.entries(terms)) {
        await wrapper.get("[name=" + key + "]").setValue(value);
      }
      expect(wrapper.get("#rights-delivery").text()).toContain("Authorized agents");
      await wrapper.get("dialog form").trigger("submit");
      expect(put.mock.calls[0][1]).toEqual({ ...terms, Version: 2 });
      await flushPromises();
      for (const key of Object.keys(terms)) {
        await wrapper.get("[name=" + key + "]").setValue("");
      }
      await wrapper.get("dialog form").trigger("submit");
      expect(put.mock.calls[1][1]).toEqual({ ...Object.fromEntries(Object.keys(terms).map(key => [key, ""])), Version: 2 });
      await flushPromises();
    });

    it("rejects reversed dates and oversized UTF-8 values even on keyboard submit", async () => {
      await inspect();
      for (const [key, value, label] of [
        ["RightsOwner", "é".repeat(128), "255 bytes"],
        ["CreditLine", "é".repeat(257), "512 bytes"],
        ["License", "é".repeat(2049), "4096 bytes"],
      ]) {
        const field = wrapper.get("[name=" + key + "]");
        await field.setValue(value);
        expect(wrapper.get(".rights-error").text()).toContain(label);
        expect(wrapper.get(".save").element.disabled).toBe(true);
        await wrapper.get("dialog form").trigger("submit");
        await field.setValue("");
      }
      await wrapper.get("[name=StartsAt]").setValue("2031-04-05");
      await wrapper.get("[name=ExpiresAt]").setValue("2031-04-04");
      expect(wrapper.get(".rights-error").text()).toContain("on or after");
      await wrapper.get("dialog form").trigger("submit");
      expect(put).not.toHaveBeenCalled();
      await wrapper.get("[name=ExpiresAt]").setValue("2031-04-05");
      expect(wrapper.get(".save").element.disabled).toBe(false);
    });

    it("shows read-only terms for reviewers and suppresses feedback sharing on team-only work", async () => {
      const note = await openReview({ ...terms, Delivery: "team_only", CanEdit: false });
      const summary = wrapper.get(".option-rights").text();
      for (const value of ["Team only", terms.License, terms.RightsOwner, terms.CreditLine, terms.StartsAt, terms.ExpiresAt]) {
        expect(summary).toContain(value);
      }
      await note.setValue("Keep this note internal");
      expect(wrapper.find("[name=ShareWithAgent]").exists()).toBe(false);
      expect(wrapper.get(".approve").exists()).toBe(true);
      await wrapper.get("[data-tab=details]").trigger("click");
      expect(wrapper.find(".rights-editor").exists()).toBe(false);
      expect(wrapper.get(".option-rights").text()).toContain(terms.License);
    });

    it.each(["contributor", "scoped"])("preserves rights for a %s editor when changing other fields", async role => {
      await inspect(terms, { mocks: {
        $session: { hasScope: () => role === "scoped" },
        $config: { values: {}, allow: (_, grant) => role !== "contributor" || grant !== "access_all" },
      } });
      expect(wrapper.find(".rights-editor").exists()).toBe(false);
      expect(wrapper.get(".option-rights").text()).toContain(terms.CreditLine);
      await wrapper.get("[name=Title]").setValue("New");
      await wrapper.get("dialog form").trigger("submit");
      expect(put.mock.calls[0][1]).toEqual({ Title: "New", Version: 2 });
      await flushPromises();
    });

    it("distinguishes upcoming files from expired files, blocking downloads, links and review", async () => {
      const upcoming = { ...approved, CanShare: true, CanDownloadHistory: true, MimeType: "image/png", StartsAt: "2099-12-01" };
      await inspect(upcoming);
      expect(wrapper.get(".status.upcoming").text()).toBe("Upcoming");
      expect(wrapper.get(".rights-warning").text()).toContain("start on 2099-12-01");
      expect(wrapper.find(".download, managed-links-stub").exists()).toBe(false);
      expect(wrapper.text()).not.toContain("Preview File");
      await wrapper.get("[data-tab=review]").trigger("click");
      expect(wrapper.find(".approve, .reject").exists()).toBe(false);
      await wrapper.get("[data-tab=history]").trigger("click");
      expect(wrapper.find(".download-history").exists()).toBe(false);
      expect(eligibleForKit([upcoming])).toBe(false);
      await expect(assetBlob(upcoming)).rejects.toThrow();
      await expect(assetBlob(upcoming, undefined, row.Versions[1])).rejects.toThrow();
      expect(get.mock.calls.some(([path]) => path.endsWith("/download"))).toBe(false);
    });

    it("keeps both UTC dates inclusive and expires access across midnight without reloading", async () => {
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      try {
        vi.setSystemTime(new Date("2030-12-05T23:59:59.000Z"));
        const active = { ...approved, StartsAt: "2030-12-05", ExpiresAt: "2030-12-05", CanShare: true };
        expect(eligibleForKit([active])).toBe(true);
        await inspect(active);
        expect(wrapper.find(".download").exists()).toBe(true);
        expect(wrapper.find("managed-links-stub").exists()).toBe(true);
        await vi.advanceTimersByTimeAsync(1000);
        expect(wrapper.get(".status.expired").text()).toBe("Expired");
        expect(wrapper.get(".rights-warning").text()).toContain("expired on 2030-12-05");
        expect(wrapper.find(".download, managed-links-stub").exists()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("sends only changed metadata and the current revision", async () => {
    await render();
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    await wrapper.get("[name=ExpiresAt]").setValue("2050-04-21");
    await wrapper.get("[name=License]").setValue("Editorial");
    await wrapper.get("dialog form").trigger("submit");
    expect(put.mock.calls[0][1]).toEqual({ Version: 2, ExpiresAt: "2050-04-21", License: "Editorial" });
    await flushPromises();
    expect(wrapper.get(".save").attributes("disabled")).toBeDefined();
  });

  it.each([["approved", ".approve"], ["rejected", ".reject"]])("shares only a checked %s note for the active revision", async (state, selector) => {
    const input = await openReview({ CanEdit: false, History: [{ Action: "updated", Version: 1, Note: "Private briefing" }] });
    expect(wrapper.find(".share-note").exists()).toBe(false);
    await input.setValue("   ");
    expect(wrapper.find(".share-note").exists()).toBe(false);
    await input.setValue("Use the wide lockup.");
    const check = wrapper.get("[name=ShareWithAgent]");
    expect(check.element.checked).toBe(false);
    expect(wrapper.get("#share-note-title").text()).toBe("Share this note with Studio Assistant");
    expect(wrapper.get("#share-note-help").text()).toContain("Private by default");
    await check.setValue(true);
    await wrapper.get(selector).trigger("click");
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0][1]).toEqual({
      Version: 2, ApprovalState: state, ChangeNote: "Use the wide lockup.", ShareWithAgent: true, ReviewVersionUID: "ver2",
    });
    await flushPromises();
  });

  it("keeps agent feedback private unless explicitly selected", async () => {
    const input = await openReview();
    await input.setValue("Internal feedback");
    await wrapper.get(".approve").trigger("click");
    expect(put.mock.calls[0][1]).toEqual({ Version: 2, ApprovalState: "approved", ChangeNote: "Internal feedback" });
    await flushPromises();
  });

  it.each([{ CanApprove: false }, { ReviewAgent: undefined }, { ReviewAgent: "  " }, { VersionUID: "" }, { ExpiresAt: "2001-01-01" }])(
    "offers no agent sharing when the current revision is ineligible (%o)", async changes => {
      const input = await openReview(changes);
      await input.setValue("Keep private");
      expect(wrapper.find("[name=ShareWithAgent]").exists()).toBe(false);
    }
  );

  it("clears consent on edits, tab switches, recipient changes and new revisions", async () => {
    const input = await openReview();
    const checkbox = () => wrapper.get("[name=ShareWithAgent]");
    await input.setValue("First note");
    await checkbox().setValue(true);
    await input.setValue("Different note");
    expect(checkbox().element.checked).toBe(false);
    await checkbox().setValue(true);
    await wrapper.get("[data-tab=history]").trigger("click");
    await wrapper.get("[data-tab=review]").trigger("click");
    expect(checkbox().element.checked).toBe(false);
    await checkbox().setValue(true);
    wrapper.vm.active.ReviewAgent = "Other assistant";
    await wrapper.vm.$nextTick();
    expect(checkbox().element.checked).toBe(false);
    await checkbox().setValue(true);
    wrapper.vm.active.VersionUID = "ver3";
    wrapper.vm.active.Version = 3;
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".share-note").exists()).toBe(false);
    expect(wrapper.get("[name=ReviewNote]").element.value).toBe("");
    await wrapper.get("[name=ReviewNote]").setValue("New version note");
    expect(checkbox().element.checked).toBe(false);
    await wrapper.get(".reject").trigger("click");
    expect(put.mock.calls[0][1]).toEqual({ Version: 3, ApprovalState: "rejected", ChangeNote: "New version note" });
    await flushPromises();
  });

  it("requires fresh consent after a decision conflict", async () => {
    const input = await openReview();
    await input.setValue("Correct the spacing");
    await wrapper.get("[name=ShareWithAgent]").setValue(true);
    put.mockRejectedValueOnce({ response: { status: 409 } });
    await wrapper.get(".reject").trigger("click");
    await flushPromises();
    expect(wrapper.get("[name=ShareWithAgent]").element.checked).toBe(false);
    expect(input.element.value).toBe("Correct the spacing");
  });

  it.each([["draft", "Submit for Review", "in_review"], ["in_review", "Return to Draft", "draft"]])(
    "never discloses notes during %s workflow changes", async (state, button, expected) => {
      const input = await openReview({ ApprovalState: state });
      await input.setValue("Internal handoff");
      await wrapper.get("[name=ShareWithAgent]").setValue(true);
      await wrapper.findAll("dialog button").find(item => item.text() === button).trigger("click");
      expect(put.mock.calls[0][1]).toEqual({ Version: 2, ApprovalState: expected, ChangeNote: "Internal handoff" });
      await flushPromises();
    }
  );

  it("marks only explicitly shared review events in history", async () => {
    list = [{ ...row, History: [
      { Action: "approved", Version: 2, Note: "Great work", SharedWithAgent: true },
      { Action: "rejected", Version: 1, Note: "Internal feedback" },
    ] }];
    await render();
    await openHistory();
    expect(wrapper.findAll(".shared-note")).toHaveLength(1);
    expect(wrapper.get(".shared-note").element.closest("article").textContent).toContain("Great work");
    expect(wrapper.get(".shared-note").text()).toBe("Note shared with agent");
  });

  it("includes reviewer notes and closes when access is lost on rejection", async () => {
    put.mockResolvedValue({ status: 204 });
    await render();
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    await wrapper.get("[data-tab=review]").trigger("click");
    await wrapper.get("[name=ReviewNote]").setValue("Needs proof");
    await wrapper.get(".reject").trigger("click");
    await flushPromises();
    expect(put.mock.calls[0][1]).toEqual({ ApprovalState: "rejected", ChangeNote: "Needs proof", Version: 2 });
    expect(wrapper.find("dialog").exists()).toBe(false);
  });

  it("never overwrites an existing revision on restore or replacement", async () => {
    await render();
    await openHistory();
    expect(wrapper.find(".policy, .overwrite-warning").exists()).toBe(false);
    expect(wrapper.get(".new-version button").text()).toBe("Upload Version");
    await wrapper.get(".restore").trigger("click");
    expect(post).not.toHaveBeenCalled();
    await wrapper.get(".confirm-restore").trigger("click");
    expect(post).toHaveBeenCalledWith("assets/asset1/versions/ver1/restore", { Version: 2 }, expect.anything());
    await uploadAsset(new File(["version"], "next.pdf"), { asset: row, note: "Changes" });
    const [url, form] = post.mock.lastCall;
    expect(url).toBe("assets/asset1/versions");
    expect(form.get("Version")).toBe("2");
    expect(form.get("ChangeNote")).toBe("Changes");
    expect(form.has("ReplaceCurrent")).toBe(false);
    await updateAsset(row, { Version: 999, Title: "Draft" });
    expect(put.mock.lastCall[1].Version).toBe(2);
  });

  it("requires explicit overwrite confirmation for each replacement file when versioning is off", async () => {
    await render({ features: { disableAssetVersioning: true } });
    expect(wrapper.get(".policy").text()).toContain("Versioning is off");
    await openHistory();
    expect(wrapper.get(".new-version .overwrite-warning").text()).toContain("cannot recover v2");
    const input = wrapper.get("[name=NewVersion]");
    const choose = async (name) => {
      Object.defineProperty(input.element, "files", { configurable: true, value: [new File(["new"], name)] });
      await input.trigger("change");
    };
    await choose("next.pdf");
    const submit = wrapper.get(".new-version button");
    expect(submit.text()).toBe("Replace File");
    expect(submit.element.disabled).toBe(true);
    await wrapper.get(".new-version").trigger("submit");
    expect(post).not.toHaveBeenCalled();
    await wrapper.get("[name=ConfirmOverwrite]").setValue(true);
    expect(submit.element.disabled).toBe(false);
    await choose("final.pdf");
    expect(submit.element.disabled).toBe(true);
    await wrapper.get("[name=ConfirmOverwrite]").setValue(true);
    await wrapper.get(".new-version").trigger("submit");
    const [url, body] = post.mock.lastCall;
    expect(url).toBe("assets/asset1/versions");
    expect(body.get("Version")).toBe("2");
    expect(body.get("ReplaceCurrent")).toBe("true");
    expect(body.get("file").name).toBe("final.pdf");
  });

  it("preserves access to earlier versions and confirms destructive restores when versioning is off", async () => {
    await render({ features: { disableAssetVersioning: true } });
    await openHistory();
    expect(wrapper.text()).toContain("early.pdf");
    await wrapper.get(".restore").trigger("click");
    expect(wrapper.get("article .overwrite-warning").text()).toContain("cannot recover v2");
    expect(wrapper.get(".confirm-restore").text()).toBe("Replace with v1");
    expect(post).not.toHaveBeenCalled();
    await wrapper.get(".confirm-restore").trigger("click");
    expect(post).toHaveBeenCalledWith("assets/asset1/versions/ver1/restore", { Version: 2, ReplaceCurrent: true }, expect.anything());
  });

  it("does not retry a restore as an overwrite after a server policy change", async () => {
    post.mockRejectedValueOnce({ response: { status: 409 } });
    await render();
    await openHistory();
    await wrapper.get(".restore").trigger("click");
    await wrapper.get(".confirm-restore").trigger("click");
    await flushPromises();
    expect(post).toHaveBeenCalledOnce();
    expect(post.mock.lastCall[1]).toEqual({ Version: 2 });
    expect(wrapper.get("[role=alert]").text()).toContain("Refresh the page");
  });

  it("never requests overwrite on a new upload and avoids promising version history when disabled", async () => {
    list = [];
    await render({ features: { disableAssetVersioning: true }, props: { photo: { UID: "photo" } } });
    expect(wrapper.get(".import-row").text()).not.toContain("version history");
    expect(wrapper.get(".empty").text()).not.toContain("track versions");
    await wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files: [new File(["new"], "new.pdf")] } });
    await flushPromises();
    const [url, body] = post.mock.lastCall;
    expect(url).toBe("assets");
    expect(body.has("ReplaceCurrent")).toBe(false);
    expect(body.has("Version")).toBe(false);
  });

  it("allows contributors to restore without permitting historical downloads", async () => {
    list = [{ ...row, CanDownloadHistory: false }];
    await render();
    await openHistory();
    expect(wrapper.find(".download").exists()).toBe(true);
    expect(wrapper.find(".restore").exists()).toBe(true);
    expect(wrapper.find(".download-history").exists()).toBe(false);
    get.mockClear();
    await expect(assetBlob(list[0], undefined, row.Versions[1])).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
  });

  it("downloads a permitted historical revision by its UID and original name", async () => {
    list = [{ ...row, CanDownloadHistory: true }];
    await render();
    await openHistory();
    const data = new Blob(["v1"]);
    get.mockResolvedValueOnce({ data });
    await wrapper.get(".download-history").trigger("click");
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith("assets/asset1/download", expect.objectContaining({ params: { version: "ver1" } }));
    expect(saveAs).toHaveBeenCalledWith(data, "early.pdf");
  });

  it("hides edit, history and approval controls for read-only records", async () => {
    list = [{ ...row, CanEdit: false, CanApprove: false, CanRestore: false, Versions: [], ExpiresAt: "2020-01-01" }];
    await render({ readonly: true });
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    expect(wrapper.find(".save,.upload,.download,[data-tab=history],[data-tab=review]").exists()).toBe(false);
    expect(wrapper.text()).toContain("expired");
  });

  it("uses saved brand names and clears an old linked campaign when changing brands", async () => {
    const brands = [
      { UID: "Spectrum", Name: "North Studio", Campaigns: [{ UID: "Launch", Name: "Spring" }] },
      { UID: "Cloud", Name: "South Studio", Campaigns: [{ UID: "Fall", Name: "Autumn" }] },
    ];
    get.mockImplementation(async (url) => ({ data: url === "brands" ? brands : url === "assets" ? list : list[0] }));
    await render();
    expect(wrapper.get(".classification bdi").text()).toBe("North Studio");
    await wrapper.get(".file-open").trigger("click");
    await flushPromises();
    expect(wrapper.get("[name=CampaignID]").element.value).toBe("Launch");
    await wrapper.get("[name=BrandID]").setValue("Cloud");
    expect(wrapper.get("[name=CampaignID]").element.value).toBe("");
    expect(wrapper.get("[name=CampaignID]").text()).toContain("Autumn");
    expect(wrapper.get("[name=CampaignID]").text()).not.toContain("Spring");
    await wrapper.get("[name=CampaignID]").setValue("Fall");
    await wrapper.get(".managed-inspector form").trigger("submit");
    await flushPromises();
    expect(put.mock.calls[0][1]).toMatchObject({ BrandID: "Cloud", CampaignID: "Fall" });
  });

  it("retains selections across windows of files without mounting all thumbnails", async () => {
    list = Array.from({ length: 50 }, (_, index) => ({ ...row, UID: "f" + index }));
    let top = 0;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({ top, width: 800, height: 100 }));
    await render();
    wrapper.vm.measureWindow();
    await flushPromises();
    await wrapper.get('[data-index="0"] input').setValue(true);
    top = -4000;
    wrapper.vm.measureWindow();
    await flushPromises();
    expect(wrapper.find('[data-index="0"]').exists()).toBe(false);
    expect(wrapper.findAll(".file-open").length).toBeLessThan(35);
    await wrapper.get('[data-index="40"] input').setValue(true);
    expect(wrapper.vm.selected.map((asset) => asset.UID)).toEqual(["f0", "f40"]);
    top = 0;
    wrapper.vm.measureWindow();
    await flushPromises();
    expect(wrapper.get('[data-index="0"] input').element.checked).toBe(true);
    await wrapper.get(".column-labels input").setValue(true);
    expect(wrapper.vm.selected).toHaveLength(50);
  });

  it("uses the opaque cursor, deduplicates overlapping rows and stops on an empty header", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ ...row, UID: "record" + i }));
    get.mockImplementation(async (url, { params }) => url === "assets"
      ? { data: params.cursor ? [rows[49], ...rows.slice(1).map((item) => ({ ...item, UID: "new" + item.UID }))] : rows,
        headers: { "x-next-cursor": params.cursor ? "" : "after/+1" } }
      : { data: [] });
    await render();
    await wrapper.get(".load-more").trigger("click");
    await flushPromises();
    expect(get.mock.lastCall[1].params).toEqual({ count: 50, cursor: "after/+1" });
    expect(wrapper.vm.files).toHaveLength(99);
    expect(wrapper.find(".load-more").exists()).toBe(false);
  });

  it("accepts legacy offsets and edits offscreen selections in ordered groups of 50", async () => {
    list = Array.from({ length: 50 }, (_, i) => ({ ...row, UID: "record" + i }));
    await render();
    list = [row];
    await wrapper.get(".load-more").trigger("click");
    await flushPromises();
    expect(get.mock.lastCall[1].params.offset).toBe(50);
    put.mockImplementation(async (url, { Items }) => ({ data: { Results: Items.map(({ UID }) => ({ UID, Status: 200 })) } }));
    await wrapper.get(".column-labels input").setValue(true);
    await wrapper.get(".actions .action-muted").trigger("click");
    await wrapper.get(".bulk > input:last-of-type").setValue("press");
    await wrapper.get(".bulk").trigger("submit");
    await flushPromises();
    expect(put.mock.calls.map(([, body]) => body.Items.length)).toEqual([50, 1]);
    expect(wrapper.get("[role=status]").text()).toContain("51 updated");
  });

  it("never replays edits when batch receipts cannot be matched", async () => {
    await render();
    put.mockResolvedValueOnce({ data: { Results: [{ UID: "different", Status: 200 }] } });
    await wrapper.get(".column-labels input").setValue(true);
    await wrapper.get(".actions .action-muted").trigger("click");
    await wrapper.get(".bulk > input:last-of-type").setValue("press");
    await wrapper.get(".bulk").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledTimes(1);
    expect(wrapper.get("[role=alert]").text()).toContain("Could not confirm");
  });

  it("bounds staging to two small files after the first and stages large files alone", async () => {
    await render();
    const pending = Array.from({ length: 5 }, () => Promise.withResolvers());
    for (const upload of pending) {
      post.mockReturnValueOnce(upload.promise);
    }
    const files = pending.map((_, i) => new File(["abc"], i + ".jpg"));
    Object.defineProperty(files[3], "size", { value: 20 * 1024 * 1024 });
    const upload = wrapper.vm.upload(files);
    expect(post).toHaveBeenCalledTimes(1);
    for (const [i, expected] of [3, 3, 4, 5, 5].entries()) {
      pending[i].resolve({ data: row });
      await flushPromises();
      expect(post).toHaveBeenCalledTimes(expected);
    }
    await upload;
    expect(wrapper.get("[role=status]").text()).toContain("5 uploaded");
  });

  it("merges tags and changes only explicit fields in a batch", async () => {
    list = [row, { ...row, UID: "asset2", FileName: "other.pdf", Keywords: "logo" }];
    put.mockResolvedValueOnce({ data: { Results: [{ UID: row.UID, Status: 200 }, { UID: "asset2", Status: 409 }] } });
    await render();
    await wrapper.get(".column-labels input").setValue(true);
    await wrapper.get(".actions .action-muted").trigger("click");
    await wrapper.get(".bulk > input:last-of-type").setValue("print, ad");
    await wrapper.get(".bulk").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledWith("assets/batch", { Items: [
      { UID: "asset1", Keywords: "logo, ad, print", Version: 2 },
      { UID: "asset2", Keywords: "logo, print, ad", Version: 2 },
    ] }, expect.anything());
    expect(wrapper.get("[role=status]").text()).toContain("1 updated");
    expect(wrapper.get("[role=alert]").text()).toContain("other.pdf");
  });

  it("rechecks approval server-side and pins versions for a selected brand kit", async () => {
    list = [approved, { ...approved, UID: "asset2", VersionUID: "ver3" }];
    await render();
    get.mockResolvedValue({ data: { size: 3, arrayBuffer: async () => new Uint8Array([1,2,3]).buffer } });
    await wrapper.get(".column-labels input").setValue(true);
    await wrapper.get(".export-kit").trigger("click");
    await flushPromises();
    expect(get.mock.calls.filter(([url]) => url.endsWith("/download")).map(([,config]) => config.params)).toEqual([{ version: "ver2", approved: true }, { version: "ver3", approved: true }]);
    expect(saveAs).toHaveBeenCalledWith(expect.objectContaining({ type: "application/zip" }), "Spectrum-kit.zip");
  });

  it("preserves approval and links for an unchanged batch", async () => {
    list = [approved];
    await render();
    await wrapper.get(".column-labels input").setValue(true);
    await wrapper.get(".actions .action-muted").trigger("click");
    expect(wrapper.get(".bulk small").text()).toContain("share links");
    await wrapper.get(".bulk input:first-of-type").setValue("Spectrum");
    await wrapper.get(".bulk > input:last-of-type").setValue("logo");
    await wrapper.get(".bulk").trigger("submit");
    await flushPromises();
    expect(put).not.toHaveBeenCalled();
    expect(wrapper.get("[role=status]").text()).toContain("0 updated");
  });

  it("prevents empty, draft, expired and unauthorized kits", async () => {
    expect(expired({ ExpiresAt: new Date().toISOString().slice(0,10) })).toBe(false);
    for (const selection of [[], [row], [{ ...approved, CanDownload: false }], [{ ...approved, ExpiresAt: "2001-01-01" }]]) {
      expect(eligibleForKit(selection)).toBe(false);
    }
    await expect(approvedKit([{ ...approved, FileSize: archiveLimit + 1 }])).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    expect(fileName("../logo\\name.png")).toBe("_logo_name.png");
    expect(fileName("AUX.txt")).toBe("_AUX.txt");
  });
});

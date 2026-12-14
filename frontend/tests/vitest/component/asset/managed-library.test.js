import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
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

  async function render({ props = {}, allow = true, readonly = false, demo = false, publicMode = false, features = {} } = {}) {
    wrapper = mount(ManagedLibrary, {
      props,
      global: {
        mocks: {
          $staticDemo: demo,
          $config: { values: { public: publicMode, readonly }, allow: () => allow, getSettings: () => ({ features }) },
        },
        stubs: { ManagedLinks: true },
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

  it("applies incoming kit filters and forwards search changes", async () => {
    await render({ props: { query: { q: " logo ", status: "approved", brand: "Studio", campaign: "Wave" } } });
    expect(get.mock.calls[0][1].params).toEqual({ q: "logo", approval_state: "approved", brand_id: "Studio", campaign_id: "Wave", count: 50, offset: 0 });
    await wrapper.get("[name=q]").setValue("packaging");
    await wrapper.get(".search-tools").trigger("submit");
    expect(wrapper.emitted("filter")[0][0].q).toBe("packaging");
    expect(assetFilters({ q: [], status: "unknown", brand: null })).toEqual({ q: "", status: "", brand: "", campaign: "" });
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

  it("accepts binary multi-file uploads, preserving successes on partial failure", async () => {
    await render();
    post.mockRejectedValueOnce({ response: { status: 413 } });
    const files = [new File(["big"], "big.zip"), new File(["text"], "brief.txt")];
    await wrapper.get(".managed-library").trigger("drop", { dataTransfer: { files } });
    await flushPromises();
    expect(post.mock.calls.map(([, body]) => body.get("file").name)).toEqual(["big.zip", "brief.txt"]);
    expect(wrapper.get("[role=alert]").text()).toContain("big.zip");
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

  it("merges tags and changes only explicit fields in a batch", async () => {
    list = [row, { ...row, UID: "asset2", Keywords: "logo" }];
    await render();
    await wrapper.get(".column-labels input").setValue(true);
    await wrapper.get(".actions .action-muted").trigger("click");
    await wrapper.get(".bulk > input:last-of-type").setValue("print, ad");
    await wrapper.get(".bulk").trigger("submit");
    await flushPromises();
    expect(put.mock.calls.map(([, data]) => data)).toEqual([
      { Keywords: "logo, ad, print", Version: 2 },
      { Keywords: "logo, print, ad", Version: 2 },
    ]);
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

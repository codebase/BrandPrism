import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import $api from "common/api";
import ManagedInspector from "component/asset/managed-inspector.vue";
import "../../fixtures";

const asset = {
  UID: "launch", Title: "Launch", FileName: "launch.png", MimeType: "image/png", FileSize: 42,
  Version: 3, VersionUID: "v3", ApprovalState: "in_review", CanApprove: true, CanDownload: true,
};

describe("managed submission attribution", () => {
  let wrapper;
  const dialogs = HTMLDialogElement.prototype;
  const original = { showModal: dialogs.showModal, close: dialogs.close };

  beforeEach(() => {
    dialogs.showModal = vi.fn();
    dialogs.close = vi.fn();
    for (const method of ["get", "post", "put", "delete"]) {
      vi.spyOn($api, method).mockRejectedValue(new Error("Unexpected request"));
    }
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
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  function render(changes, values = {}) {
    wrapper = mount(ManagedInspector, {
      props: { asset: { ...asset, ...changes } },
      global: {
        mocks: { $config: { values, allow: () => true, getSettings: () => ({ features: {} }) } },
        stubs: { ManagedLinks: true, BrandField: true },
      },
    });
  }

  async function openSubmission(tab) {
    wrapper.vm.openSubmission();
    await flushPromises();
    expect(wrapper.get("[data-tab=" + tab + "]").attributes("aria-pressed")).toBe("true");
    expect(wrapper.find("img, video").exists()).toBe(false);
    expect(wrapper.emitted("change")).toBeUndefined();
    for (const method of ["get", "post", "put", "delete"]) {
      expect($api[method]).not.toHaveBeenCalled();
    }
  }

  it("opens one private preview on demand, preserves feedback at actual size and releases the file", async () => {
    const create = vi.fn(() => "blob:proof");
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
    $api.get.mockResolvedValueOnce({ data: new Blob(["proof"]) });
    render({ Submission: { Agent: "Studio" } });
    await openSubmission("review");
    await wrapper.get("[name=ReviewNote]").setValue("Check clear space.");
    await wrapper.get(".preview-toggle").trigger("click");
    await flushPromises();
    expect($api.get).toHaveBeenCalledWith("assets/launch/download", expect.objectContaining({ params: { version: "v3" } }));
    expect(wrapper.get(".preview-media img").attributes("src")).toBe("blob:proof");
    expect(wrapper.classes()).toContain("with-preview");
    await wrapper.findAll(".preview-scale button")[1].trigger("click");
    expect(wrapper.get(".preview-media").classes()).toContain("actual");
    expect(wrapper.get(".preview-media").attributes("tabindex")).toBe("0");
    await wrapper.get(".preview-toggle").trigger("click");
    expect(wrapper.find(".preview-stage").exists()).toBe(false);
    expect(wrapper.get("[name=ReviewNote]").element.value).toBe("Check clear space.");
    expect($api.get).toHaveBeenCalledTimes(1);
    expect(revoke).toHaveBeenCalledExactlyOnceWith("blob:proof");
    expect(wrapper.emitted("change")).toBeUndefined();
  });

  it("drops a delayed original if the selected revision changes", async () => {
    let finish;
    $api.get.mockReturnValueOnce(new Promise(resolve => {
      finish = resolve;
    }));
    render({});
    await wrapper.get(".preview-toggle").trigger("click");
    await wrapper.setProps({ asset: { ...asset, VersionUID: "v4", Version: 4 } });
    finish({ data: new Blob(["proof"]) });
    await flushPromises();
    expect(wrapper.find(".preview-stage").exists()).toBe(false);
    expect(wrapper.find("[role=alert]").exists()).toBe(false);
  });

  it("shows current attribution without exposing history or granting feedback access", async () => {
    render({ Submission: { Agent: " Design\u202e <bot> ", AIModel: " MOSS\u202e Image " } });
    expect(wrapper.get(".submission-agent bdi").text()).toBe("Design <bot>");
    expect(wrapper.find("bot").exists()).toBe(false);
    expect(wrapper.find("[data-tab=history]").exists()).toBe(false);
    await openSubmission("review");
    expect(wrapper.get(".submission").text()).toContain("Reported AI model");
    expect(wrapper.get(".submission-model bdi").text()).toBe("MOSS Image");
    await wrapper.get("[name=ReviewNote]").setValue("Move the logo");
    expect(wrapper.find("[name=ShareWithAgent]").exists()).toBe(false);
  });

  it("does not infer AI generation or the feedback recipient from the submitter", async () => {
    render({
      Submission: { Agent: "Uploader" }, ReviewAgent: "Feedback recipient",
      Versions: [{ UID: "v3", AIGenerated: true, SubmittedByAgent: "Uploader" }],
    });
    expect(wrapper.find(".submission-model").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("AI-generated");
    await openSubmission("review");
    expect(wrapper.text()).not.toContain("AI-generated");
    expect(wrapper.get(".submission-agent").text()).toBe("Uploader");
    await wrapper.get("[name=ReviewNote]").setValue("More space");
    expect(wrapper.get("#share-note-title").text()).toContain("Feedback recipient");
    expect(wrapper.get("[name=ShareWithAgent]").element.checked).toBe(false);
  });

  it("identifies changed references per revision and distinguishes the submission snapshot", async () => {
    const Revisions = { KitRevision: 5, KitPinned: true, BriefRevision: 2, BriefChanged: true };
    const Versions = [
      { UID: "v1", VersionNumber: 1, SubmittedByAgent: "Designer" },
      { UID: "v2", VersionNumber: 2, SubmittedByAgent: "Designer", Revisions: { KitRevision: 4, KitChanged: true } },
      { UID: "v3", VersionNumber: 3, SubmittedByAgent: "Designer", Revisions },
    ];
    render({ Submission: { Agent: "Designer", Revisions }, Versions, ReferencesChanged: true });
    await openSubmission("review");
    expect(wrapper.get(".submission-references").text()).toBe("Pinned kit v5 · Pinned brief v2 (changed)");
    expect(wrapper.get(".reference-warning").text()).toContain("Review this design");
    expect(wrapper.get(".approve").element.disabled).toBe(false);
    await wrapper.get("[data-tab=history]").trigger("click");
    const [legacy, earlier, current] = wrapper.findAll("article");
    expect(legacy.find(".submission-references").exists()).toBe(false);
    expect(earlier.get(".submission-references").text()).toBe("Kit at submission v4 (changed)");
    expect(current.get(".submission-references").text()).toBe("Pinned kit v5 · Pinned brief v2 (changed)");
    expect(wrapper.findAll(".submission-references")).toHaveLength(2);
  });

  it("shows the current receipt without requiring version history", () => {
    render({ Submission: { Agent: "Designer", Revisions: { KitRevision: 5, BriefRevision: 3 } } });
    expect(wrapper.get(".submission-references").text()).toBe("Kit at submission v5 · Pinned brief v3");
    expect(wrapper.find(".reference-warning").exists()).toBe(false);
  });

  it("keeps model and agent labels specific to each version and preserves human notes", async () => {
    const Versions = [
      { UID: "v1", VersionNumber: 1, SubmittedByAgent: "Uploader", ChangeNote: "First draft" },
      { UID: "v3", VersionNumber: 3, AIGenerated: true, AIModel: "MOSS", SubmittedByAgent: "Designer", ChangeNote: "Submitted for human review by Designer" },
      { UID: "v2", VersionNumber: 2, AIGenerated: true, AIModel: "Studio", ChangeNote: "Submitted for human review by Human" },
    ];
    render({ Submission: { Agent: "Designer", AIModel: "MOSS" }, Versions });
    expect(wrapper.text().match(/MOSS/g)).toHaveLength(1);
    await openSubmission("review");
    expect(wrapper.text().match(/MOSS/g)).toHaveLength(1);
    await wrapper.get("[data-tab=history]").trigger("click");
    const [first, current, human] = wrapper.findAll("article");
    expect(first.get(".submission-agent").text()).toContain("Uploader");
    expect(first.get("p").text()).toBe("First draft");
    expect(first.find(".submission-model").exists()).toBe(false);
    expect(current.get(".submission-model").text()).toContain("MOSS");
    expect(wrapper.text().match(/MOSS/g)).toHaveLength(1);
    expect(wrapper.text().match(/Designer/g)).toHaveLength(1);
    expect(human.find(".submission-agent").exists()).toBe(false);
    expect(human.text()).toContain("AI-generated with Studio");
    expect(human.get("p").text()).toBe(Versions[2].ChangeNote);

    await wrapper.setProps({ asset: { ...asset, VersionUID: "v2", Version: 2, Versions, ReviewAgent: "Reviewer" } });
    expect(wrapper.find(".submission").exists()).toBe(false);
    expect(wrapper.text()).toContain("AI-generated with Studio");
    await openSubmission("review");
    expect(wrapper.text()).toContain("AI-generated with Studio");
  });

  it("falls back to Details when review is unavailable, even with partial history", async () => {
    render({ CanApprove: false, Submission: { Agent: "Current" }, Versions: [{ UID: "v1", SubmittedByAgent: "Earlier" }] });
    await wrapper.get("[data-tab=history]").trigger("click");
    expect(wrapper.get(".submission").text()).toContain("Current");
    expect(wrapper.find("[data-tab=review]").exists()).toBe(false);
    await openSubmission("details");
    expect(wrapper.get(".submission-agent").text()).toBe("Current");
    expect(wrapper.text()).not.toContain("Earlier");
  });

  describe("agent-reported sources", () => {
    const source = {
      UID: "a000000000000001", VersionUID: "v000000000000001", Version: 4, Title: "Rails",
      Attribution: "Studio", Status: "approved",
    };
    const brand = "b000000000000001";
    const detail = { ...source, FileName: "logo.svg", CreditLine: "Studio", License: "For the homepage", BrandID: brand, ApprovalState: "approved" };

    // show opens an authorized receipt without exposing the submission's version history.
    function show(Sources = [source]) {
      render({ BrandID: brand, Submission: { Agent: "Designer", Sources } });
    }

    it("shows only sources for the exact revision and keeps historical reports collapsed", async () => {
      const Versions = [
        { UID: "v1", VersionNumber: 1, SubmittedByAgent: "Former", Sources: [{ ...source, Title: "Previous" }] },
        { UID: "v3", VersionNumber: 3, SubmittedByAgent: "Designer", Sources: [source] },
        { UID: "v2", VersionNumber: 2 },
      ];
      render({ BrandID: brand, Submission: { Agent: "Designer" }, Versions });
      expect(wrapper.get(".review-sources").text()).toContain("Rails");
      expect(wrapper.text()).not.toContain("Previous");
      await openSubmission("review");
      expect(wrapper.findAll(".review-sources")).toHaveLength(1);
      expect(wrapper.get(".review-sources").element.open).toBe(true);
      expect(wrapper.get(".review-sources").text()).toContain("Agent-reported sources");
      expect(wrapper.get(".review-sources").text()).toContain("Studio");
      await wrapper.get("[data-tab=history]").trigger("click");
      const [first, current, human] = wrapper.findAll("article");
      expect(first.get(".review-sources").element.open).toBe(false);
      expect(first.text()).toContain("Previous");
      expect(first.text()).not.toContain("Rails");
      expect(current.get(".review-sources").text()).toContain("Rails");
      expect(human.find(".review-sources").exists()).toBe(false);
      expect($api.get).not.toHaveBeenCalled();
      await wrapper.setProps({ asset: { ...asset, BrandID: brand, VersionUID: "v2", Version: 2, Versions } });
      expect(wrapper.find(".review-sources").exists()).toBe(false);
    });

    it("isolates changed, hidden and malformed metadata without fetching it", async () => {
      const hidden = { ...source, Title: "Private", Attribution: "Secret" };
      show([
        { ...source, Status: "changed", Title: "Flip\u202e <vector>" },
        { ...hidden, Status: "unavailable" },
        { ...hidden, UID: "../test" },
        { ...hidden, Status: "unknown" },
      ]);
      await openSubmission("review");
      expect(wrapper.get(".review-sources").element.open).toBe(false);
      expect(wrapper.get(".review-sources summary [role=img]").attributes("aria-label")).toBe("Changed or unavailable sources");
      expect(wrapper.get(".changed bdi").text()).toBe("Flip <vector>");
      expect(wrapper.get(".changed").text()).toContain("usage terms changed");
      expect(wrapper.findAll(".unavailable")).toHaveLength(3);
      expect(wrapper.get(".review-sources").html()).not.toMatch(/Private|Secret|Studio|<vector>|a000000000000001/);
      expect(wrapper.find(".review-sources button").exists()).toBe(false);
    });

    it.each(["approved", "published"])("checks exact %s metadata on demand and preserves unsaved review feedback", async ApprovalState => {
      show();
      await openSubmission("review");
      expect(wrapper.find("[data-tab=history]").exists()).toBe(false);
      await wrapper.get("[name=ReviewNote]").setValue("More contrast");
      $api.get.mockResolvedValueOnce({ data: { ...detail, ApprovalState, Delivery: "no_links" } });
      const button = wrapper.get(".review-sources button");
      await button.trigger("click");
      await flushPromises();
      expect(button.attributes("aria-expanded")).toBe("true");
      expect($api.get).toHaveBeenCalledExactlyOnceWith("assets/" + source.UID, { signal: expect.any(AbortSignal) });
      const info = wrapper.get(".review-sources .option-rights");
      expect(info.text()).toContain("For the homepage");
      expect(info.text()).toContain("logo.svg");
      expect(info.find("button, a, input, img, video").exists()).toBe(false);
      await button.trigger("click");
      expect(wrapper.find(".review-sources .option-rights").exists()).toBe(false);
      expect(wrapper.get("[name=ReviewNote]").element.value).toBe("More contrast");
      expect(wrapper.emitted("change")).toBeUndefined();
      expect(wrapper.emitted("close")).toBeUndefined();
      expect($api.get).toHaveBeenCalledTimes(1);
    });

    it.each([
      { UID: "a000000000000002" }, { VersionUID: "v000000000000002" }, { Version: 5 }, { BrandID: "other" },
      { CreditLine: "Other" }, { ApprovalState: "draft" }, { Delivery: "team_only" }, { ExpiresAt: "2000-02-01" },
      { DeletedAt: "2025-01-01" }, null,
    ])("hides stale or unavailable information after rechecking %o", async changes => {
      show();
      if (changes) {
        $api.get.mockResolvedValueOnce({ data: { ...detail, ...changes } });
      }
      await wrapper.get(".review-sources button").trigger("click");
      await flushPromises();
      expect(wrapper.get(".review-sources .unavailable").text()).toBe("Source unavailable");
      expect(wrapper.get(".review-sources").text()).not.toMatch(/Rails|Studio|homepage|logo.svg/);
      expect(wrapper.find(".review-sources button").exists()).toBe(false);
    });

    it("clears visible metadata when the usage window ends", async () => {
      show();
      $api.get.mockResolvedValueOnce({ data: { ...detail, ExpiresAt: "2999-01-01" } });
      await wrapper.get(".review-sources button").trigger("click");
      await flushPromises();
      expect(wrapper.get(".review-sources .option-rights").text()).toContain(detail.FileName);
      wrapper.vm.today = "2999-01-02";
      await flushPromises();
      expect(wrapper.get(".review-sources .unavailable").text()).toBe("Source unavailable");
      expect(wrapper.get(".review-sources").text()).not.toContain(detail.FileName);
    });

    it("discards late responses after switching, collapsing or replacing a report", async () => {
      show([source, { ...source, UID: "a000000000000002", Title: "Spectrum" }]);
      const [first, second] = wrapper.findAll(".review-sources button");
      const pending = Promise.withResolvers();
      $api.get.mockReturnValue(pending.promise);
      await first.trigger("click");
      await second.trigger("click");
      expect($api.get.mock.calls[0][1].signal.aborted).toBe(true);
      const list = wrapper.get(".review-sources");
      list.element.open = false;
      await list.trigger("toggle");
      expect($api.get.mock.calls[1][1].signal.aborted).toBe(true);
      list.element.open = true;
      await first.trigger("click");
      await wrapper.setProps({ asset: { ...asset, BrandID: brand, Submission: { Agent: "Designer", Sources: [{ Status: "unavailable" }] } } });
      expect($api.get.mock.calls[2][1].signal.aborted).toBe(true);
      pending.resolve({ data: detail });
      await flushPromises();
      expect(wrapper.get(".review-sources").text()).not.toMatch(/homepage|logo.svg|Rails|Spectrum/);
    });
  });
});

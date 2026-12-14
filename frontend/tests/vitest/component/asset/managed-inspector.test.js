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
});

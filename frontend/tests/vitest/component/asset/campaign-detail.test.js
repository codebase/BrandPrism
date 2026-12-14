import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import SavedBrandKits from "component/asset/saved-brand-kits.vue";

const path = "brands/studio/campaigns/summer";
const campaign = { UID: "summer", BrandID: "studio", Name: "Summer", Revision: 3 };
const detail = {
  ...campaign, Brief: "A team brief\n<img src=x>", DueDate: "2027-06-01", ShareBrief: false,
  Counts: { Total: 10, Draft: 3, InReview: 1, Approved: 4, Rejected: 2 },
};

describe("Campaign details in saved kits", () => {
  let wrapper, get, put, brand;

  beforeEach(() => {
    brand = { UID: "studio", Name: "Studio", Campaigns: [{ ...campaign }] };
    get = vi.spyOn(api, "get").mockResolvedValue({ data: detail });
    put = vi.spyOn(api, "put").mockRejectedValue(new Error("Unexpected update"));
  });
  afterEach(() => {
    wrapper?.unmount();
    vi.restoreAllMocks();
  });

  async function render({ readonly = false, allow = () => true, workspace } = {}) {
    get.mockResolvedValueOnce({ data: [brand, { UID: "other", Name: "Other", Campaigns: [] }] });
    wrapper = mount(SavedBrandKits, {
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: {
          $route: { query: { brand: brand.UID } },
          $config: { values: { readonly, workspace }, allow, feature: () => true },
        },
      },
    });
    await flushPromises();
  }

  async function expand(data = detail) {
    get.mockResolvedValueOnce({ data });
    await wrapper.get(".campaign-details").trigger("click");
    await flushPromises();
  }

  it("loads a private brief and scoped counts only on demand while keeping a direct route to files", async () => {
    await render({ readonly: true });
    expect(get).toHaveBeenCalledTimes(1);
    expect(wrapper.get(".campaign-details").attributes("aria-expanded")).toBe("false");
    expect(wrapper.get(".campaign-files").text()).toBe("Summer");
    const query = { panel: "managed", brand: "studio", campaign: "summer" };
    expect(wrapper.findAllComponents(RouterLinkStub).at(-1).props("to").query).toEqual(query);
    await expand();
    expect(get).toHaveBeenLastCalledWith(path, expect.anything());
    expect(wrapper.get(".campaign-brief").text()).toBe(detail.Brief);
    expect(wrapper.find(".campaign-brief img").exists()).toBe(false);
    expect(wrapper.get("time").attributes("datetime")).toBe(detail.DueDate);
    expect(wrapper.findAll(".campaign-counts dd").map(n => n.text())).toEqual(["10", "3", "1", "4", "2"]);
    expect(wrapper.get(".meta").text()).toContain("team only");
    expect(wrapper.find(".edit-campaign,.new-campaign").exists()).toBe(false);
    expect(wrapper.findAllComponents(RouterLinkStub).at(-1).props("to").query).toEqual(query);
    await wrapper.get(".campaign-details").trigger("click");
    expect(wrapper.find(".campaign-detail").exists()).toBe(false);
    expect(brand.Campaigns[0]).toEqual(campaign);
  });

  it("keeps campaign update access separate from kit editing", async () => {
    await render({ allow: (resource, action) => resource !== "campaigns" || action === "view" });
    await expand();
    expect(wrapper.find(".edit-kit").exists()).toBe(true);
    expect(wrapper.find(".edit-campaign,.new-campaign").exists()).toBe(false);
  });

  it("resets sharing after every edit and updates only summary fields in the kit", async () => {
    await render();
    await expand({ ...detail, ShareBrief: true });
    await wrapper.get(".edit-campaign").trigger("click");
    const consent = wrapper.get("[name=ShareBrief]");
    expect(consent.element.checked).toBe(true);
    for (const [name, value] of [["CampaignName", "  Winter  "], ["Brief", "Outdoor\nPortraits"], ["DueDate", "2027-12-15"]]) {
      await wrapper.get("[name=" + name + "]").setValue(value);
      expect(consent.element.checked).toBe(false);
      await consent.setValue(true);
    }
    const changes = { Name: "Winter", Brief: "Outdoor\nPortraits", DueDate: "2027-12-15", ShareBrief: true };
    put.mockResolvedValueOnce({ data: { ...detail, ...changes, Revision: 4 } });
    await wrapper.get(".campaign-editor").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledWith(path, { Revision: 3, ...changes }, expect.anything());
    expect(wrapper.get(".campaign-files").text()).toBe("Winter");
    expect(wrapper.get(".campaign-brief").text()).toBe(changes.Brief);
    expect(wrapper.get(".meta").text()).toContain("shared with authorized agents");
    expect(brand.Campaigns[0]).toEqual({ ...campaign, Name: "Winter", Revision: 4 });
  });

  it("starts with sharing off, counts Unicode characters, and cannot share a blank brief", async () => {
    await render();
    await expand();
    await wrapper.get(".edit-campaign").trigger("click");
    expect(wrapper.get("[name=ShareBrief]").element.checked).toBe(false);
    const brief = wrapper.get("[name=Brief]");
    const save = wrapper.get(".save-campaign");
    await brief.setValue("🌅".repeat(4097));
    expect(save.element.disabled).toBe(true);
    await wrapper.get(".campaign-editor").trigger("submit");
    expect(put).not.toHaveBeenCalled();
    await brief.setValue("🌅".repeat(4096));
    expect(save.element.disabled).toBe(false);
    await wrapper.get("[name=ShareBrief]").setValue(true);
    await brief.setValue("  ");
    expect(wrapper.find("[name=ShareBrief]").exists()).toBe(false);
    await wrapper.get("[name=DueDate]").setValue("");
    const changes = { Name: "Summer", Brief: "", DueDate: "", ShareBrief: false };
    put.mockResolvedValueOnce({ data: { ...detail, ...changes, Revision: 4 } });
    await wrapper.get(".campaign-editor").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledWith(path, { Revision: 3, ...changes }, expect.anything());
    expect(wrapper.get(".meta").text()).toContain("No due date");
  });

  it("retains conflicting edits until explicit cancel and then reloads the current revision", async () => {
    await render();
    await expand();
    await wrapper.get(".edit-campaign").trigger("click");
    await wrapper.get("[name=Brief]").setValue("Local changes");
    put.mockRejectedValueOnce({ response: { status: 409 } });
    await wrapper.get(".campaign-editor").trigger("submit");
    await flushPromises();
    expect(wrapper.get(".campaign-detail [role=alert]").text()).toContain("campaign changed");
    expect(wrapper.get("[name=Brief]").element.value).toBe("Local changes");
    expect(brand.Campaigns[0]).toEqual(campaign);
    get.mockResolvedValueOnce({ data: { ...detail, Revision: 5, Brief: "Other changes" } });
    await wrapper.get(".cancel-campaign").trigger("click");
    await flushPromises();
    expect(wrapper.get(".campaign-brief").text()).toBe("Other changes");
    expect(brand.Campaigns[0]).toEqual({ ...campaign, Revision: 5 });
  });

  it("discards a late private response after switching brands", async () => {
    await render();
    let resolve;
    get.mockImplementationOnce(() => new Promise(done => {
      resolve = done;
    }));
    await wrapper.get(".campaign-details").trigger("click");
    const signal = get.mock.calls.at(-1)[1].signal;
    await wrapper.get(".switch-kit").setValue("other");
    expect(signal.aborted).toBe(true);
    resolve({ data: { ...detail, Name: "Late response" } });
    await flushPromises();
    expect(wrapper.find(".campaign-detail").exists()).toBe(false);
    expect(wrapper.text()).not.toContain(detail.Brief);
    expect(brand.Campaigns[0]).toEqual(campaign);
  });

  it("does not expose a mismatched brand response and allows retry", async () => {
    await render();
    await expand({ ...detail, BrandID: "other" });
    expect(wrapper.find(".campaign-brief").exists()).toBe(false);
    await wrapper.get(".campaign-detail button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".campaign-brief").text()).toBe(detail.Brief);
  });
});

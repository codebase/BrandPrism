import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import { canReadBrands, savedBrands } from "common/saved-brands";
import BrandField from "component/asset/brand-field.vue";
import SavedBrandKits from "component/asset/saved-brand-kits.vue";

const kit = {
  UID: "studio", Name: "Studio", Revision: 2, PrimaryColor: "#FFFFFF", SecondaryColor: "",
  Typography: "Inter", Guidelines: "Use the mark on white.", LogoAssetID: "", Campaigns: [],
};

describe("Saved brand kits", () => {
  let wrapper, get, post, put;

  beforeEach(() => {
    get = vi.spyOn(api, "get").mockResolvedValue({ data: [] });
    post = vi.spyOn(api, "post");
    put = vi.spyOn(api, "put");
  });
  afterEach(() => {
    wrapper?.unmount();
    vi.restoreAllMocks();
  });

  async function render(brands = [], readonly = false) {
    get.mockResolvedValueOnce({ data: brands });
    wrapper = mount(SavedBrandKits, {
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: { $config: { values: { readonly }, allow: () => true, feature: () => true } },
      },
    });
    await flushPromises();
  }

  it("loads a complete saved catalog without passing the public demo a library", async () => {
    const config = { values: {}, allow: () => true };
    expect(canReadBrands(config, true)).toBe(false);
    expect(canReadBrands({ ...config, values: { public: true } }, false)).toBe(false);
    expect(canReadBrands({ ...config, allow: () => false }, false)).toBe(false);
    get.mockResolvedValueOnce({ data: Array(100).fill(kit) }).mockResolvedValueOnce({ data: [kit] });
    const brands = await savedBrands(new AbortController().signal);
    expect(brands).toHaveLength(101);
    expect(get.mock.calls[1][1].params.offset).toBe(100);
  });

  it("creates a private kit and then a campaign linked to it", async () => {
    await render();
    await wrapper.get(".new-kit").trigger("click");
    expect(wrapper.find("[name=LogoAssetID]").exists()).toBe(false);
    await wrapper.get("[name=Name]").setValue("Studio");
    await wrapper.get("[name=Typography]").setValue(kit.Typography);
    await wrapper.get("[name=PrimaryColor]").setValue(kit.PrimaryColor);
    await wrapper.get("[name=Guidelines]").setValue(kit.Guidelines);
    post.mockResolvedValueOnce({ data: { ...kit, Campaigns: [] } });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("brands", { Name: "Studio", Typography: kit.Typography, PrimaryColor: kit.PrimaryColor, Guidelines: kit.Guidelines }, expect.anything());
    expect(wrapper.text()).toContain("Brand kit saved");
    await wrapper.get(".new-campaign").trigger("click");
    await wrapper.get("[name=CampaignName]").setValue("Summer");
    post.mockResolvedValueOnce({ data: { UID: "campaign", BrandID: "studio", Name: "Summer" } });
    await wrapper.get(".campaign-form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenLastCalledWith("brands/studio/campaigns", { Name: "Summer" }, expect.anything());
    expect(wrapper.findAllComponents(RouterLinkStub).at(-1).props("to").query).toEqual({ panel: "managed", brand: "studio", campaign: "campaign" });
  });

  it("saves only changes and restricts official logo choices to current approved images of this brand", async () => {
    await render([kit]);
    const image = { UID: "image", Type: "vector", BrandID: "studio", ApprovalState: "approved", Version: 1, Title: "Wordmark" };
    get.mockResolvedValueOnce({ data: [image, { ...image, BrandID: "other" }, { ...image, Type: "document" }, { ...image, ApprovalState: "draft" }, { ...image, ExpiresAt: "2001-05-10" }] });
    await wrapper.get(".edit-kit").trigger("click");
    await flushPromises();
    expect(wrapper.findAll("[name=LogoAssetID] option")).toHaveLength(2);
    await wrapper.get("[name=LogoAssetID]").setValue("image");
    put.mockResolvedValueOnce({ data: { ...kit, LogoAssetID: "image" } });
    get.mockResolvedValueOnce({ data: image });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledWith("brands/studio", { LogoAssetID: "image", Revision: 2 }, expect.anything());
    expect(wrapper.text()).toContain("Wordmark");
  });

  it("retains unsaved edits when the kit changed concurrently", async () => {
    await render([kit]);
    await wrapper.get(".edit-kit").trigger("click");
    await wrapper.get("[name=Name]").setValue("New name");
    put.mockRejectedValueOnce({ response: { status: 409 } });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(wrapper.get("[role=alert]").text()).toContain("reload");
    expect(wrapper.get("[name=Name]").element.value).toBe("New name");
  });

  it("hides editing controls in a read-only library", async () => {
    await render([kit], true);
    expect(wrapper.text()).toContain(kit.Guidelines);
    expect(wrapper.find(".edit-kit,.new-kit,.new-campaign").exists()).toBe(false);
    expect(put).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("preserves legacy text and supports manual entry with saved options available", async () => {
    wrapper = mount(BrandField, { props: { modelValue: "Legacy", items: [kit], label: "Brand" } });
    expect(wrapper.get("select").element.value).toBe("Legacy");
    const manual = wrapper.get("[data-manual]").element.value;
    await wrapper.get("select").setValue(manual);
    expect(wrapper.get("input").element.value).toBe("Legacy");
    await wrapper.get("input").setValue("Legacy West");
    expect(wrapper.emitted("update:modelValue").at(-1)).toEqual(["Legacy West"]);
  });
});

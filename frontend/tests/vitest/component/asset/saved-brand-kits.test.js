import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import { reactive } from "vue";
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
  const copyText = vi.fn();
  const Palette = [{ Name: "Sea", Hex: "#AACCEE" }, { Name: "Ink", Hex: "#131923" }];
  const LogoVariants = [{ Name: "Wide", AssetID: "wide" }, { Name: "Inverse", AssetID: "inverse" }];
  const image = { UID: "wide", BrandID: "studio", Type: "image", ApprovalState: "approved", VersionUID: "v2", CanDownload: true, MimeType: "image/png", FileSize: 4 };
  const other = { ...kit, UID: "north", Name: "North" };

  beforeEach(() => {
    get = vi.spyOn(api, "get").mockResolvedValue({ data: [] });
    post = vi.spyOn(api, "post");
    put = vi.spyOn(api, "put");
  });
  afterEach(() => {
    wrapper?.unmount();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  async function render(brands = [], { readonly = false, query = {}, scoped = false } = {}) {
    get.mockResolvedValueOnce({ data: brands });
    wrapper = mount(SavedBrandKits, {
      attachTo: document.body,
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: {
          $config: {
            values: { readonly }, allow: () => true, feature: () => true, insufficientStorage: () => false,
            isPublic: () => false, isDemo: () => false, isPortal: () => false,
          },
          $session: { user: { UID: "owner" }, isAdmin: () => true, isAuthenticated: () => true, hasScope: () => scoped },
          $route: reactive({ query }), $staticDemo: false, $util: { copyText },
        },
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

  it("returns to setup and opens Managed Files with the newly saved brand", async () => {
    await render([], { query: { setup: "first" } });
    expect(wrapper.getComponent(".setup-back").props("to")).toEqual({ name: "browse", query: { setup: "guide" } });
    await wrapper.get("[name=Name]").setValue(kit.Name);
    post.mockResolvedValueOnce({ data: kit });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(wrapper.getComponent(".setup-back").props("to")).toEqual({ name: "browse", query: { setup: "guide", brand: kit.UID } });
    expect(wrapper.getComponent(".setup-logo").props("to")).toEqual({
      name: "browse", query: { setup: "guide", panel: "managed", brand: kit.UID },
    });
    expect(wrapper.get(".setup-next").text()).toContain("Official Logo");
  });

  it("preselects a guided kit without opening the form and follows manual changes", async () => {
    await render([other, kit], { query: { setup: "guide", brand: kit.UID } });
    expect(wrapper.get(".switch-kit").element.value).toBe(kit.UID);
    expect(wrapper.find(".editor").exists()).toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
    await wrapper.get(".switch-kit").setValue(other.UID);
    await wrapper.get(".edit-kit").trigger("click");
    expect(wrapper.get("[name=Name]").element.value).toBe(other.Name);
    await wrapper.get("[name=Typography]").setValue("System");
    put.mockResolvedValueOnce({ data: { ...other, Typography: "System" } });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledWith("brands/north", { Revision: 2, Typography: "System" }, expect.anything());
    expect(wrapper.getComponent(".setup-back").props("to").query.brand).toBe(other.UID);
    expect(wrapper.getComponent(".setup-logo").props("to").query.brand).toBe(other.UID);
  });

  it("follows a new setup link without replacing an open draft or stealing focus", async () => {
    await render([other, kit], { query: { setup: "guide", brand: kit.UID } });
    const choices = Promise.withResolvers();
    get.mockReturnValueOnce(choices.promise);
    wrapper.vm.$route.query = { setup: "guide", brand: other.UID, choose: "logo" };
    await flushPromises();
    const input = wrapper.get("[name=Name]");
    input.element.focus();
    await input.setValue("My draft");
    wrapper.vm.$route.query = { setup: "guide", brand: kit.UID };
    choices.resolve({ data: [] });
    await flushPromises();
    expect(document.activeElement).toBe(input.element);
    expect(input.element.value).toBe("My draft");
    expect(wrapper.getComponent(".setup-back").props("to").query.brand).toBe(other.UID);
    await wrapper.get(".editor .buttons button[type=button]").trigger("click");
    expect(wrapper.find(".editor").exists()).toBe(false);
    expect(put).not.toHaveBeenCalled();
  });

  it.each([["unknown", "gone"], ["deleted", "missing"], ["empty", ""], ["missing", undefined], ["ambiguous", ["studio", "north"]]])(
    "does not fall back to a different kit when the setup selection is %s", async (_, brand) => {
      await render([{ ...kit, LogoAssetID: image.UID }, { ...other, UID: "missing", DeletedAt: "2026-01-01" }],
        { query: { setup: "guide", brand, choose: "logo" } });
      expect(wrapper.find(".editor, .edit-kit, .summary, .setup-logo").exists()).toBe(false);
      expect(wrapper.getComponent(".setup-back").props("to").query).toEqual({ setup: "guide" });
      expect(get).toHaveBeenCalledTimes(1);
      await wrapper.get(".switch-kit").setValue(kit.UID);
      expect(wrapper.find(".editor").exists()).toBe(false);
      expect(wrapper.getComponent(".setup-back").props("to").query.brand).toBe(kit.UID);
      expect(put).not.toHaveBeenCalled();
    }
  );

  it("waits for eligible logo choices before focusing a requested picker, then saves the selected file", async () => {
    const choices = Promise.withResolvers();
    get.mockReturnValue(choices.promise);
    await render([other, kit], { query: { setup: "guide", brand: kit.UID, choose: "logo" } });
    const select = wrapper.get("[name=LogoAssetID]");
    expect(select.attributes("aria-busy")).toBe("true");
    expect(get).toHaveBeenLastCalledWith("assets", expect.objectContaining({
      params: { count: 100, offset: 0, kit_logo: true, brand_id: kit.UID },
    }));
    const published = { ...image, UID: "published", Type: "vector", ApprovalState: "published", Title: "Mark", CanDownload: false };
    choices.resolve({ data: [image, published, { ...image, UID: "missing", VersionUID: "" }, { ...image, UID: "removed", DeletedAt: "2026-01-01" }] });
    await flushPromises();
    expect(document.activeElement).toBe(select.element);
    expect(select.findAll("option").map(o => o.element.value)).toEqual(["", image.UID, published.UID]);
    expect(put).not.toHaveBeenCalled();
    await select.setValue(published.UID);
    put.mockResolvedValueOnce({ data: { ...kit, LogoAssetID: published.UID } });
    get.mockResolvedValueOnce({ data: published });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledWith("brands/studio", { Revision: 2, LogoAssetID: published.UID }, expect.anything());
    expect(wrapper.get(".summary dd").text()).toBe("Mark");
    expect(wrapper.find(".setup-logo, .editor").exists()).toBe(false);
    expect(wrapper.getComponent(".setup-back").props("to").query.brand).toBe(kit.UID);
  });

  it.each([
    { query: { brand: "studio", choose: "logo" } },
    { query: { setup: "guide", brand: "studio", choose: "logo" }, readonly: true },
    { query: { setup: "guide", brand: "studio", choose: "logo" }, scoped: true },
  ])("avoids setup controls and automatic edits outside an eligible setup flow", async options => {
    await render([kit], options);
    expect(wrapper.find(".setup-back, .setup-logo, .editor").exists()).toBe(false);
    expect(get).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it("saves only changes and restricts official logo choices to current approved images of this brand", async () => {
    await render([kit]);
    const image = { UID: "image", Type: "vector", BrandID: "studio", ApprovalState: "approved", Version: 1, VersionUID: "v1", Title: "Wordmark" };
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

  it("saves normalized colors on first creation and copies hex codes from the summary", async () => {
    await render();
    await wrapper.get(".new-kit").trigger("click");
    expect(wrapper.find(".add-logo").exists()).toBe(false);
    await wrapper.get("[name=Name]").setValue(kit.Name);
    await wrapper.get(".add-color").trigger("click");
    await wrapper.get("[name=PaletteName]").setValue(" Sea ");
    await wrapper.get("[name=PaletteHex]").setValue("#aaccee");
    const single = { Name: kit.Name, Palette: [Palette[0]] };
    post.mockResolvedValueOnce({ data: { ...kit, ...single } });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("brands", single, expect.anything());
    const colors = wrapper.findAll(".swatches button");
    expect(colors.map(c => c.get("bdi").text())).toEqual(["Primary Color", "Sea"]);
    await colors[1].trigger("click");
    expect(copyText).toHaveBeenCalledWith("#AACCEE");
  });

  it("discards edits on cancel and sends ordered lists only when changed, including explicit clears", async () => {
    const full = { ...kit, Palette, LogoVariants };
    await render([full]);
    await wrapper.get(".edit-kit").trigger("click");
    await wrapper.get("[name=PaletteName]").setValue("Changed");
    await wrapper.get(".LogoVariants .remove-entry").trigger("click");
    await wrapper.get(".editor .buttons button[type=button]").trigger("click");
    expect(wrapper.findAll(".swatches bdi").map(n => n.text())).toEqual(["Primary Color", "Sea", "Ink"]);
    expect(wrapper.findAll(".logo-choices bdi").map(n => n.text())).toEqual(["Wide", "Inverse"]);
    expect(put).not.toHaveBeenCalled();

    async function save(changes) {
      put.mockResolvedValueOnce({ data: { ...full, ...changes } });
      await wrapper.get(".editor").trigger("submit");
      await flushPromises();
      expect(put).toHaveBeenLastCalledWith("brands/studio", { ...changes, Revision: 2 }, expect.anything());
    }
    await wrapper.get(".edit-kit").trigger("click");
    await wrapper.get("[name=Typography]").setValue("System");
    await save({ Typography: "System" });
    await wrapper.get(".edit-kit").trigger("click");
    await wrapper.get(".Palette .move-down").trigger("click");
    await wrapper.get(".LogoVariants .move-down").trigger("click");
    expect(wrapper.get("[name=PaletteName]").element.value).toBe("Ink");
    expect(wrapper.get("[name=VariantName]").element.value).toBe("Inverse");
    await save({ Palette: [...Palette].reverse(), LogoVariants: [...LogoVariants].reverse() });
    await wrapper.get(".edit-kit").trigger("click");
    for (const button of wrapper.findAll(".remove-entry")) {
      await button.trigger("click");
    }
    await save({ Palette: [], LogoVariants: [] });
  });

  it("rejects invalid labels and colors, and caps both lists", async () => {
    const colors = Array.from({ length: 24 }, (_, i) => ({ Name: "Color " + i, Hex: "#AABBCC" }));
    const logos = Array.from({ length: 12 }, (_, i) => ({ Name: "Logo " + i, AssetID: "logo-" + i }));
    await render([{ ...kit, Palette: colors, LogoVariants: logos }]);
    await wrapper.get(".edit-kit").trigger("click");
    expect(wrapper.get(".add-color").element.disabled).toBe(true);
    expect(wrapper.get(".add-logo").element.disabled).toBe(true);
    const save = wrapper.get(".editor button[type=submit]");
    expect(save.element.disabled).toBe(false);
    for (const name of [" ", " COLOR 1 ", "c".repeat(49)]) {
      await wrapper.get("[name=PaletteName]").setValue(name);
      expect(save.element.disabled).toBe(true);
    }
    await wrapper.get("[name=PaletteName]").setValue("c".repeat(48));
    expect(save.element.disabled).toBe(false);
    await wrapper.get("[name=PaletteHex]").setValue("#abc");
    expect(save.element.disabled).toBe(true);
    await wrapper.get("[name=PaletteHex]").setValue("#abcdef");
    await wrapper.get("[name=VariantName]").setValue(" logo 1 ");
    expect(save.element.disabled).toBe(true);
    await wrapper.get(".editor").trigger("submit");
    expect(put).not.toHaveBeenCalled();
  });

  it("offers approved same-brand alternates and prevents reusing any selected file", async () => {
    await render([kit]);
    get.mockResolvedValueOnce({ data: [image, { ...image, UID: "inverse" }, { ...image, UID: "other", BrandID: "other" },
      { ...image, UID: "draft", ApprovalState: "draft" }, { ...image, UID: "expired", ExpiresAt: "2001-05-10" }] });
    await wrapper.get(".edit-kit").trigger("click");
    await flushPromises();
    await wrapper.get("[name=LogoAssetID]").setValue("inverse");
    await wrapper.get(".add-logo").trigger("click");
    await wrapper.get("[name=VariantName]").setValue(" Wide ");
    const select = wrapper.get("[name=VariantAssetID]");
    expect(select.findAll("option").map(o => o.element.value)).toEqual(["", "wide", "inverse"]);
    expect(select.get("[value=inverse]").element.disabled).toBe(true);
    await select.setValue("wide");
    expect(wrapper.get("[name=LogoAssetID] [value=wide]").element.disabled).toBe(true);
    await wrapper.get(".add-logo").trigger("click");
    expect(wrapper.findAll("[name=VariantAssetID]")[1].get("[value=wide]").element.disabled).toBe(true);
    await wrapper.findAll(".LogoVariants .remove-entry")[1].trigger("click");
    const changes = { LogoAssetID: "inverse", LogoVariants: [LogoVariants[0]] };
    put.mockResolvedValueOnce({ data: { ...kit, ...changes } });
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(put).toHaveBeenCalledWith("brands/studio", { ...changes, Revision: 2 }, expect.anything());
  });

  it.each([
    [{ StartsAt: "2099-03-01" }, "start on 2099-03-01"], [{ ExpiresAt: "2001-02-01" }, "expired on 2001-02-01"],
  ])("explains unavailable logo rights without requesting the original (%o)", async (dates, notice) => {
    await render([{ ...kit, LogoVariants }]);
    const restricted = { ...image, ...dates };
    get.mockResolvedValueOnce({ data: restricted });
    await wrapper.get(".logo-choices button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".logo-rights").text()).toContain(notice);
    expect(wrapper.find(".art img").exists()).toBe(false);
    expect(get).toHaveBeenCalledTimes(2);
    get.mockResolvedValueOnce({ data: [restricted] });
    await wrapper.get(".edit-kit").trigger("click");
    await flushPromises();
    expect(wrapper.find("[name=LogoAssetID] [value=wide]").exists()).toBe(false);
  });

  it("loads alternates on demand, switches backgrounds locally and revokes previews before restricted selections", async () => {
    const revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = () => "blob:private";
      static revokeObjectURL = revoke;
    });
    await render([{ ...kit, LogoVariants }], { readonly: true });
    expect(get).toHaveBeenCalledTimes(1);
    const [wide, inverse] = wrapper.findAll(".logo-choices button");
    get.mockResolvedValueOnce({ data: image }).mockResolvedValueOnce({ data: new Blob(["logo"]) });
    await wide.trigger("click");
    await flushPromises();
    expect(get).toHaveBeenLastCalledWith("assets/wide/download", expect.objectContaining({ params: { version: "v2", approved: true } }));
    expect(wrapper.get(".art img").attributes("src")).toBe("blob:private");
    expect(wrapper.get(".art-backdrop .white-art").attributes("aria-pressed")).toBe("true");
    expect(wrapper.get(".summary dt").text()).toBe("Logo Variant");
    await wrapper.get(".art-backdrop .charcoal").trigger("click");
    expect(wrapper.get(".art-backdrop .charcoal").attributes("aria-pressed")).toBe("true");
    expect(wrapper.get(".art").classes()).toContain("dark-art");
    expect(get).toHaveBeenCalledTimes(3);
    for (const change of [{ BrandID: "other" }, { CanDownload: false }, { ApprovalState: "in_review" }]) {
      get.mockResolvedValueOnce({ data: { ...image, UID: "inverse", ...change } });
      await inverse.trigger("click");
      await flushPromises();
      expect(wrapper.find(".art img, .art-backdrop").exists()).toBe(false);
    }
    expect(revoke).toHaveBeenCalledWith("blob:private");
    expect(get).toHaveBeenCalledTimes(6);
    get.mockResolvedValueOnce({ data: image }).mockResolvedValueOnce({ data: new Blob(["logo"]) });
    await wide.trigger("click");
    await flushPromises();
    expect(wrapper.get(".art-backdrop .charcoal").attributes("aria-pressed")).toBe("true");
    await wrapper.get(".art-backdrop .white-art").trigger("click");
    expect(wrapper.get(".art").classes()).not.toContain("dark-art");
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
    await render([kit], { readonly: true });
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

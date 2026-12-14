import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import { Photo } from "model/photo";
import { brandSections } from "options/brand";
import BrandResources from "page/brand-resources.vue";
import "../../fixtures";

const primary = { UID: "b123456789012345", Name: "Loft" };
const other = { UID: "b123456789012346", Name: "Wave" };

describe("Saved resources in the library", () => {
  let wrapper;
  let get;
  let search;
  let route;
  let replace;

  beforeEach(() => {
    get = vi.spyOn(api, "get");
    search = vi.spyOn(Photo, "search").mockResolvedValue({ models: [] });
    replace = vi.fn();
  });
  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.restoreAllMocks();
  });

  async function show(section, { query = {}, demo = false, isPublic = false, scoped = false, denied, readonly = false } = {}) {
    route = reactive({ query });
    const { tag, title } = brandSections().find(s => s.id === section);
    wrapper = mount(BrandResources, {
      props: { section, tag, title },
      global: {
        stubs: {
          RouterLink: RouterLinkStub, DemoLinks: true, BrandArtwork: true, BrandColors: true,
          BrandFiles: true, BrandLogoLibrary: true, BrandIdentity: true, SavedBrandKits: true,
        },
        mocks: {
          $route: route, $router: { replace }, $staticDemo: demo,
          $session: { hasScope: () => scoped },
          $config: { values: { public: isPublic, readonly }, allow: resource => resource !== denied, feature: () => true },
        },
      },
    });
    await flushPromises();
  }

  it.each([
    ["logos", "BrandLogoLibrary"],
    ["fonts", "BrandIdentity"],
    ["guidelines", "BrandIdentity"],
    ["colors", "BrandIdentity"],
    ["templates", "BrandFiles", "template"],
    ["press", "BrandFiles", "press-kit"],
  ])("routes %s to the only visible saved brand and skips the starter kit and photo search", async (section, component, tag) => {
    get.mockResolvedValueOnce({ data: [primary, { ...other, DeletedAt: "2026-04-18" }, null] });
    await show(section);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("brands", expect.objectContaining({ params: { count: 100, offset: 0 } }));
    expect(search).not.toHaveBeenCalled();
    expect(wrapper.find(".sample-heading, .download-kit, .tagged, .kit, .rules").exists()).toBe(false);
    expect(wrapper.get(".brand-bar h2").text()).toBe(primary.Name);
    const child = wrapper.getComponent({ name: component });
    expect(child.props("brand")).toEqual(primary);
    if (tag) {
      expect(child.props("tag")).toBe(tag);
    }
    if (component === "BrandIdentity") {
      expect(child.props("section")).toBe(section);
    }
    expect(wrapper.getComponent(".open-brands").props("to")).toEqual({ name: "brand_kits", query: { brand: primary.UID } });
  });

  it("uses the editor for Brand Kits, without another list request or a starter ZIP", async () => {
    await show("kits");
    expect(wrapper.findComponent({ name: "SavedBrandKits" }).exists()).toBe(true);
    expect(wrapper.find(".download-kit, .managed-entry").exists()).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(search).not.toHaveBeenCalled();
  });

  it.each([{ demo: true }, { isPublic: true }, { scoped: true }, { denied: "brands" }, { denied: "assets" }])(
    "does not ask for saved identities in %j", async options => {
      await show("colors", options);
      expect(get).not.toHaveBeenCalled();
      expect(wrapper.find(".saved-resources").exists()).toBe(false);
    }
  );

  it("asks for a selection before showing any brand and replaces the resource on route changes", async () => {
    get.mockResolvedValueOnce({ data: [primary, other] });
    await show("logos", { query: { setup: "guide", choose: "logo" } });
    expect(wrapper.get(".saved-resources [role=status]").text()).toContain("Select a brand");
    expect(wrapper.findComponent({ name: "BrandLogoLibrary" }).exists()).toBe(false);
    await wrapper.get(".brand-bar select").setValue(other.UID);
    expect(replace).toHaveBeenCalledWith({ name: "brand_logos", query: { brand: other.UID } });
    route.query = { brand: other.UID };
    await flushPromises();
    const old = wrapper.getComponent({ name: "BrandLogoLibrary" });
    expect(old.props("brand")).toEqual(other);
    route.query = { brand: primary.UID };
    await flushPromises();
    expect(wrapper.getComponent({ name: "BrandLogoLibrary" }).vm).not.toBe(old.vm);
    expect(wrapper.getComponent({ name: "BrandLogoLibrary" }).props("brand")).toEqual(primary);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it.each([{ brand: "gone" }, { brand: null }, { brand: "" }, { brand: [primary.UID, other.UID] }])(
    "does not substitute the only kit for an unavailable selection %j", async query => {
      get.mockResolvedValueOnce({ data: [primary] });
      await show("colors", { query });
      expect(wrapper.findComponent({ name: "BrandIdentity" }).exists()).toBe(false);
      expect(wrapper.get(".saved-resources [role=status]").text()).toContain("unavailable");
      expect(wrapper.get(".brand-bar select").element.value).toBe("");
      expect(wrapper.getComponent(".open-brands").props("to")).toEqual({ name: "brand_kits" });
    }
  );

  it.each([true, false])("recovers from failure into an honest empty state (readonly %s)", async readonly => {
    get.mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValueOnce({ data: [] });
    await show("fonts", { readonly });
    expect(wrapper.get("[role=alert]").text()).toContain("Could not load");
    await wrapper.get(".empty button").trigger("click");
    await flushPromises();
    expect(wrapper.get(".empty h2").text()).toContain("No brand kits");
    expect(wrapper.get(".empty p").text().includes("Create a kit")).toBe(!readonly);
    expect(wrapper.find(".download-kit").exists()).toBe(false);
  });

  it("cancels the previous section's request on navigation", async () => {
    get.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce({ data: [other] });
    await show("logos");
    const signal = get.mock.calls[0][1].signal;
    expect(signal.aborted).toBe(false);
    await wrapper.setProps({ section: "colors", title: "Colors", tag: "palette" });
    await flushPromises();
    expect(signal.aborted).toBe(true);
    expect(wrapper.getComponent({ name: "BrandIdentity" }).props("brand")).toEqual(other);
  });
});

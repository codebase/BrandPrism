import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import BrandResources from "page/brand-resources.vue";
import { brandSections } from "options/brand";
import { Photo } from "model/photo";
import Thumb from "model/thumb";
import { createPhotoStub } from "../../helpers/photo-views";
import "../../fixtures";

function sectionProps(section) {
  const { title, tag } = brandSections().find(({ id }) => id === section);
  return { section, title, tag };
}

describe("Brand resources", () => {
  let wrapper;
  let search;
  let openModels;

  beforeEach(() => {
    search = vi.spyOn(Photo, "search").mockResolvedValue({ models: [] });
    openModels = vi.fn();
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.restoreAllMocks();
  });

  function render({ demo = false, disabled = [], denied = "" } = {}) {
    wrapper = mount(BrandResources, {
      props: sectionProps("logos"),
      global: {
        stubs: { RouterLink: RouterLinkStub, DemoLinks: true },
        mocks: {
          $staticDemo: demo,
          $lightbox: { openModels },
          $config: {
            feature: (name) => !disabled.includes(name),
            allow: (resource, action) => resource !== denied && action === "search",
          },
        },
      },
    });
  }

  it.each([
    ["the public demo", { demo: true }],
    ["disabled labels", { disabled: ["labels"] }],
    ["denied label search", { denied: "labels" }],
    ["denied photo search", { denied: "photos" }],
  ])("keeps the starter kit usable without querying the library for %s", async (_, settings) => {
    render(settings);
    expect(wrapper.find(".brand-artwork").exists()).toBe(true);
    await wrapper.setProps(sectionProps("colors"));
    expect(wrapper.find(".brand-colors").exists()).toBe(true);
    expect(search).not.toHaveBeenCalled();
    expect(wrapper.find(".tagged").exists()).toBe(false);
    expect(wrapper.find(".sample-heading").exists()).toBe(false);
    expect(wrapper.find(".demo-attribution").exists()).toBe(Boolean(settings.demo));
  });

  it.each([
    [[], { public: true, quality: 3 }],
    [["review"], { public: true }],
    [["private"], { quality: 3 }],
    [["private", "review"], {}],
  ])("respects privacy and review settings when disabled features are %j", async (disabled, scope) => {
    render({ disabled });
    await flushPromises();
    expect(search).toHaveBeenCalledExactlyOnceWith({ q: "label:logo", count: 24, merged: true, ...scope });
    expect(wrapper.get(".tagged").getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse" });
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it("limits the preview and lightbox to six assets and links to all matches", async () => {
    const models = Array.from({ length: 8 }, (_, i) => createPhotoStub({ UID: "asset-" + i, Title: i ? "Logo " + i : "" }));
    search.mockResolvedValueOnce({ models });
    const thumbs = [{ src: "/preview.jpg" }];
    const fromPhotos = vi.spyOn(Thumb, "fromPhotos").mockReturnValue(thumbs);
    render();
    await flushPromises();
    const tagged = wrapper.get(".tagged");
    const buttons = tagged.findAll("button");
    expect(buttons).toHaveLength(6);
    expect(buttons[0].text()).toBe(models[0].getOriginalName());
    expect(buttons[2].text()).toBe("Logo 2");
    expect(tagged.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { q: "label:logo" } });
    await buttons[2].trigger("click");
    expect(fromPhotos).toHaveBeenCalledExactlyOnceWith(models.slice(0, 6));
    expect(openModels).toHaveBeenCalledExactlyOnceWith(thumbs, 2);
  });

  it("ignores late results and errors from earlier sections", async () => {
    const logos = Promise.withResolvers();
    const fonts = Promise.withResolvers();
    search.mockReturnValueOnce(logos.promise).mockReturnValueOnce(fonts.promise).mockResolvedValueOnce({
      models: [createPhotoStub({ Title: "New palette" })],
    });
    render();
    await wrapper.setProps(sectionProps("fonts"));
    await wrapper.setProps(sectionProps("colors"));
    await flushPromises();
    expect(search.mock.calls.map(([params]) => params.q)).toEqual(["label:logo", "label:typography", "label:palette"]);
    logos.resolve({ models: [createPhotoStub({ Title: "Old logo" })] });
    fonts.reject(new Error("Stale request"));
    await flushPromises();
    expect(wrapper.get(".tagged-files").text()).toBe("New palette");
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
  });

  it("clears previous assets on navigation and recovers from a failed search", async () => {
    const pending = Promise.withResolvers();
    search.mockResolvedValueOnce({ models: [createPhotoStub()] }).mockReturnValueOnce(pending.promise);
    render();
    await flushPromises();
    expect(wrapper.find(".tagged-files").exists()).toBe(true);
    await wrapper.setProps(sectionProps("templates"));
    expect(wrapper.find(".tagged-files").exists()).toBe(false);
    pending.reject(new Error("Offline"));
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain("Could not load");
    expect(wrapper.find(".brand-artwork.templates").exists()).toBe(true);
    await wrapper.setProps(sectionProps("press"));
    await flushPromises();
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    expect(wrapper.get(".kit-info").text()).toContain("BrandPrism Press Kit");
  });

  it("discards a response after leaving the page", async () => {
    const pending = Promise.withResolvers();
    search.mockReturnValueOnce(pending.promise);
    render();
    const page = wrapper.vm;
    wrapper.unmount();
    wrapper = null;
    pending.resolve({ models: [createPhotoStub()] });
    await flushPromises();
    expect(page.tagged).toEqual([]);
  });
});

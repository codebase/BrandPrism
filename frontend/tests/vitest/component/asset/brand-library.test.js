import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import BrandResources from "page/brand-resources.vue";
import { Photo } from "model/photo";
import Thumb from "model/thumb";
import "../../fixtures";

describe("Brand library results", () => {
  let wrapper;

  afterEach(() => {
    wrapper?.unmount();
    vi.restoreAllMocks();
  });

  async function render({ demo = false, back = null, file = {}, enabled = true, allowed = true, disabled = false } = {}) {
    const photo = new Photo({
      UID: "logo",
      Title: "Logo",
      Files: [
        { Name: "logo.jpg", Hash: "preview", Primary: true, FileType: "jpg", Root: "sidecar" },
        { Name: "logos/logo.png", Hash: "original", Root: "/", Width: 480, Height: 240, FileType: "png", ...file },
      ],
    });
    vi.spyOn(Photo, "search").mockResolvedValue({ models: [photo] });
    wrapper = mount(BrandResources, {
      props: { section: "logos", tag: "logo", title: "Logos" },
      global: {
        stubs: { RouterLink: RouterLinkStub, DemoLinks: true, BrandArtwork: true },
        mocks: {
          $staticDemo: demo,
          $router: { options: { history: { state: { back } } } },
          $config: {
            feature: (name) => name !== "download" || enabled,
            allow: (resource, action) => action === "search" || (resource === "photos" && action === "download" && allowed),
            getSettings: () => ({ download: { disabled, mediaRaw: false } }),
          },
        },
      },
    });
    await flushPromises();
    return photo;
  }

  it("downloads a tagged original separately from the starter kit and the generated preview", async () => {
    const photo = await render();
    const item = wrapper.get(".tagged-files article");
    expect(item.get("small").text()).toBe("PNG · 480 × 240");
    expect(wrapper.get(".sample-heading").element.closest("header").querySelector(".download-kit")).toBeTruthy();
    const links = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function () {
      links.push([this.getAttribute("href"), this.download]);
    });
    await item.get(".download-original").trigger("click");
    expect(links).toEqual([[Thumb.downloadUrl(photo.Files[1]), "logo.png"]]);
  });

  it.each([
    { allowed: false },
    { enabled: false },
    { disabled: true },
    { file: { Missing: true } },
    { file: { Hash: "" } },
    { file: { MediaType: "raw" } },
    { file: { Sidecar: true } },
  ])("withholds original downloads for %j", async (options) => {
    await render(options);
    expect(wrapper.find(".tagged-files img").exists()).toBe(true);
    expect(wrapper.find(".download-original").exists()).toBe(false);
  });

  it.each([false, true])("restores only local browse filters in demo mode %s", async (demo) => {
    await render({ demo, back: "/browse?q=sun+rise&color=red&view=list&redirect=ignored" });
    expect(wrapper.findAllComponents(RouterLinkStub).at(0).props("to")).toEqual({
      name: "browse", query: { q: "sun rise", color: "red", view: "list" },
    });
    expect(wrapper.find(".tagged").exists()).toBe(!demo);
  });

  it.each(["//example.org/browse?view=list", "/brand/logos?view=list", "/browse?redirect=bad"])("ignores unrelated history %s", async (back) => {
    await render({ demo: true, back });
    expect(wrapper.vm.resultsRoute).toBeNull();
  });
});

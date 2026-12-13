import { afterEach, describe, expect, it, vi } from "vitest";
import { config, mount } from "@vue/test-utils";
import AssetLibraryHeader from "component/asset/library-header.vue";
import VariantBadge from "component/asset/variant-badge.vue";
import VariantPicker from "component/asset/variant-picker.vue";
import Lightbox from "component/lightbox.vue";
import Cards from "component/photo/view/cards.vue";
import Mosaic from "component/photo/view/mosaic.vue";
import List from "component/photo/view/list.vue";
import Photos from "page/photos.vue";
import Thumb from "model/thumb";
import { createPhotoStub, mountPhotoView, stubIntersectionObserver } from "../../helpers/photo-views";
import "../../fixtures";

describe("read-only library demo", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes color and keyword reset without unavailable file types", async () => {
    const wrapper = mount(AssetLibraryHeader, {
      props: { filter: { q: "drift", color: "blue" } },
      global: { mocks: { $staticDemo: true } },
    });
    expect(wrapper.find(".asset-types").exists()).toBe(false);
    expect(wrapper.get('button[title="Blue"]').attributes("aria-pressed")).toBe("true");
    await wrapper.get(".asset-reset").trigger("click");
    expect(wrapper.emitted("change")).toEqual([[{ q: "", color: "" }]]);
    wrapper.unmount();
  });

  it("counts all four variations even though each concept has one cover", () => {
    const wrapper = mount(AssetLibraryHeader, {
      props: { filter: {} },
      global: { mocks: { $staticDemo: true, $config: { values: { count: { all: 2, files: 8 } } } } },
    });
    expect(wrapper.get(".asset-count").text()).toBe("2 concepts · 8 images");
    expect(wrapper.find(".asset-reset").exists()).toBe(false);
    wrapper.unmount();
  });

  it("offers only supported sorts", () => {
    const sorts = Photos.computed.sortOptions.call({ $staticDemo: true, $route: { name: "browse" } });
    expect(sorts.map((item) => item.value)).toEqual(["newest", "name", "size"]);
  });

  it("switches views without blocking interaction on a duplicate search", () => {
    const state = { isLibrary: true, listen: true, updateSettings: vi.fn(), updateQuery: vi.fn(), loadMore: vi.fn() };
    Photos.methods.refresh.call(state, { view: "list" });
    expect(state.updateSettings).toHaveBeenCalledWith({ view: "list" });
    expect(state.updateQuery).toHaveBeenCalledOnce();
    expect(state.loadMore).not.toHaveBeenCalled();
    expect(state.listen).toBe(true);
  });

  it.each([Cards, Mosaic, List])("omits selection and favorite controls in $name", (component) => {
    stubIntersectionObserver();
    config.global.mocks.$staticDemo = true;
    try {
      const wrapper = mountPhotoView(component, { isSharedView: true });
      expect(wrapper.find(".input-select, .col-select, .input-favorite").exists()).toBe(false);
      wrapper.unmount();
    } finally {
      delete config.global.mocks.$staticDemo;
    }
  });

  it("labels the variation count and handles a click only once", async () => {
    const wrapper = mount(VariantBadge, { props: { count: 4 } });
    const button = wrapper.get("button");
    expect(button.attributes("aria-label")).toBe("View 4 Variations");
    await button.trigger("click");
    expect(wrapper.emitted("open")).toHaveLength(1);
    wrapper.unmount();
  });

  it.each([Cards, Mosaic])("exposes variations only for grouped demo assets in $name", (component) => {
    stubIntersectionObserver();
    const photo = createPhotoStub({ Variants: [{}, {}, {}, {}] });
    const standard = mountPhotoView(component, { photo });
    expect(standard.findComponent(VariantBadge).exists()).toBe(false);
    standard.unmount();

    config.global.mocks.$staticDemo = true;
    try {
      const wrapper = mountPhotoView(component, { photo, isSharedView: true });
      const badge = wrapper.getComponent(VariantBadge);
      expect(badge.props("count")).toBe(4);
      badge.vm.$emit("open");
      expect(wrapper.props("openPhoto")).toHaveBeenCalledExactlyOnceWith(0);
      wrapper.unmount();
      const single = mountPhotoView(component, { photo: createPhotoStub({ Variants: [{}] }) });
      expect(single.findComponent(VariantBadge).exists()).toBe(false);
      single.unmount();
    } finally {
      delete config.global.mocks.$staticDemo;
    }
  });

  it("offers the cover and its own variations before opening the viewer", () => {
    const variants = [1, 2, 3, 4].map((n) => ({ UID: "image" + n, Hash: "hash" + n, Title: "Frame " + n, Width: 720, Height: 480 }));
    const state = {
      $staticDemo: true,
      results: [{}, { Variants: variants }, {}],
      listen: true,
      lightbox: {},
      $lightbox: { openModels: vi.fn() },
    };
    expect(Photos.methods.openPhoto.call(state, 1)).toBe(true);
    expect(state.$lightbox.openModels).not.toHaveBeenCalled();
    expect(state.batch.items.map((thumb) => thumb.Hash)).toEqual(variants.map((photo) => photo.Hash));
  });

  it("starts at the selected variation and keeps the viewer inside the batch", () => {
    const items = [1, 2, 3, 4].map((n) => ({ Hash: "hash" + n }));
    const state = {
      $refs: { dialog: { close: vi.fn() } },
      $lightbox: { open: vi.fn() },
      items,
    };
    VariantPicker.methods.choose.call(state, 2);
    expect(state.$refs.dialog.close).toHaveBeenCalledOnce();
    expect(state.$lightbox.open).toHaveBeenCalledWith({ models: items, index: 2, context: "variations" });
    expect(state.selected).toBe(2);
  });

  it("offers a picker for native photo stacks in the asset library", () => {
    const items = [{ Hash: "a" }, { Hash: "b" }];
    const fromFiles = vi.spyOn(Thumb, "fromFiles").mockReturnValue(items);
    const stack = { Title: "Drift", Type: "image", jpegFiles: () => items };
    const state = { isLibrary: true, listen: true, lightbox: {}, selection: [], results: [stack] };
    expect(Photos.methods.openPhoto.call(state, 0)).toBe(true);
    expect(fromFiles).toHaveBeenCalledWith([stack]);
    expect(state.batch).toEqual({ title: "Drift", items });
  });

  it("uses the loaded results for the viewer without requesting another endpoint", () => {
    const thumbs = [{ Title: "Drift" }];
    const fromPhotos = vi.spyOn(Thumb, "fromPhotos").mockReturnValue(thumbs);
    const state = {
      $staticDemo: true,
      results: [{ jpegFiles: () => [] }],
      listen: true,
      selection: [],
      lightbox: {},
      $lightbox: { openModels: vi.fn(), openView: vi.fn() },
    };
    Photos.methods.openPhoto.call(state, 0);
    expect(fromPhotos).toHaveBeenCalledWith(state.results);
    expect(state.$lightbox.openModels).toHaveBeenCalledWith(thumbs, 0);
    expect(state.$lightbox.openView).not.toHaveBeenCalled();
  });

  it("disables interactive lightbox commands even if an account would allow them", () => {
    const state = { $staticDemo: true, canLike: true, canEdit: true, canDownload: true, canArchive: true };
    Lightbox.methods.applyContext.call(state);
    expect(state).toMatchObject({ canLike: false, canEdit: false, canDownload: false, canArchive: false, contextAllowsSelect: false });
    expect(Lightbox.methods.menuActions.call(state)).toEqual([]);
  });
});

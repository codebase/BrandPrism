import { config } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Cards from "component/photo/view/cards.vue";
import List from "component/photo/view/list.vue";
import Mosaic from "component/photo/view/mosaic.vue";
import { createPhotoStub, mountPhotoView } from "../../../helpers/photo-views";
import "../../../fixtures";

describe("windowed photo results", () => {
  const route = config.global.mocks.$route;
  const thumbnailUrl = vi.fn(() => "/preview.jpg");
  const photos = Array.from({ length: 10000 }, (_, index) =>
    createPhotoStub({ ID: index + 1, UID: "p" + index, Width: 200, Height: 200, thumbnailUrl })
  );
  let wrapper, top, width, columns, height;
  let frames;

  beforeEach(() => {
    config.global.mocks.$route = { name: "browse" };
    top = 0;
    width = 800;
    columns = 4;
    height = 200;
    frames = [];
    vi.stubGlobal("innerHeight", 600);
    vi.stubGlobal("requestAnimationFrame", (fn) => frames.push(fn));
    vi.stubGlobal("cancelAnimationFrame", (id) => {
      frames[id - 1] = null;
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function () {
      return { top, width: this.hasAttribute("data-index") ? width / columns : width, height };
    });
    thumbnailUrl.mockClear();
  });

  afterEach(() => {
    wrapper.unmount();
    wrapper.element.parentElement?.remove();
    config.global.mocks.$route = route;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function scroll(px) {
    top = -px;
    window.dispatchEvent(new Event("scroll"));
    window.dispatchEvent(new Event("scroll"));
    const callbacks = frames.filter(Boolean);
    expect(callbacks).toHaveLength(1);
    frames = [];
    callbacks[0]();
    await nextTick();
  }

  it.each([["tiles", Mosaic], ["cards", Cards]])("renders complete %s rows and preserves scroll height after a jump and resize", async (_, view) => {
    wrapper = mountPhotoView(view);
    await wrapper.setProps({ photos });
    await scroll(100000);
    const rendered = wrapper.findAll("[data-index]");
    expect(rendered).toHaveLength(40);
    expect(rendered[0].attributes("data-index")).toBe("1988");
    expect(wrapper.get('[data-index="2000"] [data-uid]').attributes("data-uid")).toBe("p2000");
    expect(wrapper.get('[data-index="2000"]').attributes("aria-posinset")).toBe("2001");
    expect(wrapper.get('[data-index="2000"]').attributes("aria-setsize")).toBe("10000");
    const gaps = wrapper.findAll("[role=list] > span[aria-hidden=true]");
    expect(gaps.map((gap) => gap.element.style.height)).toEqual(["99400px", "398600px"]);
    expect(thumbnailUrl.mock.calls.length).toBeLessThan(100);
    width = 400;
    columns = 2;
    window.dispatchEvent(new Event("resize"));
    await scroll(100000);
    expect(wrapper.findAll("[data-index]")).toHaveLength(20);
    expect(wrapper.get('[data-index="1000"] [data-uid]').attributes("data-uid")).toBe("p1000");
    await wrapper.setProps({ photos: photos.slice(0, 2) });
    await scroll(0);
    expect(wrapper.findAll("[data-index]")).toHaveLength(2);
  });

  it("keeps the last row reachable beyond browser scroll-height limits", async () => {
    columns = 1;
    height = 4000;
    wrapper = mountPhotoView(Cards);
    await wrapper.setProps({ photos });
    await scroll(8000000);
    expect(wrapper.find('[data-index="5000"]').exists()).toBe(true);
    await scroll(16000000 - window.innerHeight);
    expect(wrapper.find('[data-index="9999"]').exists()).toBe(true);
    expect(wrapper.get("[role=list] > span[aria-hidden=true]").element.style.height).toBe("15996000px");
    await scroll(0);
    expect(wrapper.find('[data-index="0"]').exists()).toBe(true);
  });

  it("repositions tall masonry tracks when a column would exceed browser limits", async () => {
    width = 200;
    wrapper = mountPhotoView(Mosaic);
    await wrapper.setProps({ photos: photos.map((photo) => ({ ...photo, Height: 4000 })), masonry: true });
    await scroll(16000000 - window.innerHeight);
    const last = wrapper.get('[data-index="9999"]');
    expect(wrapper.get(".masonry-view").element.style.height).toBe("16000000px");
    expect(last.element.style.top).toBe("15996000px");
    expect(last.element.style.height).toBe("4000px");
  });

  it("retains an offscreen keyboard target, absolute actions and bounded metadata in a table", async () => {
    columns = 1;
    height = 100;
    wrapper = mountPhotoView(List, { photo: photos[0] });
    document.body.appendChild(wrapper.element.parentElement);
    await wrapper.setProps({ photos });
    await scroll(0);
    const preview = wrapper.get('[data-index="0"] .preview').element;
    preview.focus();
    await scroll(300000);
    expect(document.activeElement).toBe(preview);
    expect(wrapper.findAll("tbody tr[data-index]")).toHaveLength(20);
    expect(Object.keys(wrapper.vm.fileDetails)).toHaveLength(20);
    expect(wrapper.get('tr[data-index="3000"]').attributes("aria-rowindex")).toBe("3002");
    await wrapper.get('[data-index="3000"] .preview').trigger("keydown", { key: "Enter" });
    expect(wrapper.props("openPhoto")).toHaveBeenCalledExactlyOnceWith(3000);
    preview.blur();
    await scroll(300000);
    expect(wrapper.find('[data-index="0"]').exists()).toBe(false);
  });

  it("preserves exceptionally tall covers in masonry without mounting every intervening thumbnail", async () => {
    width = 406;
    wrapper = mountPhotoView(Mosaic);
    const covers = [{ ...photos[0], Height: 12000 }, ...photos.slice(1)];
    await wrapper.setProps({ photos: covers, masonry: true });
    await scroll(10000);
    expect(wrapper.get('[data-index="0"]').element.style.height).toBe("12000px");
    expect(wrapper.find('[data-index="8"]').exists()).toBe(false);
    expect(wrapper.find('[data-index="49"]').exists()).toBe(true);
    expect(wrapper.findAll(".masonry-tile").length).toBeLessThan(15);
    const position = wrapper.get('[data-index="49"]').element.style.top;
    await wrapper.setProps({ photos: [...covers, createPhotoStub({ ID: 10001, UID: "later" })] });
    await scroll(10000);
    expect(wrapper.get('[data-index="49"]').element.style.top).toBe(position);
    expect(thumbnailUrl.mock.calls.length).toBeLessThan(100);
  });
});

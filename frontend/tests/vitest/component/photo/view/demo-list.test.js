import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config } from "@vue/test-utils";
import List from "component/photo/view/list.vue";
import { createPhotoStub, mountPhotoView, stubIntersectionObserver } from "../../../helpers/photo-views";
import "../../../fixtures";

describe("photo list in the read-only demo", () => {
  beforeEach(() => {
    stubIntersectionObserver();
    config.global.mocks.$staticDemo = true;
  });

  afterEach(() => {
    delete config.global.mocks.$staticDemo;
  });

  it("opens the right variation group with one native button per cover", async () => {
    const wrapper = mountPhotoView(List, { isSharedView: true });
    const cover = createPhotoStub({
      ID: 2,
      UID: "second",
      Title: "Tangerine",
      Caption: "Citrus on linen",
      FileName: "citrus.2.WEBP",
      Width: 1536,
      Height: 1024,
      Variants: [{}, {}, {}, {}],
    });
    await wrapper.setProps({ photos: [createPhotoStub(), cover] });
    const rows = wrapper.findAll(".demo-row.result");
    expect(rows).toHaveLength(2);
    expect(rows[1].get("button.row-preview").attributes("aria-label")).toBe(cover.Title);
    expect(rows[1].get(".meta-title").text()).toBe(cover.Title);
    expect(rows[1].get(".meta-caption").text()).toBe(cover.Caption);
    expect(rows[1].get(".demo-details").text()).toContain("1536 × 1024 px");
    expect(rows[1].get(".demo-format").text()).toBe("WebP");
    expect(rows[1].get(".demo-count").text()).toContain("View 4 Variations");
    expect(rows[1].get("img").attributes("src")).toBe("/thumb.jpg");
    expect(wrapper.find(".col-select, .input-favorite, .meta-date").exists()).toBe(false);
    await rows[1].get("button.row-preview").trigger("click");
    expect(wrapper.props("openPhoto")).toHaveBeenCalledExactlyOnceWith(1);
    expect(wrapper.props("editPhoto")).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("shows a single file without a group badge and falls back to its name", async () => {
    const photo = createPhotoStub({ Title: "", FileName: "cover.png", Variants: [{}] });
    const wrapper = mountPhotoView(List, { photo });
    expect(wrapper.get(".meta-title").text()).toBe("cover.png");
    expect(wrapper.get(".demo-format").text()).toBe("PNG");
    expect(wrapper.find(".demo-count, .meta-caption").exists()).toBe(false);
    await wrapper.get("button").trigger("click");
    expect(wrapper.props("openPhoto")).toHaveBeenCalledExactlyOnceWith(0);
    wrapper.unmount();
  });
});

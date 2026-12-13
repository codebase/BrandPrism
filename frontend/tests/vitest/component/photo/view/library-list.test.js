import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { config } from "@vue/test-utils";
import List from "component/photo/view/list.vue";
import { createPhotoStub, mountPhotoView, stubIntersectionObserver } from "../../../helpers/photo-views";
import "../../../fixtures";

describe("asset library list", () => {
  const originalRoute = config.global.mocks.$route;

  beforeEach(() => {
    stubIntersectionObserver();
    config.global.mocks.$route = { name: "browse" };
  });

  afterEach(() => {
    config.global.mocks.$route = originalRoute;
  });

  it("shows original file metadata, hides empty capture columns and preserves controls", async () => {
    const photo = createPhotoStub({
      Caption: "A pair of shoes",
      CameraID: 1,
      CameraModel: "Unknown",
      FileName: "thumbnail.jpg",
      Width: 900,
      Height: 600,
      originalFile: () => ({ FileType: "webp", Size: 1572864, Width: 2048, Height: 1280 }),
    });
    const wrapper = mountPhotoView(List, { photo });
    expect(wrapper.find(".asset-list").exists()).toBe(true);
    expect(wrapper.find(".col-md, .col-taken, .col-lg").exists()).toBe(false);
    expect(wrapper.get(".meta-title .asset-note").text()).toBe(photo.Caption);
    expect(wrapper.get("td.col-format .asset-format").text()).toBe("WebP");
    expect(wrapper.get("td.col-format").text()).toContain("1.5 MB");
    expect(wrapper.get(".compact-dimensions").text()).toBe("2048 × 1280");
    expect(wrapper.get("td.col-dimensions").text()).toBe("2048 × 1280");
    expect(wrapper.findAll("thead th")).toHaveLength(wrapper.findAll("tbody td").length);
    expect(wrapper.find(".input-select").exists()).toBe(true);
    expect(wrapper.find(".input-favorite").exists()).toBe(true);
    await wrapper.get(".meta-title").trigger("click");
    expect(wrapper.props("editPhoto")).toHaveBeenCalledExactlyOnceWith(0);
    await wrapper.get(".preview").trigger("keydown", { key: "Enter" });
    expect(wrapper.props("openPhoto")).toHaveBeenCalledExactlyOnceWith(0);
    wrapper.unmount();
  });

  it("keeps capture columns when available and uses the filename as secondary text", async () => {
    const photo = createPhotoStub({ Year: 2010, CameraID: 2, CameraMake: "Canon", Country: "us", FileName: "test.png", Width: 400, Height: 300 });
    const wrapper = mountPhotoView(List, { photo });
    expect(wrapper.get(".meta-title .asset-note").text()).toBe(photo.getOriginalName());
    expect(wrapper.get("td.col-md").text()).toBe("Canon");
    expect(wrapper.get("td.col-format").text()).toContain("PNG");
    expect(wrapper.get("td.col-dimensions").text()).toBe("400 × 300");
    await wrapper.get("td.col-taken span").trigger("click");
    expect(wrapper.props("openDate")).toHaveBeenCalledExactlyOnceWith(0);
    await wrapper.get("td.col-lg span").trigger("click");
    expect(wrapper.props("openLocation")).toHaveBeenCalledExactlyOnceWith(0);
    wrapper.unmount();
  });

  it("keeps the original non-library list layout", () => {
    config.global.mocks.$route = { name: "favorites" };
    const wrapper = mountPhotoView(List);
    expect(wrapper.find(".asset-list, .col-format, .col-dimensions").exists()).toBe(false);
    expect(wrapper.findAll("thead th")).toHaveLength(wrapper.findAll("tbody td").length);
    expect(wrapper.find("th.col-taken").exists()).toBe(true);
    wrapper.unmount();
  });
});

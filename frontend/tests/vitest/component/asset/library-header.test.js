import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import AssetLibraryHeader from "component/asset/library-header.vue";
import "../../fixtures";

describe("AssetLibraryHeader", () => {
  it("changes only the requested filter and reflects the active color", async () => {
    const wrapper = mount(AssetLibraryHeader, { props: { filter: { q: "studio", type: "image", color: "blue" } } });
    const blue = wrapper.get('button[title="Blue"]');
    expect(blue.attributes("aria-pressed")).toBe("true");
    await blue.trigger("click");
    await wrapper.get('button[title="Green"]').trigger("click");
    await wrapper.get(".asset-types button").trigger("click");
    await wrapper.findAll(".asset-types button").find((b) => b.text() === "Video").trigger("click");
    expect(wrapper.emitted("change")).toEqual([[{ color: "" }], [{ color: "green" }], [{ type: "" }], [{ type: "video" }]]);
  });

  it("respects fixed searches and blocks interaction during loading", () => {
    const wrapper = mount(AssetLibraryHeader, { props: { filter: { q: "vectors" }, loading: true } });
    expect(wrapper.find(".asset-types").exists()).toBe(false);
    expect(wrapper.get(".asset-colors button").element.disabled).toBe(true);
  });
});

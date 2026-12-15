import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import PAuthFooter from "component/auth/footer.vue";

function footer(values) {
  return mount(PAuthFooter, { global: { mocks: { $config: { values } } } });
}

describe("component/auth/footer", () => {
  it.each(["AI-Powered Photos App", "Digital Asset Management", "Digital asset management", "BrandPrism"])("omits the default caption %s", (siteCaption) => {
    const wrapper = footer({ siteCaption });
    expect(wrapper.text()).toContain("Powered by PhotoPrism®");
    expect(wrapper.text()).not.toContain(siteCaption);
  });

  it("retains custom branding and gives legal notices priority", () => {
    expect(footer({ siteCaption: "Studio Library" }).text()).toContain("Studio Library");
    const wrapper = footer({ siteCaption: "Studio Library", legalInfo: "Imprint", legalUrl: "/legal" });
    expect(wrapper.get("a").attributes("href")).toBe("/legal");
    expect(wrapper.text()).toContain("Imprint");
    expect(wrapper.text()).not.toContain("Studio Library");
  });
});

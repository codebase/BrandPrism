import { describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import PAuthHeader from "component/auth/header.vue";

describe("component/auth/header", () => {
  it.each(["/library/static/icons/logo.svg", "/_theme/custom.svg"])("uses the configured login icon at %s", (icon) => {
    const wrapper = mount(PAuthHeader, {
      global: { mocks: { $config: { getLoginIcon: () => icon } } },
    });

    expect(wrapper.get("h1").text()).toBe("BrandPrism");
    expect(wrapper.get("#auth-logo img").attributes("src")).toBe(icon);
    expect(wrapper.get("#auth-logo img").attributes("alt")).toBe("");
  });
});

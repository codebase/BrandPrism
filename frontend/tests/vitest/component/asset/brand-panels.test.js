import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import BrandColors from "component/asset/brand-colors.vue";
import BrandFonts from "component/asset/brand-fonts.vue";
import { brandFonts, brandPalette } from "options/brand-palette";
import "../../fixtures";

describe("Brand resources", () => {
  let wrapper;
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn();
  const notify = { success: vi.fn(), info: vi.fn() };

  beforeEach(() => {
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  });

  afterEach(() => {
    wrapper.unmount();
    if (originalClipboard) {
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    } else {
      delete navigator.clipboard;
    }
    vi.clearAllMocks();
  });

  function render(component) {
    wrapper = mount(component, { attachTo: document.body, global: { mocks: { $notify: notify } } });
  }

  it("presents each Rails color in order and a separate group of neutrals", () => {
    render(BrandColors);
    const svg = readFileSync("../assets/static/icons/logo.svg", "utf8");
    const logo = new DOMParser().parseFromString(svg, "image/svg+xml");
    const panes = logo.querySelectorAll('use[href="#pane"]');
    const [spectrum, neutrals] = wrapper.findAll("section");
    expect(panes).toHaveLength(6);
    expect(spectrum.findAll("button")).toHaveLength(panes.length);
    expect(neutrals.findAll("button")).toHaveLength(6);
    expect(new Set(brandPalette.map((color) => color.hex)).size).toBe(brandPalette.length);
    panes.forEach((pane, index) => {
      const { name, hex } = brandPalette[index];
      const gradient = name.toLowerCase();
      expect(pane.getAttribute("fill")).toBe("url(#" + gradient + ")");
      expect(logo.querySelector("#" + gradient + ' stop[stop-color="' + hex.toLowerCase() + '"]')).not.toBeNull();
    });
  });

  it("copies the displayed hex and exports a matching CSS variable for every swatch", async () => {
    render(BrandColors);
    const url = wrapper.get('a[download="brandprism-colors.css"]').attributes("href");
    const css = decodeURIComponent(url.split(",")[1]);
    expect(css).toContain(":root {");
    for (const [index, button] of wrapper.findAll("button").entries()) {
      const { name, hex } = brandPalette[index];
      expect(button.attributes("aria-label")).toBe("Copy " + name + " " + hex);
      expect(button.get("code").text()).toBe(hex);
      expect(css).toContain("--bp-" + name.toLowerCase() + ": " + hex + ";");
      await button.trigger("click");
      expect(writeText).toHaveBeenLastCalledWith(hex);
    }
    await flushPromises();
    expect(notify.success).toHaveBeenCalledTimes(brandPalette.length);
  });

  it("previews plain text and the chosen weight in both system font stacks", async () => {
    render(BrandFonts);
    await wrapper.get("input").setValue("<b>Hello</b>");
    await wrapper.get("select").setValue("700");
    const samples = wrapper.findAll(".sample");
    expect(samples).toHaveLength(2);
    for (const sample of samples) {
      expect(sample.get("bdi").text()).toBe("<b>Hello</b>");
      expect(sample.find("b").exists()).toBe(false);
      expect(sample.element.style.fontWeight).toBe("700");
    }
    await wrapper.get("input").setValue("   ");
    expect(wrapper.get("bdi").text()).toBe("BrandPrism");
  });

  it("copies the full CSS declaration with fallback fonts for each specimen", async () => {
    render(BrandFonts);
    for (const [index, specimen] of wrapper.findAll("section").entries()) {
      const font = brandFonts[index];
      expect(specimen.get("h2").text()).toBe(font.name);
      const declaration = "font-family: " + font.stack + ";";
      expect(specimen.get("code").text()).toBe(declaration);
      await specimen.get("button").trigger("click");
      expect(writeText).toHaveBeenLastCalledWith(declaration);
    }
    await flushPromises();
    expect(notify.success).toHaveBeenCalledTimes(brandFonts.length);
  });

  it.each([BrandColors, BrandFonts])("selects the value in $name when clipboard access is denied", async (component) => {
    render(component);
    writeText.mockRejectedValueOnce(new Error("Denied"));
    await wrapper.get("button").trigger("click");
    await flushPromises();
    expect(window.getSelection().toString()).toBe(wrapper.get("code").text());
    expect(notify.success).not.toHaveBeenCalled();
    expect(notify.info).toHaveBeenCalledOnce();
  });
});

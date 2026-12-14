import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import BrandIdentity from "component/asset/brand-identity.vue";
import "../../fixtures";

const kit = {
  UID: "b32abc7654dcba91", Name: "Sundial", Revision: 8,
  PrimaryColor: "#10191c", SecondaryColor: "#FFFFFE",
  Palette: [{ Name: "Rust", Hex: "#CD4322" }, { Name: "Sand", Hex: "#F8EED1" }],
  Typography: 'Title · Studio Sans 600\n\nBody · Text Sans 400\n@import url("https://fonts.example.invalid");',
  Guidelines: "Keep the dial clear.\n\n  <img src=x onerror=alert(1)>\n\tنسخة",
};

describe("Saved identity resources", () => {
  let wrapper;
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  const writeText = vi.fn();
  const notify = { success: vi.fn(), info: vi.fn() };

  beforeEach(() => {
    writeText.mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  });

  afterEach(() => {
    wrapper?.unmount();
    if (clipboard) {
      Object.defineProperty(navigator, "clipboard", clipboard);
    } else {
      delete navigator.clipboard;
    }
    vi.clearAllMocks();
  });

  function render(section, brand = kit, { allowed = true, enabled = true, disabled = false, originals = true } = {}) {
    wrapper = mount(BrandIdentity, {
      attachTo: document.body,
      props: { brand, section },
      global: {
        mocks: {
          $notify: notify,
          $config: {
            allow: (resource, action) => allowed && resource === "assets" && action === "download",
            feature: name => enabled && name === "download",
            values: { settings: { download: { disabled, originals } } },
          },
        },
      },
    });
  }

  it("keeps core and named colors in kit order and copies the displayed values", async () => {
    render("colors");
    const swatches = wrapper.findAll("button");
    expect(swatches.map(item => item.get("bdi").text())).toEqual(["Primary", "Secondary", "Rust", "Sand"]);
    const file = wrapper.get("a[download='colors.css']");
    const [type, data] = file.attributes("href").split(",");
    expect(type).toBe("data:text/css;charset=utf-8");
    const css = decodeURIComponent(data);
    for (const [i, hex] of ["#10191C", "#FFFFFE", "#CD4322", "#F8EED1"].entries()) {
      expect(swatches[i].get("code").text()).toBe(hex);
      expect(swatches[i].attributes("aria-label")).toContain(hex);
      expect(swatches[i].get(".identity-chip").element.style.backgroundColor).toBeTruthy();
      await swatches[i].trigger("click");
      expect(writeText).toHaveBeenLastCalledWith(hex);
      expect(css).toContain(hex);
    }
    expect(css).not.toContain("fonts.example.invalid");
    expect(notify.success).toHaveBeenCalledTimes(4);
  });

  it("drops invalid color values and switches downloads to the selected kit", async () => {
    render("colors");
    await wrapper.setProps({ brand: {
      UID: "bf9dc1234123ac45", Name: "Dawn", Revision: 2, PrimaryColor: "url(evil)",
      Palette: [{ Name: "<em>Shade</em>", Hex: "#333333" }],
    } });
    expect(wrapper.findAll("button")).toHaveLength(1);
    expect(wrapper.get("bdi").text()).toBe("<em>Shade</em>");
    expect(wrapper.find("em").exists()).toBe(false);
    expect(wrapper.html()).not.toContain("evil");
    const css = decodeURIComponent(wrapper.get("a").attributes("href"));
    expect(css).not.toContain("#10191C");
    expect(css).toContain("#333333");
  });

  it("copies and downloads the complete text of each section without turning content into markup or CSS", async () => {
    render("fonts");
    for (const [section, text, name] of [
      ["fonts", kit.Typography, "typography.txt"],
      ["guidelines", kit.Guidelines, "guidelines.txt"],
    ]) {
      await wrapper.setProps({ section });
      expect(wrapper.get(".identity-text").element.textContent).toBe(text);
      expect(wrapper.find("img, style, script, link, [style]").exists()).toBe(false);
      const url = wrapper.get("a[download='" + name + "']").attributes("href");
      expect(url).toBe("data:text/plain;charset=utf-8," + encodeURIComponent(text));
      await wrapper.get("button").trigger("click");
      expect(writeText).toHaveBeenLastCalledWith(text);
    }
  });

  it.each([
    { allowed: false }, { enabled: false }, { disabled: true }, { originals: false },
  ])("withholds exports but allows copying visible information for %j", async options => {
    render("colors", kit, options);
    for (const section of ["colors", "fonts", "guidelines"]) {
      await wrapper.setProps({ section });
      expect(wrapper.find("a").exists()).toBe(false);
      await wrapper.get("button").trigger("click");
    }
    expect(writeText).toHaveBeenCalledTimes(3);
  });

  it.each(["colors", "fonts", "guidelines"])("keeps empty %s free of sample values and actions", section => {
    render(section, { ...kit, PrimaryColor: "", SecondaryColor: "", Palette: [], Typography: "  ", Guidelines: null });
    expect(wrapper.get("[role=status]").text()).toContain("This brand kit has no");
    expect(wrapper.find("button, a, img, code").exists()).toBe(false);
  });

  it.each(["colors", "guidelines"])("selects the visible %s value when the clipboard is unavailable", async section => {
    render(section);
    writeText.mockRejectedValueOnce(new Error("Denied"));
    await wrapper.get("button").trigger("click");
    await flushPromises();
    expect(window.getSelection().toString()).toBe(section === "colors" ? "#10191C" : kit.Guidelines);
    expect(notify.info).toHaveBeenCalledOnce();
    expect(notify.success).not.toHaveBeenCalled();
  });
});

import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import saveAs from "file-saver";
import VariantPicker from "component/asset/variant-picker.vue";
import Lightbox from "component/lightbox.vue";
import "../../fixtures";

vi.mock("file-saver", () => ({ default: vi.fn() }));

const items = [1, 2, 3, 4].map((n) => ({ Hash: String(n).repeat(40), Width: 2000 + n, Height: 1500 }));
const previewUrl = (index) => `/api/v1/t/${items[index].Hash}/public/fit_1920`;

describe("Demo variation downloads", () => {
  let wrapper;
  let leave;
  const open = vi.fn();

  function render(demo = true, models = items) {
    wrapper = mount(VariantPicker, {
      attachTo: document.body,
      props: { title: "Tangerine", items: models },
      global: {
        mocks: {
          $staticDemo: demo,
          $lightbox: { open },
          $event: {
            subscribe(event, callback) {
              if (event === "lightbox.leave") {
                leave = callback;
              }
            },
            unsubscribe: vi.fn(),
          },
        },
      },
    });
  }

  beforeEach(() => {
    // jsdom does not implement modal dialog methods.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    delete HTMLDialogElement.prototype.showModal;
    delete HTMLDialogElement.prototype.close;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("selects by display order without fetching full previews until requested", async () => {
    render();
    const link = wrapper.get(".variant-download");
    expect(link.attributes("href")).toBe(previewUrl(0));
    expect(link.attributes("download")).toBe("BrandPrism-Tangerine-01.jpg");
    await wrapper.findAll('input[name="variant-preview"]')[2].setValue();
    expect(link.attributes("href")).toBe(previewUrl(2));
    expect(link.attributes("download")).toBe("BrandPrism-Tangerine-03.jpg");
    expect(link.text()).toContain("JPEG preview");
    expect(wrapper.get(".variant-size").text()).toContain("2003 × 1500 px");
    expect(open).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([[false, 3], [true, 0]])("returns to the final viewed variation in RTL=%s", async (rtl, index) => {
    render();
    await wrapper.findAll(".variant-option")[2].trigger("click");
    expect(open).toHaveBeenCalledExactlyOnceWith({ models: items, index: 2, context: "variations" });
    const state = {
      $staticDemo: true, $isRtl: rtl, context: "variations", index, models: items,
      $view: { leave: vi.fn() }, $emit: vi.fn(), resetFaceMarkers: vi.fn(),
      onReset: Lightbox.methods.resetModels,
      $event: { publish: (event, data) => event === "lightbox.leave" && leave(event, data) },
    };
    Lightbox.methods.hideDialog.call(state);
    Lightbox.methods.afterLeave.call(state);
    await flushPromises();
    expect(wrapper.get(".variant-download").attributes("href")).toBe(previewUrl(3));
    expect(document.activeElement).toBe(wrapper.findAll(".variant-option")[3].element);
  });

  it("preserves the bytes and filenames of all four previews in one ZIP", async () => {
    render();
    const bytes = Buffer.from([0xff, 0xd8, 0x00, 0xff, 0xd9]);
    fetch.mockImplementation(async () => new Response(bytes, { headers: { "Content-Type": "image/jpeg" } }));
    await wrapper.get(".variant-zip").trigger("click");
    await flushPromises();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(items.map((_, index) => previewUrl(index)));
    expect(saveAs).toHaveBeenCalledExactlyOnceWith(expect.any(Blob), "BrandPrism-Tangerine.zip");
    const zip = Buffer.from(await saveAs.mock.calls[0][0].arrayBuffer());
    let offset = 0;
    for (let number = 1; number <= 4; number++) {
      const start = offset + 30;
      const data = start + zip.readUInt16LE(offset + 26);
      expect(zip.subarray(start, data).toString()).toBe(`BrandPrism-Tangerine-0${number}.jpg`);
      offset = data + zip.readUInt32LE(offset + 18);
      expect(zip.subarray(data, offset)).toEqual(bytes);
    }
  });

  it("keeps the JPEG link usable after a failed ZIP and never saves a partial archive", async () => {
    render();
    fetch.mockResolvedValue(new Response("Missing preview", { status: 404 }));
    await wrapper.get(".variant-zip").trigger("click");
    await flushPromises();
    expect(saveAs).not.toHaveBeenCalled();
    expect(wrapper.get('[role="alert"]').text()).toContain("try again");
    expect(wrapper.get(".variant-zip").element.disabled).toBe(false);
    expect(wrapper.get(".variant-download").attributes("href")).toBe(previewUrl(0));
  });

  it("cancels pending downloads when dismissed", async () => {
    render();
    const pending = Promise.withResolvers();
    fetch.mockReturnValue(pending.promise);
    await wrapper.get(".variant-zip").trigger("click");
    expect(wrapper.get(".variant-zip").element.disabled).toBe(true);
    wrapper.unmount();
    wrapper = null;
    expect(fetch.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true);
    pending.reject(new Error("Aborted"));
    await flushPromises();
    expect(saveAs).not.toHaveBeenCalled();
  });

  it("preserves the ordinary lightbox leave event for native stacks", () => {
    const publish = vi.fn();
    const state = {
      $staticDemo: false, context: "variations", index: 2, models: items,
      $view: { leave: vi.fn() }, $emit: vi.fn(), resetFaceMarkers: vi.fn(),
      onReset: Lightbox.methods.resetModels, $event: { publish },
    };
    Lightbox.methods.hideDialog.call(state);
    Lightbox.methods.afterLeave.call(state);
    expect(publish).toHaveBeenLastCalledWith("lightbox.leave");
  });

  it.each([[false, items], [true, [{ Hash: "../invalid" }]]])("hides downloads outside valid demo batches (demo=%s)", (demo, models) => {
    render(demo, models);
    expect(wrapper.find(".variant-details").exists()).toBe(false);
    expect(wrapper.findAll(".variant-option")).toHaveLength(models.length);
    expect(fetch).not.toHaveBeenCalled();
  });
});

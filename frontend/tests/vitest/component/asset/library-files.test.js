import { afterEach, describe, expect, it, vi } from "vitest";
import { mount, RouterLinkStub } from "@vue/test-utils";
import saveAs from "file-saver";
import { kitFiles } from "common/brand-kit";
import { libraryFiles, matchLibraryFiles } from "common/library-files";
import LibraryFiles from "component/asset/library-files.vue";
import "../../fixtures";

vi.mock("file-saver", () => ({ default: vi.fn() }));

describe("Library files", () => {
  const files = libraryFiles(true);
  let wrapper;

  function render(compact = false) {
    wrapper = mount(LibraryFiles, {
      props: { items: files, compact },
      global: { stubs: { RouterLink: RouterLinkStub } },
    });
  }

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.clearAllMocks();
  });

  it("indexes published starter files and limits the web imagery and motion logo to the demo", () => {
    const starter = libraryFiles();
    const published = { ...kitFiles("kits"), ...kitFiles("press") };
    expect(new Set(files.map((file) => file.id)).size).toBe(15);
    expect(starter).toHaveLength(12);
    for (const item of starter) {
      if (item.contents) {
        expect(item.contents).toEqual(Object.keys(kitFiles(item.section)));
      } else {
        expect(item.svg || item.text).toBe(published[item.filename]);
      }
    }
    expect(matchLibraryFiles(starter, "jpg")).toEqual([]);
    expect(matchLibraryFiles(starter, "mp4")).toEqual([]);
    expect(matchLibraryFiles(files, "video mp4").map((file) => file.video)).toEqual(["/media/rails-motion.mp4"]);
    expect(matchLibraryFiles(files, "jpg").map((file) => file.preview)).toEqual(["/media/library.jpg", "/media/spectrum-og.jpg"]);
  });

  it.each([
    ["   ", 15], ["BrandPrism", 15], ["logos", 4], [" SVG ", 7], ["press", 5], ["guidelines", 1],
    ["template", 3], ["presentation svg", 1], ["brandprism-rails.svg", 1], ["ochrom", 1], ["zip", 2], ["landscapes", 0],
  ])("matches %s across filenames and titles, sections and keywords", (query, count) => {
    expect(matchLibraryFiles(files, query)).toHaveLength(count);
  });

  it("shows the first four matches in compact mode, then all matches in full mode", async () => {
    render(true);
    expect(wrapper.findAll(".library-file")).toHaveLength(4);
    await wrapper.setProps({ items: matchLibraryFiles(files, "svg") });
    expect(wrapper.findAll(".library-file")).toHaveLength(4);
    await wrapper.setProps({ compact: false });
    expect(wrapper.findAll(".library-file")).toHaveLength(7);
  });

  it("opens artwork, selectable text and ZIP contents with the relevant brand links", async () => {
    render();
    const dialog = wrapper.get("dialog");
    dialog.element.showModal = vi.fn();
    await wrapper.get('[data-file="rails"] .file-open').trigger("click");
    expect(dialog.get("img").attributes("src")).toContain("data:image/svg+xml");
    expect(dialog.text()).toContain("1024 × 1024");
    expect(dialog.getComponent(RouterLinkStub).props("to")).toEqual({ name: "brand_logos" });
    await wrapper.get('[data-file="guidelines"] .file-open').trigger("click");
    expect(dialog.get("pre").text()).toBe(kitFiles("kits")["Guidelines.txt"]);
    await wrapper.get('[data-file="press"] .file-open').trigger("click");
    expect(dialog.findAll("li").map((li) => li.text())).toEqual(Object.keys(kitFiles("press")));
    expect(dialog.element.showModal).toHaveBeenCalledTimes(3);
    await dialog.get("footer button").trigger("click");
    expect(saveAs).toHaveBeenCalledWith(expect.objectContaining({ type: "application/zip" }), "BrandPrism-press.zip");
  });

  it("downloads the selected file from its row without opening a preview", async () => {
    render();
    for (const item of files) {
      await wrapper.get('[data-file="' + item.id + '"] .file-download').trigger("click");
      const [source, name] = saveAs.mock.lastCall;
      expect(name).toBe(item.filename);
      if (item.format === "JPG" || item.format === "MP4") {
        expect(source).toBe(item.preview || item.video);
      } else {
        expect(source).toBeInstanceOf(Blob);
        expect(source.size).toBeGreaterThan(0);
      }
    }
    expect(wrapper.find(".file-content").exists()).toBe(false);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import api from "common/api";
import ManagedLibrary from "component/asset/managed-library.vue";
import "../../fixtures";

const asset = {
  UID: "logo", VersionUID: "first", Type: "image", FileName: "logo.jpg",
  MimeType: "image/jpeg", FileSize: 500, ApprovalState: "in_review", CanDownload: true,
};
const png = { status: 200, data: new Blob(["preview"], { type: "image/png" }) };

describe("private managed thumbnails", () => {
  let wrapper, requests, observers, create, revoke;

  // show mounts the real rows and keeps thumbnail responses pending until the test releases them.
  async function show(items = [{ ...asset }], options = {}) {
    vi.spyOn(api, "get").mockImplementation((path, config) => {
      if (path === "assets" || path === "brands") {
        return Promise.resolve({ data: path === "assets" ? items : [] });
      }
      const task = Promise.withResolvers();
      requests.push({ ...task, path, config });
      return task.promise;
    });
    wrapper = mount(ManagedLibrary, {
      global: {
        mocks: {
          $staticDemo: !!options.staticDemo,
          $config: { values: options, allow: () => true, getSettings: () => ({ features: {} }) },
        },
      },
    });
    await flushPromises();
  }

  // visible simulates one observer delivery for the given row positions.
  function visible(indexes, isIntersecting = true) {
    const elements = wrapper.findAll(".file-icon");
    observers[0].callback(indexes.map(index => ({ target: elements[index].element, isIntersecting })));
  }

  beforeEach(() => {
    requests = [];
    observers = [];
    create = vi.fn().mockReturnValue("blob:private");
    revoke = vi.fn();
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    });
  });

  afterEach(async () => {
    wrapper?.unmount();
    vi.useRealTimers();
    wrapper = null;
    for (const request of requests) {
      request.resolve(png);
    }
    await flushPromises();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses one observer, pins the version and fetches only a private PNG when visible", async () => {
    await show(["jpeg", "png", "gif", "webp"].map(type => ({ ...asset, UID: type, MimeType: "image/" + type })));
    expect(observers).toHaveLength(1);
    expect(observers[0].observe).toHaveBeenCalledTimes(4);
    expect(requests).toHaveLength(0);
    expect(wrapper.findAll(".file-icon i")).toHaveLength(4);
    visible([3]);
    expect(requests).toHaveLength(1);
    expect(requests[0].path).toBe("assets/webp/thumbnail");
    expect(requests[0].config).toMatchObject({
      params: { version: "first" }, responseType: "blob", headers: { "Cache-Control": "no-store" },
    });
    requests[0].resolve(png);
    await flushPromises();
    expect(create).toHaveBeenCalledWith(png.data);
    expect(wrapper.get(".file-icon img").attributes("src")).toBe("blob:private");
    expect(wrapper.get(".file-icon img").attributes("alt")).toBe("");
    visible([3], false);
    await flushPromises();
    expect(revoke).toHaveBeenCalledWith("blob:private");
    expect(wrapper.find(".file-icon img").exists()).toBe(false);
  });

  it("limits rapid scrolling to three outstanding requests and cancels queued and in-flight work", async () => {
    await show(Array.from({ length: 7 }, (_, i) => ({ ...asset, UID: "file" + i })));
    visible([0, 1, 2, 3, 4, 5, 6]);
    expect(requests).toHaveLength(3);
    visible([0, 3], false);
    expect(requests[0].config.signal.aborted).toBe(true);
    expect(requests).toHaveLength(3);
    requests[0].resolve(png);
    await flushPromises();
    expect(create).not.toHaveBeenCalled();
    expect(requests).toHaveLength(4);
    expect(requests[3].path).toBe("assets/file4/thumbnail");
    requests[1].resolve(png);
    await flushPromises();
    expect(requests).toHaveLength(5);
    wrapper.unmount();
    wrapper = null;
    expect(observers[0].disconnect).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledOnce();
    for (const request of requests.slice(2)) {
      expect(request.config.signal.aborted).toBe(true);
      request.resolve(png);
    }
    await flushPromises();
    expect(requests).toHaveLength(5);
    expect(create).toHaveBeenCalledOnce();
  });

  it("discards late responses and drops displayed previews when the version or permissions change", async () => {
    await show();
    visible([0]);
    wrapper.vm.files[0].VersionUID = "second";
    await flushPromises();
    expect(requests[0].config.signal.aborted).toBe(true);
    expect(requests[1].config.params.version).toBe("second");
    requests[1].resolve(png);
    requests[0].resolve(png);
    await flushPromises();
    expect(create).toHaveBeenCalledOnce();
    wrapper.vm.files[0].VersionUID = "third";
    await flushPromises();
    expect(revoke).toHaveBeenCalledOnce();
    expect(wrapper.find(".file-icon img").exists()).toBe(false);
    requests[2].resolve(png);
    await flushPromises();
    wrapper.vm.files[0].CanDownload = false;
    await flushPromises();
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(wrapper.find(".file-icon img").exists()).toBe(false);
    expect(observers[0].unobserve).toHaveBeenCalledOnce();
  });

  it("revokes a visible image at UTC expiry without waiting for another scroll", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2030-02-01T23:59:59Z"));
    await show([{ ...asset, ExpiresAt: "2030-02-01" }]);
    visible([0]);
    requests[0].resolve(png);
    await flushPromises();
    expect(wrapper.find(".file-icon img").exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(wrapper.find(".file-icon img").exists()).toBe(false);
    expect(revoke).toHaveBeenCalledOnce();
    visible([0], false);
    visible([0]);
    expect(requests).toHaveLength(1);
  });

  it("never queues unavailable, unversioned, oversized or non-raster files", async () => {
    const changes = [
      { CanDownload: false }, { ExpiresAt: "2000-01-01" }, { StartsAt: "2099-01-01" }, { VersionUID: "" }, { FileSize: 0 },
      { FileSize: 32 * 1024 * 1024 + 1 }, { MimeType: "image/svg+xml" }, { MimeType: "application/pdf" }, { MimeType: "video/mp4" },
    ];
    await show(changes.map((change, index) => ({ ...asset, UID: "file" + index, ...change })));
    expect(wrapper.findAll(".file-icon i")).toHaveLength(changes.length);
    expect(observers).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it.each([{ demo: true }, { staticDemo: true }, { public: true }])("does not observe demo or public rows (%o)", async options => {
    await show([{ ...asset }], options);
    expect(observers).toHaveLength(0);
    expect(requests).toHaveLength(0);
  });

  it("uses icons without IntersectionObserver", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    await show([{ ...asset }]);
    expect(wrapper.get(".file-icon i").classes()).toContain("mdi-image-outline");
    expect(requests).toHaveLength(0);
  });

  it("falls back on unavailable, invalid, failed and undecodable thumbnails", async () => {
    await show(Array.from({ length: 5 }, (_, i) => ({ ...asset, UID: "file" + i })));
    visible([0, 1, 2, 3, 4]);
    requests[0].resolve({ status: 204 });
    requests[1].resolve({ status: 200, data: new Blob(["wrong"], { type: "image/svg+xml" }) });
    requests[2].reject(new Error("unavailable"));
    await flushPromises();
    requests[3].resolve({ status: 200, data: new Blob([], { type: "image/png" }) });
    requests[4].resolve(png);
    await flushPromises();
    expect(create).toHaveBeenCalledOnce();
    await wrapper.get(".file-icon img").trigger("error");
    expect(revoke).toHaveBeenCalledOnce();
    expect(wrapper.findAll(".file-icon i")).toHaveLength(5);
    expect(wrapper.find("[role=alert]").exists()).toBe(false);
  });
});

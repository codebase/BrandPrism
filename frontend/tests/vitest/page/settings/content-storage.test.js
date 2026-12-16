import { afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import Content from "page/settings/content.vue";
import api from "common/api";

const usage = { Bytes: 900, CurrentBytes: 600, RetainedBytes: 300 };

describe("Managed file storage", () => {
  let wrapper;

  // render mounts the content settings with a real settings model and a single mocked usage response.
  async function render({ storage, hosted = false, disabled = false, scoped = false, demo = false } = {}) {
    const get = vi.spyOn(api, "get");
    if (storage) {
      get.mockResolvedValue({ data: storage });
    } else {
      get.mockRejectedValue(new Error("private bucket detail"));
    }
    const settings = { features: {}, stack: {}, search: {}, index: {}, download: {} };
    wrapper = mount(Content, {
      global: {
        stubs: { PAboutFooter: true, RouterLink: RouterLinkStub },
        mocks: {
          $staticDemo: demo,
          $session: {
            getUser: () => ({ Role: "admin" }),
            isSuperAdmin: () => true,
            isAdmin: () => true,
            hasScope: () => scoped,
            isAuthenticated: () => true,
            getProvider: () => "local",
          },
          $config: {
            get: () => false,
            getSettings: () => settings,
            isDemo: () => false,
            isPublic: () => false,
            isPortal: () => false,
            loading: () => false,
            load: async () => {},
            feature: () => true,
            allow: () => true,
            values: { settings, workspace: { hosted }, disable: { backups: disabled, settings: false } },
          },
          $notify: { blockUI: vi.fn(), unblockUI: vi.fn() },
        },
      },
    });
    await flushPromises();
    return get;
  }

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.restoreAllMocks();
  });

  it.each([
    ["s3", 250, 650, "New uploads go to S3."],
    ["local", 0, 900, "New uploads go to local storage."],
  ])("shows the current %s destination and any previous storage with a single request", async (backend, local, s3, label) => {
    const get = await render({ storage: { ...usage, Backend: backend, LocalBytes: local, S3Bytes: s3 } });
    expect(get).toHaveBeenCalledExactlyOnceWith("assets/storage");
    expect(wrapper.get(".asset-destination").text()).toBe(label);
    expect(wrapper.get(".asset-locations").text()).toBe(local + " B local · " + s3 + " B in S3");
    expect(wrapper.get(".asset-storage").text()).toContain("600 B current · 300 B previous and archived");
    expect(wrapper.get(".storage-reminder").text()).toContain("Back Up Daily");
    expect(wrapper.findComponent(RouterLinkStub).props("to")).toBe("/settings/backup");
  });

  it("does not suggest another storage location when only the active one is used", async () => {
    await render({ storage: { ...usage, Backend: "local", LocalBytes: 900, S3Bytes: 0 } });
    expect(wrapper.get(".asset-destination").text()).toContain("local storage");
    expect(wrapper.find(".asset-locations").exists()).toBe(false);
  });

  it("honors disabled backup downloads and keeps an older server's usage readable", async () => {
    await render({ storage: usage, disabled: true });
    expect(wrapper.get(".asset-storage").text()).toContain("900 B");
    expect(wrapper.find(".asset-destination").exists()).toBe(false);
    expect(wrapper.findComponent(RouterLinkStub).exists()).toBe(false);
    expect(wrapper.find(".storage-reminder").exists()).toBe(true);
  });

  it("avoids claiming a destination or exposing errors when usage is unavailable", async () => {
    await render();
    expect(wrapper.get(".asset-storage").text()).toContain("Storage usage is unavailable.");
    expect(wrapper.find(".asset-destination").exists()).toBe(false);
    expect(wrapper.text()).not.toContain("private bucket detail");
  });

  it("keeps hosted administrator usage unchanged", async () => {
    await render({ storage: { ...usage, Backend: "s3", LocalBytes: 0, S3Bytes: 900 }, hosted: true });
    expect(wrapper.get(".asset-storage").text()).toContain("900 B");
    expect(wrapper.find(".asset-destination, .storage-reminder").exists()).toBe(false);
  });

  it.each([{ scoped: true }, { demo: true }])("skips storage reporting for %j", async (options) => {
    const get = await render(options);
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.find(".asset-storage, .storage-reminder").exists()).toBe(false);
  });
});

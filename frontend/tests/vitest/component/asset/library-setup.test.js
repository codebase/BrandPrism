import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import { getAppStorage } from "common/storage";
import LibrarySetup from "component/asset/library-setup.vue";
import SavedBrandKits from "component/asset/saved-brand-kits.vue";
import Photos from "page/photos.vue";
import "../../fixtures";

describe("first library setup", () => {
  let wrapper, get, responses, page;
  const key = "library.setup.owner";

  beforeEach(() => {
    responses = { brands: [], assets: [], agents: [] };
    get = vi.spyOn(api, "get").mockImplementation(async (path) => ({ data: responses[path] }));
    page = {
      $config: {
        values: { count: { all: 0, files: 0 }, disable: { settings: false } },
        allow: () => true, feature: () => true, insufficientStorage: () => false,
        isPublic: () => false, isDemo: () => false, isPortal: () => false,
      },
      $session: {
        user: { UID: "owner" }, isAdmin: () => true, isAuthenticated: () => true, isSuperAdmin: () => true,
        hasScope: () => false, getProvider: () => "local",
      },
      $staticDemo: false, $route: { query: {} }, isLibrary: true, complete: true, results: [],
    };
  });

  afterEach(() => {
    wrapper?.unmount();
    wrapper = null;
    vi.restoreAllMocks();
    getAppStorage().removeItem(key);
  });

  // offer mirrors the empty-state branch on the actual library page.
  function offer() {
    return Photos.computed.offerSetup.call(page);
  }

  // show mounts only when the page permits setup.
  async function show() {
    const { $config, $session, $staticDemo, $route } = page;
    expect(offer()).toBe(true);
    wrapper = mount(LibrarySetup, {
      props: { hasMedia: !!page.results.length },
      global: { stubs: { RouterLink: RouterLinkStub }, mocks: { $config, $session, $staticDemo, $route } },
    });
    await flushPromises();
  }

  it("links a fresh owner to the editor, managed uploads, agents and server import", async () => {
    await show();
    expect(wrapper.text()).toContain("Welcome to BrandPrism");
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to"))).toEqual([
      { name: "brand_kits", query: { setup: "first" } }, { name: "browse", query: { panel: "managed" } },
      { name: "settings_agents" }, { name: "library_import" },
    ]);
    expect(get.mock.calls.map(([path, options]) => [path, options.params.count])).toEqual([["brands", 1], ["assets", 1]]);
    expect(getAppStorage().getItem(key)).toBeNull();
    await wrapper.get("li a").trigger("click");
    expect(getAppStorage().getItem(key)).toBe("started");
    wrapper.unmount();
    wrapper = mount(SavedBrandKits, {
      global: { stubs: { RouterLink: RouterLinkStub }, mocks: { $config: page.$config, $route: { query: { setup: "first" } } } },
    });
    await flushPromises();
    expect(wrapper.get("[name=Name]").element.value).toBe("");
    expect(wrapper.get("button[type=submit]").element.disabled).toBe(true);
    const post = vi.spyOn(api, "post").mockResolvedValue({ data: { UID: "brand", Name: "North", Campaigns: [] } });
    await wrapper.get("[name=Name]").setValue("North");
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("brands", { Name: "North" }, expect.anything());
    expect(wrapper.get(".feedback").getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse" });
  });

  it.each([
    ["demo", p => p.$staticDemo = true], ["server demo", p => p.$config.isDemo = () => true],
    ["read-only", p => p.$config.values.readonly = true], ["public", p => p.$config.values.public = true],
    ["scoped", p => p.$session.hasScope = () => true], ["member", p => p.$session.isAdmin = () => false],
    ["restricted", p => p.$session.user.BasePath = "folder"], ["logged out", p => p.$session.isAuthenticated = () => false],
    ["populated", p => p.$config.values.count.files = 1], ["archived", p => p.$config.values.count.archived = 1],
    ["existing results", p => p.results.push({})], ["filtered", p => p.$route.query.q = "test"],
    ["managed", p => p.managedOpen = true], ["loading", p => p.loading = true], ["failed search", p => p.complete = false],
    ["other page", p => p.isLibrary = false], ["no brand creation", p => p.$config.allow = (_, action) => action !== "create"],
    ["storage full", p => p.$config.insufficientStorage = () => true],
  ])("skips %s before requesting setup data", (_, change) => {
    change(page);
    expect(offer()).toBe(false);
    expect(get).not.toHaveBeenCalled();
  });

  it.each(["brands", "assets"])("leaves existing %s undisturbed", async (path) => {
    responses[path] = [{ UID: "record" }];
    await show();
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(wrapper.find(".library-setup").exists()).toBe(false);
    expect(offer()).toBe(false);
  });

  it("dismisses per user and hides unavailable destinations", async () => {
    page.$session.isSuperAdmin = () => false;
    page.$config.feature = name => name !== "import";
    await show();
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to").name)).toEqual(["brand_kits", "browse"]);
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(offer()).toBe(false);
    page.$session.user.UID = "other";
    expect(offer()).toBe(true);
  });

  it("shows actual progress and never counts a registered client as connected", async () => {
    getAppStorage().setItem(key, "started");
    responses.brands = [{ UID: "brand" }];
    responses.agents = [{ connected: false }, { connected: true, disabled: true }];
    await show();
    expect(wrapper.get(".done strong").text()).toBe("Brand kit saved");
    expect(wrapper.findAll(".done")).toHaveLength(1);
    expect(wrapper.text()).toContain("Connect an AI agent");
  });

  it("keeps agent registration hidden if MCP is disabled", async () => {
    page.$config.values.disable.mcp = true;
    await show();
    expect(wrapper.text()).not.toContain("Connect an AI agent");
  });

  it("shows only the next step after media import and retires setup on completion", async () => {
    getAppStorage().setItem(key, "started");
    responses.brands = [{ UID: "brand" }];
    page.results = [{}];
    await show();
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to"))).toEqual([{ name: "settings_agents" }]);
    wrapper.unmount();
    responses.agents = [{ connected: true }];
    await show();
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(offer()).toBe(false);
  });

  it("falls back to the standard library on error without saving a dismissal", async () => {
    get.mockRejectedValueOnce(new Error("unavailable"));
    await show();
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(getAppStorage().getItem(key)).toBeNull();
  });
});

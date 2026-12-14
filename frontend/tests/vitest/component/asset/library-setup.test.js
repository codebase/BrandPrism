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
  const mark = { UID: "logo", VersionUID: "version", BrandID: "brand", Type: "vector", ApprovalState: "approved", License: "Internal use" };
  const guide = { setup: "guide", brand: "brand" };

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
      $staticDemo: false, $route: { query: {} }, $router: { replace: vi.fn() }, isLibrary: true, complete: true, results: [],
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
      global: { stubs: { RouterLink: RouterLinkStub }, mocks: { $config, $session, $staticDemo, $route, $router: page.$router } },
    });
    await flushPromises();
  }

  it("guides a fresh owner to save the kit before assigning a logo or connecting an agent", async () => {
    await show();
    expect(wrapper.text()).toContain("Welcome to BrandPrism");
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to"))).toEqual([
      { name: "brand_kits", query: { setup: "first" } }, { name: "library_import" }, { name: "settings_account" },
    ]);
    expect(wrapper.findAll(".pending")).toHaveLength(2);
    expect(wrapper.find(".step-logo a, .step-agents a").exists()).toBe(false);
    expect(get.mock.calls.map(([path, options]) => [path, options.params.count])).toEqual([["brands", 1], ["assets", 1]]);
    expect(getAppStorage().getItem(key)).toBeNull();
    await wrapper.get("li a").trigger("click");
    expect(getAppStorage().getItem(key)).toBe("started");
    wrapper.unmount();
    wrapper = mount(SavedBrandKits, {
      global: { stubs: { RouterLink: RouterLinkStub }, mocks: { $config: page.$config, $session: page.$session, $route: { query: { setup: "first" } } } },
    });
    await flushPromises();
    expect(wrapper.get("[name=Name]").element.value).toBe("");
    expect(wrapper.get("button[type=submit]").element.disabled).toBe(true);
    const post = vi.spyOn(api, "post").mockResolvedValue({ data: { UID: "brand", Name: "North", Campaigns: [] } });
    await wrapper.get("[name=Name]").setValue("North");
    await wrapper.get(".editor").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("brands", { Name: "North" }, expect.anything());
    expect(wrapper.getComponent(".setup-logo").props("to")).toEqual({ name: "browse", query: { ...guide, panel: "managed" } });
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
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to").name)).toEqual(["brand_kits", "settings_account"]);
    expect(wrapper.find(".step-agents").exists()).toBe(false);
    await wrapper.get("button").trigger("click");
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(offer()).toBe(false);
    page.$session.user.UID = "other";
    expect(offer()).toBe(true);
  });

  it("shows actual progress and never counts a registered client as connected", async () => {
    getAppStorage().setItem(key, "started");
    responses.brands = [{ UID: "brand" }];
    responses.agents = [{ brandUID: "brand", connected: false }, { brandUID: "brand", connected: true, disabled: true },
      { brandUID: "other", connected: true }];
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
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to"))).toEqual([{ name: "browse", query: { ...guide, panel: "managed" } }]);
    wrapper.unmount();
    responses.brands[0].LogoAssetID = "logo";
    responses["assets/logo"] = mark;
    await show();
    expect(wrapper.findAllComponents(RouterLinkStub).map(link => link.props("to"))).toEqual([{ name: "settings_agents", query: guide }]);
    wrapper.unmount();
    responses.agents = [{ connected: true, brandUID: "brand" }];
    await show();
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(offer()).toBe(false);
  });

  it("reopens after dismissal and requires a deliberate choice for multiple brands", async () => {
    getAppStorage().setItem(key, "closed");
    page.results.push({});
    responses.brands = [{ UID: "other", Name: "Other" }, { UID: "brand", Name: "North" }];
    page.$route.query = { setup: "guide" };
    await show();
    expect(wrapper.find("ol").exists()).toBe(false);
    expect(get.mock.calls.map(([path]) => path)).toEqual(["brands", "assets"]);
    await wrapper.get(".choose select").setValue("brand");
    expect(page.$router.replace).toHaveBeenCalledWith({ name: "browse", query: guide });
    wrapper.unmount();
    page.$route.query = guide;
    responses.assets = [mark];
    await show();
    expect(wrapper.get(".choose select").element.value).toBe("brand");
    expect(wrapper.get(".step-logo").getComponent(RouterLinkStub).props("to")).toEqual({ name: "brand_kits", query: { ...guide, choose: "logo" } });
    expect(wrapper.get(".step-agents").getComponent(RouterLinkStub).props("to")).toEqual({ name: "settings_agents", query: guide });
    expect(get).toHaveBeenCalledWith("assets", expect.objectContaining({ params: { count: 1, brand_id: "brand", kit_logo: true } }));
  });

  it.each([["stale"], [["brand", "other"]]])("does not fall back to the only kit when a link is ambiguous (%j)", async brand => {
    page.$route.query = { ...guide, brand };
    responses.brands = [{ UID: "brand", Name: "North" }];
    await show();
    expect(wrapper.get(".choose select").element.value).toBe("");
    expect(wrapper.find("ol").exists()).toBe(false);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it("retains a selection after closing managed files and clears it on dismissal", () => {
    page.$route.query = { ...guide, panel: "managed", asset: "logo", submission: "asset", revision: "version", view: "list" };
    Photos.methods.closeManaged.call(page);
    expect(page.$router.replace).toHaveBeenCalledWith({ query: { ...guide, view: "list" } });
    page.$route.query = { ...guide, view: "list" };
    Photos.methods.hideSetup.call(page);
    expect(page.$router.replace).toHaveBeenLastCalledWith({ query: { view: "list" } });
    expect(offer()).toBe(false);
  });

  it("links the saved logo directly to missing usage terms and omits local password controls for OIDC", async () => {
    page.$route.query = guide;
    page.$session.getProvider = () => "oidc";
    responses.brands = [{ UID: "brand", LogoAssetID: "logo" }];
    responses["assets/logo"] = { ...mark, License: "  " };
    await show();
    expect(wrapper.get(".step-logo").getComponent(RouterLinkStub).props("to")).toEqual({
      name: "browse", query: { ...guide, panel: "managed", asset: "logo" },
    });
    expect(wrapper.text()).not.toContain("Password");
  });

  it.each([{ BrandID: "other" }, { VersionUID: "" }, { ExpiresAt: "2001-01-01" }, { StartsAt: "2099-01-01" }, { ApprovalState: "draft" }])(
    "never counts an ineligible official logo (%j)", async fields => {
      page.$route.query = guide;
      responses.brands = [{ UID: "brand", LogoAssetID: "logo" }];
      responses["assets/logo"] = { ...mark, ...fields };
      await show();
      expect(wrapper.get(".step-logo").text()).toContain("Check your logo");
      expect(wrapper.get(".step-logo").getComponent(RouterLinkStub).props("to")).toEqual({ name: "brand_kits", query: guide });
      expect(wrapper.find(".finish").exists()).toBe(false);
    }
  );

  it("keeps verified progress on partial failure and checks every page of the chosen brand on retry", async () => {
    page.$route.query = guide;
    responses.brands = [{ UID: "brand", LogoAssetID: "logo" }];
    responses["assets/logo"] = { ...mark, ApprovalState: "published" };
    responses.agents = null;
    await show();
    expect(wrapper.get(".step-logo .done").text()).toContain("Official logo ready");
    expect(wrapper.get(".step-agents").text()).toContain("Check agent access");
    expect(wrapper.find(".finish").exists()).toBe(false);
    get.mockImplementation(async (path, { params }) => ({
      data: path !== "agents" ? responses[path] : params.offset ? [{ brandUID: "brand", connected: true }] :
        Array(100).fill({ brandUID: "brand", connected: false }),
    }));
    await wrapper.get(".retry").trigger("click");
    await flushPromises();
    expect(get).toHaveBeenCalledWith("agents", expect.objectContaining({ params: { count: 100, offset: 100, brand_uid: "brand" } }));
    expect(wrapper.findAll(".done")).toHaveLength(3);
    await wrapper.get(".finish").trigger("click");
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(getAppStorage().getItem(key)).toBe("closed");
  });

  it("keeps the explicit guide open for a retry without enabling forbidden actions", async () => {
    page.$route.query = guide;
    page.$config.values.disable.mcp = true;
    responses.brands = [{ UID: "brand", LogoAssetID: "logo" }];
    responses["assets/logo"] = mark;
    get.mockRejectedValueOnce(new Error("unavailable"));
    await show();
    expect(wrapper.get("[role=alert]").text()).toContain("Could not load");
    await wrapper.get(".retry").trigger("click");
    await flushPromises();
    expect(wrapper.find(".finish").exists()).toBe(true);
    expect(get.mock.calls.map(([path]) => path)).not.toContain("agents");
    page.$session.hasScope = () => true;
    expect(offer()).toBe(false);
    page.$session.hasScope = () => false;
    page.$config.values.readonly = true;
    expect(offer()).toBe(false);
  });

  it("falls back to the standard library on error without saving a dismissal", async () => {
    get.mockRejectedValueOnce(new Error("unavailable"));
    await show();
    expect(wrapper.emitted("hide")).toHaveLength(1);
    expect(getAppStorage().getItem(key)).toBeNull();
  });
});

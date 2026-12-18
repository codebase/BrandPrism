import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { shallowMount, config as VTUConfig } from "@vue/test-utils";
import PNavigation from "component/navigation.vue";
import { buildNamespace } from "common/storage";
import clientConfig from "../config";
import { setViewportWidth } from "../helpers/viewport";

const navigationModeKey = `${buildNamespace(clientConfig.storageNamespace)}navigation.mode`;

// setDisplayWidth resizes the window for one test, since the Vuetify display breakpoints are read-only.
function setDisplayWidth(wrapper, width) {
  setViewportWidth(wrapper.vm.$vuetify.display, width);
}

function mountNavigation({
  routeName = "photos",
  routeQuery = {},
  routeMeta = { hideNav: false },
  isPublic = false,
  staticDemo = false,
  renderMenu = false,
  isRestricted = false,
  sessionAuth = true,
  featureOverrides = {},
  configValues = {},
  allowMock,
  routerPush,
  vuetifyDisplay = { smAndDown: false },
  eventPublish,
  utilOverrides = {},
  sessionOverrides = {},
} = {}) {
  const baseConfig = VTUConfig.global.mocks.$config || {};
  const baseEvent = VTUConfig.global.mocks.$event || {};
  const baseUtil = VTUConfig.global.mocks.$util || {};
  const baseNotify = VTUConfig.global.mocks.$notify || {};

  const featureFlags = {
    files: true,
    settings: true,
    upload: true,
    account: true,
    logs: true,
    library: true,
    places: true,
    ...featureOverrides,
  };

  const values = {
    siteUrl: "http://localhost:2342/",
    usage: { filesTotal: 1024, filesUsed: 512 },
    legalUrl: configValues.legalUrl ?? null,
    legalInfo: configValues.legalInfo ?? "",
    disable: { settings: false },
    count: {},
    ...configValues,
  };

  const configMock = {
    ...baseConfig,
    isPublic: () => isPublic,
    isDemo: () => false,
    isPortal: () => false,
    getName: baseConfig.getName || vi.fn(() => "PhotoPrism"),
    getAbout: baseConfig.getAbout || vi.fn(() => "About"),
    getIcon: baseConfig.getIcon || vi.fn(() => "/icon.png"),
    getTier: baseConfig.getTier || vi.fn(() => 1),
    isPro: baseConfig.isPro || vi.fn(() => false),
    isSponsor: baseConfig.isSponsor || vi.fn(() => false),
    get: vi.fn((key) => {
      if (key === "demo") {
        return false;
      }
      if (key === "public") {
        return isPublic;
      }
      if (key === "readonly") {
        return false;
      }
      return false;
    }),
    feature: vi.fn((name) => {
      if (name in featureFlags) {
        return !!featureFlags[name];
      }
      return true;
    }),
    allow: allowMock || baseConfig.allow || vi.fn(() => true),
    deny: vi.fn((resource, action) => (resource === "photos" && action === "access_library" ? isRestricted : false)),
    values,
    disconnected: false,
    page: { title: "Photos" },
    test: false,
  };

  const session = {
    auth: sessionAuth,
    getProvider: () => "local",
    isAuthenticated: () => sessionAuth,
    isAdmin: vi.fn(() => true),
    isSuperAdmin: vi.fn(() => true),
    hasScope: vi.fn(() => false),
    getUser: vi.fn(() => ({
      getDisplayName: vi.fn(() => "Test User"),
      getAccountInfo: vi.fn(() => "test@example.com"),
      getAvatarURL: vi.fn(() => "/avatar.jpg"),
    })),
    logout: vi.fn(),
    ...sessionOverrides,
  };

  const publish = eventPublish || baseEvent.publish || vi.fn();

  const eventBus = {
    ...baseEvent,
    publish,
    subscribe: baseEvent.subscribe || vi.fn(() => "sub-id"),
    unsubscribe: baseEvent.unsubscribe || vi.fn(),
  };

  const notify = {
    ...baseNotify,
    info: baseNotify.info || vi.fn(),
    blockUI: baseNotify.blockUI || vi.fn(),
  };

  const util = {
    ...baseUtil,
    openExternalUrl: vi.fn(),
    gigaBytes: vi.fn((bytes) => bytes),
    ...utilOverrides,
  };

  const push = routerPush || vi.fn();

  const wrapper = shallowMount(PNavigation, {
    global: {
      renderStubDefaultSlot: renderMenu,
      mocks: {
        $staticDemo: staticDemo,
        $config: configMock,
        $session: session,
        $router: { push, resolve: () => ({ href: "/library/browse" }) },
        $route: { name: routeName, meta: routeMeta, query: routeQuery },
        $vuetify: { display: { smAndDown: !!vuetifyDisplay.smAndDown } },
        $event: eventBus,
        $util: util,
        $notify: notify,
        $isRtl: false,
      },
      stubs: {
        "router-link": { template: "<a><slot /></a>" },
        "v-navigation-drawer": true,
        "v-list-item": {
          props: ["to", "active"],
          template: '<div :data-route="to?.name || to" :data-active="active"><slot /></div>',
        },
      },
    },
  });

  return {
    wrapper,
    configMock,
    session,
    eventBus,
    notify,
    util,
    push,
  };
}

describe("component/navigation", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("administration", () => {
    it("keeps the labeled administration link in both sidebar sizes", async () => {
      const { wrapper } = mountNavigation({ routeName: "admin", renderMenu: true, allowMock: () => true });
      expect(wrapper.get(".nav-administration").attributes("data-route")).toBe("/admin");
      expect(wrapper.get(".nav-administration").attributes("data-active")).toBe("true");
      await wrapper.setData({ isMini: true });
      expect(wrapper.get(".nav-administration").attributes("aria-label")).toBe("Administration");
      wrapper.unmount();
    });

    it.each([
      { isPublic: true }, { staticDemo: true }, { sessionOverrides: { hasScope: () => true } },
      { sessionOverrides: { isSuperAdmin: () => false } }, { featureOverrides: { settings: false } },
    ])("hides the administrator link for restricted sessions", (options) => {
      const { wrapper } = mountNavigation({ renderMenu: true, allowMock: () => true, ...options });
      expect(wrapper.find(".nav-administration").exists()).toBe(false);
      wrapper.unmount();
    });
  });

  describe("brand navigation", () => {
    const uid = "b123456789012345";
    it.each([
      ["brand_kits", { brand: uid, setup: "guide", choose: "logo" }, false, { name: "brand_colors", query: { brand: uid } }],
      ["brand_logos", { brand: uid }, true, { name: "brand_colors" }],
      ["brand_kits", { brand: [uid, uid] }, false, { name: "brand_colors" }],
      ["brand_kits", { brand: "personal label" }, false, { name: "brand_colors" }],
      ["browse", { brand: uid, q: "label:logo" }, false, { name: "brand_colors" }],
    ])("carries only the saved brand between resource pages from %s %j", (routeName, routeQuery, staticDemo, expected) => {
      const { wrapper } = mountNavigation({ routeName, routeQuery, staticDemo });
      expect(wrapper.vm.brandDestination("colors")).toEqual(expected);
      wrapper.unmount();
    });

    const routes = ["logos", "colors", "fonts", "templates", "guidelines", "kits", "press"].map(id => "brand_" + id);

    it("places the shared Brand section before Organize and keeps full library actions", () => {
      const { wrapper } = mountNavigation({ routeName: "brand_colors", renderMenu: true });
      const menu = wrapper.get(".nav-menu");
      expect(menu.findAll(".nav-brand").map(link => link.attributes("data-route"))).toEqual(routes);
      expect(menu.find(".nav-section-header").exists()).toBe(false);
      expect(menu.findAll(".nav-divider")).toHaveLength(4);
      expect(menu.get(".nav-brand-press").element.compareDocumentPosition(menu.get(".nav-albums").element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(menu.get('.nav-brand[data-active="true"]').attributes("data-route")).toBe("brand_colors");
      expect(menu.find(".nav-library").exists()).toBe(true);
      expect(menu.find(".nav-settings").exists()).toBe(true);
      expect(menu.find(".nav-brandkit, .nav-presskit").exists()).toBe(false);
      expect(wrapper.find(".nav-places, .nav-upgrade").exists()).toBe(false);
    });

    it("renders only All Assets and labeled brand links in the public demo, including in rail mode", async () => {
      const { wrapper, push } = mountNavigation({
        staticDemo: true, isPublic: true, sessionAuth: false, renderMenu: true,
        routeName: "browse", routeQuery: { q: "logos", color: "blue" },
      });
      const menu = wrapper.get(".nav-menu");
      expect(menu.findAll("[data-route]").map(link => link.attributes("data-route"))).toEqual(["browse", ...routes]);
      expect(wrapper.find("#mobile-menu, .nav-info, .nav-settings, .nav-library, .nav-albums, .nav-photos").exists()).toBe(false);
      await wrapper.get(".navigation-home .nav-logo").trigger("click");
      expect(push).toHaveBeenCalledWith({ name: "browse" });
      const toggle = wrapper.get(".navigation-home .nav-rail-toggle");
      expect(toggle.attributes("aria-expanded")).toBe("true");
      await toggle.trigger("click");
      expect(toggle.attributes("aria-expanded")).toBe("false");
      expect(toggle.attributes("aria-label")).toBe("Expand");
      expect(menu.findAll(".nav-brand")).toHaveLength(routes.length);
      expect(menu.findAll(".nav-brand").every(link => link.attributes("aria-label"))).toBe(true);
      expect(menu.findAll(".nav-divider")).toHaveLength(1);
      await toggle.trigger("click");
      expect(toggle.attributes("aria-label")).toBe("Minimize");
      expect(menu.findAll(".nav-divider")).toHaveLength(1);
      expect(menu.find(".nav-section-header").exists()).toBe(false);
    });

    it("keeps the restricted rail collapsed without an expand button", () => {
      const { wrapper } = mountNavigation({ isRestricted: true, renderMenu: true });
      expect(wrapper.find(".nav-rail-toggle").exists()).toBe(false);
    });

    it("offers one mobile demo exit and closes the drawer on Escape or a brand selection", async () => {
      const { wrapper } = mountNavigation({ staticDemo: true, isPublic: true, renderMenu: true });
      setDisplayWidth(wrapper, 375);
      await wrapper.vm.$nextTick();
      expect(wrapper.get(".nav-small .demo-home").attributes("href")).toBe("/");
      expect(wrapper.findAll(".nav-small img")).toHaveLength(1);
      expect(wrapper.get(".nav-small .nav-logo img").attributes("src")).toBe(wrapper.vm.appIcon);
      expect(wrapper.get(".nav-small .nav-logo .nav-menu-face").attributes("aria-hidden")).toBe("true");
      expect(wrapper.find(".nav-small .nav-menu-face svg").exists()).toBe(true);
      expect(wrapper.get(".nav-small .nav-logo").attributes("aria-label")).toBe("Menu");
      expect(wrapper.get(".nav-demo-label").text()).toBe("Read-only demo");
      expect(wrapper.find(".nav-mobile-menu-trigger, #mobile-menu").exists()).toBe(false);
      await wrapper.get(".nav-small .nav-logo").trigger("click");
      expect(wrapper.vm.drawer).toBe(true);
      await wrapper.get(".nav-container").trigger("keydown", { key: "Escape" });
      expect(wrapper.vm.drawer).toBe(false);
      await wrapper.get(".nav-small .nav-logo").trigger("click");
      await wrapper.get(".nav-brand-logos").trigger("click");
      expect(wrapper.vm.drawer).toBe(false);
    });
  });

  describe("routeName", () => {
    it("returns true when current route starts with given name", () => {
      const { wrapper } = mountNavigation({ routeName: "photos_browse" });
      expect(wrapper.vm.routeName("photos")).toBe(true);
      expect(wrapper.vm.routeName("albums")).toBe(false);
    });

    it("returns false when name or route name is missing", () => {
      const { wrapper } = mountNavigation({ routeName: "" });
      expect(wrapper.vm.routeName("photos")).toBe(false);
      expect(wrapper.vm.routeName("")).toBe(false);
    });
  });

  describe("auth and visibility", () => {
    it("auth is true when session is authenticated", () => {
      const { wrapper } = mountNavigation({ sessionAuth: true, isPublic: false });
      expect(wrapper.vm.auth).toBe(true);
    });

    it("auth is true when instance is public even without session", () => {
      const { wrapper } = mountNavigation({ sessionAuth: false, isPublic: true });
      expect(wrapper.vm.auth).toBe(true);
    });

    it("auth is false when neither session nor public access is available", () => {
      const { wrapper } = mountNavigation({ sessionAuth: false, isPublic: false });
      expect(wrapper.vm.auth).toBe(false);
    });

    it("visible is false when route meta.hideNav is true", () => {
      const { wrapper } = mountNavigation({ routeMeta: { hideNav: true } });
      expect(wrapper.vm.visible).toBe(false);
    });
  });

  describe("drawer behavior", () => {
    it("opens expanded by default and restores a saved compact mode", () => {
      const { wrapper } = mountNavigation();
      expect(wrapper.vm.isMini).toBe(false);
      wrapper.vm.toggleIsMini();
      expect(mountNavigation().wrapper.vm.isMini).toBe(true);
    });

    it("keeps restricted accounts compact even with a saved expanded mode", () => {
      localStorage.setItem(navigationModeKey, "false");
      expect(mountNavigation({ isRestricted: true }).wrapper.vm.isMini).toBe(true);
    });

    it.each([
      ["browse", {}, true],
      ["browse", { q: "shoe" }, true],
      ["browse", { q: "documents" }, false],
      ["browse", { q: "vectors" }, false],
      ["photos", {}, false],
    ])("sets the All Assets selection for %s %j", (routeName, routeQuery, expected) => {
      const { wrapper } = mountNavigation({ routeName, routeQuery });
      expect(wrapper.vm.browseActive).toBe(expected);
    });

    it("toggleDrawer toggles drawer on small screens", () => {
      const { wrapper } = mountNavigation({
        vuetifyDisplay: { smAndDown: true },
        sessionAuth: true,
      });

      // Force small-screen mode and authenticated session
      setDisplayWidth(wrapper, 500);
      wrapper.vm.session.auth = true;
      wrapper.vm.isPublic = false;

      wrapper.vm.drawer = false;
      wrapper.vm.toggleDrawer({ target: {} });
      expect(wrapper.vm.drawer).toBe(true);

      wrapper.vm.toggleDrawer({ target: {} });
      expect(wrapper.vm.drawer).toBe(false);
    });

    it("toggleDrawer toggles mini mode on desktop", () => {
      const { wrapper } = mountNavigation({
        vuetifyDisplay: { smAndDown: false },
        isRestricted: false,
      });

      const initial = wrapper.vm.isMini;
      wrapper.vm.toggleDrawer({ target: {} });
      expect(wrapper.vm.isMini).toBe(!initial);
    });

    it("toggleIsMini respects restricted mode and updates localStorage", () => {
      const setItemSpy = vi.spyOn(Storage.prototype, "setItem");

      const { wrapper } = mountNavigation({ isRestricted: false });
      const initial = wrapper.vm.isMini;

      wrapper.vm.toggleIsMini();
      expect(wrapper.vm.isMini).toBe(!initial);
      expect(setItemSpy).toHaveBeenCalledWith(navigationModeKey, `${!initial}`);

      wrapper.vm.isRestricted = true;
      const before = wrapper.vm.isMini;
      wrapper.vm.toggleIsMini();
      expect(wrapper.vm.isMini).toBe(before);
    });
  });

  describe("legal navigation", () => {
    it("showLegalInfo opens external URL when legalUrl is configured", () => {
      const { wrapper, util } = mountNavigation({
        configValues: { legalUrl: "https://example.com/legal" },
      });

      wrapper.vm.showLegalInfo();
      expect(util.openExternalUrl).toHaveBeenCalledWith("https://example.com/legal");
    });

    it("showLegalInfo routes to about page when legalUrl is missing", () => {
      const { wrapper, push } = mountNavigation({
        configValues: { legalUrl: null },
      });

      wrapper.vm.showLegalInfo();
      expect(push).toHaveBeenCalledWith({ name: "about" });
    });
  });

  describe("account navigation", () => {
    it("onAccount routes to account settings when the account feature is enabled", () => {
      const { wrapper, push } = mountNavigation({ featureOverrides: { account: true } });
      wrapper.vm.onAccount();
      expect(push).toHaveBeenCalledWith({ name: "settings_account" });
    });

    it("onAccount falls back to general settings when the account feature is disabled", () => {
      const { wrapper, push } = mountNavigation({ featureOverrides: { account: false } });
      wrapper.vm.onAccount();
      expect(push).toHaveBeenCalledWith({ name: "settings" });
    });
  });

  describe("home and upload actions", () => {
    it("onHome toggles drawer on small screens and does not navigate", () => {
      const { wrapper, push } = mountNavigation({
        vuetifyDisplay: { smAndDown: true },
        routeName: "browse",
      });

      // Ensure mobile mode and authenticated session so drawer logic runs
      setDisplayWidth(wrapper, 500);
      wrapper.vm.session.auth = true;
      wrapper.vm.isPublic = false;
      wrapper.vm.drawer = false;

      wrapper.vm.onHome({ target: {} });
      expect(wrapper.vm.drawer).toBe(true);
      expect(push).not.toHaveBeenCalled();
    });

    it("onHome navigates to home on desktop when not already there", () => {
      const { wrapper, push } = mountNavigation({
        vuetifyDisplay: { smAndDown: false },
        routeName: "albums",
      });

      // Force desktop mode explicitly to avoid relying on Vuetify defaults
      setDisplayWidth(wrapper, 1280);

      wrapper.vm.onHome({ target: {} });
      expect(push).toHaveBeenCalledWith({ name: "home" });
    });

    it("openUpload publishes dialog.upload event", () => {
      const publish = vi.fn();
      const { wrapper, eventBus } = mountNavigation({ eventPublish: publish });

      wrapper.vm.openUpload();
      expect(eventBus.publish).toHaveBeenCalledWith("dialog.upload");
    });
  });

  describe("info and usage actions", () => {
    it("reloadApp shows info notification and blocks UI", () => {
      vi.useFakeTimers();
      const { wrapper, notify } = mountNavigation();
      const setTimeoutSpy = vi.spyOn(global, "setTimeout");

      wrapper.vm.reloadApp();

      expect(notify.info).toHaveBeenCalledWith("Reloading…");
      expect(notify.blockUI).toHaveBeenCalled();
      expect(setTimeoutSpy).toHaveBeenCalled();
      vi.useRealTimers();
    });

    it("showUsageInfo routes to index files", () => {
      const { wrapper, push } = mountNavigation();
      wrapper.vm.showUsageInfo();
      expect(push).toHaveBeenCalledWith({ path: "/index/files" });
    });

    it("showServerConnectionHelp routes to websockets help", () => {
      const { wrapper, push } = mountNavigation();
      wrapper.vm.showServerConnectionHelp();
      expect(push).toHaveBeenCalledWith({ path: "/help/websockets" });
    });
  });

  describe("indexing state", () => {
    it("onIndex sets indexing true for file, folder and indexing events", () => {
      const { wrapper } = mountNavigation();

      wrapper.vm.onIndex("index.file");
      expect(wrapper.vm.indexing).toBe(true);

      wrapper.vm.onIndex("index.folder");
      expect(wrapper.vm.indexing).toBe(true);

      wrapper.vm.onIndex("index.indexing");
      expect(wrapper.vm.indexing).toBe(true);
    });

    it("onIndex sets indexing false when completed", () => {
      const { wrapper } = mountNavigation();

      wrapper.vm.indexing = true;
      wrapper.vm.onIndex("index.completed");
      expect(wrapper.vm.indexing).toBe(false);
    });
  });

  describe("logout", () => {
    it("onLogout calls session.logoutEverywhere", () => {
      const logoutEverywhere = vi.fn();
      const { wrapper, session } = mountNavigation({
        sessionOverrides: { logoutEverywhere },
      });

      wrapper.vm.onLogout();
      expect(session.logoutEverywhere).toHaveBeenCalled();
    });
  });
});

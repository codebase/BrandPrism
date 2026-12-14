import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import api from "common/api";
import Agents from "page/settings/agents.vue";

const brand = { UID: "brand-one", Name: "BrandPrism", Slug: "brandprism" };
const callback = "http://127.0.0.1:3020/callback";
const registered = {
  clientUID: "client-one", name: "Test Designer", callback, brandUID: brand.UID, connected: false, disabled: false,
  endpoint: "http://127.0.0.1:2342/api/v1/mcp", scopes: "mcp brands assets",
  assets: true, download: true, submit: true, version: true, createdAt: "2026-12-13T13:00:00Z",
};
const event = { clientUID: registered.clientUID, action: "get_asset", createdAt: registered.createdAt, assetUID: "example-asset", outcome: "allowed" };

describe("Agent settings", () => {
  let wrapper, get, post, patch, revoke, brands, agents, activity;
  beforeEach(() => {
    brands = [brand];
    agents = [];
    activity = [event];
    get = vi.spyOn(api, "get").mockImplementation((path) => Promise.resolve({
      data: path === "agents" ? agents : path === "brands" ? brands : activity,
    }));
    post = vi.spyOn(api, "post").mockResolvedValue({ data: { ...registered } });
    patch = vi.spyOn(api, "patch").mockResolvedValue({ data: { ...registered, download: false, clientUID: "client-two" } });
    revoke = vi.spyOn(api, "delete").mockResolvedValue({ data: "" });
  });
  afterEach(() => {
    wrapper?.unmount();
    vi.restoreAllMocks();
  });
  async function render({ session = {}, config = {}, staticDemo = false } = {}) {
    wrapper = mount(Agents, {
      global: {
        stubs: { RouterLink: true },
        mocks: {
          $staticDemo: staticDemo,
          $session: {
            isAuthenticated: () => true, isSuperAdmin: () => true, hasScope: () => false, getProvider: () => "local", ...session,
          },
          $config: {
            values: { disable: { settings: false, mcp: false }, oauthApps: true },
            isPublic: () => false, isDemo: () => false, isPortal: () => false, feature: () => true, allow: () => true, ...config,
          },
        },
      },
    });
    await flushPromises();
  }
  async function enter() {
    await wrapper.get("[name=name]").setValue(registered.name);
    await wrapper.get("[name=callback]").setValue(callback);
  }

  it.each([
    { session: { hasScope: () => true } }, { session: { isSuperAdmin: () => false } },
    { session: { user: { BasePath: "private" } } }, { config: { isPublic: () => true } }, { staticDemo: true },
  ])("never requests policies in restricted sessions", async (options) => {
    await render(options);
    expect(get).not.toHaveBeenCalled();
    expect(wrapper.find("form").exists()).toBe(false);
  });

  it("requires a saved kit and supports a single identity by default", async () => {
    brands = [];
    await render();
    expect(wrapper.get(".new-kit").attributes("to")).toBe("/brand/kits");
    expect(wrapper.find("form").exists()).toBe(false);
  });

  it("defaults to one brand and read-only kit access, clears child permissions, and guides OAuth", async () => {
    await render();
    expect(wrapper.get("[name=brandUID]").element.value).toBe(brand.UID);
    expect(wrapper.get("[name=assets]").element.checked).toBe(false);
    expect(wrapper.get("[name=download]").element.disabled).toBe(true);
    expect(wrapper.get("[name=briefs]").element.disabled).toBe(true);
    expect(wrapper.get("[name=briefs]").element.checked).toBe(false);
    await enter();
    for (const key of ["assets", "download", "submit", "version"]) {
      await wrapper.get("[name=" + key + "]").setValue(true);
    }
    expect(wrapper.get("[name=briefs]").element.checked).toBe(false);
    await wrapper.get("[name=briefs]").setValue(true);
    await wrapper.get("[name=assets]").setValue(false);
    expect(wrapper.get("[name=briefs]").element.checked).toBe(false);
    expect(wrapper.get("[name=download]").element.checked).toBe(false);
    expect(wrapper.get("[name=version]").element.checked).toBe(false);
    for (const key of ["assets", "download", "submit", "version"]) {
      await wrapper.get("[name=" + key + "]").setValue(true);
    }
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("agents", {
      name: registered.name, callback, brandUID: brand.UID, assets: true, briefs: false, download: true, submit: true, version: true,
    }, expect.any(Object));
    expect(wrapper.text()).toContain("Awaiting Consent");
    expect(wrapper.text()).toContain("PKCE");
    expect(wrapper.findAll(".setting dd").map((v) => v.text())).toEqual([registered.endpoint, registered.clientUID, registered.scopes, callback]);
  });

  it("registers brief access separately from downloads and submissions and keeps the existing scopes", async () => {
    post.mockResolvedValueOnce({ data: { ...registered, briefs: true, download: false, submit: false, version: false } });
    await render();
    await enter();
    await wrapper.get("[name=assets]").setValue(true);
    await wrapper.get("[name=briefs]").setValue(true);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("agents", {
      name: registered.name, callback, brandUID: brand.UID, assets: true, briefs: true, download: false, submit: false, version: false,
    }, expect.any(Object));
    expect(wrapper.get(".details").text()).toContain("Read campaign briefs and due dates shared with agents");
    expect(wrapper.get(".details").text()).not.toContain("Download approved files");
    expect(wrapper.findAll(".setting dd")[2].text()).toBe("mcp brands assets");
  });

  it("shows campaign activity and lets the owner remove a previous brief grant", async () => {
    agents = [{ ...registered, briefs: true }];
    activity = ["list_campaigns", "get_campaign_brief"].map((action) => ({ ...event, action }));
    await render();
    await wrapper.get(".summary").trigger("click");
    await flushPromises();
    expect(wrapper.get(".activity").text()).toContain("Listed campaigns");
    expect(wrapper.get(".activity").text()).toContain("Read campaign brief");
    await wrapper.get(".edit").trigger("click");
    expect(wrapper.get("[name=briefs]").element.checked).toBe(true);
    await wrapper.get("[name=briefs]").setValue(false);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(patch).toHaveBeenCalledWith("agents/client-one", {
      assets: true, briefs: false, download: true, submit: true, version: true,
    }, expect.any(Object));
  });

  it("rotates the ID on permission changes and displays the old registration as disabled", async () => {
    agents = [{ ...registered, connected: true }];
    await render();
    await wrapper.get(".summary").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain(event.assetUID);
    await wrapper.get(".edit").trigger("click");
    expect(wrapper.text()).toContain("revokes");
    expect(wrapper.get("[name=brandUID]").element.disabled).toBe(true);
    expect(wrapper.get("[name=briefs]").element.checked).toBe(false);
    await wrapper.get("[name=briefs]").setValue(true);
    await wrapper.get("[name=download]").setValue(false);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(patch).toHaveBeenCalledWith("agents/client-one", {
      assets: true, briefs: true, download: false, submit: true, version: true,
    }, expect.any(Object));
    expect(wrapper.text()).toContain("client-two");
    expect(wrapper.get("article.disabled").text()).toContain("Disabled");
  });

  it("confirms before revoking, even when new registrations are unavailable", async () => {
    agents = [{ ...registered, connected: true }];
    await render({ config: { values: { disable: { mcp: true, settings: false } } } });
    await wrapper.get(".summary").trigger("click");
    await flushPromises();
    expect(wrapper.find(".edit").exists()).toBe(false);
    await wrapper.get(".disable").trigger("click");
    expect(revoke).not.toHaveBeenCalled();
    await wrapper.get(".confirm").trigger("click");
    await flushPromises();
    expect(revoke).toHaveBeenCalledWith("agents/client-one", expect.any(Object));
    expect(wrapper.text()).toContain("Access revoked.");
    expect(wrapper.text()).toContain("Disabled");
  });

  it("keeps form input available on server rejection", async () => {
    post.mockRejectedValueOnce({ response: { status: 400 } });
    await render();
    await enter();
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(wrapper.get("[role=alert]").text()).toContain("callback");
    expect(wrapper.get("[name=callback]").element.value).toBe(callback);
    expect(wrapper.find(".setting").exists()).toBe(false);
  });
});

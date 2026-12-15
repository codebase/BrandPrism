import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises, RouterLinkStub } from "@vue/test-utils";
import api from "common/api";
import Admin from "page/admin.vue";
import SignIn, { testDestination } from "component/admin/sign-in.vue";

const apiUri = "/studio/api/v1";
const ids = ["google", "microsoft", "github"];
const tenant = "22f1ce16-cda1-43f5-97bb-db58ceff04ca";

// settings simulates the public portion of the server response.
function settings(changes = {}, options = {}) {
  return {
    editable: true,
    hosted: false,
    storageError: false,
    providers: ids.map((id) => ({
      id, configured: false, enabled: false, tested: false, managed: false, clientId: "", tenantId: "",
      callbackUrl: window.location.origin + apiUri + "/auth/" + id + "/callback", ...changes[id],
    })),
    ...options,
  };
}

// reply builds an in-memory response without sending credentials to an external service.
function reply(data, status = 200) {
  return { ok: status === 200, status, json: async () => data };
}

describe("Administration", () => {
  let wrapper, request, replace, copyText, get;

  beforeEach(() => {
    get = vi.spyOn(api, "get").mockResolvedValue({ data: [] });
    request = vi.fn().mockResolvedValue(reply(settings()));
    vi.stubGlobal("fetch", request);
    replace = vi.fn();
    copyText = vi.fn();
  });

  afterEach(() => {
    wrapper?.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // render mounts the actual administration hierarchy including its route guard.
  async function render(path = "/admin/sign-in", { session = {}, config = {}, values = {}, query = {}, staticDemo = false } = {}) {
    wrapper = mount(Admin, {
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: {
          $staticDemo: staticDemo,
          $route: { path, query },
          $router: { replace, resolve: () => ({ href: "/studio/library/login?invite=1" }) },
          $session: {
            getAuthToken: () => "session-token", getProvider: () => "local", getDefaultRoute: () => "browse",
            isAuthenticated: () => true, isSuperAdmin: () => true, hasScope: () => false, ...session,
          },
          $config: {
            values: { disable: { settings: false, backups: false }, settings: { download: {} }, ...values },
            isDemo: () => false, isPortal: () => false, isPublic: () => false, allow: () => true, feature: () => true,
            apiUri, staticUri: "/studio/static", ...config,
          },
          $util: { copyText },
        },
      },
    });
    await flushPromises();
  }

  it.each([
    { staticDemo: true }, { values: { staticDemo: true } }, { values: { disable: { settings: true } } },
    { config: { isDemo: () => true } }, { config: { isPublic: () => true } }, { config: { isPortal: () => true } },
    { config: { allow: () => false } }, { session: { isSuperAdmin: () => false } }, { session: { hasScope: () => true } },
    { session: { user: { BasePath: "/team" } } }, { session: { getProvider: () => "oauth_app" } }, { session: { isAuthenticated: () => false } },
  ])("redirects ineligible sessions without requesting private settings", async (overrides) => {
    await render("/admin/sign-in", overrides);
    expect(replace).toHaveBeenCalledWith({ name: "browse" });
    expect(request).not.toHaveBeenCalled();
    expect(wrapper.find("form,nav,button").exists()).toBe(false);
  });

  it("links administration tools and available settings", async () => {
    await render("/admin");
    const links = wrapper.findAllComponents(RouterLinkStub).map((link) => link.props("to"));
    expect(links).toEqual(["/admin/sign-in", "/admin/members", "/admin/activity", "/brand/kits", "/settings/agents", "/settings/backup", "/settings"]);
    expect(request).not.toHaveBeenCalled();
  });

  it("lists members under one title, creates a reviewer invitation and clears the code", async () => {
    const post = vi.spyOn(api, "post").mockResolvedValue({
      status: 201, data: { username: "designer", role: "reviewer", activationCode: "e".repeat(48), expiresAt: new Date(Date.now() + 60000).toISOString() },
    });
    await render("/admin/members");
    expect(get).toHaveBeenCalledWith("workspace/members", expect.any(Object));
    expect(wrapper.findAll("h1,h2").map((heading) => heading.text())).toEqual(["Members"]);
    await wrapper.get(".add-member").trigger("click");
    await wrapper.get("[name=username]").setValue("designer");
    await wrapper.get("[name=role]").setValue("reviewer");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("workspace/members", { username: "designer", role: "reviewer" }, expect.any(Object));
    expect(wrapper.get(".invitation").text()).toContain("e".repeat(48));
    expect(wrapper.get(".activation-url").text()).toBe(window.location.origin + "/studio/library/login?invite=1");
    await wrapper.get(".dismiss").trigger("click");
    expect(wrapper.text()).not.toContain("e".repeat(48));
  });

  it("honors plan seat limits on the legacy members route", async () => {
    get.mockResolvedValue({ data: [{ uid: "uid", username: "owner", role: "admin" }] });
    await render("/admin/users", { values: { workspace: { hosted: true, seats: 1, writable: true } } });
    expect(wrapper.text()).toContain("1 of 1 seats");
    expect(wrapper.find(".add-member").exists()).toBe(false);
  });

  it("lists the latest events and replaces stale results on failure", async () => {
    get.mockResolvedValueOnce({ data: [{ when: "2026-12-12T00:00:01Z", method: "google", action: "signed-in", account: "alice" }] });
    await render("/admin/activity");
    expect(get).toHaveBeenCalledWith("admin/activity");
    expect(wrapper.get("li").text()).toContain("Signed in");
    expect(wrapper.get("li").text()).toContain("alice");
    expect(wrapper.get("li").text()).toContain("Google");
    get.mockRejectedValueOnce(new Error("Failed"));
    await wrapper.get(".security-log button").trigger("click");
    await flushPromises();
    expect(wrapper.text()).not.toContain("alice");
    expect(wrapper.get("[role=alert]").text()).toContain("Could not load activity");
    await wrapper.get(".security-log button").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("No recent activity");
  });

  it("reports provider changes without displaying unverified login names", async () => {
    const when = "2026-12-12T00:00:01Z";
    get.mockResolvedValueOnce({ data: [
      { when, action: "provider-enabled", method: "github", account: "owner" },
      { when, action: "denied", account: "untrusted", method: "untrusted" },
    ] });
    await render("/admin/activity");
    expect(wrapper.text()).toContain("Provider enabled");
    expect(wrapper.text()).toContain("owner · GitHub");
    expect(wrapper.text()).toContain("Sign-in declined");
    expect(wrapper.text()).not.toContain("untrusted");
  });

  it("keeps all hosted methods read-only and directs members to personal settings", async () => {
    request.mockResolvedValue(reply(settings({ google: { enabled: true } }, { hosted: true })));
    await render();
    expect(wrapper.text()).toContain("BrandPrism manages");
    expect(wrapper.get("[data-provider=google]").text()).toContain("Enabled");
    expect(wrapper.find("button").exists()).toBe(false);
    await wrapper.get("[data-provider=github]").trigger("click");
    expect(wrapper.find("form").exists()).toBe(false);
    expect(wrapper.findAllComponents(RouterLinkStub).at(-1).props("to")).toBe("/settings/account");
  });

  it("keeps server-managed methods read-only beside editable providers", async () => {
    request.mockResolvedValue(reply(settings({ github: { managed: true, enabled: true } })));
    await render();
    expect(wrapper.get("[data-provider=github]").text()).toContain("Server Managed");
    expect(wrapper.findAll("button[data-provider]")).toHaveLength(2);
  });

  it("fails closed on a mismatched callback, then reports locked storage", async () => {
    request.mockResolvedValueOnce(reply(settings({ google: { callbackUrl: "https://external.example/" } })));
    await render();
    expect(wrapper.find("form").exists()).toBe(false);
    request.mockResolvedValueOnce(reply(settings({}, { storageError: true })));
    await wrapper.get("button").trigger("click");
    await flushPromises();
    expect(wrapper.get("[role=alert]").text()).toContain("credential store");
    expect(wrapper.find("button").exists()).toBe(false);
  });

  it("copies the GitHub homepage and callback with the installation prefix intact", async () => {
    await render();
    await wrapper.get("[data-provider=github]").trigger("click");
    expect(wrapper.get("a.external").attributes("href")).toBe("https://github.com/settings/applications/new");
    for (const copy of wrapper.findAll(".address button")) {
      await copy.trigger("click");
    }
    expect(copyText.mock.calls).toEqual([[window.location.origin + "/studio/"], [settings().providers[2].callbackUrl]]);
    await wrapper.get(".setup").trigger("keydown.esc");
    expect(wrapper.find("form").exists()).toBe(false);
  });

  it("requires both Entra identifiers and clears a rejected secret", async () => {
    await render();
    await wrapper.get("[data-provider=microsoft]").trigger("click");
    await wrapper.get("[name=clientId]").setValue(tenant);
    await wrapper.get("[name=tenantId]").setValue("common");
    await wrapper.get("[name=clientSecret]").setValue("example");
    await wrapper.get("form").trigger("submit");
    expect(request).toHaveBeenCalledTimes(1);
    expect(wrapper.get("[role=alert]").text()).toContain("GUID");
    expect(wrapper.get("[name=clientSecret]").element.value).toBe("");
  });

  it("saves a disabled draft and starts a separate test without retaining the secret", async () => {
    await render();
    await wrapper.get("[data-provider=google]").trigger("click");
    await wrapper.get("[name=clientId]").setValue("brand.apps.googleusercontent.com");
    await wrapper.get("[name=clientSecret]").setValue("client-secret-example");
    request.mockResolvedValueOnce(reply(settings({ google: { configured: true, clientId: "brand.apps.googleusercontent.com" } })));
    request.mockResolvedValueOnce(reply({ url: "https://invalid.example/redirect" }));
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(request).toHaveBeenCalledTimes(3);
    const [url, options] = request.mock.calls[1];
    expect(url).toBe(apiUri + "/admin/sign-in/google");
    expect(options).toMatchObject({ method: "PUT", mode: "same-origin", redirect: "error", cache: "no-store", headers: { "X-Auth-Token": "session-token" } });
    expect(JSON.parse(options.body)).toEqual({ enabled: false, tenantId: "", clientId: "brand.apps.googleusercontent.com", clientSecret: "client-secret-example" });
    expect(request.mock.calls[2][0]).toBe(url + "/test");
    expect(request.mock.calls[2][1]).toMatchObject({ method: "POST", body: "{}" });
    expect(wrapper.find("[name=clientSecret]").exists()).toBe(false);
    expect(JSON.stringify(wrapper.getComponent(SignIn).vm.$data)).not.toContain("client-secret-example");
    expect(wrapper.get("[role=alert]").text()).toContain("Unable to update");
  });

  it("never accepts a test result or credentials from the URL", async () => {
    request.mockResolvedValue(reply(settings({ google: { configured: true, clientId: "example" } })));
    await render("/admin/sign-in", { query: { test: "google", result: "success", clientSecret: "unsafe" } });
    expect(wrapper.text()).not.toContain("Ready to Enable");
    expect(wrapper.text()).not.toContain("unsafe");
    expect(replace).toHaveBeenCalledWith({ path: "/admin/sign-in" });
    expect(request).toHaveBeenCalledTimes(1);
    expect(wrapper.get(".proceed").text()).toBe("Test Connection");
  });

  it("enables after verified test, explicitly disables and deletes saved credentials", async () => {
    const draft = { configured: true, tested: true, clientId: "server-id" };
    request.mockResolvedValueOnce(reply(settings({ google: draft })));
    await render("/admin/sign-in", { query: { test: "google", result: "success" } });
    expect(wrapper.text()).toContain("Ready to Enable");
    request.mockResolvedValueOnce(reply(settings({ google: { ...draft, enabled: true } })));
    await wrapper.get(".proceed").trigger("click");
    await flushPromises();
    expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({ clientId: "server-id", tenantId: "", enabled: true });
    expect(wrapper.text()).toContain("Sign-In Enabled");
    await wrapper.get(".danger").trigger("click");
    expect(request).toHaveBeenCalledTimes(2);
    request.mockResolvedValueOnce(reply(settings({ google: draft })));
    await wrapper.get(".destructive").trigger("click");
    await flushPromises();
    expect(JSON.parse(request.mock.calls[2][1].body).enabled).toBe(false);
    await wrapper.get(".danger").trigger("click");
    expect(request).toHaveBeenCalledTimes(3);
    await wrapper.get(".destructive").trigger("click");
    await flushPromises();
    expect(request.mock.calls[3][1].method).toBe("DELETE");
    expect(wrapper.get("[data-provider=google]").text()).toContain("Set Up");
  });

  it.each([
    ["google", "https://accounts.google.com/o/oauth2/v2/auth"],
    ["github", "https://github.com/login/oauth/authorize"],
    ["microsoft", "https://login.microsoftonline.com/" + tenant + "/oauth2/v2.0/authorize"],
  ])("accepts only the %s authorization endpoint and matching redirect URI", (id, endpoint) => {
    const row = settings().providers.find((item) => item.id === id);
    const provider = { ...row, tenantId: tenant, clientId: "client" };
    const query = "?" + new URLSearchParams({ client_id: "client", redirect_uri: provider.callbackUrl });
    expect(testDestination(endpoint + query, provider)).toBe(endpoint + query);
    for (const bad of [endpoint.replace("https:", "http:") + query, endpoint + query + "#code", endpoint + "?redirect_uri=https://invalid.example/", "https://bad.example/" + query]) {
      expect(() => testDestination(bad, provider)).toThrow();
    }
  });
});

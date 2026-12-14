import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount, flushPromises, RouterLinkStub } from "@vue/test-utils";
import { reactive } from "vue";
import api from "common/api";
import Agents from "page/settings/agents.vue";
import { agentProfile, localCallback } from "common/agent-profile.mjs";

const brand = { UID: "brand-one", Name: "BrandPrism", Slug: "brandprism" };
const otherBrand = { UID: "brand-two", Name: "Studio", Slug: "studio" };
const callback = "http://127.0.0.1:3020/callback";
const registered = {
  clientUID: "client-one", name: "Test Designer", callback, brandUID: brand.UID, connected: false, disabled: false,
  endpoint: "http://127.0.0.1:2342/api/v1/mcp", scopes: "mcp brands assets",
  assets: true, download: true, submit: true, version: true, createdAt: "2026-12-13T13:00:00Z",
};
const event = { clientUID: registered.clientUID, action: "get_asset", createdAt: registered.createdAt, assetUID: "example-asset", outcome: "allowed" };

describe("Agent settings", () => {
  let wrapper, get, post, patch, revoke, brands, agents, activity, route;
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
  async function render({ session = {}, config = {}, staticDemo = false, query = {} } = {}) {
    route = reactive({ name: "settings_agents", query });
    wrapper = mount(Agents, {
      global: {
        stubs: { RouterLink: RouterLinkStub },
        mocks: {
          $route: route,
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
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toBe("/brand/kits");
    expect(wrapper.find("form").exists()).toBe(false);
  });

  it("builds a local client config without credentials or extra grants", async () => {
    await render();
    await wrapper.get(".local-callback").trigger("click");
    expect(wrapper.get("[name=callback]").element.value).toBe(localCallback);
    expect(post).not.toHaveBeenCalled();
    post.mockResolvedValueOnce({ data: { ...registered, assets: false, scopes: "mcp brands", callback: localCallback, secret: "private" } });
    await wrapper.get("[name=name]").setValue("Studio");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    const href = wrapper.get(".profile-download").attributes("href");
    const exported = JSON.parse(decodeURIComponent(href.split(",")[1]));
    expect(exported).toEqual({ mcp: { servers: { brandprism: {
      type: "remote", url: registered.endpoint,
      oauth: { client_id: registered.clientUID, scope: "mcp brands", callback_port: 19876, redirect_uri: localCallback },
    } } } });
    expect(wrapper.get(".copy-profile").text()).toContain("OpenCode");
    expect(wrapper.text()).toContain("Awaiting Consent");
  });

  it("exports only public connection fields and fails closed for inconsistent registrations", () => {
    expect(agentProfile({ ...registered, callback: callback + "/client", token: "private" })).toEqual({
      transport: "streamable-http", url: registered.endpoint,
      oauth: { client_id: registered.clientUID, scope: registered.scopes, redirect_uri: callback + "/client", code_challenge_method: "S256" },
    });
    for (const change of [{ disabled: true }, { scopes: "mcp brands admin" }, { assets: false },
      { endpoint: "https://user:pass@example.org/api/v1/mcp" }, { callback: "bad" }, { callback: callback + "?code=x" }]) {
      expect(agentProfile({ ...registered, ...change })).toBeNull();
    }
  });

  it("defaults to one brand and read-only kit access, clears child permissions, and guides OAuth", async () => {
    await render({ query: { brand: "not-a-guide" } });
    expect(wrapper.find(".back-to-setup").exists()).toBe(false);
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

  it("uses the saved guide kit without accepting permissions or authorization from the URL", async () => {
    brands = [otherBrand, brand];
    await render({ query: { setup: "guide", brand: brand.UID, submit: "true", callback, connected: "true" } });
    expect(wrapper.get(".back-to-setup").text()).toContain("Back to setup");
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { setup: "guide", brand: brand.UID } });
    expect(wrapper.get("[name=brandUID]").element.value).toBe(brand.UID);
    expect(wrapper.get("[name=callback]").element.value).toBe("");
    expect(wrapper.findAll("input[type=checkbox]").every((input) => !input.element.checked)).toBe(true);
    expect(post).not.toHaveBeenCalled();
    await enter();
    const pending = { ...registered, assets: false, download: false, submit: false, version: false, scopes: "mcp brands" };
    post.mockResolvedValueOnce({ data: { ...pending } });
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledWith("agents", {
      name: registered.name, callback, brandUID: brand.UID, assets: false, briefs: false, download: false, submit: false, version: false,
    }, expect.any(Object));
    expect(wrapper.get(".state").text()).toBe("Awaiting Consent");
    expect(wrapper.get(".authorization").text()).toContain("review the brand and permissions");
    expect(wrapper.get(".authorization").text()).toContain("Choose Allow only if you started");
    agents = [pending];
    await wrapper.get(".check-connection").trigger("click");
    await flushPromises();
    expect(wrapper.get(".notice").text()).toContain("Still waiting");
    expect(wrapper.find(".state.connected").exists()).toBe(false);
    agents = [{ ...pending, connected: true }];
    await wrapper.get(".check-connection").trigger("click");
    await flushPromises();
    expect(wrapper.get(".state.connected").text()).toBe("Connected");
    expect(wrapper.find(".check-connection").exists()).toBe(false);
    expect(get.mock.calls.map(([path]) => path)).toEqual(["agents", "brands", "agents", "agents"]);
    expect(get.mock.calls.at(-1)[1].params.brand_uid).toBe(brand.UID);
    expect(post).toHaveBeenCalledTimes(1);
    expect(patch).not.toHaveBeenCalled();
  });

  it.each(["removed", null, undefined, [brand.UID, "removed"]])("requires an explicit kit for unmatched guide input %j", async (uid) => {
    await render({ query: { setup: "guide", brand: uid } });
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { setup: "guide" } });
    expect(wrapper.get("[name=brandUID]").element.value).toBe("");
    expect(wrapper.get(".kit-prompt").text()).toContain("Choose a saved brand");
    await enter();
    expect(wrapper.get(".save").element.disabled).toBe(true);
    await wrapper.get("form").trigger("submit");
    expect(post).not.toHaveBeenCalled();
    await wrapper.get("[name=brandUID]").setValue(brand.UID);
    expect(wrapper.find(".kit-prompt").exists()).toBe(false);
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(post).toHaveBeenCalledTimes(1);
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { setup: "guide", brand: brand.UID } });
  });

  it("resets draft permissions if navigation changes the requested setup kit", async () => {
    brands = [brand, otherBrand];
    await render({ query: { setup: "guide", brand: brand.UID } });
    await enter();
    await wrapper.get("[name=assets]").setValue(true);
    route.query = { setup: "guide", brand: otherBrand.UID };
    await flushPromises();
    expect(wrapper.get("[name=brandUID]").element.value).toBe(otherBrand.UID);
    expect(wrapper.get("[name=callback]").element.value).toBe("");
    expect(wrapper.get("[name=assets]").element.checked).toBe(false);
    route.query = { setup: "guide", brand: "removed" };
    await flushPromises();
    expect(wrapper.get("[name=brandUID]").element.value).toBe("");
    expect(wrapper.getComponent(RouterLinkStub).props("to").query).toEqual({ setup: "guide" });
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps an existing agent on its own brand when adding another from setup", async () => {
    agents = [{ ...registered }];
    brands = [brand, otherBrand];
    await render({ query: { setup: "guide", brand: otherBrand.UID } });
    await wrapper.get(".summary").trigger("click");
    await flushPromises();
    await wrapper.get(".edit").trigger("click");
    expect(wrapper.get("[name=brandUID]").element.value).toBe(brand.UID);
    expect(wrapper.getComponent(RouterLinkStub).props("to").query.brand).toBe(otherBrand.UID);
    await wrapper.get("footer button[type=button]").trigger("click");
    await wrapper.get(".new-agent").trigger("click");
    expect(wrapper.get("[name=brandUID]").element.value).toBe(otherBrand.UID);
  });

  it("returns to setup without echoing unverified guide input on a failed load", async () => {
    get.mockRejectedValueOnce(new Error("offline"));
    await render({ query: { setup: "guide", brand: brand.UID } });
    expect(wrapper.get("[role=alert]").text()).toContain("Refresh");
    expect(wrapper.getComponent(RouterLinkStub).props("to")).toEqual({ name: "browse", query: { setup: "guide" } });
    expect(wrapper.find("form").exists()).toBe(false);
    expect(post).not.toHaveBeenCalled();
  });

  it("keeps consent pending if the check fails or finds a different grant", async () => {
    agents = [{ ...registered }];
    await render({ query: { setup: "guide", brand: brand.UID } });
    await wrapper.get(".summary").trigger("click");
    await flushPromises();
    get.mockRejectedValueOnce(new Error("offline"));
    agents = [{ ...registered, connected: true, brandUID: otherBrand.UID }];
    for (let i = 0; i < 2; i++) {
      await wrapper.get(".check-connection").trigger("click");
      await flushPromises();
      expect(wrapper.get("[role=alert]").text()).toContain("Refresh");
      expect(wrapper.get(".state").text()).toBe("Awaiting Consent");
    }
    expect(post).not.toHaveBeenCalled();
    expect(patch).not.toHaveBeenCalled();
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

  describe("submission activity", () => {
    const revision = {
      ...event, action: "create_asset_version", assetUID: "a000000000000001", versionUID: "v000000000000002",
      submission: { title: "Prism <studio>", version: 2, current: true, approvalState: "in_review" },
    };

    async function show(records, config) {
      agents = [registered];
      activity = records;
      await render({ config });
      await wrapper.get(".summary").trigger("click");
      await flushPromises();
    }

    it("filters submissions on the server before paging and preserves the selection on refresh", async () => {
      await show([event]);
      activity = Array(9).fill(revision);
      await wrapper.get(".only-submissions").trigger("click");
      await flushPromises();
      expect(get.mock.lastCall[1].params).toEqual({ count: 9, offset: 0, filter: "submissions" });
      expect(wrapper.findAll(".submission-open")).toHaveLength(8);
      activity = [revision];
      await wrapper.get(".older").trigger("click");
      await flushPromises();
      expect(get.mock.lastCall[1].params).toEqual({ count: 9, offset: 8, filter: "submissions" });
      expect(wrapper.findAll(".submission-open")).toHaveLength(9);
      activity = [];
      await wrapper.get(".refresh-activity").trigger("click");
      await flushPromises();
      expect(get.mock.lastCall[1].params).toEqual({ count: 9, offset: 0, filter: "submissions" });
      expect(wrapper.text()).toContain("No submissions yet.");
      activity = [event];
      await wrapper.get(".activity-switch button").trigger("click");
      await flushPromises();
      expect(get.mock.lastCall[1].params).toEqual({ count: 9, offset: 0 });
      expect(wrapper.find(".only-submissions").attributes("aria-pressed")).toBe("false");
    });

    it("links the exact reviewed revision and keeps file identifiers in a disclosure", async () => {
      await show([revision]);
      const row = wrapper.get(".activity .submission");
      expect(row.get(".submission-title").text()).toBe("Prism <studio>");
      expect(row.find("studio").exists()).toBe(false);
      expect(row.get(".submission-version").text()).toBe("v2");
      expect(row.get(".submission-status").text()).toBe("In Review");
      expect(row.get(".submission-open").text()).toBe("Review");
      expect(row.get(".submission-open").attributes("aria-label")).toContain("version 2");
      expect(row.getComponent(RouterLinkStub).props("to")).toEqual({
        name: "browse", query: { panel: "managed", submission: revision.assetUID, revision: revision.versionUID },
      });
      const ids = row.get("details.activity-ids");
      expect(ids.element.open).toBe(false);
      expect(ids.get("summary").text()).toBe("File IDs");
      expect(ids.findAll("dd").map(field => field.text())).toEqual([revision.assetUID, revision.versionUID]);
      expect(get.mock.calls.map(([path]) => path)).toEqual(["agents", "brands", "agents/client-one/activity"]);
      expect(post).not.toHaveBeenCalled();
      expect(patch).not.toHaveBeenCalled();
    });

    it.each([["draft", "Draft"], ["approved", "Approved"], ["rejected", "Rejected"], ["published", "Published"]])(
      "offers to open a confirmed %s upload", async (approvalState, label) => {
        await show([{ ...revision, action: "upload_asset", submission: { ...revision.submission, version: 1, approvalState } }]);
        expect(wrapper.get(".submission-status").text()).toBe(label);
        expect(wrapper.get(".submission-open").text()).toBe("Open file");
      }
    );

    it("keeps superseded revisions readable without offering navigation to a replacement", async () => {
      await show([
        { ...revision, submission: { ...revision.submission, current: false, approvalState: undefined } },
        { ...revision, submission: { ...revision.submission, current: false } },
      ]);
      expect(wrapper.findAll(".submission-status").map(item => item.text())).toEqual(["Superseded", "Superseded"]);
      expect(wrapper.find(".submission-open").exists()).toBe(false);
    });

    it("does not link to inaccessible files or look them up", async () => {
      await show([revision], { allow: (resource, grant) => resource !== "assets" || grant !== "view" });
      expect(wrapper.find(".submission-open").exists()).toBe(false);
      expect(get).toHaveBeenCalledTimes(3);
    });

    it("does not infer a submission from IDs, unrelated actions or failed events", async () => {
      await show([
        { ...revision, submission: undefined }, { ...revision, action: "get_asset" }, { ...revision, outcome: "denied" },
        { ...revision, outcome: "failed" }, { ...revision, clientUID: "client-two" }, { ...revision, assetUID: "not-an-id" },
        { ...revision, versionUID: "v00000000000002/" }, null,
      ]);
      expect(wrapper.find(".submission, .submission-open").exists()).toBe(false);
      expect(wrapper.get(".activity").text()).toContain("Denied");
      expect(wrapper.get(".activity").text()).not.toContain(revision.submission.title);
    });

    it("does not treat partial or malformed data as a confirmed current submission", async () => {
      const invalid = [
        { version: "2" }, { version: -1 }, { current: "true" }, { current: undefined }, { title: "  " },
        { approvalState: "constructor" }, { approvalState: undefined }, { approvalState: "superseded" },
      ];
      await show(invalid.map(fields => ({ ...revision, submission: { ...revision.submission, ...fields } })));
      expect(wrapper.find(".submission-open").exists()).toBe(false);
    });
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

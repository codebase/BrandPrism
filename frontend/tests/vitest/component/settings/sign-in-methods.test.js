import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import SignInMethods from "component/settings/sign-in-methods.vue";

const challenge = "x".repeat(43);
let wrapper, request, replace;

function reply(body, status = 200) {
  request.mockResolvedValueOnce({ status, ok: status >= 200 && status < 300, json: async () => body });
}

async function open(query = {}, linked = false, mfa = false, values = {}) {
  reply({ methods: [{ id: "github", enabled: true, linked }, { id: "unknown" }], mfa });
  wrapper = mount(SignInMethods, {
    global: { mocks: {
      $config: { values, apiUri: "/api/v1" }, $session: { getAuthToken: () => "session" },
      $route: { path: "/settings/account", query }, $router: { replace },
    } },
  });
  await flushPromises();
}

beforeEach(() => {
  replace = vi.fn();
  request = vi.fn();
  vi.stubGlobal("fetch", request);
});

afterEach(() => {
  wrapper?.unmount();
  vi.unstubAllGlobals();
});

describe("Personal sign-in methods", () => {
  it("removes the challenge from the URL and waits for explicit password and MFA confirmation", async () => {
    await open({ connect: "github", challenge, tab: "me" }, false, true);
    expect(replace).toHaveBeenCalledWith({ path: "/settings/account", query: { tab: "me" } });
    expect(wrapper.findAll(".method")).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(1);
    const fields = wrapper.findAll("input");
    await fields[0].setValue("example");
    expect(wrapper.get(".confirm-action").element.disabled).toBe(true);
    await fields[1].setValue(" 123456 ");
    reply(null, 204);
    reply({ methods: [{ id: "github", linked: true, enabled: true }] });
    await wrapper.get(".confirm-action").trigger("click");
    await flushPromises();
    expect(request).toHaveBeenNthCalledWith(2, "/api/v1/auth/account/github/confirm", expect.objectContaining({
      method: "POST", credentials: "same-origin", mode: "same-origin", redirect: "error", cache: "no-store",
      body: JSON.stringify({ flow: challenge, password: "example", passcode: "123456" }),
    }));
    expect(wrapper.text()).toContain("Disconnect");
    expect(wrapper.vm.password + wrapper.vm.passcode + wrapper.vm.flow).toBe("");
  });

  it("clears both fields on a rejected proof and forgets the challenge on cancel", async () => {
    await open({ connect: "github", challenge }, false, true);
    for (const field of wrapper.findAll("input")) {
      await field.setValue("invalid");
    }
    reply(null, 403);
    await wrapper.get(".confirm-action").trigger("click");
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toContain("Check your password");
    expect(wrapper.vm.password + wrapper.vm.passcode).toBe("");
    await wrapper.get(".controls button").trigger("click");
    expect(wrapper.vm.flow).toBe("");
  });

  it("requires local confirmation to disconnect a linked provider", async () => {
    await open({}, true);
    await wrapper.get(".identity button").trigger("click");
    expect(request).toHaveBeenCalledTimes(1);
    await wrapper.get("input").setValue("example");
    reply(null, 204);
    reply({ methods: [] });
    await wrapper.get(".confirm-action").trigger("click");
    await flushPromises();
    expect(request).toHaveBeenNthCalledWith(2, "/api/v1/auth/account/github", expect.objectContaining({ method: "DELETE" }));
    expect(wrapper.text()).toContain("disconnected");
  });

  it.each([{ connect: "unknown", challenge }, { connect: "github", challenge: "bad" }])("ignores an invalid callback %o", async (query) => {
    await open(query);
    expect(wrapper.find("input").exists()).toBe(false);
    expect(wrapper.text()).toContain("unavailable");
    expect(request).toHaveBeenCalledTimes(1);
  });

  it.each([{ readonly: true }, { workspace: { writable: false } }])("prevents linking in a read-only library %o", async (values) => {
    await open({ connect: "github", challenge }, false, false, values);
    expect(wrapper.text()).toContain("read-only");
    expect(wrapper.find("input,button").exists()).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("still permits revocation while read-only", async () => {
    await open({}, true, false, { readonly: true });
    await wrapper.get(".identity button").trigger("click");
    expect(wrapper.get(".confirm").text()).toContain("Disconnect");
  });

  it("rejects a redirect to a different authority", async () => {
    await open();
    reply({ url: "https://example.org/login/oauth/authorize" });
    await wrapper.get(".identity button").trigger("click");
    await flushPromises();
    expect(wrapper.text()).toContain("Could not start");
  });
});

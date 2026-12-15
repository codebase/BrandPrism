import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import PasskeyLogin from "component/auth/passkey-login.vue";
import PasskeySettings from "component/auth/passkey-settings.vue";
import { passkeySupport } from "component/auth/passkeys";

const options = { publicKey: { challenge: "test-challenge" } };
const result = { access_token: "example-token", session_id: "example-session" };
const global = { mocks: { $config: { apiUri: "/api/v1" }, $session: { getAuthToken: () => "test-token" } }, stubs: { VDialog: { props: ["modelValue"], template: "<div v-if='modelValue'><slot /></div>" } } };
const credentials = { create: vi.fn(), get: vi.fn() };
let request, original;

// reply queues a fake API response on the shared client.
function reply(data, status = 200) {
  request.mockResolvedValueOnce({ ok: status >= 200 && status < 300, json: async () => data, status });
}

beforeEach(() => {
  request = vi.fn();
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("PublicKeyCredential", class {
    static parseCreationOptionsFromJSON(value) {
      return value;
    }
    static parseRequestOptionsFromJSON(value) {
      return value;
    }
    toJSON() {
      return { type: "public-key" };
    }
  });
  original = Object.getOwnPropertyDescriptor(navigator, "credentials");
  Object.defineProperty(navigator, "credentials", { value: credentials, configurable: true });
  credentials.get.mockReset().mockResolvedValue(new PublicKeyCredential());
  credentials.create.mockReset().mockResolvedValue(new PublicKeyCredential());
});

afterEach(() => {
  if (original) {
    Object.defineProperty(navigator, "credentials", original);
  } else {
    delete navigator.credentials;
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Passkeys", () => {
  it("keeps the password form available on unsupported devices", async () => {
    vi.stubGlobal("isSecureContext", false);
    expect(passkeySupport()).toBe(false);
    const login = mount(PasskeyLogin, { global });
    await flushPromises();
    expect(login.find(".action-passkey").exists()).toBe(false);
    expect(request).not.toHaveBeenCalled();
    login.unmount();
  });

  it("does not offer sign-in without a configured credential", async () => {
    reply({ enabled: false });
    const login = mount(PasskeyLogin, { global });
    await flushPromises();
    expect(login.find(".action-passkey").exists()).toBe(false);
    expect(credentials.get).not.toHaveBeenCalled();
    login.unmount();
  });

  it("uses the native prompt and returns the verified session", async () => {
    reply({ enabled: true });
    reply(options);
    reply(result);
    const login = mount(PasskeyLogin, { global, props: { standalone: true } });
    await flushPromises();
    expect(login.find(".auth-separator").exists()).toBe(true);
    await login.get(".action-passkey").trigger("click");
    await flushPromises();
    expect(credentials.get).toHaveBeenCalledWith(expect.objectContaining(options));
    expect(request).toHaveBeenLastCalledWith("/api/v1/passkeys/login/finish", expect.objectContaining({ body: JSON.stringify({ type: "public-key" }), mode: "same-origin", redirect: "error" }));
    expect(login.emitted("signed-in")[0][0].data).toEqual(result);
    login.unmount();
  });

  it("requires a second factor before completing an MFA sign-in", async () => {
    reply({ enabled: true });
    reply(options);
    reply({ passcode: true }, 202);
    reply(result);
    const login = mount(PasskeyLogin, { global });
    await flushPromises();
    await login.get(".action-passkey").trigger("click");
    await flushPromises();
    expect(login.emitted("signed-in")).toBeUndefined();
    await login.get("input").setValue("123456");
    await login.get("form").trigger("submit");
    await flushPromises();
    expect(request).toHaveBeenLastCalledWith("/api/v1/passkeys/login/verify", expect.objectContaining({ body: JSON.stringify({ passcode: "123456" }) }));
    expect(login.emitted("signed-in")).toHaveLength(1);
    expect(login.vm.code).toBe("");
    login.unmount();
  });

  it("handles cancellation, rejects failed assertions and never retries a spent challenge", async () => {
    reply({ enabled: true });
    reply(options);
    reply(options);
    reply({}, 401);
    credentials.get.mockRejectedValueOnce(new DOMException("Canceled", "NotAllowedError"));
    const login = mount(PasskeyLogin, { global });
    await flushPromises();
    await login.get(".action-passkey").trigger("click");
    await flushPromises();
    expect(login.find("[role=alert]").exists()).toBe(false);
    await login.get(".action-passkey").trigger("click");
    await flushPromises();
    expect(login.get("[role=alert]").text()).toContain("Try again");
    expect(request).toHaveBeenCalledTimes(4);
    expect(login.emitted("signed-in")).toBeUndefined();
    login.unmount();
  });

  it("requires owner confirmation, enrolls and then removes one credential", async () => {
    reply({ keys: [], limit: 10, mfa: true });
    reply(options);
    reply({ name: "Mac", id: "one", createdAt: "2026-12-01T12:00:00Z" }, 201);
    reply({ removed: true });
    const settings = mount(PasskeySettings, { global });
    await flushPromises();
    await settings.get(".add-passkey").trigger("click");
    await settings.setData({ name: " Mac ", password: "test-password" });
    expect(settings.vm.valid).toBe(false);
    await settings.setData({ code: "123456" });
    await settings.get("form").trigger("submit");
    await flushPromises();
    expect(credentials.create).toHaveBeenCalledWith(expect.objectContaining(options));
    expect(request).toHaveBeenLastCalledWith("/api/v1/passkeys/register/finish", expect.objectContaining({ body: JSON.stringify({ type: "public-key" }), headers: expect.objectContaining({ "X-Auth-Token": "test-token" }) }));
    expect(settings.vm.password).toBe("");
    expect(settings.vm.code).toBe("");
    expect(settings.text()).toContain("Mac");
    await settings.get(".remove-passkey").trigger("click");
    expect(settings.vm.valid).toBe(false);
    await settings.setData({ code: "123456", password: "test-password" });
    await settings.get("form").trigger("submit");
    await flushPromises();
    expect(request).toHaveBeenLastCalledWith("/api/v1/passkeys/account/one", expect.objectContaining({ method: "DELETE" }));
    expect(settings.find(".remove-passkey").exists()).toBe(false);
    expect(settings.vm.password).toBe("");
    settings.unmount();
  });

  it("allows revocation but hides enrollment while the library is read-only", async () => {
    reply({ keys: [{ name: "Existing passkey", id: "one", createdAt: "2026-12-01T12:00:00Z" }], limit: 10, readOnly: true });
    const settings = mount(PasskeySettings, { global });
    await flushPromises();
    expect(settings.find(".add-passkey").exists()).toBe(false);
    expect(settings.find(".remove-passkey").exists()).toBe(true);
    settings.unmount();
  });

  it("never starts enrollment if account verification fails", async () => {
    reply({ keys: [], limit: 10, mfa: false });
    reply({}, 401);
    const settings = mount(PasskeySettings, { global });
    await flushPromises();
    await settings.get(".add-passkey").trigger("click");
    await settings.setData({ name: "Mac", password: "not-verified" });
    await settings.get("form").trigger("submit");
    await flushPromises();
    expect(credentials.create).not.toHaveBeenCalled();
    expect(settings.vm.password).toBe("");
    expect(settings.get("[role=alert]").text()).toContain("Check your credentials");
    settings.unmount();
  });
});

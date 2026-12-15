import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mount, shallowMount, flushPromises, config as VTUConfig } from "@vue/test-utils";
import PPageLogin from "page/auth/login.vue";
import $api from "common/api";
import { buildNamespace } from "common/storage";
import clientConfig from "../../config";
import setup from "../../setup";
import { setViewportWidth } from "../../helpers/viewport";

const storagePrefix = buildNamespace(clientConfig.storageNamespace);
const flow = "a".repeat(41) + "-_";
const response = { status: 200, data: { session_id: "session", access_token: "token" } };

function mountLogin({ oidcEnabled = false, oidcRedirect = false, sessionOverrides = {}, configOverrides = {}, query = {}, render = false } = {}) {
  const baseConfig = VTUConfig.global.mocks.$config || {};
  const baseSession = VTUConfig.global.mocks.$session || {};
  const baseNotify = VTUConfig.global.mocks.$notify || {};
  const baseView = VTUConfig.global.mocks.$view || {};

  const session = {
    login: vi.fn(() => Promise.resolve(false)),
    reset: vi.fn(),
    finishLogin: vi.fn(),
    followRedirect: vi.fn(),
    followLoginRedirectUrl: vi.fn(),
    useLocalStorage: vi.fn(),
    useSessionStorage: vi.fn(),
    usesSessionStorage: vi.fn(() => false),
    getDefaultRoute: vi.fn(() => "browse"),
    isAuthenticated: vi.fn(() => false),
    consumeLogoutSignal: vi.fn(() => false),
    markLoginRedirectAttempt: vi.fn(),
    markOidcAttempt: vi.fn(),
    ...baseSession,
    ...sessionOverrides,
  };

  const configMock = {
    ...baseConfig,
    apiUri: configOverrides.apiUri || clientConfig.apiUri,
    staticUri: configOverrides.staticUri || clientConfig.staticUri,
    isSponsor: vi.fn(() => false),
    getSiteDescription: vi.fn(() => "Open-Source Photo Management"),
    getSettings: vi.fn(() => ({ ui: { language: "en" }, features: {} })),
    isRtl: vi.fn(() => false),
    values: {
      ...clientConfig,
      registerUri: "",
      passwordResetUri: "",
      wallpaperUri: "",
      ext: {
        oidc: {
          enabled: oidcEnabled,
          redirect: oidcRedirect,
          loginUri: oidcEnabled ? "/api/v1/oidc/login" : "",
          provider: "OIDC",
          icon: "/oidc.svg",
        },
      },
      ...configOverrides,
    },
  };

  return {
    wrapper: (render ? mount : shallowMount)(PPageLogin, {
      global: {
        mocks: {
          $config: configMock,
          $session: session,
          $route: { query },
          $router: { resolve: vi.fn(() => ({ href: "/library/browse" })), replace: vi.fn() },
          $view: {
            ...baseView,
            enter: vi.fn(),
            leave: vi.fn(),
            focus: vi.fn(),
            redirect: vi.fn(),
          },
          $notify: {
            ...baseNotify,
            warn: vi.fn(),
            error: vi.fn(),
          },
        },
        stubs: {
          PAuthHeader: true,
          PAuthFooter: true,
          PInputAction: true,
        },
      },
    }),
    session,
  };
}

describe("page/auth/login", () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.spyOn($api, "get").mockResolvedValue({ data: { providers: [] } });
    vi.spyOn($api, "post").mockResolvedValue(response);
  });

  it("finishes a passkey response through the normal session and returns to the requested page", () => {
    const { wrapper, session } = mountLogin();
    wrapper.vm.onPasskeySignIn({ data: {} });
    expect(session.finishLogin).not.toHaveBeenCalled();
    wrapper.vm.onPasskeySignIn(response);
    expect(session.finishLogin).toHaveBeenCalledWith(response);
    expect(session.followLoginRedirectUrl).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it("opens a private invitation without a code in the URL", () => {
    const { wrapper } = mountLogin({ query: { invite: "1" } });
    expect(wrapper.vm.activating).toBe(true);
    wrapper.unmount();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders only enabled providers, preserving server order and the configured API and icon paths", async () => {
    $api.get.mockResolvedValueOnce({
      data: { providers: ["github", "../foo", "microsoft", "google", "github", "__proto__", {}, "https://example.org"] },
    });
    const { wrapper, session } = mountLogin({
      render: true,
      oidcEnabled: true,
      configOverrides: { apiUri: "/team/api/v1", staticUri: "/team/static" },
    });
    await flushPromises();
    expect($api.get).toHaveBeenCalledExactlyOnceWith("auth/providers", expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(wrapper.findAll(".action-provider-login").map((button) => button.text())).toEqual([
      "Continue with GitHub",
      "Continue with Microsoft",
      "Continue with Google",
    ]);
    expect(wrapper.get(".action-google-login img").attributes("src")).toBe("/team/static/brands/google-color.svg");
    expect(wrapper.get(".action-oidc-login").text()).toContain("OIDC");
    await wrapper.get(".action-microsoft-login").trigger("click");
    wrapper.vm.onProviderLogin("github");
    expect(session.followRedirect).toHaveBeenCalledExactlyOnceWith("/team/api/v1/auth/microsoft/login");
    expect(session.markOidcAttempt).toHaveBeenCalledOnce();
    expect(session.markLoginRedirectAttempt).not.toHaveBeenCalled();
    expect(session.login).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it("preserves session-only login and ignores attempts to start disabled or unknown providers", async () => {
    $api.get.mockResolvedValueOnce({ data: { providers: ["google"] } });
    const { wrapper, session } = mountLogin();
    await flushPromises();
    wrapper.vm.staySignedIn = false;
    wrapper.vm.onProviderLogin("github");
    wrapper.vm.onProviderLogin("../login");
    wrapper.vm.onProviderLogin("google");
    expect(session.followRedirect).toHaveBeenCalledExactlyOnceWith("/api/v1/auth/google/login");
    expect(session.useSessionStorage).toHaveBeenCalledOnce();
    expect(session.useLocalStorage).not.toHaveBeenCalled();
  });

  it("keeps password and OIDC sign-in usable if provider discovery fails", async () => {
    $api.get.mockRejectedValueOnce(new Error("offline"));
    const { wrapper, session } = mountLogin({ render: true, oidcEnabled: true });
    await flushPromises();
    expect(wrapper.find(".action-provider-login").exists()).toBe(false);
    expect(wrapper.get("#auth-username").attributes("autocomplete")).toMatch(/ username$/);
    expect(wrapper.get("#auth-password").attributes("autocomplete")).toMatch(/ current-password$/);
    await wrapper.get(".action-oidc-login").trigger("click");
    expect(session.followRedirect).toHaveBeenCalledWith("/api/v1/oidc/login");
    wrapper.unmount();
  });

  it("keeps password-only login compact on a phone, with a native submit and no provider divider", async () => {
    setViewportWidth(setup.vuetify.display, 375);
    const { wrapper, session } = mountLogin({ render: true, configOverrides: { registerUri: "/register", passwordResetUri: "/reset" } });
    await flushPromises();
    expect(wrapper.find(".auth-providers").exists()).toBe(false);
    expect(wrapper.get(".auth-links a").attributes("href")).toBe("/reset");
    expect(wrapper.get(".action-register").classes()).toContain("v-btn--block");
    expect(wrapper.get(".action-confirm").classes()).toContain("v-btn--block");
    expect(wrapper.get(".action-confirm").attributes("type")).toBe("submit");
    await wrapper.get("#auth-username").setValue("admin");
    await wrapper.get("#auth-password").setValue("test");
    await wrapper.get("form").trigger("submit");
    await flushPromises();
    expect(session.login).toHaveBeenCalledExactlyOnceWith("admin", "test", "");
    wrapper.unmount();
  });

  describe("social sign-in continuation", () => {
    beforeEach(() => {
      $api.get.mockResolvedValue({ data: { providers: ["google", "github"] } });
    });

    it("requires an explicit decision before linking an account and sends the optional second factor once", async () => {
      const { wrapper, session } = mountLogin({ render: true, query: { social: "google", step: "connect", flow } });
      await flushPromises();
      expect(wrapper.get("h2").text()).toBe("Connect Google to your account");
      expect(wrapper.find(".auth-providers").exists()).toBe(false);
      expect(wrapper.get(".action-confirm").text()).toBe("Connect and Sign In");
      expect($api.post).not.toHaveBeenCalled();
      await wrapper.get("#auth-username").setValue(" owner ");
      await wrapper.get("#auth-password").setValue(" example ");
      expect(wrapper.vm.loginDisabled).toBe(false);
      await wrapper.get("#auth-passcode").setValue("123");
      expect(wrapper.vm.loginDisabled).toBe(true);
      await wrapper.get("#auth-passcode").setValue("123456");
      await wrapper.get("form").trigger("submit");
      wrapper.vm.onLogin();
      await flushPromises();
      expect($api.post).toHaveBeenCalledExactlyOnceWith(
        "auth/google/complete",
        { step: "connect", flow, username: "owner", password: " example ", passcode: "123456" },
        expect.objectContaining({ headers: { "Content-Type": "application/json" } })
      );
      expect(session.login).not.toHaveBeenCalled();
      expect(session.finishLogin).toHaveBeenCalledExactlyOnceWith(response);
      expect(session.followLoginRedirectUrl).toHaveBeenCalledWith("/library/browse");
      wrapper.unmount();
    });

    it("cancels a connection without posting or retaining credentials", async () => {
      const { wrapper } = mountLogin({ query: { social: "github", step: "connect", flow } });
      await flushPromises();
      Object.assign(wrapper.vm, { username: "owner", password: "example", code: "123456" });
      wrapper.vm.onCancel();
      expect(wrapper.vm.continuation).toBeNull();
      expect(wrapper.vm.username + wrapper.vm.password + wrapper.vm.code).toBe("");
      expect(wrapper.vm.$router.replace).toHaveBeenCalledWith({ name: "login" });
      expect($api.post).not.toHaveBeenCalled();
    });

    it("asks only for the second factor for linked MFA users, including recovery codes", async () => {
      const { wrapper } = mountLogin({ render: true, query: { social: "github", step: "passcode", flow } });
      await flushPromises();
      expect(wrapper.find("#auth-username").exists()).toBe(false);
      expect(wrapper.find("#auth-password").exists()).toBe(false);
      expect(wrapper.get(".input-code").exists()).toBe(true);
      expect($api.post).not.toHaveBeenCalled();
      await wrapper.get(".auth-links").trigger("click");
      await wrapper.get("#one-time-code").setValue("ABCDEFGHIJKL");
      await wrapper.get("form").trigger("submit");
      await flushPromises();
      expect($api.post).toHaveBeenCalledExactlyOnceWith("auth/github/complete", { step: "passcode", flow, passcode: "ABCDEFGHIJKL" }, expect.any(Object));
      wrapper.unmount();
    });

    it("finishes linked sign-in once using only the flow and step and restores the session storage choice", async () => {
      const { wrapper, session } = mountLogin({
        query: { social: "github", step: "finish", flow },
        sessionOverrides: { usesSessionStorage: () => true },
      });
      expect(wrapper.vm.awaitingProvider).toBe(true);
      await flushPromises();
      expect($api.post).toHaveBeenCalledExactlyOnceWith("auth/github/complete", { step: "finish", flow }, expect.any(Object));
      expect(session.useSessionStorage).toHaveBeenCalledOnce();
      expect(session.reset).toHaveBeenCalledOnce();
      expect(session.finishLogin).toHaveBeenCalledExactlyOnceWith(response);
      expect(session.followLoginRedirectUrl).toHaveBeenCalledWith("/library/browse");
    });

    it.each([
      { social: "github", step: "error" },
      { social: "microsoft", step: "finish", flow },
      { social: "../github", step: "finish", flow },
      { social: "github", step: "finish", flow: "short" },
      { social: "github", step: "finish", flow: [flow] },
      { social: "github", step: "finish", flow: "x".repeat(42) + "/" },
      { social: "github", step: "other", flow },
    ])("rejects invalid continuation data without sending a credential for $social/$step", async (query) => {
      const { wrapper, session } = mountLogin({ query });
      await flushPromises();
      expect(wrapper.vm.socialError).toBe(true);
      expect(wrapper.vm.continuation).toBeNull();
      expect($api.post).not.toHaveBeenCalled();
      expect(session.login).not.toHaveBeenCalled();
    });

    it.each(["expired", "offline", "malformed"])("discards a single-use flow on %s response and offers a fresh start", async (mode) => {
      if (mode === "offline") {
        $api.post.mockRejectedValueOnce(new Error("network failed"));
      } else {
        $api.post.mockResolvedValueOnce({ status: mode === "expired" ? 401 : 200, data: { error: "private details" } });
      }
      const { wrapper, session } = mountLogin({ render: true, query: { social: "github", step: "finish", flow } });
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toContain("try again");
      expect(wrapper.text()).not.toContain("private details");
      expect(wrapper.find(".action-github-login").exists()).toBe(true);
      expect(wrapper.vm.loading).toBe(false);
      expect(wrapper.vm.continuation).toBeNull();
      expect(session.finishLogin).not.toHaveBeenCalled();
      expect($api.post).toHaveBeenCalledOnce();
      wrapper.unmount();
    });

    it("cancels discovery on unmount before the linked callback can submit", async () => {
      const { wrapper } = mountLogin({ query: { social: "github", step: "finish", flow } });
      const { signal } = $api.get.mock.calls[0][1];
      wrapper.unmount();
      await flushPromises();
      expect(signal.aborted).toBe(true);
      expect($api.post).not.toHaveBeenCalled();
    });
  });

  it("defaults to staying signed in when no session preference is stored", () => {
    const { wrapper } = mountLogin();
    expect(wrapper.vm.staySignedIn).toBe(true);
  });

  it("initializes from the current session state when sessionStorage is active", () => {
    const { wrapper } = mountLogin({
      sessionOverrides: {
        usesSessionStorage: vi.fn(() => true),
      },
    });

    expect(wrapper.vm.staySignedIn).toBe(false);
  });

  it("falls back to namespaced localStorage when session state is unavailable", () => {
    window.localStorage.setItem(`${storagePrefix}session`, "true");
    const { wrapper } = mountLogin({
      sessionOverrides: {
        usesSessionStorage: undefined,
      },
    });

    expect(wrapper.vm.staySignedIn).toBe(false);
  });

  it("uses localStorage-backed sessions for password login when stay signed in is enabled", async () => {
    const { wrapper, session } = mountLogin();

    wrapper.vm.username = " admin ";
    wrapper.vm.password = " photoprism ";
    wrapper.vm.code = " 123456 ";
    wrapper.vm.staySignedIn = true;
    wrapper.vm.onLogin();

    await flushPromises();

    expect(session.useLocalStorage).toHaveBeenCalledTimes(1);
    expect(session.useSessionStorage).not.toHaveBeenCalled();
    expect(session.login).toHaveBeenCalledWith("admin", "photoprism", "123456");
  });

  it("uses sessionStorage-backed sessions for OIDC login when stay signed in is disabled", () => {
    const { wrapper, session } = mountLogin({ oidcEnabled: true });

    wrapper.vm.staySignedIn = false;
    wrapper.vm.onOidcLogin();

    expect(session.useSessionStorage).toHaveBeenCalledTimes(1);
    expect(session.useLocalStorage).not.toHaveBeenCalled();
    expect(session.followRedirect).toHaveBeenCalledWith("/api/v1/oidc/login");
    // The manual OIDC button arms the per-tab OIDC attempt guard, like the
    // auto-redirect in the /login route guard does. It must NOT arm the
    // post-login redirect-loop guard, or an authenticated return within the
    // loop window would discard the stored deep link / Portal return_to.
    expect(session.markOidcAttempt).toHaveBeenCalledTimes(1);
    expect(session.markLoginRedirectAttempt).not.toHaveBeenCalled();
  });

  it("reset clears the inputs and code-entry state", () => {
    const { wrapper } = mountLogin();

    Object.assign(wrapper.vm, {
      username: "x",
      password: "y",
      showPassword: true,
      useRecoveryCode: true,
      code: "123456",
      enterCode: true,
    });
    wrapper.vm.reset();

    expect(wrapper.vm.username).toBe("");
    expect(wrapper.vm.password).toBe("");
    expect(wrapper.vm.showPassword).toBe(false);
    expect(wrapper.vm.useRecoveryCode).toBe(false);
    expect(wrapper.vm.code).toBe("");
    expect(wrapper.vm.enterCode).toBe(false);
  });

  it("surfaces a stored OIDC sign-in error via the notification toast and consumes it", () => {
    window.localStorage.setItem(`${storagePrefix}session.error`, "You do not have access to this instance.");

    const { wrapper } = mountLogin({ oidcEnabled: true });

    // Consumed on mount so it does not reappear on the next reload. With no
    // messageId, the server-rendered fallback string is surfaced as-is.
    expect(window.localStorage.getItem(`${storagePrefix}session.error`)).toBeNull();
    expect(wrapper.vm.$notify.error).toHaveBeenCalledWith("You do not have access to this instance.", null, []);
  });

  it("forwards a stored OIDC error by message key so it renders in the current UI locale", () => {
    window.localStorage.setItem(`${storagePrefix}session.error`, "Registration disabled");
    window.localStorage.setItem(`${storagePrefix}session.messageId`, "Registration disabled");
    window.localStorage.setItem(`${storagePrefix}session.messageParams`, JSON.stringify([]));

    const { wrapper } = mountLogin({ oidcEnabled: true });

    // All three keys are consumed on mount so the toast does not reappear.
    expect(window.localStorage.getItem(`${storagePrefix}session.error`)).toBeNull();
    expect(window.localStorage.getItem(`${storagePrefix}session.messageId`)).toBeNull();
    expect(window.localStorage.getItem(`${storagePrefix}session.messageParams`)).toBeNull();
    // The message key is forwarded so notify.vue translates it via Tp.
    expect(wrapper.vm.$notify.error).toHaveBeenCalledWith("Registration disabled", "Registration disabled", []);
  });

  // Auto-OIDC redirect for unauthenticated visitors now lives in the
  // /login route guard (see frontend/tests/vitest/app/routes.test.js).
  // Mounting the component must NEVER bounce the user — manual visits
  // to /library/login have to keep working when PHOTOPRISM_OIDC_REDIRECT
  // is on, so users can still authenticate with local or LDAP/AD
  // credentials.
  describe("does not auto-redirect on mount", () => {
    it("never calls followRedirect when oidc.redirect is enabled and the user is unauthenticated", () => {
      const { session } = mountLogin({ oidcEnabled: true, oidcRedirect: true });

      expect(session.followRedirect).not.toHaveBeenCalled();
    });

    it("never calls followRedirect when oidc.redirect is disabled", () => {
      const { session } = mountLogin({ oidcEnabled: true, oidcRedirect: false });

      expect(session.followRedirect).not.toHaveBeenCalled();
    });

    it("never reads the logout signal during mount (route guard owns it)", () => {
      const { session } = mountLogin({ oidcEnabled: true, oidcRedirect: true });

      expect(session.consumeLogoutSignal).not.toHaveBeenCalled();
    });
  });
});

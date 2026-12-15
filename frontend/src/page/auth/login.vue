<template>
  <v-container id="auth-login" fluid fill-height class="v-theme--login auth-login wallpaper background-welcome pa-3 pa-sm-6" :style="wallpaper()">
    <v-theme-provider theme="login">
      <div class="auth-language">
        <v-select
          v-model="settings.ui.language"
          :disabled="loading || checkingContinuation"
          :aria-label="$gettext('Language')"
          prepend-inner-icon="mdi-web"
          :items="options.Languages()"
          item-title="text"
          item-value="value"
          rounded="pill"
          density="compact"
          :menu-props="{ maxHeight: 346 }"
          flat
          hide-details
          variant="outlined"
          class="input-language"
          @update:model-value="onChangeLanguage"
        ></v-select>
      </div>
      <v-row id="auth-layout" class="auth-layout">
        <v-col cols="12" class="pa-0">
          <workspace-activation
            v-if="activating && canActivate"
            :initial-username="username"
            @activated="onActivated"
            @cancel="activating = false"
          />
          <v-form v-else ref="form" class="auth-login-form" accept-charset="UTF-8" @submit.prevent="onLogin">
            <v-card id="auth-login-box" color="surface" class="auth-login-box">
              <v-card-text class="auth-panel">
                <p-auth-header></p-auth-header>
                <p v-if="activated" role="status" class="text-body-2 text-center mb-4">
                  {{ $gettext("Your account is active. Sign in with your new password.") }}
                </p>
                <div v-if="awaitingProvider" role="status" class="auth-progress">
                  <v-progress-circular indeterminate size="20" width="2" />
                  {{ $gettext("Signing in…") }}
                </div>
                <div v-else-if="continuation" class="auth-continuation">
                  <h2 v-if="connecting">{{ $gettext("Connect %{s} to your account", { s: continuation.provider.name }) }}</h2>
                  <h2 v-else>{{ $gettext("Sign in with %{s}", { s: continuation.provider.name }) }}</h2>
                  <p v-if="connecting">
                    {{ $gettext("Confirm your BrandPrism username and password once. If you use two-factor authentication, include a verification or recovery code.") }}
                  </p>
                </div>
                <p v-if="socialError" class="text-error text-center mb-4" role="alert">
                  {{ $gettext("We couldn't sign you in. Choose a sign-in method to try again.") }}
                </p>
                <passkey-login
                  v-if="!$staticDemo && !config.public && !config.demo && !config.portal && !checkingContinuation && !continuation && !enterCode"
                  :disabled="loading"
                  :standalone="!(providers.length || config.ext?.oidc?.enabled)"
                  @signed-in="onPasskeySignIn"
                />
                <div v-if="!checkingContinuation && !continuation && !enterCode && (providers.length || config.ext?.oidc?.enabled)" class="auth-providers">
                  <v-btn
                    v-for="provider in providers"
                    :key="provider.id"
                    :disabled="loading"
                    type="button"
                    variant="outlined"
                    block
                    class="action-provider-login"
                    :class="`action-${provider.id}-login`"
                    @click="onProviderLogin(provider.id)"
                  >
                    <svg v-if="provider.id === 'microsoft'" class="provider-icon" aria-hidden="true" viewBox="0 0 21 21">
                      <path fill="#f25022" d="M0 0h10v10H0z" />
                      <path fill="#7fba00" d="M11 0h10v10H11z" />
                      <path fill="#00a4ef" d="M0 11h10v10H0z" />
                      <path fill="#ffb900" d="M11 11h10v10H11z" />
                    </svg>
                    <img v-else alt="" class="provider-icon" :src="`${$config.staticUri}/brands/${provider.icon}.svg`" />
                    <span>{{ $gettext(`Continue with %{s}`, { s: provider.name }) }}</span>
                  </v-btn>
                  <v-btn
                    v-if="config.ext?.oidc?.enabled"
                    :disabled="loading"
                    type="button"
                    variant="outlined"
                    block
                    class="action-oidc-login"
                    @click="onOidcLogin"
                  >
                    <img v-if="config.ext.oidc.icon" alt="" class="provider-icon" :src="config.ext.oidc.icon" />
                    <span>{{ $gettext(`Continue with %{s}`, { s: config.ext.oidc.provider }) }}</span>
                  </v-btn>
                  <div class="auth-separator">{{ $gettext("or") }}</div>
                </div>
                <v-row v-if="!awaitingProvider" class="align-start" density="compact">
                  <template v-if="enterCode">
                    <v-col cols="12" class="text-body-2 text-center pb-1">
                      {{ $gettext(`Enter the code generated by your authenticator app:`) }}
                    </v-col>
                    <v-col cols="12" class="pb-0 d-flex justify-center">
                      <v-text-field
                        v-if="useRecoveryCode"
                        id="one-time-code"
                        ref="code"
                        v-model="code"
                        :disabled="loading"
                        :placeholder="$gettext('Recovery Code')"
                        :autofocus="enterCode && useRecoveryCode"
                        name="code"
                        variant="solo"
                        density="comfortable"
                        type="text"
                        inputmode="text"
                        hide-details
                        autocorrect="off"
                        autocapitalize="none"
                        autocomplete="none"
                        prepend-inner-icon="mdi-shield-check"
                        class="input-code text-selectable ma-4"
                      ></v-text-field>
                      <v-otp-input
                        v-else
                        ref="otp"
                        v-model="code"
                        :disabled="loading"
                        :length="6"
                        :max-width="320"
                        :label="$gettext('Verification Code')"
                        :autofocus="enterCode && !useRecoveryCode"
                        variant="solo-filled"
                        base-color="surface"
                        name="one-time-code"
                        type="number"
                        class="input-code"
                      >
                      </v-otp-input>
                    </v-col>
                  </template>
                  <template v-else>
                    <v-col cols="12" class="pb-2">
                      <v-text-field
                        id="auth-username"
                        v-model="username"
                        :disabled="loading || enterCode"
                        :placeholder="$gettext('Username')"
                        :aria-label="$gettext('Username')"
                        :autofocus="!enterCode"
                        name="username"
                        variant="solo"
                        density="comfortable"
                        type="text"
                        hide-details
                        autocorrect="off"
                        autocapitalize="none"
                        :autocomplete="usernameAutocomplete"
                        class="input-username text-selectable"
                        prepend-inner-icon="mdi-account-outline"
                      ></v-text-field>
                    </v-col>
                    <v-col cols="12" class="pb-1">
                      <v-text-field
                        id="auth-password"
                        ref="loginPassword"
                        v-model="password"
                        :disabled="loading"
                        :type="showPassword ? 'text' : 'password'"
                        :placeholder="$gettext('Password')"
                        :aria-label="$gettext('Password')"
                        name="password"
                        variant="solo"
                        density="comfortable"
                        hide-details
                        autocorrect="off"
                        autocapitalize="none"
                        :autocomplete="passwordAutocomplete"
                        class="input-password text-selectable"
                        prepend-inner-icon="mdi-lock-outline"
                      >
                        <template #append-inner>
                          <p-input-action
                            :icon="showPassword ? 'mdi-eye-off' : 'mdi-eye'"
                            :label="showPassword ? $gettext('Hide Password') : $gettext('Show Password')"
                            @click="showPassword = !showPassword"
                          ></p-input-action>
                        </template>
                      </v-text-field>
                    </v-col>
                    <v-col v-if="connecting" cols="12" class="pt-2">
                      <v-text-field
                        id="auth-passcode"
                        v-model="code"
                        :disabled="loading"
                        :placeholder="$gettext('Verification Code (Optional)')"
                        :aria-label="$gettext('Verification Code (Optional)')"
                        name="passcode"
                        variant="solo"
                        density="comfortable"
                        type="text"
                        hide-details
                        autocorrect="off"
                        autocapitalize="none"
                        autocomplete="one-time-code"
                        prepend-inner-icon="mdi-shield-check-outline"
                        class="input-code text-selectable"
                      ></v-text-field>
                    </v-col>
                  </template>
                  <v-col cols="12" class="auth-actions">
                    <div class="auth-actions__options">
                      <v-checkbox
                        v-model="staySignedIn"
                        :disabled="loading"
                        color="highlight"
                        density="compact"
                        hide-details
                        class="ma-0 pa-0 input-stay-signed-in text-secondary"
                        :label="$gettext('Stay signed in on this device')"
                      ></v-checkbox>
                    </div>
                    <div class="action-buttons auth-buttons d-flex flex-wrap ga-3 align-center justify-center">
                      <v-btn
                        v-if="enterCode || connecting"
                        type="button"
                        :disabled="loading"
                        :block="$vuetify.display.xs"
                        color="highlight"
                        variant="outlined"
                        class="action-cancel opacity-80"
                        @click.stop.prevent="onCancel"
                      >
                        {{ $gettext(`Cancel`) }}
                      </v-btn>
                      <v-btn
                        v-else-if="registerUri"
                        type="button"
                        :disabled="loading"
                        :block="$vuetify.display.xs"
                        color="highlight"
                        variant="outlined"
                        class="action-register opacity-80"
                        @click.stop.prevent="onRegister"
                      >
                        {{ $gettext(`Create Account`) }}
                      </v-btn>
                      <v-btn
                        type="submit"
                        :disabled="loginDisabled"
                        :block="$vuetify.display.xs || !(registerUri || enterCode || connecting)"
                        color="highlight"
                        variant="flat"
                        class="action-confirm"
                      >
                        {{ connecting ? $gettext("Connect and Sign In") : $gettext(`Sign in`) }}
                      </v-btn>
                    </div>
                    <button
                      v-if="enterCode"
                      type="button"
                      :disabled="loading || useRecoveryCode"
                      class="auth-links text-center opacity-90"
                      :class="{ clickable: !useRecoveryCode }"
                      @click.stop.prevent="onUseRecoveryCode"
                    >
                      {{ $gettext(`Can't access your authenticator app or device?`) }}
                      {{ $gettext(`Use your recovery code or contact an administrator for help.`) }}
                    </button>
                    <div v-else-if="passwordResetUri" class="auth-links text-center opacity-90">
                      <a :href="passwordResetUri" class="text-secondary">
                        {{ $gettext(`Forgot password?`) }}
                      </a>
                    </div>
                    <v-btn
                      v-if="canActivate && !enterCode && !continuation"
                      type="button"
                      class="action-activate"
                      variant="text"
                      block
                      :disabled="loading"
                      @click.stop.prevent="onActivate"
                    >
                      {{ $gettext("Activate Account") }}
                    </v-btn>
                  </v-col>
                </v-row>
              </v-card-text>
            </v-card>
          </v-form>
        </v-col>
      </v-row>
      <p-auth-footer></p-auth-footer>
    </v-theme-provider>
  </v-container>
</template>

<script>
import PasskeyLogin from "component/auth/passkey-login.vue";
import PAuthHeader from "component/auth/header.vue";
import PAuthFooter from "component/auth/footer.vue";
import WorkspaceActivation from "component/auth/workspace-activation.vue";
import $api from "common/api";
import { getAppStorage } from "common/storage";
import Settings from "model/settings";
import * as options from "options/options";

// Discovery can enable known providers only. All labels, assets and routes are local.
const loginProviders = new Map([
  ["google", { id: "google", name: "Google", icon: "google-color" }],
  ["microsoft", { id: "microsoft", name: "Microsoft" }],
  ["github", { id: "github", name: "GitHub", icon: "github" }],
]);

export default {
  name: "PPageLogin",
  components: {
    PasskeyLogin,
    PAuthHeader,
    PAuthFooter,
    WorkspaceActivation,
  },
  data() {
    return {
      loading: false,
      activating: false,
      activated: false,
      providers: [],
      providerRequest: new AbortController(),
      checkingContinuation: this.$route?.query?.social !== undefined,
      continuation: null,
      socialError: false,
      username: "",
      password: "",
      showPassword: false,
      staySignedIn: true,
      useRecoveryCode: false,
      code: "",
      enterCode: false,
      config: this.$config.values,
      wallpaperUri: this.$config.values.wallpaperUri,
      registerUri: this.$config.values.registerUri,
      passwordResetUri: this.$config.values.passwordResetUri,
      settings: new Settings(this.$config.getSettings()),
      options,
    };
  },
  computed: {
    canActivate() {
      return (this.$config.values.workspaceEnrollment === true || this.$route.query?.invite === "1") && !this.$config.values.public && !this.$staticDemo &&
        !this.$config.isDemo?.() && !this.$config.isPortal?.();
    },
    awaitingProvider() {
      return this.checkingContinuation || this.continuation?.step === "finish";
    },
    connecting() {
      return this.continuation?.step === "connect";
    },
    autocompleteSection() {
      const storageNamespace = this.config?.storageNamespace;

      if (typeof storageNamespace === "string" && storageNamespace.trim() !== "") {
        const section = storageNamespace
          .toLowerCase()
          .replace(/[^a-z0-9-]/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-+|-+$/g, "");

        if (section !== "") {
          return `section-${section}`;
        }
      }

      return "section-photoprism";
    },
    usernameAutocomplete() {
      return `${this.autocompleteSection} username`;
    },
    passwordAutocomplete() {
      return `${this.autocompleteSection} current-password`;
    },
    loginDisabled() {
      if (this.loading || this.checkingContinuation) {
        return true;
      }

      if ((!this.continuation || this.connecting) && (!this.username.trim() || !this.password.trim())) {
        return true;
      }

      const len = this.code.trim().length;
      return (this.enterCode || (this.connecting && len > 0)) && len !== 6 && len !== 12;
    },
  },
  created() {
    this.staySignedIn = this.currentStaySignedInState();
    this.activating = this.canActivate && this.$route.query?.invite === "1" && !this.checkingContinuation;
    if (!this.$staticDemo) {
      this.loadProviders();
    } else {
      this.checkingContinuation = false;
    }
  },
  mounted() {
    this.$view.enter(this, this.$refs?.form, 'input[value=""], button.action-confirm');

    // Surface an OIDC sign-in failure (e.g. "no access to this instance")
    // stashed by the auth bridge before its full-page redirect. In mounted() so
    // the notification component has already subscribed (its created() runs
    // before any mounted()).
    const messageId = getAppStorage().getItem("session.messageId");
    const authError = getAppStorage().getItem("session.error");
    if (messageId || authError) {
      let messageParams = [];
      const rawParams = getAppStorage().getItem("session.messageParams");
      if (rawParams) {
        try {
          messageParams = JSON.parse(rawParams);
        } catch {
          messageParams = [];
        }
      }
      getAppStorage().removeItem("session.error");
      getAppStorage().removeItem("session.messageId");
      getAppStorage().removeItem("session.messageParams");
      // Render in the current UI locale via the message key (notify.vue applies
      // Tp); the server-rendered string stays as the fallback.
      this.$notify.error(authError, messageId, messageParams);
    }
  },
  unmounted() {
    this.providerRequest.abort();
    this.$view.leave(this);
  },
  methods: {
    // Complete a verified passkey sign-in through the normal session bootstrap.
    onPasskeySignIn(response) {
      if (this.loading || this.providerRequest.signal.aborted || !response?.data?.access_token || !response.data.session_id) {
        return;
      }
      this.loading = true;
      this.applySessionPersistence();
      this.$session.reset();
      this.$session.finishLogin(response);
      this.load();
    },
    async loadProviders() {
      const { signal } = this.providerRequest;
      try {
        const { data } = await $api.get("auth/providers", { signal, timeout: 5000 });
        if (!signal.aborted && Array.isArray(data?.providers)) {
          this.providers = [...new Set(data.providers)].filter((id) => loginProviders.has(id)).map((id) => loginProviders.get(id));
        }
      } catch {
        // Discovery is optional. The shared client reports network errors.
        // Keep password and configured OIDC sign-in available.
      }
      if (this.checkingContinuation && !signal.aborted) {
        this.resumeProviderLogin();
      }
    },
    resumeProviderLogin() {
      const { social, step, flow } = this.$route.query;
      const provider = this.providers.find(({ id }) => id === social);
      this.checkingContinuation = false;

      // A route selects a prompt only. The server validates the single-use
      // flow against its HttpOnly cookie and the requested provider and step.
      if (!provider || !["connect", "passcode", "finish"].includes(step) || typeof flow !== "string" || !/^[\w-]{43}$/.test(flow)) {
        this.endContinuation(true);
        return;
      }
      this.continuation = { provider, step, flow };
      this.enterCode = step === "passcode";
      if (step === "finish") {
        this.onLogin();
      }
    },
    endContinuation(failed = false) {
      this.reset();
      this.continuation = null;
      this.socialError = failed;
      this.$router.replace({ name: "login" });
    },
    async completeProviderLogin() {
      const { provider, step, flow } = this.continuation;
      const data = { step, flow };
      if (step === "connect") {
        data.username = this.username.trim();
        data.password = this.password;
      }
      if (step !== "finish") {
        data.passcode = this.code.trim();
      }

      try {
        this.$session.reset();
        const response = await $api.post(`auth/${provider.id}/complete`, data, {
          headers: { "Content-Type": "application/json" },
          signal: this.providerRequest.signal,
          timeout: 30000,
          // Handle a spent challenge here. The global 401 handler signs out
          // and would discard the return path for a subsequent attempt.
          validateStatus: () => true,
        });
        if (this.providerRequest.signal.aborted) {
          return;
        }
        if (response.status === 200 && response.data?.access_token && response.data?.session_id) {
          this.$session.finishLogin(response);
          this.load();
          return;
        }
      } catch {
        // A network failure can also consume the challenge. Never retry it.
      }
      if (!this.providerRequest.signal.aborted) {
        this.loading = false;
        this.endContinuation(true);
      }
    },
    wallpaper() {
      if (this.wallpaperUri) {
        return `background-image: url(${this.wallpaperUri});`;
      }

      return "";
    },
    load() {
      let homeRoute = this.$router.resolve({
        name: this.$session.getDefaultRoute(),
      });

      this.$session.followLoginRedirectUrl(homeRoute.href);
    },
    reset() {
      this.username = "";
      this.password = "";
      this.showPassword = false;
      this.useRecoveryCode = false;
      this.code = "";
      this.enterCode = false;
    },
    onChangeLanguage() {
      // Return if no language is set or the language has not been changed.
      if (!this.settings?.ui?.language || !this.settings.changed("ui", "language")) {
        return;
      }

      // Reload login page with locale query parameter to change UI language.
      const route = { name: "login", query: { locale: this.settings.ui.language } };
      if (this.continuation) {
        const { provider, step, flow } = this.continuation;
        Object.assign(route.query, { social: provider.id, step, flow });
      }
      window.window.location = this.$router.resolve(route).href;
    },
    onCancel() {
      if (this.loading) {
        return;
      }
      if (this.continuation) {
        this.endContinuation();
        return;
      }
      this.reset();
    },
    onActivate() {
      if (!this.canActivate || this.enterCode || this.loading || this.continuation || this.checkingContinuation) {
        return;
      }
      this.password = "";
      this.showPassword = false;
      this.code = "";
      this.socialError = false;
      this.activated = false;
      this.activating = true;
    },
    onActivated(username) {
      this.reset();
      this.username = username;
      this.activated = true;
      this.activating = false;
      this.$nextTick(() => this.$view.focus(this.$refs.loginPassword));
    },
    onRegister() {
      this.$view.redirect(this.registerUri);
    },
    onUseRecoveryCode() {
      if (!this.useRecoveryCode) {
        this.code = "";
        this.useRecoveryCode = true;
        this.$nextTick(() => {
          this.$view.focus(this.$refs?.code);
        });
      }
    },
    currentStaySignedInState() {
      if (typeof this.$session?.usesSessionStorage === "function") {
        return !this.$session.usesSessionStorage();
      }

      return getAppStorage().getItem("session") !== "true";
    },
    applySessionPersistence() {
      if (this.staySignedIn) {
        this.$session.useLocalStorage();
      } else {
        this.$session.useSessionStorage();
      }
    },
    onLogin() {
      if (this.loginDisabled) {
        return;
      }

      this.socialError = false;
      this.activated = false;
      this.applySessionPersistence();
      this.loading = true;
      if (this.continuation) {
        return this.completeProviderLogin();
      }
      this.$session
        .login(this.username.trim(), this.password.trim(), this.code.trim())
        .then(() => {
          this.load();
        })
        .catch((e) => {
          if (e.response?.data?.code === 32) {
            this.enterCode = true;
            this.$nextTick(() => {
              this.$view.focus(this.$refs?.otp);
            });
          }
          this.loading = false;
        });
    },
    onProviderLogin(id) {
      if (this.providers.some((provider) => provider.id === id)) {
        this.redirectToLogin(`${this.$config.apiUri}/auth/${id}/login`);
      }
    },
    onOidcLogin() {
      if (this.config.ext?.oidc?.enabled) {
        this.redirectToLogin(this.config.ext.oidc.loginUri);
      }
    },
    redirectToLogin(uri) {
      if (this.loading || this.enterCode || this.checkingContinuation || this.continuation) {
        return;
      }

      if (uri) {
        this.applySessionPersistence();
        this.loading = true;
        // Arm the per-tab OIDC attempt guard (not the post-login redirect loop
        // guard): a failed or abandoned roundtrip then falls back to the form via
        // consumeOidcAttempt instead of auto-redirecting again, while a stored deep
        // link or Portal return_to survives for the authenticated return trip.
        this.$session.markOidcAttempt();
        this.$session.followRedirect(uri);
      } else {
        this.$notify.warn(this.$gettext("Missing or invalid configuration"));
      }
    },
  },
};
</script>

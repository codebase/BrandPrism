<template>
  <section v-if="allowed" class="sign-in" :aria-busy="busy">
    <p v-if="!secure" role="alert">{{ $gettext("Use HTTPS or localhost to manage sign-in methods.") }}</p>
    <template v-else-if="!loaded">
      <p v-if="busy" role="status">{{ $gettext("Checking sign-in methods…") }}</p>
      <template v-else>
        <p role="alert">{{ error }}</p>
        <button type="button" @click="load">{{ $gettext("Retry") }}</button>
      </template>
    </template>
    <template v-else-if="!provider">
      <p v-if="hosted">{{ $gettext("BrandPrism manages these connections. Members can link an available sign-in method after activating their account.") }}</p>
      <p v-else-if="storageError" role="alert">{{ $gettext("The server couldn’t read the saved connections. Check the credential store and its encryption key.") }}</p>
      <p v-else-if="!editable">{{ $gettext("Sign-in settings are read-only. Check the server configuration before making changes.") }}</p>
      <p v-else>{{ $gettext("Choose how existing members sign in. Connecting a provider keeps passwords and two-factor checks in place.") }}</p>
      <p v-if="!hosted && localIP" class="note">{{ $gettext("For passkeys and easier Microsoft setup, configure the site address with localhost instead of 127.0.0.1. Reopen the app at that address before registering providers.") }}</p>
      <div class="providers">
        <component
          :is="canEdit(item) ? 'button' : 'div'"
          v-for="item in providers"
          :key="item.id"
          :type="canEdit(item) ? 'button' : undefined"
          class="row"
          :data-provider="item.id"
          @click="open(item)"
        >
          <span class="logo" aria-hidden="true">
            <img v-if="item.icon" :src="`${$config.staticUri}/brands/${item.icon}.svg`" alt="" width="22" height="22" />
            <span v-else class="microsoft"></span>
          </span>
          <strong>{{ item.name }}</strong>
          <span :class="['status', { enabled: item.enabled }]">{{ status(item) }}</span>
          <i v-if="canEdit(item)" class="mdi mdi-chevron-right" aria-hidden="true"></i>
        </component>
        <div v-if="oidc" class="row">
          <i class="mdi mdi-key-outline logo" aria-hidden="true"></i>
          <strong>{{ oidc.provider || $gettext("OpenID Connect") }}</strong>
          <span class="status enabled">{{ $gettext("Server Managed") }}</span>
        </div>
      </div>
      <p v-if="!hosted && providers.some(item => item.managed)" class="note">{{ $gettext("Server-managed methods use deployment credentials. Change those credentials on the server.") }}</p>
      <router-link v-if="$config.feature('account')" to="/settings/account" class="account">
        {{ $gettext("Manage My Account") }} <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
      </router-link>
    </template>
    <div v-else class="setup" @keydown.esc.exact="cancel">
      <div class="heading">
        <span class="logo" aria-hidden="true">
          <img v-if="provider.icon" :src="`${$config.staticUri}/brands/${provider.icon}.svg`" alt="" width="22" height="22" />
          <span v-else class="microsoft"></span>
        </span>
        <h2 ref="heading" tabindex="-1">{{ provider.name }}</h2>
        <button type="button" class="close" :disabled="busy" :aria-label="$gettext('Back to Sign-In Methods')" @click="close">
          <i class="mdi mdi-close" aria-hidden="true"></i>
        </button>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-if="notice" role="status" class="notice">{{ notice }}</p>
      <form v-if="editing" autocomplete="off" @submit.prevent="save">
        <h3>{{ $gettext("Register BrandPrism") }}</h3>
        <p>{{ provider.guide }}</p>
        <a :href="provider.portal" class="external" rel="noopener noreferrer" target="_blank">
          {{ provider.console }} <i class="mdi mdi-arrow-top-right" aria-hidden="true"></i>
        </a>
        <div v-for="field in registration" :key="field.label" class="address">
          <span>{{ field.label }}</span>
          <div>
            <code class="text-selectable" dir="ltr">{{ field.value }}</code>
            <button type="button" :aria-label="$gettext('Copy %{label}', { label: field.label })" @click="$util.copyText(field.value)">
              <i class="mdi mdi-content-copy" aria-hidden="true"></i>
            </button>
          </div>
        </div>
        <h3>{{ $gettext("Enter Credentials") }}</h3>
        <div class="fields">
          <label>
            {{ microsoft ? $gettext("Application (Client) ID") : $gettext("Client ID") }}
            <input v-model.trim="clientId" name="clientId" dir="ltr" required type="text" maxlength="512" spellcheck="false" autocapitalize="none" :disabled="busy" />
          </label>
          <label v-if="microsoft">
            {{ $gettext("Directory (Tenant) ID") }}
            <input v-model.trim="tenantId" name="tenantId" dir="ltr" required type="text" maxlength="36" spellcheck="false" autocapitalize="none" :disabled="busy" />
          </label>
          <label class="wide">
            {{ microsoft ? $gettext("Client Secret Value") : $gettext("Client Secret") }}
            <input ref="secret" name="clientSecret" dir="ltr" required type="password" autocomplete="new-password" maxlength="2048" spellcheck="false" :disabled="busy" />
          </label>
        </div>
        <p class="note">{{ $gettext("The server saves the credentials with sign-in off. You’ll visit %{name} to test them before enabling access.", { name: provider.name }) }}</p>
        <footer>
          <button type="button" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
          <button type="submit" class="proceed" :disabled="busy">{{ $gettext("Save & Test") }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i></button>
        </footer>
      </form>
      <template v-else-if="confirming">
        <h3>{{ confirming === "delete" ? $gettext("Remove Credentials?") : $gettext("Disable Sign-In?") }}</h3>
        <p v-if="confirming === 'delete'">{{ $gettext("BrandPrism will forget these credentials. To revoke the secret, also delete it in %{name}.", { name: provider.console }) }}</p>
        <p v-else>{{ $gettext("Members will need another sign-in method. Existing sessions will stay active.") }}</p>
        <footer>
          <button type="button" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
          <button type="button" class="destructive" :disabled="busy" @click="confirm">
            {{ confirming === "delete" ? $gettext("Remove Credentials") : $gettext("Disable Sign-In") }}
          </button>
        </footer>
      </template>
      <template v-else>
        <h3 v-if="provider.enabled" class="notice">{{ $gettext("Sign-In Enabled") }}</h3>
        <h3 v-else-if="provider.tested">{{ $gettext("Ready to Enable") }}</h3>
        <h3 v-else>{{ $gettext("Test Your Connection") }}</h3>
        <p v-if="provider.enabled">{{ $gettext("Members can now connect their %{name} account. Disable sign-in before replacing credentials.", { name: provider.name }) }}</p>
        <p v-else-if="provider.tested">{{ $gettext("The connection test passed. Enable %{name} to show it on the sign-in page.", { name: provider.name }) }}</p>
        <p v-else>{{ $gettext("Your credentials are saved. Sign in with %{name} to verify the connection. This test won’t link your account.", { name: provider.name }) }}</p>
        <dl>
          <dt>{{ $gettext("Client ID") }}</dt><dd dir="ltr">{{ provider.clientId }}</dd>
          <template v-if="microsoft"><dt>{{ $gettext("Tenant ID") }}</dt><dd dir="ltr">{{ provider.tenantId }}</dd></template>
          <dt>{{ $gettext("Callback URL") }}</dt><dd dir="ltr">{{ provider.callbackUrl }}</dd>
        </dl>
        <footer>
          <button v-if="provider.enabled" type="button" class="danger" :disabled="busy" @click="ask('disable')">{{ $gettext("Disable") }}</button>
          <template v-else>
            <button type="button" class="danger" :disabled="busy" @click="ask('delete')">{{ $gettext("Remove") }}</button>
            <button type="button" :disabled="busy" @click="edit">{{ $gettext("Edit") }}</button>
          </template>
          <button type="button" :disabled="busy" :class="{proceed: !provider.tested && !provider.enabled}" @click="test">{{ $gettext("Test Connection") }}</button>
          <button v-if="provider.tested && !provider.enabled" type="button" :disabled="busy" class="proceed" @click="enable">{{ $gettext("Enable") }}</button>
          <button v-if="provider.enabled" type="button" :disabled="busy" class="proceed" @click="close">{{ $gettext("Done") }}</button>
        </footer>
      </template>
    </div>
  </section>
</template>

<script>
import { canManageSignIn } from "component/admin/access";
import { secureOrigin } from "page/settings/backup.vue";

const guid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

// testDestination accepts only the provider's own authorization endpoint for this exact callback.
export function testDestination(value, provider) {
  const url = new URL(value);
  const expected = {
    google: "https://accounts.google.com/o/oauth2/v2/auth",
    microsoft: "https://login.microsoftonline.com/" + provider.tenantId.toLowerCase() + "/oauth2/v2.0/authorize",
    github: "https://github.com/login/oauth/authorize",
  };
  if (url.origin + url.pathname !== expected[provider.id] || url.username || url.password || url.hash ||
      url.searchParams.get("redirect_uri") !== provider.callbackUrl || url.searchParams.get("client_id") !== provider.clientId) {
    throw new Error("Unexpected sign-in destination");
  }
  return url.href;
}

export default {
  name: "AdminSignIn",
  data() {
    return {
      secure: secureOrigin(window.location), controller: null, loaded: false, editable: false, hostedServer: false, storageError: false, providers: [],
      selected: "", clientId: "", tenantId: "", editing: false, confirming: "", error: "", notice: "",
    };
  },
  computed: {
    allowed() {
      return canManageSignIn(this.$config, this.$session, this.$staticDemo);
    },
    hosted() {
      return this.hostedServer || this.$config.values.workspace?.hosted === true;
    },
    busy() {
      return !!this.controller;
    },
    oidc() {
      const oidc = this.$config.values.ext?.oidc;
      return oidc?.enabled ? oidc : null;
    },
    provider() {
      return this.providers.find((p) => p.id === this.selected);
    },
    localIP() {
      return window.location.hostname === "127.0.0.1";
    },
    microsoft() {
      return this.selected === "microsoft";
    },
    // directory keeps provider names and all outbound console links independent of URL input.
    directory() {
      return [
        {
          id: "google", name: "Google", icon: "google-color",
          portal: "https://console.cloud.google.com/auth/clients", console: this.$gettext("Google Cloud Console"),
          guide: this.$gettext("In Google Auth Platform, configure your audience and test users. Create a Web application client and add this authorized redirect URI."),
        },
        {
          id: "microsoft", name: "Microsoft",
          portal: "https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade", console: this.$gettext("Microsoft Entra"),
          guide: this.$gettext("Register a single-tenant application with a Web redirect URI. In Certificates & secrets, create a client secret and copy its value."),
        },
        {
          id: "github", name: "GitHub", icon: "github",
          portal: "https://github.com/settings/applications/new", console: this.$gettext("GitHub Developer Settings"),
          guide: this.$gettext("Create an OAuth app using the addresses below. Generate a client secret. Leave device flow off."),
        },
      ];
    },
    // registration derives the GitHub homepage from the installation path, including proxy prefixes.
    registration() {
      const url = this.provider.callbackUrl;
      const callback = { label: this.$gettext("Redirect URI"), value: url };
      if (this.selected !== "github") {
        return [callback];
      }
      return [
        { label: this.$gettext("Homepage URL"), value: url.slice(0, -"api/v1/auth/github/callback".length) },
        { label: this.$gettext("Authorization Callback URL"), value: url },
      ];
    },
  },
  mounted() {
    this.load();
  },
  beforeUnmount() {
    this.controller?.abort();
    this.clearForm();
  },
  methods: {
    // canEdit respects host-managed credentials, locked deployments and current privileges.
    canEdit(item) {
      return this.allowed && this.secure && !this.hosted && this.editable && !item.managed;
    },
    // status distinguishes an unfinished setup from working and operator-managed methods.
    status(item) {
      if (item.enabled) {
        return item.managed && !this.hosted ? this.$gettext("Server Managed") : this.$gettext("Enabled");
      }
      if (this.hosted) {
        return this.$gettext("Unavailable");
      }
      if (item.managed) {
        return this.$gettext("Check Server");
      }
      if (item.configured) {
        return item.tested ? this.$gettext("Disabled") : this.$gettext("Needs Test");
      }
      return this.canEdit(item) ? this.$gettext("Set Up") : this.$gettext("Off");
    },
    // focusHeading places keyboard users at the start of the new step.
    focusHeading() {
      this.$nextTick(() => this.$refs.heading?.focus());
    },
    // clearForm erases the one-time secret before navigation or a request.
    clearForm() {
      if (this.$refs.secret) {
        this.$refs.secret.value = "";
      }
      this.tenantId = this.clientId = "";
      this.editing = false;
    },
    // open chooses a provider without starting any sign-in or making changes.
    open(item) {
      if (this.busy || !this.canEdit(item)) {
        return;
      }
      this.selected = item.id;
      this.error = this.notice = "";
      this.editing = !item.configured;
      this.focusHeading();
    },
    // close returns focus to the originating method.
    close() {
      if (this.busy) {
        return;
      }
      const id = this.selected;
      this.clearForm();
      this.selected = this.error = this.notice = this.confirming = "";
      this.$nextTick(() => this.$el.querySelector?.('[data-provider="' + id + '"]')?.focus());
    },
    // cancel abandons an edit or confirmation without discarding saved settings.
    cancel() {
      if (this.busy) {
        return;
      }
      if (!this.provider.configured || (!this.confirming && !this.editing)) {
        return this.close();
      }
      this.clearForm();
      this.confirming = this.notice = this.error = "";
      this.focusHeading();
    },
    // edit requires a fresh secret when changing a disabled configuration.
    edit() {
      if (this.busy || this.provider.enabled) {
        return;
      }
      this.clientId = this.provider.clientId;
      this.tenantId = this.provider.tenantId;
      this.error = this.notice = "";
      this.editing = true;
      this.focusHeading();
    },
    // ask pauses destructive actions for explicit confirmation.
    ask(action) {
      this.confirming = action;
      this.error = this.notice = "";
      this.focusHeading();
    },
    // confirm sends the confirmed change against the current provider only.
    async confirm() {
      const remove = this.confirming === "delete";
      if (!remove && this.confirming !== "disable") {
        return;
      }
      if (!await this.request(remove ? "DELETE" : "PUT", remove ? {} : this.toggleBody(false))) {
        return;
      }
      if (remove) {
        this.close();
      } else {
        this.cancel();
      }
    },
    // toggleBody retains the existing secret when changing availability.
    toggleBody(enabled) {
      const { clientId, tenantId } = this.provider;
      return { clientId, tenantId, enabled };
    },
    // enable requires trusted server evidence of a successful test.
    async enable() {
      if (!this.provider.tested || this.provider.enabled) {
        return;
      }
      if (await this.request("PUT", this.toggleBody(true))) {
        this.focusHeading();
      }
    },
    // save persists a disabled draft, then initiates the explicit test.
    async save() {
      if (this.busy || !this.editing || !this.canEdit(this.provider)) {
        return;
      }
      const clientSecret = this.$refs.secret.value.trim();
      this.$refs.secret.value = "";
      if (this.microsoft && (!guid.test(this.tenantId) || !guid.test(this.clientId))) {
        this.error = this.$gettext("Enter the application and directory IDs as Microsoft GUIDs. Re-enter your secret before testing.");
        return;
      }
      if (!/^[A-Za-z0-9._-]{1,512}$/.test(this.clientId) || !/^[!-~]{1,2048}$/.test(clientSecret)) {
        this.error = this.$gettext("Check the client ID and re-enter your client secret.");
        return;
      }
      if (!await this.request("PUT", { clientId: this.clientId, tenantId: this.tenantId, clientSecret, enabled: false })) {
        return;
      }
      this.clearForm();
      this.focusHeading();
      await this.test();
    },
    // test starts a real provider round trip without authenticating the administrator as a new user.
    test() {
      if (!this.provider.configured) {
        return;
      }
      return this.request("POST", {});
    },
    // load uses the callback query to reopen a panel only. The server reports the actual test result.
    async load() {
      if (!await this.request("GET")) {
        return;
      }
      const { test, result } = this.$route.query;
      const item = this.providers.find((p) => p.id === test);
      if (!item?.configured || !this.canEdit(item)) {
        return;
      }
      this.open(item);
      if (result === "success" && item.tested && item.enabled) {
        this.notice = this.$gettext("The connection test passed.");
      }
      if (result === "error") {
        this.error = this.$gettext("The connection test failed or was canceled. Check the callback URL and credentials, then try again.");
      }
      this.$router.replace({ path: this.$route.path });
    },
    // apply retains only explicitly permitted fields, never server credentials.
    apply(data) {
      if (!Array.isArray(data?.providers) || typeof data.editable !== "boolean") {
        throw new Error("Unavailable");
      }
      this.providers = this.directory.map((entry) => {
        const row = data.providers.find((p) => p.id === entry.id);
        const callback = new URL(this.$config.apiUri + "/auth/" + entry.id + "/callback", window.location.href);
        if (!row || callback.origin !== window.location.origin || row.callbackUrl !== callback.href) {
          throw new Error("Invalid callback");
        }
        return {
          ...entry, callbackUrl: row.callbackUrl, clientId: row.clientId || "", tenantId: row.tenantId || "",
          managed: row.managed !== false, configured: row.configured === true, enabled: row.enabled === true, tested: row.tested === true,
        };
      });
      this.hostedServer = data.hosted === true;
      this.storageError = data.storageError === true;
      this.editable = data.editable && !this.storageError;
      this.loaded = true;
    },
    // request never passes secrets to shared request loggers or follows a redirect with credentials.
    async request(method, payload) {
      const item = this.provider;
      if (!this.secure || !this.allowed || this.busy || (method !== "GET" && (!item || !this.canEdit(item)))) {
        return false;
      }
      const controller = new AbortController();
      this.controller = controller;
      this.error = this.notice = "";
      try {
        const path = method === "GET" ? "" : "/" + item.id + (method === "POST" ? "/test" : "");
        const response = await fetch(this.$config.apiUri + "/admin/sign-in" + path, {
          method, body: payload && JSON.stringify(payload), signal: controller.signal,
          mode: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json", "X-Auth-Token": this.$session.getAuthToken() },
        });
        if (!response.ok) {
          if (response.status === 409) {
            this.error = this.$gettext("These settings changed. Reload the page and check the saved connection.");
          }
          if (response.status === 403) {
            this.error = this.$gettext("Sign in as a library administrator using the configured site address.");
          }
          if (response.status === 400) {
            this.error = this.$gettext("Check the client ID, tenant ID and secret, then try again.");
          }
          throw new Error("Failed");
        }
        const result = await response.json();
        if (controller.signal.aborted || !this.allowed) {
          return false;
        }
        if (method === "POST") {
          window.location.assign(testDestination(result.url, item));
        } else {
          this.apply(result);
        }
        return true;
      } catch {
        if (!controller.signal.aborted && !this.error) {
          this.error = method === "GET"
            ? this.$gettext("Unable to load sign-in methods. Check the server version and site address.")
            : this.$gettext("Unable to update this connection. Check the settings and try again.");
        }
        return false;
      } finally {
        this.controller = null;
      }
    },
  },
};
</script>

<style scoped>
.sign-in { container-type: inline-size; }
.sign-in p { color: var(--faint); font: inherit; letter-spacing: inherit; margin: 0; }
.sign-in .note { font-size: 14px; margin-top: 15px; }
.sign-in .notice, .status.enabled { color: var(--success); }
.sign-in [role="alert"] { color: var(--danger); margin: 10px 0; }
button, .external, .account { display: inline-flex; align-items: center; gap: 5px; font-size: 14px; font-weight: 550; }
button { justify-content: center; min-height: 41px; border-radius: 11px; padding: 7px 15px; background: var(--fill); color: var(--ink); }
button:hover:not(:disabled) { background: var(--rule); }
button:disabled { opacity: .52; cursor: wait; }
.proceed, .proceed:hover:not(:disabled) { color: var(--paper); background: var(--ink); }
.destructive, .destructive:hover:not(:disabled) { background: #b4231c; color: white; }
.proceed:hover:not(:disabled), .destructive:hover:not(:disabled) { opacity: .88; }
.danger { color: var(--danger); background: transparent; margin-inline-end: auto; }
.account, .external { min-height: 42px; color: var(--accent); margin-top: 5px; }
:is(a, button, input):focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.providers, .setup { border-radius: 18px; border: 1px solid var(--rule); }
.providers { margin: 23px 0 10px; }
.row, .heading { display: flex; align-items: center; width: 100%; gap: 12px; }
.row { padding: 15px 19px; min-height: 66px; color: var(--ink); background: transparent; font-size: 16px; border-radius: 0; text-align: start; }
.row:first-child { border-radius: 17px 17px 0 0; }
.row:last-child { border-radius: 0 0 17px 17px; }
.row + .row { border-top: 1px solid var(--rule); }
.row strong { font-weight: 570; margin-inline-end: auto; }
.row i { color: var(--faint); font-size: 19px; }
:dir(rtl) i.mdi-chevron-right { transform: scaleX(-1); }
.status { font-size: 14px; color: var(--faint); font-weight: 500; text-align: end; }
button.row .status:not(.enabled) { color: var(--accent); }
.logo { flex: none; display: grid; place-items: center; width: 30px; height: 30px; font-size: 19px; }
.logo img { background: white; border-radius: 10px; width: 30px; height: 30px; padding: 4px; }
.microsoft { width: 21px; height: 21px; background: linear-gradient(#f25022 0 0) top left, linear-gradient(#7fba00 0 0) top right, linear-gradient(#00a4ef 0 0) bottom left, linear-gradient(#ffb900 0 0) bottom right; background-size: 47.6% 47.6%; background-repeat: no-repeat; }
.setup { padding: clamp(16px, 4vw, 27px); }
.heading { padding-bottom: 15px; border-bottom: 1px solid var(--rule); }
.heading h2 { font-size: 23px; font-weight: 620; line-height: 1.25; letter-spacing: -.032em; margin: 0; outline: none; }
.close { margin-inline-start: auto; border-radius: 50%; font-size: 18px; width: 38px; min-height: 38px; padding: 0; }
h3 { color: var(--ink); margin: 23px 0 5px; font-weight: 600; font-size: 18px; line-height: 1.35; letter-spacing: -.025em; }
.fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%,230px),1fr)); gap: 14px; margin-top: 12px; }
.wide { grid-column: 1 / -1; }
label, .address { display: grid; gap: 5px; font-weight: 540; font-size: 14px; }
.address { margin-top: 5px; }
.address div, input { width: 100%; min-width: 0; background: var(--fill); border-radius: 11px; color: var(--ink); }
.address div { display: flex; align-items: center; gap: 6px; padding: 2px 3px 2px 13px; }
.address code { flex: 1; font-size: 13px; user-select: all; padding: 6px 0; }
.address button { padding: 0; background: none; width: 41px; font-size: 18px; }
input { font-size: 16px; font-weight: 400; padding: 11px 13px; }
dl { margin: 17px 0 0; display: grid; gap: 9px 16px; grid-template-columns: auto 1fr; font-size: 14px; }
dt { color: var(--faint); }
dd { margin: 0; user-select: text; }
footer { margin-top: 23px; display: flex; justify-content: flex-end; align-items: center; gap: 8px; flex-wrap: wrap; }
@container (max-width: 480px) {
  .row { padding: 13px 12px; gap: 8px; }
  button { min-height: 44px; }
  footer button { flex: auto; }
  dl { grid-template-columns: 1fr; gap: 1px; }
  dd { margin-bottom: 9px; }
}
</style>

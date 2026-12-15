<template>
  <section v-if="methods.length || message" class="sign-in-methods" aria-labelledby="linked-methods">
    <h3 id="linked-methods">{{ $gettext("Sign-In Methods") }}</h3>
    <p v-if="message" role="status">{{ message }}</p>
    <p v-if="readOnly" class="readonly">{{ $gettext("This library is read-only. You can disconnect existing methods.") }}</p>
    <div v-for="item in methods" :key="item.id" class="method">
      <div class="identity">
        <i class="mdi" :class="'mdi-' + item.id" aria-hidden="true"></i>
        <div><strong>{{ names[item.id] }}</strong>
          <p>{{ item.linked ? (item.enabled ? $gettext("Connected") : $gettext("Disabled by your administrator")) : $gettext("Available") }}</p>
        </div>
        <button v-if="active !== item.id && (item.linked || !readOnly)" type="button" :disabled="busy" @click="choose(item)">
          {{ item.linked ? $gettext("Disconnect") : $gettext("Connect") }}
        </button>
      </div>
      <div v-if="active === item.id" class="confirm" @keydown.enter.stop.prevent="confirm(item)" @keydown.esc.stop.prevent="cancel">
        <p>{{ item.linked ? $gettext("Disconnect this sign-in method? Your existing sessions will stay signed in.") : $gettext("Confirm that you chose your own account. Enter your BrandPrism password to finish connecting.") }}</p>
        <label>{{ $gettext("Password") }}<input v-model="password" type="password" autocomplete="current-password" :disabled="busy" /></label>
        <label v-if="mfa">{{ $gettext("Verification or Recovery Code") }}<input v-model="passcode" autocomplete="one-time-code" maxlength="12" :disabled="busy" /></label>
        <div class="controls">
          <button type="button" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
          <button type="button" class="confirm-action" :disabled="busy || !password || (mfa && !passcode)" @click="confirm(item)">{{ $gettext("Confirm") }}</button>
        </div>
      </div>
    </div>
    <small v-if="methods.some(item => item.linked)">{{ $gettext("Changing your password removes linked sign-in methods and passkeys.") }}</small>
  </section>
</template>
<script>
const providers = { google: "Google", microsoft: "Microsoft", github: "GitHub" };

export default {
  name: "SignInMethods",
  data() {
    return { names: providers, methods: [], message: "", active: "", flow: "", password: "", passcode: "", mfa: false, busy: false, controller: new AbortController() };
  },
  computed: {
    readOnly() {
      return this.$config.values?.readonly === true || this.$config.values?.workspace?.writable === false;
    },
  },
  mounted() {
    window.addEventListener("pagehide", this.cancel);
    this.refresh(true);
  },
  beforeUnmount() {
    window.removeEventListener("pagehide", this.cancel);
    this.controller.abort();
    this.cancel();
  },
  methods: {
    // Keep credentials outside the shared HTTP client's debug interceptor.
    async request(path = "", method = "GET", body) {
      const response = await fetch(this.$config.apiUri + "/auth/account" + path, {
        method, mode: "same-origin", cache: "no-store", redirect: "error", credentials: "same-origin",
        signal: this.controller.signal, headers: { "Content-Type": "application/json", "X-Auth-Token": this.$session.getAuthToken() },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(String(response.status));
      }
      if (response.status !== 204) {
        return response.json();
      }
    },
    // Only accept callback prompts for a known and available provider. Nothing links automatically.
    async refresh(initial = false) {
      const { connect, challenge } = this.$route.query || {};
      if (initial && connect) {
        const query = { ...this.$route.query };
        delete query.connect;
        delete query.challenge;
        this.$router.replace({ path: this.$route.path, query });
      }
      try {
        const data = await this.request();
        this.methods = data.methods.filter(item => Object.hasOwn(providers, item.id));
        this.mfa = data.mfa === true;
        if (initial && connect) {
          if (!this.readOnly && this.methods.some(item => item.id === connect && !item.linked && item.enabled) && typeof challenge === "string" && /^[\w-]{43}$/.test(challenge)) {
            this.flow = challenge;
            this.active = connect;
            this.$nextTick(() => this.$el?.querySelector?.(".confirm input")?.focus());
          } else {
            this.message = this.$gettext("Connection canceled or unavailable. Choose a method to try again.");
          }
        }
      } catch {
        this.message = this.$gettext("Sign-in methods are unavailable. Check your connection or contact your administrator.");
      }
    },
    // Begin a session-bound exchange or request confirmation for a disconnect.
    async choose(item) {
      if (!item.linked && this.readOnly) {
        return;
      }
      this.cancel();
      this.message = "";
      if (item.linked) {
        this.active = item.id;
        this.$nextTick(() => this.$el?.querySelector?.(".confirm input")?.focus());
        return;
      }
      this.busy = true;
      try {
        const { url } = await this.request("/" + item.id + "/start", "POST", {});
        const target = new URL(url);
        const direct = {
          google: target.origin === "https://accounts.google.com" && target.pathname === "/o/oauth2/v2/auth",
          github: target.origin === "https://github.com" && target.pathname === "/login/oauth/authorize",
          microsoft: target.origin === "https://login.microsoftonline.com" && /^\/(?:[a-f\d-]{36}|organizations)\/oauth2\/v2\.0\/authorize$/.test(target.pathname),
        };
        const managed = item.managedOrigin && item.managedOrigin === target.origin && target.pathname === "/authorize/" + item.id;
        if (target.protocol !== "https:" || target.username || target.password || target.hash || !(direct[item.id] || managed)) {
          throw new Error();
        }
        window.location.assign(target.href);
      } catch {
        this.message = this.$gettext("Could not start sign-in. Please try again.");
      } finally {
        this.busy = false;
      }
    },
    // Confirm each sensitive change with fresh local proof.
    async confirm(item) {
      if (this.active !== item.id || (!item.linked && (this.readOnly || !this.flow))) {
        return;
      }
      if (this.busy || !this.password || (this.mfa && !this.passcode)) {
        return;
      }
      this.busy = true;
      try {
        await this.request("/" + item.id + (item.linked ? "" : "/confirm"), item.linked ? "DELETE" : "POST",
          { flow: this.flow, password: this.password, passcode: this.passcode.trim() });
        this.message = item.linked ? this.$gettext("Sign-in method disconnected.") : this.$gettext("Sign-in method connected.");
        this.cancel();
        await this.refresh();
      } catch (error) {
        if (error.message === "403") {
          this.message = this.$gettext("Check your password and verification code.");
        } else {
          this.cancel();
          this.message = this.$gettext("Could not update sign-in. Try connecting again or check if the account is already in use.");
        }
      } finally {
        this.password = this.passcode = "";
        this.busy = false;
      }
    },
    // Forget pending credentials on cancel, navigation and back-forward cache entry.
    cancel() {
      this.active = this.flow = this.password = this.passcode = "";
    },
  },
};
</script>
<style scoped>
.sign-in-methods { margin: 4px 0 20px; border: 1px solid rgba(var(--v-theme-on-background), .12); border-radius: 17px; padding: 16px 18px 5px; }
h3 { font-size: 16px; font-weight: 600; }
.method + .method { border-top: 1px solid rgba(var(--v-theme-on-background), .1); }
.identity, .controls { display: flex; align-items: center; gap: 12px; padding-block: 12px; flex-wrap: wrap; }
.identity i { font-size: 22px; }
.identity strong { font-size: 15px; font-weight: 560; }
p, small { font-size: 13px; line-height: 1.45; color: rgba(var(--v-theme-on-background), .7); }
small { display: block; margin-bottom: 10px; }
button, input { background: rgba(var(--v-theme-on-background), .065); border-radius: 10px; font-size: 14px; min-height: 40px; padding: 8px 14px; color: inherit; }
button:disabled { opacity: .5; }
.identity button { margin-inline-start: auto; }
.confirm { max-width: 460px; }
label, input { display: block; width: 100%; margin-top: 8px; }
label { font-size: 14px; }
.controls { justify-content: flex-end; }
.confirm-action { background: #0065cf; color: white; }
</style>

<template>
  <form class="auth-login-form activation" method="post" autocomplete="off" @submit.prevent="activate" @keydown.esc="cancel">
    <v-card color="surface" class="auth-login-box pa-1">
      <v-card-text>
        <p-auth-header />
        <h2>{{ $gettext("Activate Account") }}</h2>
        <template v-if="secure">
          <p>{{ $gettext("Enter your workspace username and the 48-character code from your invitation.") }}</p>
          <label>
            {{ $gettext("Username") }}
            <input ref="username" v-model="username" name="username" required autocomplete="username" autocapitalize="none" spellcheck="false" :disabled="busy" />
          </label>
          <p v-if="username && !validUsername" class="invalid">{{ $gettext("Use the lowercase username from your invitation.") }}</p>
          <label>
            {{ $gettext("Activation Code") }}
            <input ref="code" v-model="code" type="password" name="code" required autocomplete="one-time-code" autocapitalize="none" spellcheck="false" :disabled="busy" />
          </label>
          <p v-if="code && !validCode" class="invalid">{{ $gettext("Check that the code has 48 digits or lowercase letters from a to f.") }}</p>
          <label>
            {{ $gettext("New Password") }}
            <input v-model="password" type="password" name="password" required autocomplete="new-password" aria-describedby="password-guide" :aria-invalid="!!password && !validPassword" :disabled="busy" />
          </label>
          <p id="password-guide" :class="{ invalid: password && !validPassword }">
            {{ password && password === code.trim() ? $gettext("Choose a password different from your activation code.") : $gettext("Use at least 14 characters, up to 64 UTF-8 bytes, with no spaces at either end.") }}
          </p>
          <p v-if="error" class="invalid" role="alert">{{ error }}</p>
          <v-btn type="submit" block class="activate-submit" color="highlight" variant="flat" :disabled="!ready" :loading="busy">
            {{ $gettext("Activate Account") }}
          </v-btn>
        </template>
        <p v-else role="alert">{{ $gettext("Open this workspace over HTTPS or on localhost to activate your account.") }}</p>
        <v-btn type="button" block variant="text" class="activate-cancel mt-2" @click="cancel">
          {{ $gettext("Back to Sign In") }}
        </v-btn>
      </v-card-text>
    </v-card>
  </form>
</template>

<script>
import PAuthHeader from "component/auth/header.vue";
import { secureOrigin } from "page/settings/backup.vue";

export default {
  name: "WorkspaceActivation",
  components: { PAuthHeader },
  props: { initialUsername: { type: String, default: "" } },
  emits: ["activated", "cancel"],
  data() {
    return {
      secure: secureOrigin(window.location),
      username: this.initialUsername.trim(),
      code: "",
      password: "",
      error: "",
      request: null,
    };
  },
  computed: {
    busy() {
      return !!this.request;
    },
    validUsername() {
      return /^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(this.username.trim());
    },
    validCode() {
      return /^[a-f0-9]{48}$/.test(this.code.trim());
    },
    validPassword() {
      return this.password !== this.code.trim() && this.password === this.password.trim() &&
        !/^\p{White_Space}|\p{White_Space}$|[\0\r\n\p{Cs}]/u.test(this.password) &&
        Array.from(this.password).length >= 14 && new TextEncoder().encode(this.password).length <= 64;
    },
    ready() {
      return this.secure && (this.$config.values.workspaceEnrollment === true || this.$route.query?.invite === "1") && !this.busy &&
        this.validUsername && this.validCode && this.validPassword;
    },
  },
  mounted() {
    window.addEventListener("pagehide", this.clear);
    this.$refs[this.username ? "code" : "username"]?.focus();
  },
  beforeUnmount() {
    window.removeEventListener("pagehide", this.clear);
    this.clear();
  },
  methods: {
    clear() {
      this.request?.abort();
      this.password = "";
      this.code = "";
    },
    cancel() {
      this.clear();
      this.$emit("cancel");
    },
    async activate() {
      if (!this.ready) {
        return;
      }
      this.error = "";
      const request = new AbortController();
      this.request = request;
      const username = this.username.trim();
      try {
        // Keep activation secrets out of the shared request logger, including in debug mode.
        const pending = fetch(this.$config.apiUri + "/workspace/activate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username, code: this.code.trim(), password: this.password }),
          signal: request.signal,
          mode: "same-origin",
          credentials: "omit",
          cache: "no-store",
          redirect: "error",
        });
        this.password = "";
        this.code = "";
        const response = await pending;
        if (request.signal.aborted) {
          return;
        }
        if (response.status === 204) {
          this.$emit("activated", username);
          return;
        }
        await response.body?.cancel();
        this.error = response.status === 429
          ? this.$gettext("Too many attempts. Wait a few minutes before trying again.")
          : this.$gettext("Check your username and code. If the code expired, request a new one from your workspace admin or setup contact.");
      } catch {
        if (!request.signal.aborted) {
          this.error = this.$gettext("Could not confirm activation. Check your connection and try signing in before using the code again.");
        }
      } finally {
        this.password = "";
        this.code = "";
        this.request = null;
      }
    },
  },
};
</script>

<style scoped>
h2 { text-align: center; font-size: 1.3rem; letter-spacing: -0.025em; }
p { margin: 8px 0 16px; color: rgb(var(--v-theme-secondary)); font-size: 0.88rem; line-height: 1.45; }
label { display: grid; gap: 5px; margin-top: 14px; font-size: 0.9rem; font-weight: 550; }
input {
  width: 100%;
  min-width: 0;
  padding: 11px 13px;
  font-size: 1rem;
  font-weight: 400;
  border: 1px solid rgba(var(--v-theme-on-surface), 0.2);
  background: rgb(var(--v-theme-surface));
  border-radius: 11px;
}
input:focus-visible { outline: 2px solid rgb(var(--v-theme-primary)); outline-offset: 1px; }
.invalid { color: rgb(var(--v-theme-error)); }
</style>

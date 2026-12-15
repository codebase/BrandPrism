<template>
  <div v-if="available" class="auth-providers passkey-option">
    <v-btn block type="button" variant="outlined" class="action-passkey" :disabled="disabled || busy" :loading="busy" @click="signIn">
      <v-icon class="provider-icon" aria-hidden="true">mdi-fingerprint</v-icon>
      {{ $gettext("Sign in with a passkey") }}
    </v-btn>
    <p v-if="error" role="alert" class="text-error text-body-2 text-center">{{ error }}</p>
    <div v-if="standalone" class="auth-separator">{{ $gettext("or") }}</div>
    <v-dialog :model-value="verify" :persistent="busy" max-width="380" aria-labelledby="passkey-verify-title" @update:model-value="cancel">
      <v-card class="pa-5" rounded="xl">
        <h2 id="passkey-verify-title" class="text-h6 mb-3">{{ $gettext("Verify your sign-in") }}</h2>
        <form @submit.prevent.stop="signIn">
          <v-text-field
            v-model="code"
            autofocus
            autocomplete="one-time-code"
            autocapitalize="none"
            maxlength="64"
            :label="$gettext('Verification or recovery code')"
            :disabled="busy"
            variant="outlined"
            hide-details
          />
          <div class="d-flex justify-end ga-2 mt-4">
            <v-btn type="button" variant="text" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</v-btn>
            <v-btn type="submit" color="highlight" variant="flat" :loading="busy" :disabled="busy || !code.trim()">{{ $gettext("Verify") }}</v-btn>
          </div>
        </form>
      </v-card>
    </v-dialog>
  </div>
</template>

<script>
import { passkeyRequest, passkeySupport, usePasskey } from "./passkeys";

export default {
  name: "PasskeyLogin",
  props: {
    disabled: { type: Boolean, default: false },
    standalone: { type: Boolean, default: false },
  },
  emits: ["signed-in"],
  data() {
    return { available: false, busy: false, verify: false, code: "", error: "", request: new AbortController() };
  },
  async mounted() {
    if (!passkeySupport()) {
      return;
    }
    try {
      const { data } = await passkeyRequest(this, "get", "status");
      this.available = data?.enabled === true;
    } catch {
      // A missing or incompatible server keeps the ordinary login form usable.
    }
  },
  beforeUnmount() {
    this.request.abort();
    this.cancel();
  },
  methods: {
    // cancel discards the second factor when the dialog closes.
    cancel() {
      this.code = "";
      this.verify = false;
    },
    // signIn leaves the normal local second factor in place for enrolled accounts.
    async signIn() {
      if (!this.available || this.busy || this.disabled || (this.verify && !this.code.trim())) {
        return;
      }
      this.busy = true;
      this.error = "";
      const { signal } = this.request;
      try {
        const response = this.verify
          ? await passkeyRequest(this, "post", "login/verify", { passcode: this.code.trim() })
          : await usePasskey(this);
        if (response.status === 202 && response.data?.passcode === true) {
          this.verify = true;
          return;
        }
        this.cancel();
        if (!response.data?.access_token || !response.data?.session_id) {
          throw new Error("Invalid response");
        }
        this.$emit("signed-in", response);
      } catch (error) {
        this.cancel();
        if (!signal.aborted && error?.name !== "NotAllowedError") {
          this.error = error?.status === 429
            ? this.$gettext("Too many attempts. Try again later.")
            : this.$gettext("Passkey sign-in failed. Try again or use your password.");
        }
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>
<style scoped>
.passkey-option:not(:has(.auth-separator)) {
  margin-bottom: 9px;
}
</style>

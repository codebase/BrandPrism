<template>
  <section v-if="ready" class="passkey-panel" aria-labelledby="passkeys-heading">
    <header class="passkey-row">
      <div>
        <h3 id="passkeys-heading">{{ $gettext("Passkeys") }}</h3>
        <p v-if="readOnly">{{ $gettext("You can remove passkeys while this library is read-only.") }}</p>
        <p v-else-if="!supported">{{ $gettext("Use a current browser on HTTPS or localhost to add a passkey.") }}</p>
        <p v-else-if="keys.length >= limit">{{ $gettext("Remove a passkey before adding another.") }}</p>
        <p v-else>{{ $gettext("Sign in with your fingerprint, face, or device PIN.") }}</p>
      </div>
      <v-btn v-if="supported && !readOnly && keys.length < limit" type="button" variant="tonal" class="add-passkey" :disabled="busy" @click="open()">
        {{ $gettext("Add passkey") }}
      </v-btn>
    </header>
    <div v-for="key in keys" :key="key.id" class="passkey-row passkey">
      <v-icon size="20" aria-hidden="true">mdi-key-outline</v-icon>
      <div class="flex-grow-1">
        <strong><bdi>{{ key.name }}</bdi></strong>
        <p>
          {{ key.lastUsedAt ? $gettext("Last used") : $gettext("Added") }}
          <time :datetime="key.lastUsedAt || key.createdAt">{{ date(key.lastUsedAt || key.createdAt) }}</time>
        </p>
      </div>
      <v-btn
        type="button"
        class="remove-passkey"
        variant="text"
        :aria-label="$gettext('Remove %{name}', { name: key.name })"
        :disabled="busy"
        @click="open(key)"
      >
        {{ $gettext("Remove") }}
      </v-btn>
    </div>
    <p v-if="keys.length" class="mb-3">{{ $gettext("Changing your BrandPrism password removes all passkeys from this account.") }}</p>
    <p v-if="notice" role="status" class="mb-3">{{ notice }}</p>
    <v-dialog :model-value="dialog" max-width="420" :persistent="busy" aria-labelledby="passkey-heading" @update:model-value="close">
      <v-card class="pa-5" rounded="xl">
        <h2 id="passkey-heading" class="text-h6 mb-2">{{ target ? $gettext("Remove passkey?") : $gettext("Add passkey") }}</h2>
        <p v-if="target" class="text-body-2 mb-4">
          {{ $gettext("You can no longer sign in to this account with %{name}. This does not delete it from your device.", { name: target.name }) }}
        </p>
        <p v-else class="text-body-2 mb-4">{{ $gettext("Confirm your account, then follow the prompts on your device.") }}</p>
        <form class="passkey-form" @submit.prevent.stop="submit">
          <v-text-field
            v-if="!target"
            v-model="name"
            autofocus
            maxlength="64"
            required
            autocomplete="off"
            variant="outlined"
            hide-details
            :disabled="busy"
            :label="$gettext('Passkey name')"
          />
          <v-text-field
            v-model="password"
            type="password"
            autocomplete="current-password"
            :autofocus="!!target"
            variant="outlined"
            hide-details
            required
            :disabled="busy"
            :label="$gettext('Current password')"
          />
          <v-text-field
            v-if="mfa"
            v-model="code"
            required
            autocomplete="one-time-code"
            autocapitalize="none"
            maxlength="64"
            variant="outlined"
            hide-details
            :disabled="busy"
            :label="$gettext('Verification or recovery code')"
          />
          <p v-if="error" role="alert" class="text-body-2 text-error">{{ error }}</p>
          <div class="d-flex justify-end ga-2">
            <v-btn type="button" variant="text" :disabled="busy" @click="close">{{ $gettext("Cancel") }}</v-btn>
            <v-btn type="submit" variant="flat" :color="target ? 'error' : 'highlight'" :disabled="!valid" :loading="busy">
              {{ target ? $gettext("Remove") : $gettext("Continue") }}
            </v-btn>
          </div>
        </form>
      </v-card>
    </v-dialog>
  </section>
</template>

<script>
import { passkeyRequest, passkeySupport, usePasskey } from "./passkeys";

export default {
  name: "PasskeySettings",
  data() {
    return {
      ready: false, readOnly: false, supported: passkeySupport(), keys: [], limit: 0, mfa: false, busy: false, request: new AbortController(),
      dialog: false, target: null, name: "", password: "", code: "", error: "", notice: "",
    };
  },
  computed: {
    // valid requires fresh credentials and an explicit passkey name.
    valid() {
      return this.dialog && !this.busy && !!this.password && (!this.mfa || !!this.code.trim()) &&
        (!!this.target || (this.supported && !this.readOnly && !!this.name.trim() && this.keys.length < this.limit));
    },
  },
  async mounted() {
    if (!window.isSecureContext) {
      return;
    }
    try {
      const { data } = await passkeyRequest(this, "get", "account");
      if (Array.isArray(data?.keys)) {
        this.keys = data.keys;
        this.limit = data.limit;
        this.readOnly = data.readOnly === true;
        this.mfa = data.mfa;
        this.ready = true;
      }
    } catch {
      // Users with restricted accounts or older servers keep their existing account settings.
    }
  },
  beforeUnmount() {
    this.request.abort();
    this.close();
  },
  methods: {
    // date formats the passkey timestamp using the local calendar.
    date(value) {
      return new Date(value).toLocaleDateString();
    },
    // open prepares a separate confirmation for each passkey change.
    open(key = null) {
      this.notice = "";
      this.target = key;
      this.dialog = true;
    },
    // close clears the password and second factor even when dismissing by Escape.
    close() {
      this.dialog = false;
      this.password = this.code = this.name = this.error = "";
      this.target = null;
    },
    // submit changes the list only after the server has committed the credential.
    async submit() {
      if (!this.valid) {
        return;
      }
      this.busy = true;
      this.error = "";
      const proof = { password: this.password, passcode: this.code.trim() };
      this.password = this.code = "";
      try {
        if (this.target) {
          const id = this.target.id;
          await passkeyRequest(this, "delete", "account/" + encodeURIComponent(id), proof);
          this.keys = this.keys.filter((key) => key.id !== id);
          this.notice = this.$gettext("Passkey removed.");
        } else {
          const { data } = await usePasskey(this, { ...proof, name: this.name.trim() });
          this.keys.unshift(data);
          this.notice = this.$gettext("Passkey added.");
        }
        this.close();
      } catch (error) {
        if (error?.name === "NotAllowedError") {
          this.error = this.$gettext("Passkey setup was canceled. You can try again.");
        } else if (error?.name === "InvalidStateError") {
          this.error = this.$gettext("This device already has a passkey for this account.");
        } else if (error?.status === 429) {
          this.error = this.$gettext("Too many attempts. Try again later.");
        } else {
          this.error = this.$gettext("Could not update passkeys. Check your credentials and try again.");
        }
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style scoped>
.passkey-panel {
  margin: 4px 0 20px;
  border: 1px solid rgba(var(--v-theme-on-background), .12);
  border-radius: 17px;
  padding: 2px 18px;
  overflow-wrap: anywhere;
}
.passkey-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-block: 14px;
}
.passkey-row > div { min-width: 0; }
.passkey-row h3 { font-size: 1rem; font-weight: 600; }
.passkey-row strong { font-size: .925rem; font-weight: 550; }
.passkey-panel p { font-size: 13px; line-height: 1.45; color: rgba(var(--v-theme-on-background), .7); }
.passkey-panel .v-btn { font-size: 14px; min-height: 40px; border-radius: 10px; text-transform: none; letter-spacing: normal; }
.passkey { border-top: 1px solid rgba(var(--v-theme-on-surface), .10); }
.passkey-form { display: grid; gap: 16px; }
@media (max-width: 440px) {
  .passkey-panel header { flex-direction: column; align-items: flex-start; }
}
</style>

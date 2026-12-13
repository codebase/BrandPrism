<template>
  <section class="p-tab p-settings-backup" aria-labelledby="backup-title">
    <h1 id="backup-title">{{ $gettext("Library Backup") }}</h1>
    <template v-if="eligible">
      <p>{{ $gettext("Download an AES-256 encrypted ZIP. The server needs temporary space for the archive.") }}</p>
      <div class="backup-contents">
        <div>
          <i class="mdi mdi-folder-multiple-image" aria-hidden="true"></i>
          <div>
            <h2>{{ $gettext("Original Files") }}</h2>
            <p>{{ $gettext("Includes private originals, managed files and retained versions, including archived files. Hidden originals, symbolic links and unsupported originals are skipped.") }}</p>
          </div>
        </div>
        <div>
          <i class="mdi mdi-file-document-outline" aria-hidden="true"></i>
          <div>
            <h2>{{ $gettext("Library Metadata") }}</h2>
            <p>{{ $gettext("Includes available sidecar files, photo and album metadata, and a manifest with restore instructions.") }}</p>
            <p>{{ $gettext("The database, user accounts, sharing links and server settings are excluded.") }}</p>
          </div>
        </div>
      </div>
      <form v-if="secure" autocomplete="off" novalidate @submit.prevent="download">
        <div class="backup-fields">
          <label for="backup-password">
            {{ $gettext("Backup Password") }}
            <input
              id="backup-password"
              v-model="password"
              type="password"
              autocomplete="off"
              aria-describedby="backup-requirements"
              :disabled="!!controller"
              :aria-invalid="!!password && !validPassword"
              required
            />
          </label>
          <label for="backup-confirm">
            {{ $gettext("Repeat Password") }}
            <input
              id="backup-confirm"
              v-model="confirmation"
              type="password"
              autocomplete="off"
              aria-describedby="backup-requirements"
              :disabled="!!controller"
              :aria-invalid="!!confirmation && confirmation !== password"
              required
            />
          </label>
        </div>
        <p id="backup-requirements" aria-live="polite">
          {{ $gettext("Use 12–128 characters. Spaces are allowed, but a password cannot contain only whitespace or include control characters.") }}
          <strong v-if="confirmation && confirmation !== password">{{ $gettext("Passwords do not match.") }}</strong>
        </p>
        <p class="backup-privacy">
          <i class="mdi mdi-lock-outline" aria-hidden="true"></i>
          {{ $gettext("Keep the password safe. BrandPrism cannot recover it.") }}
        </p>
        <p>{{ $gettext("Open the encrypted archive with 7-Zip using this password, then extract BrandPrism-library.zip.") }}</p>
        <p v-if="!direct" class="backup-limit">
          {{ $gettext("This browser can save backups up to 256 MiB. For larger archives, use desktop Chrome or Edge over HTTPS or on localhost.") }}
        </p>
        <div class="backup-actions">
          <button type="submit" class="action-backup" :disabled="!!controller || !ready">
            <i class="mdi mdi-download-outline" aria-hidden="true"></i>
            {{ $gettext("Download Backup") }}
          </button>
          <button v-if="controller" type="button" class="action-cancel" @click="controller.abort()">{{ $gettext("Cancel") }}</button>
        </div>
      </form>
      <p v-else class="backup-security">{{ $gettext("Open BrandPrism over HTTPS or on localhost to create an encrypted backup.") }}</p>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else role="status">{{ status }}</p>
    </template>
    <p v-else>{{ $gettext("Library backups are unavailable for this account.") }}</p>
  </section>
</template>

<script>
import saveAs from "file-saver";

const maxBlobBytes = 256 * 1024 * 1024;

// secureOrigin accepts HTTPS or an HTTP loopback address for local installations.
export function secureOrigin({ protocol, hostname }) {
  const local = hostname === "localhost" || hostname === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(hostname);
  return protocol === "https:" || (protocol === "http:" && local);
}

// canBackup limits the control to unrestricted administrator sessions with downloads enabled.
export function canBackup(config, session, staticDemo) {
  return Boolean(
    !staticDemo && !config.isPublic() && !config.isDemo() && !config.isPortal() &&
    session.isSuperAdmin() && !session.hasScope() && session.isAuthenticated() && !session.user?.BasePath &&
    ["local", "default", "ldap", "oidc"].includes(session.getProvider()) &&
    config.values.disable?.backups === false && config.values.disable.settings === false &&
    config.feature("settings") && config.feature("download") && !config.values.settings.download?.disabled &&
    config.allow("config", "manage") && config.allow("photos", "download")
  );
}

export default {
  name: "PSettingsBackup",
  data() {
    return {
      controller: null,
      error: "",
      status: "",
      password: "",
      confirmation: "",
      secure: secureOrigin(window.location),
      direct: typeof window.showSaveFilePicker === "function",
    };
  },
  computed: {
    eligible() {
      return canBackup(this.$config, this.$session, this.$staticDemo);
    },
    // validPassword counts Unicode code points and preserves spaces in the exact password.
    validPassword() {
      const length = Array.from(this.password).length;
      return length >= 12 && length <= 128 && /\P{White_Space}/u.test(this.password) && !/[\p{Cc}\p{Cs}]/u.test(this.password);
    },
    ready() {
      return this.validPassword && this.password === this.confirmation;
    },
  },
  watch: {
    // Clear fields when switching between settings tabs that Vue keeps mounted.
    "$route.name"() {
      this.clearPasswords();
    },
  },
  beforeUnmount() {
    this.clearPasswords();
    this.controller?.abort();
  },
  methods: {
    // clearPasswords forgets both fields after each attempt.
    clearPasswords() {
      this.password = "";
      this.confirmation = "";
    },
    // download streams directly to the chosen file when supported. Browsers without a writable
    // file handle must know the exact size before buffering any part of the archive in memory.
    async download() {
      if (this.controller || !this.eligible || !this.secure || !this.ready) {
        return;
      }
      this.error = "";
      this.status = "";
      this.controller = new AbortController();
      const { signal } = this.controller;
      const filename = "BrandPrism-library-" + new Date().toISOString().slice(0, 10) + ".zip";
      try {
        const handle = this.direct && await window.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: this.$gettext("ZIP Archive"), accept: { "application/zip": [".zip"] } }],
        });
        if (signal.aborted || !this.eligible || !this.ready) {
          return;
        }
        this.status = this.$gettext("Preparing your backup. Keep this page open.");
        const pending = fetch(this.$config.apiUri + "/backup/library.zip", {
          method: "POST",
          headers: { "X-Auth-Token": this.$session.getAuthToken(), "Content-Type": "application/json" },
          body: JSON.stringify({ password: this.password }),
          mode: "same-origin",
          redirect: "error",
          cache: "no-store",
          signal,
        });
        this.clearPasswords();
        const response = await pending;
        if (response.status !== 200 || response.headers.get("Content-Type")?.split(";")[0] !== "application/zip" || !response.body) {
          await response.body?.cancel();
          this.error = this.failureMessage(response.status);
          return;
        }
        this.status = this.$gettext("Saving your backup. Keep this page open.");
        if (handle) {
          await response.body.pipeTo(await handle.createWritable(), { signal });
          this.status = this.$gettext("Backup saved.");
        } else {
          const size = Number(response.headers.get("Content-Length"));
          if (!Number.isSafeInteger(size) || size < 1 || size > maxBlobBytes) {
            await response.body.cancel();
            this.error = this.$gettext("This browser requires a known archive size of 256 MiB or less. Try desktop Chrome or Edge.");
            return;
          }
          const archive = await response.blob();
          if (archive.size !== size) {
            this.error = this.failureMessage();
            return;
          }
          if (!signal.aborted) {
            saveAs(archive, filename);
            this.status = this.$gettext("Check your browser’s downloads for the ZIP file.");
          }
        }
      } catch (error) {
        if (!signal.aborted && error.name !== "AbortError") {
          this.error = this.failureMessage();
        }
        this.status = "";
        this.controller.abort();
      } finally {
        this.clearPasswords();
        this.controller = null;
      }
    },
    // failureMessage describes recoverable failures without echoing sensitive server details.
    failureMessage(code) {
      if (code === 400 || code === 413) {
        return this.$gettext("Check the backup password requirements and try again.");
      }
      if (code === 401 || code === 403) {
        return this.$gettext("Sign in with an administrator account that can download library backups.");
      }
      if (code === 409) {
        return this.$gettext("A backup is already in progress. Try again when it finishes.");
      }
      if (code === 429) {
        return this.$gettext("Too many requests. Wait a moment before trying again.");
      }
      return this.$gettext("Could not save the backup. Check your connection and available disk space, then try again.");
    },
  },
};
</script>

<style scoped>
.p-settings-backup {
  max-width: 760px;
  margin: 0 auto;
  padding: clamp(24px, 5vw, 64px) clamp(18px, 4vw, 42px);
  font: 400 15px/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
  color: rgb(var(--v-theme-on-background));
  letter-spacing: -0.012em;
}
h1 {
  font-size: clamp(28px, 3vw, 36px);
  font-weight: 650;
  line-height: 1.15;
  letter-spacing: -0.045em;
}
h2 {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.02em;
}
p {
  color: rgba(var(--v-theme-on-background), 0.72);
  margin: 6px 0 0;
}
.backup-contents {
  border: 1px solid rgba(var(--v-theme-on-background), 0.1);
  border-radius: 20px;
  padding-inline: clamp(16px, 3vw, 24px);
  margin-block: 24px 18px;
  background: rgb(var(--v-theme-surface));
}
.backup-contents > div,
.backup-privacy,
.backup-actions,
button {
  display: flex;
  gap: 12px;
  align-items: center;
}
.backup-contents > div {
  padding-block: 19px;
  align-items: flex-start;
}
.backup-contents > div + div {
  border-top: 1px solid rgba(var(--v-theme-on-background), 0.09);
}
.backup-contents i {
  font-size: 22px;
  line-height: 1.1;
}
.backup-contents p {
  margin: 3px 0 0;
  font-size: 14px;
}
.backup-privacy,
.backup-limit,
form p,
[role] {
  font-size: 14px;
}
.backup-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 235px), 1fr));
  gap: 14px;
  margin-block: 26px 10px;
}
.backup-fields label {
  font-weight: 600;
  font-size: 14px;
}
.backup-fields input {
  display: block;
  width: 100%;
  padding-inline: 12px;
  height: 44px;
  margin-top: 6px;
  border: 1px solid rgba(var(--v-theme-on-background), 0.24);
  border-radius: 12px;
  font-size: 16px;
  background: rgb(var(--v-theme-surface));
}
.backup-fields input[aria-invalid="true"] {
  border-color: rgb(var(--v-theme-error));
}
.backup-fields input:focus-visible {
  outline: 2px solid rgb(var(--v-theme-on-background));
  outline-offset: 1px;
}
.backup-privacy {
  margin-top: 16px;
  align-items: flex-start;
  gap: 7px;
  color: inherit;
}
.backup-privacy i {
  font-size: 17px;
  line-height: 1.2;
}
.backup-actions {
  margin-block: 22px 12px;
  flex-wrap: wrap;
}
button {
  min-height: 44px;
  padding: 0 17px;
  gap: 7px;
  border-radius: 24px;
  font-size: 14px;
  font-weight: 600;
}
.action-backup {
  background: rgb(var(--v-theme-on-background));
  color: rgb(var(--v-theme-background));
}
.action-backup i {
  font-size: 19px;
}
button:hover {
  opacity: 0.84;
}
button:focus-visible {
  outline: 2px solid rgb(var(--v-theme-on-background));
  outline-offset: 3px;
}
button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
[role="alert"],
#backup-requirements strong {
  color: rgb(var(--v-theme-error));
}
</style>

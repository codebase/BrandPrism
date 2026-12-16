<template>
  <section class="p-tab p-settings-backup" aria-labelledby="backup-title">
    <h1 id="backup-title">{{ $gettext("Library Backup") }}</h1>
    <template v-if="eligible">
      <aside v-if="!$config.values.workspace?.hosted" class="backup-reminder" aria-labelledby="backup-reminder-title">
        <i class="mdi mdi-shield-alert-outline" aria-hidden="true"></i>
        <div>
          <h2 id="backup-reminder-title">{{ $gettext("Back Up Your Library Every Day") }}</h2>
          <p>{{ $gettext("Losing a disk or S3 bucket can erase every version of a file. Keep an independent, encrypted copy off-site. Back up again after large imports and before upgrades. Test your restores regularly.") }}</p>
        </div>
      </aside>
      <p>{{ $gettext("Pause edits and uploads. The server needs temporary space for the full AES-256 encrypted ZIP.") }}</p>
      <form v-if="secure" autocomplete="off" novalidate @submit.prevent="download">
        <div class="backup-contents">
          <div>
            <i class="mdi mdi-folder-multiple-image" aria-hidden="true"></i>
            <div>
              <h2>{{ $gettext("Files and Metadata") }}</h2>
              <p>{{ $gettext("Includes private originals, managed files and retained versions (even archived files), available sidecars, photo and album metadata, and recovery instructions.") }}</p>
              <p>{{ $gettext("Skips symbolic links and hidden or unsupported originals.") }}</p>
            </div>
          </div>
          <div>
            <input
              id="backup-brand-records"
              v-model="includeBrandRecords"
              type="checkbox"
              autocomplete="off"
              aria-describedby="backup-brand-help"
              :disabled="!!controller"
            />
            <div>
              <label for="backup-brand-records">{{ $gettext("Include brand and rights records") }}</label>
              <p id="backup-brand-help">{{ $gettext("Adds private records for manual recovery, including archived kits and campaign briefs. Records exclude generation prompts, access grants and sharing permissions.") }}</p>
              <details class="backup-records">
                <summary>{{ $gettext("Review Optional Records") }}</summary>
                <ul>
                  <li>{{ $gettext("Brand kits with logo references, color palettes, typography and guidelines") }}</li>
                  <li>{{ $gettext("Campaigns with team briefs and due dates") }}</li>
                  <li>{{ $gettext("Asset assignments, titles, captions, keywords, usage rights, expiry dates and the AI model recorded for each version") }}</li>
                </ul>
              </details>
            </div>
          </div>
        </div>
        <p>{{ $gettext("A full restore requires a separate workspace snapshot. This export excludes the database, user accounts, review history, sharing links and server settings.") }}</p>
        <details class="backup-recovery">
          <summary>{{ $gettext("How to Recover Your Files") }}</summary>
          <p>{{ $gettext("Open the encrypted ZIP with 7-Zip in a private folder. The inner BrandPrism-library.zip and extracted files are unencrypted.") }}</p>
          <p>{{ $gettext("Read manifest.json before restoring into an empty library. Verify managed files against their checksums and upload them again for review.") }}</p>
          <p>{{ $gettext("Use the optional records to rebuild kits and campaigns manually. Check rights before reassigning files or sharing briefs.") }}</p>
          <template v-if="!$config.values.workspace?.hosted">
            <p>{{ $gettext("For a complete snapshot, stop the workspace and back up its entire data volume. Include the database, configuration, credentials, indexed originals and local managed files, even if new uploads go to S3.") }}</p>
            <p>{{ $gettext("Copy all S3 objects used by the library at the same point in time, including files left in S3 after switching to local storage. Encrypt the copies and test recovery on an isolated installation.") }}</p>
          </template>
          <p v-else>{{ $gettext("For a complete snapshot, stop the workspace and copy its entire data volume. It contains credentials. Keep an encrypted copy off the server and test recovery on a separate installation.") }}</p>
        </details>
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
          {{ $gettext("Use 12–128 characters. Spaces are allowed, but passwords cannot contain only whitespace or include control characters.") }}
          <strong v-if="confirmation && confirmation !== password">{{ $gettext("Passwords do not match.") }}</strong>
        </p>
        <p class="backup-privacy">
          <i class="mdi mdi-lock-outline" aria-hidden="true"></i>
          {{ $gettext("Store the password separately. BrandPrism cannot recover it.") }}
        </p>
        <p v-if="!direct" class="backup-limit">
          {{ $gettext("This browser can save up to 256 MiB. For larger exports, use desktop Chrome or Edge.") }}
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
    ["local", "default", "ldap", "oidc", "social"].includes(session.getProvider()) &&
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
      includeBrandRecords: false,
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
      this.resetExport();
    },
    eligible(value) {
      if (!value) {
        this.controller?.abort();
        this.resetExport();
      }
    },
  },
  beforeUnmount() {
    this.resetExport();
    this.controller?.abort();
  },
  methods: {
    // clearPasswords forgets both fields after each attempt.
    clearPasswords() {
      this.password = "";
      this.confirmation = "";
    },
    // A choice to include private records is valid for one export only.
    resetExport() {
      this.clearPasswords();
      this.includeBrandRecords = false;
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
        if (signal.aborted || !this.eligible || !this.secure || !this.ready) {
          return;
        }
        this.status = this.$gettext("Preparing your backup. Keep this page open.");
        const pending = fetch(this.$config.apiUri + "/backup/library.zip", {
          method: "POST",
          headers: { "X-Auth-Token": this.$session.getAuthToken(), "Content-Type": "application/json" },
          body: JSON.stringify({ password: this.password, include_brand_records: this.includeBrandRecords ? true : undefined }),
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
        this.resetExport();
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
  overflow-wrap: anywhere;
}
h1 {
  font-size: clamp(28px, 3vw, 36px);
  font-weight: 650;
  line-height: 1.15;
  letter-spacing: -0.045em;
}
h2, .backup-contents label {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.02em;
}
p {
  color: rgba(var(--v-theme-on-background), 0.72);
  margin: 6px 0 0;
}
.backup-reminder {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  margin: 18px 0;
  padding: 16px clamp(14px, 3vw, 20px);
  border-radius: 16px;
  background: rgba(232, 153, 24, 0.1);
}
.backup-reminder i {
  flex: none;
  font-size: 22px;
  line-height: 1.1;
  color: color-mix(in srgb, #e89918 68%, currentColor);
}
.backup-reminder p {
  margin: 3px 0 0;
  font-size: 14px;
  color: rgba(var(--v-theme-on-background), 0.84);
}
.backup-contents {
  border: 1px solid rgba(var(--v-theme-on-background), 0.1);
  border-radius: 20px;
  padding-inline: clamp(16px, 3vw, 24px);
  margin-block: 18px 14px;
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
  padding-block: 14px;
  align-items: flex-start;
}
.backup-contents > div + div {
  border-top: 1px solid rgba(var(--v-theme-on-background), 0.09);
}
.backup-contents i {
  font-size: 22px;
  line-height: 1.1;
}
.backup-contents label {
  display: block;
  cursor: pointer;
}
#backup-brand-records {
  appearance: auto;
  flex: none;
  width: 19px;
  height: 19px;
  margin: 3px 1.5px 0;
  accent-color: rgb(var(--v-theme-on-background));
  cursor: pointer;
}
details {
  font-size: 14px;
}
summary {
  cursor: pointer;
  width: fit-content;
  padding-block: 6px;
  color: rgb(var(--v-theme-on-background));
  font-weight: 550;
}
details ul { padding-inline-start: 18px; color: rgba(var(--v-theme-on-background), 0.72); }
details li + li { margin-top: 4px; }
.backup-recovery[open] { margin-bottom: 18px; }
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
  margin-block: 14px 10px;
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
input:focus-visible, summary:focus-visible {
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
@media (max-width: 480px) {
  .p-settings-backup { padding-inline: 16px; }
  .backup-contents { padding-inline: 14px; }
  .backup-contents > div { gap: 10px; }
  .backup-contents i { display: none; }
  .backup-fields { grid-template-columns: minmax(0, 1fr); gap: 10px; }
  .backup-actions { margin-top: 16px; }
}
[role="alert"],
#backup-requirements strong {
  color: rgb(var(--v-theme-error));
}
</style>

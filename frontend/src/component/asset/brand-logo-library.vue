<template>
  <section v-if="canRead" class="brand-logo-library" :aria-label="$gettext('Saved Logos')">
    <div v-if="!selected" class="empty">
      <h2>{{ $gettext("No Approved Logos") }}</h2>
      <p>{{ $gettext("Add a file in Managed Files and have it approved. Then choose it as the official logo or a variant in Edit Kit.") }}</p>
      <router-link :to="files">{{ $gettext("View Managed Files") }} <i aria-hidden="true" class="mdi mdi-arrow-right"></i></router-link>
    </div>
    <template v-else>
      <div v-if="choices.length > 1" class="choices" role="group" :aria-label="$gettext('Choose a Logo')">
        <button v-for="entry in choices" :key="entry.AssetID" type="button" :aria-pressed="entry.AssetID === selected.AssetID" @click="choice = entry.AssetID">
          <bdi>{{ entry.Name }}</bdi>
        </button>
      </div>
      <article :aria-busy="loading">
        <div class="stage" :class="{ charcoal }">
          <template v-if="preview">
            <img :key="preview" :src="preview" :alt="selected.Name" @error="failed" />
            <div class="backdrops" role="group" :aria-label="$gettext('Logo Background')">
              <button type="button" :aria-label="$gettext('White Background')" :aria-pressed="!charcoal" @click="charcoal = false"></button>
              <button type="button" :aria-label="$gettext('Charcoal Background')" :aria-pressed="charcoal" @click="charcoal = true"></button>
            </div>
          </template>
          <span v-else role="status">{{ loading ? $gettext("Loading logo…") : $gettext("Preview unavailable") }}</span>
        </div>
        <div class="details">
          <div>
            <h2><bdi>{{ selected.Name }}</bdi></h2>
            <p v-if="asset" class="file"><bdi>{{ asset.FileName }}</bdi></p>
            <p v-if="asset" class="format"><bdi>{{ format }}</bdi> · v{{ asset.Version }} · {{ size(asset.FileSize) }}</p>
          </div>
          <template v-if="asset">
            <managed-rights :asset="asset" />
            <button v-if="downloadable" type="button" class="get-logo" :disabled="saving || loading" @click="download">
              <i aria-hidden="true" class="mdi mdi-tray-arrow-down"></i>
              {{ saving ? $gettext("Preparing…") : $gettext("Download Original") }}
            </button>
            <p v-else-if="!originals || !asset.CanDownload">{{ $gettext("Original downloads are unavailable.") }}</p>
            <router-link v-else :to="files">{{ $gettext("View Managed Files") }} <i aria-hidden="true" class="mdi mdi-arrow-right"></i></router-link>
          </template>
          <p v-if="message" role="alert">{{ message }}</p>
        </div>
      </article>
    </template>
  </section>
</template>

<script>
import saveAs from "file-saver";
import api from "common/api";
import util from "common/util";
import { identityLogo } from "common/identity-export";
import { approvedLogo } from "common/library-setup";
import { archiveLimit, assetBlob, fileName, recordPath, rightsStatus, useRightsDay } from "common/managed-assets";
import { canDownloadIdentity, canReadBrands } from "common/saved-brands";
import ManagedRights from "./managed-rights.vue";

// Only fetch the selected mark. Other variants may be large originals.
const previewLimit = 8 * 1024 * 1024;
const formats = new Map([
  ["image/jpeg", ["jpg", "jpeg"]], ["image/png", ["png"]], ["image/webp", ["webp"]],
  ["image/gif", ["gif"]], ["image/svg+xml", ["svg"]],
]);

export default {
  name: "BrandLogoLibrary",
  components: { ManagedRights },
  props: { brand: { type: Object, required: true } },
  setup() {
    return { today: useRightsDay() };
  },
  data() {
    return { choice: "", asset: null, preview: "", charcoal: false, loading: false, saving: false, message: "" };
  },
  computed: {
    canRead() {
      return canReadBrands(this.$config, this.$staticDemo) && !this.$session?.hasScope?.() && this.$config.allow("assets", "view");
    },
    originals() {
      return this.canRead && canDownloadIdentity(this.$config);
    },
    files() {
      return { name: "browse", query: { panel: "managed", brand: this.brand.UID } };
    },
    choices() {
      const rows = [];
      if (this.brand.LogoAssetID) {
        rows.push({ AssetID: this.brand.LogoAssetID, Name: this.$gettext("Official Logo") });
      }
      return rows.concat(this.brand.LogoVariants || []);
    },
    selected() {
      return this.choices.find(entry => entry.AssetID === this.choice) || this.choices[0];
    },
    selection() {
      return this.canRead && this.selected?.AssetID && this.brand.UID ?
        [this.brand.UID, this.brand.Revision, this.selected.AssetID, this.originals].join("/") : "";
    },
    format() {
      return this.asset?.FileName.split(".").pop().toUpperCase();
    },
    downloadable() {
      const a = this.asset;
      return this.originals && a?.CanDownload === true && a.UID === this.selected?.AssetID && approvedLogo(a, this.brand.UID) &&
        !rightsStatus(a, this.today) && a.FileSize <= archiveLimit && formats.get(a.MimeType)?.includes(this.format.toLowerCase());
    },
  },
  watch: {
    selection: { immediate: true, handler: "load" },
    "brand.UID"() {
      this.choice = "";
      this.charcoal = false;
    },
    today() {
      if (this.asset && rightsStatus(this.asset, this.today)) {
        this.unavailable();
      }
    },
  },
  beforeUnmount() {
    this.reset();
  },
  methods: {
    size: util.formatBytes,
    clearPreview() {
      if (this.preview) {
        URL.revokeObjectURL(this.preview);
        this.preview = "";
      }
    },
    failed(event) {
      if (this.preview === event.target.getAttribute("src")) {
        this.clearPreview();
      }
    },
    reset() {
      this.request?.abort();
      this.clearPreview();
      this.loading = false;
      this.saving = false;
      this.asset = null;
      this.message = "";
    },
    unavailable() {
      this.reset();
      this.message = this.$gettext("This logo is unavailable or has changed. Refresh the page to check the latest kit.");
    },
    async load() {
      this.reset();
      if (!this.selection) {
        return;
      }
      this.loading = true;
      this.request = new AbortController();
      const { signal } = this.request;
      const uid = this.selected.AssetID;
      try {
        const { data } = await api.get(recordPath({ UID: uid }), { signal });
        if (signal.aborted) {
          return;
        }
        if (data?.UID !== uid || !approvedLogo(data, this.brand.UID) || !Number.isSafeInteger(data.Version) || data.Version < 1 ||
            typeof data.FileName !== "string" || !data.FileName || !Number.isSafeInteger(data.FileSize) || data.FileSize < 1) {
          this.unavailable();
          return;
        }
        this.asset = data;
        if (this.downloadable && data.FileSize <= previewLimit) {
          const blob = await assetBlob(data, signal, null, true);
          if (!signal.aborted && this.downloadable) {
            if (blob.size !== data.FileSize) {
              this.unavailable();
              return;
            }
            // Render as an image only. Never inject SVG markup into the document.
            this.preview = URL.createObjectURL(blob.slice(0, blob.size, data.MimeType));
          }
        }
      } catch {
        if (!signal.aborted) {
          this.unavailable();
        }
      } finally {
        if (!signal.aborted) {
          this.loading = false;
        }
      }
    },
    // Do not reuse preview bytes. An owner may have replaced the logo or changed its terms.
    async download() {
      if (!this.downloadable || this.saving || this.loading) {
        return;
      }
      this.saving = true;
      const { signal } = this.request;
      try {
        const blob = await identityLogo(this.brand, this.asset, signal);
        if (!signal.aborted && this.downloadable) {
          saveAs(blob, fileName(this.asset.FileName));
        }
      } catch {
        if (!signal.aborted) {
          this.unavailable();
        }
      } finally {
        if (!signal.aborted) {
          this.saving = false;
        }
      }
    },
  },
};
</script>

<style scoped>
.brand-logo-library {
  --fill: rgba(var(--v-theme-on-surface), .055);
  container-type: inline-size;
  font: 400 15px/1.45 var(--library-font);
  margin-bottom: 32px;
  overflow-wrap: anywhere;
}
article, .details, .empty { display: grid; gap: 16px; min-width: 0; }
.details, .empty { align-self: center; justify-items: start; }
h2 { font: 620 24px/1.2 var(--library-font); letter-spacing: -.04em; margin: 0; }
p { margin: 0; max-width: 60ch; }
.file, .format, .stage span { font-size: 14px; opacity: .75; }
.file { margin-top: 7px; }
.option-rights { width: 100%; }
.choices, button, .backdrops, a { display: flex; align-items: center; gap: 6px; }
.choices { flex-wrap: wrap; margin-bottom: 18px; }
button, a { min-height: 44px; font: 560 14px/1.3 var(--library-font); }
button { padding-inline: 16px; border-radius: 24px; background: var(--fill); }
button:enabled:hover { opacity: .82; }
.choices button[aria-pressed="true"], .get-logo {
  background: rgb(var(--v-theme-on-surface));
  color: rgb(var(--v-theme-surface));
}
button:disabled { opacity: .64; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.get-logo i { font-size: 18px; }
.stage {
  position: relative;
  display: grid;
  grid-template: minmax(0, 1fr) / minmax(0, 1fr);
  place-items: center;
  height: clamp(240px, 48cqi, 390px);
  border: 1px solid #16161920;
  border-radius: 18px;
  color: #1c1c1e;
  background: #fff;
}
.stage.charcoal { background: #242428; color: #fff; }
.stage img { width: 72%; height: 55%; object-fit: contain; margin-top: -24px; }
.backdrops {
  position: absolute;
  inset-block-end: 12px;
  border-radius: 32px;
  background: #eeeef0;
  color: #242428;
  gap: 0;
  padding-inline: 2px;
}
.backdrops button { width: 44px; padding: 0; justify-content: center; background: none; }
.backdrops button::before {
  content: "";
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: white;
  box-shadow: 0 0 0 1px #0002;
}
.backdrops button + button::before { background: #242428; }
.backdrops button[aria-pressed="true"]::before { outline: 1.5px solid #242428; outline-offset: 3px; }
@container (min-width: 750px) {
  article { grid-template-columns: minmax(0, 1.6fr) minmax(280px, 1fr); gap: clamp(26px, 4cqi, 56px); }
}
</style>

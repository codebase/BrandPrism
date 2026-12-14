<template>
  <section v-if="source" class="brand-files">
    <div class="collection-heading">
      <p>
        {{ $gettext("Approved files tagged “%{tag}” in this brand.", { tag }) }}
        <span v-if="tag === 'press-kit'">{{ $gettext("Check the usage rights before sharing with the press.") }}</span>
      </p>
      <router-link :to="{ name: 'browse', query: { panel: 'managed', brand: brand.UID } }">
        {{ $gettext("Managed Files") }} <i aria-hidden="true" class="mdi mdi-chevron-right"></i>
      </router-link>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <ul v-if="visible.length">
      <li v-for="file in visible" :key="file.VersionUID">
        <managed-thumbnail :asset="mayDownload(file) ? file : { Type: file.Type }" />
        <div>
          <strong><bdi>{{ file.Title || file.FileName }}</bdi></strong>
          <small>
            <template v-if="file.Title && file.Title !== file.FileName"><bdi>{{ file.FileName }}</bdi> ·</template>
            v{{ file.Version }} · {{ size(file.FileSize) }}
          </small>
          <details>
            <summary>{{ $gettext("Usage Rights") }}</summary>
            <managed-rights :asset="file" />
          </details>
        </div>
        <button v-if="mayDownload(file)" type="button" class="download-resource" :disabled="!!downloading"
          :aria-label="$gettext('Download %{name}', { name: file.Title || file.FileName })" @click="download(file)">
          <i aria-hidden="true" class="mdi mdi-tray-arrow-down"></i>
          {{ downloading === file.UID ? $gettext("Downloading…") : $gettext("Download") }}
        </button>
      </li>
    </ul>
    <p v-else-if="!loading && !failed && !more" class="empty" role="status">
      {{ $gettext("No approved files yet. In Managed Files, assign this brand, add the tag “%{tag}” and submit the file for approval.", { tag }) }}
    </p>
    <p v-if="loading" role="status">{{ $gettext("Loading files…") }}</p>
    <p v-else-if="!failed && skipped" role="status">
      {{ $gettext("No new files with this exact tag found so far. Load more to keep searching.") }}
    </p>
    <button v-if="failed || more" type="button" class="more" :disabled="loading" @click="load">
      {{ failed ? $gettext("Try Again") : $gettext("Load More") }}
    </button>
  </section>
</template>

<script>
import saveAs from "file-saver";
import api from "common/api";
import { assetBlob, fileName, findAssets, pageSize, recordPath, rightsStatus, useRightsDay } from "common/managed-assets";
import { canDownloadIdentity, canReadBrands } from "common/saved-brands";
import util from "common/util";
import ManagedRights, { rightsFields } from "./managed-rights.vue";
import ManagedThumbnail from "./managed-thumbnail.vue";

const scanPages = 4;
const downloadFields = ["UID", "VersionUID", "Version", "FileName", "FileHash", "FileSize", "MimeType", ...rightsFields];
const identifier = value => typeof value === "string" && /^[a-z0-9_-]{1,42}$/i.test(value);

function validDay(value) {
  if (!value) {
    return true;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export default {
  name: "BrandFiles",
  components: { ManagedThumbnail, ManagedRights },
  props: {
    brand: { type: Object, required: true },
    tag: { type: String, required: true },
  },
  setup() {
    return { today: useRightsDay() };
  },
  data() {
    return { files: [], loading: false, failed: false, error: "", offset: 0, more: false, skipped: false, downloading: "" };
  },
  computed: {
    source() {
      return canReadBrands(this.$config, this.$staticDemo) && !this.$session?.hasScope?.() &&
        identifier(this.brand?.UID) && !this.brand.DeletedAt && this.tag.trim() ? this.brand.UID + "/" + this.tag : "";
    },
    visible() {
      return this.files.filter(item => this.matches(item));
    },
  },
  watch: {
    source: { immediate: true, handler: "restart" },
  },
  beforeUnmount() {
    this.controller?.abort();
  },
  methods: {
    size: util.formatBytes,
    restart() {
      this.controller?.abort();
      this.files = [];
      this.offset = 0;
      this.loading = false;
      this.failed = false;
      this.more = false;
      this.skipped = false;
      this.downloading = "";
      this.error = "";
      if (this.source) {
        this.controller = new AbortController();
        this.load();
      }
    },
    // Catalog search also matches titles and captions. Only an exact tag belongs here.
    matches(item) {
      return identifier(item?.UID) && identifier(item.VersionUID) && item.BrandID === this.brand.UID && item.ApprovalState === "approved" &&
        rightsFields.every(field => item[field] === undefined || typeof item[field] === "string") &&
        ["", "team_only", "no_links"].includes(item.Delivery || "") &&
        !item.DeletedAt && validDay(item.StartsAt) && validDay(item.ExpiresAt) && !rightsStatus(item, this.today) &&
        typeof item.Keywords === "string" && item.Keywords.split(",").some(word => word.trim().toLowerCase() === this.tag);
    },
    mayDownload(item) {
      return this.source && item?.CanDownload === true && this.matches(item) && this.$config.allow("assets", "view") &&
        Number.isSafeInteger(item.FileSize) && item.FileSize > 0 && typeof item.FileName === "string" && item.FileName.trim() &&
        canDownloadIdentity(this.$config);
    },
    // Offset counts all candidates, including unrelated text matches.
    async load() {
      if (this.loading || !this.source) {
        return;
      }
      const { signal } = this.controller;
      this.loading = true;
      this.failed = false;
      this.skipped = false;
      this.error = "";
      try {
        const filter = { brand: this.brand.UID, q: this.tag, status: "approved" };
        // Search beyond title-only hits without running through the whole catalog in one click.
        const byUID = new Map(this.files.map(file => [file.UID, file]));
        for (let page = 0; page < scanPages; page++) {
          const rows = await findAssets(filter, signal, this.offset);
          if (signal.aborted) {
            return;
          }
          if (!Array.isArray(rows) || rows.length > pageSize) {
            throw new Error("Invalid asset page");
          }
          let found = false;
          for (const file of rows) {
            if (this.matches(file)) {
              found ||= !byUID.has(file.UID);
              byUID.set(file.UID, file);
            } else {
              byUID.delete(file?.UID);
            }
          }
          this.files = Array.from(byUID.values());
          this.offset += rows.length;
          this.more = rows.length === pageSize;
          if (found || !this.more) {
            return;
          }
        }
        this.skipped = true;
      } catch {
        if (!signal.aborted) {
          this.failed = true;
          this.error = this.$gettext("Could not load brand files.");
        }
      } finally {
        if (!signal.aborted) {
          this.loading = false;
        }
      }
    },
    // A tag or license edit can leave the file version unchanged.
    async download(file) {
      if (this.downloading || !this.mayDownload(file)) {
        return;
      }
      const { signal } = this.controller;
      this.downloading = file.UID;
      this.error = "";
      try {
        const verify = async () => {
          signal.throwIfAborted();
          const { data } = await api.get(recordPath(file), { signal });
          if (signal.aborted || !this.mayDownload(data) || rightsStatus(data) ||
              downloadFields.some(field => data[field] !== file[field])) {
            throw new Error("Brand file changed");
          }
        };
        await verify();
        const blob = await assetBlob(file, signal, null, true);
        await verify();
        if (!signal.aborted && blob instanceof Blob && blob.size === file.FileSize) {
          saveAs(blob, fileName(file.FileName));
        } else {
          throw new Error("Incomplete brand file");
        }
      } catch {
        if (!signal.aborted) {
          this.error = this.$gettext("File unavailable or changed. Refresh the page and check its usage rights.");
        }
      } finally {
        if (!signal.aborted) {
          this.downloading = "";
        }
      }
    },
  },
};
</script>

<style scoped>
.brand-files {
  --fill: rgba(var(--v-theme-on-background), .055);
  --subtle: rgba(var(--v-theme-on-background), .7);
  font-size: 15px;
  overflow-wrap: anywhere;
}
.collection-heading, button, a { display: flex; align-items: center; gap: 6px; }
.collection-heading { flex-wrap: wrap; justify-content: space-between; margin-bottom: 16px; }
p { color: var(--subtle); max-width: 68ch; }
p[role="alert"] { color: rgb(var(--v-theme-error)); }
.empty { padding-block: 36px; }
ul { list-style: none; padding: 0; }
li {
  display: grid;
  align-items: start;
  grid-template-columns: 68px minmax(0, 1fr) auto;
  padding-block: 20px;
  border-top: 1px solid rgba(var(--v-theme-on-background), .1);
  gap: 8px 16px;
}
.file-icon { background: var(--fill); border-radius: 10px; width: 68px; aspect-ratio: 1; display: grid; place-items: center; }
strong { font-size: 17px; letter-spacing: -.02em; font-weight: 600; }
small { display: block; color: var(--subtle); margin-top: 2px; font-size: 13px; }
button, summary { cursor: pointer; font: 550 14px/1.3 var(--library-font); }
button, a { min-height: 44px; }
summary { padding: 12px 0; }
button { padding: 0 15px; border-radius: 12px; background: var(--fill); color: inherit; }
button:disabled { opacity: .55; }
a { text-decoration: none; }
a:hover, summary:hover { text-decoration: underline; }
:is(button, a, summary):focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
@container (max-width: 560px) {
  li { grid-template-columns: 48px minmax(0, 1fr); gap: 8px 12px; }
  .file-icon { width: 48px; }
  .download-resource { grid-column: 2; justify-self: start; }
}
</style>

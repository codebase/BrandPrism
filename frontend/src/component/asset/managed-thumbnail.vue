<template>
  <span class="file-icon" aria-hidden="true">
    <img v-if="src" :key="src" :src="src" alt="" decoding="async" draggable="false" @error="clear" />
    <i v-else :class="['mdi', icon]"></i>
  </span>
</template>

<script>
import api from "common/api";
import { rightsStatus, recordPath } from "common/managed-assets";

// One observer and a three-request budget cover all mounted managed rows.
const rows = new Map();
const pending = new Set();
let observer;
let active = 0;

// drain keeps aborted requests in the budget until their promises settle.
function drain() {
  while (pending.size && active < 3) {
    const job = pending.values().next().value;
    pending.delete(job);
    active++;
    job().finally(() => {
      active--;
      drain();
    });
  }
}

// intersect removes offscreen jobs before dispatching this batch.
function intersect(entries) {
  for (const { target, isIntersecting } of entries) {
    const row = rows.get(target);
    if (row && row.visible !== isIntersecting) {
      row.visible = isIntersecting;
      row.refresh();
    }
  }
  drain();
}

export default {
  name: "ManagedThumbnail",
  props: { asset: { type: Object, required: true } },
  data() {
    return { src: "", visible: false };
  },
  computed: {
    icon() {
      return { image: "mdi-image-outline", video: "mdi-filmstrip", audio: "mdi-music-note-outline", vector: "mdi-vector-square", archive: "mdi-folder-zip-outline" }[this.asset.Type] || "mdi-file-document-outline";
    },
    // source changes with identity, revision and rights. The server also checks decoded dimensions.
    source() {
      const a = this.asset;
      if (this.$staticDemo || this.$config.values.public || this.$config.values.demo || !a.UID || !a.VersionUID ||
        a.CanDownload !== true || rightsStatus(a) || !(a.FileSize > 0 && a.FileSize <= 32 * 1024 * 1024) ||
        !["image/jpeg", "image/png", "image/webp", "image/gif"].includes(a.MimeType)) {
        return "";
      }
      return [a.UID, a.VersionUID, a.StartsAt, a.ExpiresAt].join("/");
    },
  },
  watch: {
    // Revoke the old image even if its row is reused in place.
    source() {
      this.refresh();
      drain();
    },
  },
  mounted() {
    this.refresh();
  },
  beforeUnmount() {
    this.detach();
  },
  methods: {
    // refresh observes only eligible items and queues only visible ones.
    refresh() {
      if (!this.source || typeof IntersectionObserver === "undefined") {
        this.detach();
        return;
      }
      this.clear();
      if (!rows.has(this.$el)) {
        observer ??= new IntersectionObserver(intersect);
        rows.set(this.$el, this);
        observer.observe(this.$el);
      }
      if (this.visible) {
        pending.add(this.load);
      }
    },
    // detach releases all references to an ineligible or removed row.
    detach() {
      this.clear();
      this.visible = false;
      if (rows.delete(this.$el)) {
        observer.unobserve(this.$el);
        if (!rows.size) {
          observer.disconnect();
          observer = null;
        }
      }
    },
    // clear cancels waiting and in-flight work and drops the private blob URL.
    clear() {
      clearTimeout(this.expiryTimer);
      pending.delete(this.load);
      this.request?.abort();
      this.request = null;
      if (this.src) {
        URL.revokeObjectURL(this.src);
        this.src = "";
      }
    },
    // checkExpiry removes a visible preview when its last authorized UTC day ends.
    checkExpiry() {
      if (!this.asset.ExpiresAt) {
        return;
      }
      const remaining = Date.parse(this.asset.ExpiresAt.slice(0, 10)) + 86400000 - Date.now();
      if (remaining > 0) {
        this.expiryTimer = setTimeout(this.checkExpiry, Math.min(remaining, 2147483647));
      } else {
        this.clear();
      }
    },
    // load accepts only a small PNG from the authenticated, revision-pinned endpoint.
    async load() {
      if (!this.visible || !this.source || rightsStatus(this.asset)) {
        return;
      }
      const request = new AbortController();
      this.request = request;
      try {
        const { data, status } = await api.get(recordPath(this.asset) + "/thumbnail", {
          params: { version: this.asset.VersionUID }, responseType: "blob", signal: request.signal, timeout: 15000,
          headers: { "Cache-Control": "no-store" }, validateStatus: code => code !== 401,
        });
        if (!request.signal.aborted && !rightsStatus(this.asset) && status === 200 && data instanceof Blob &&
          data.type === "image/png" && data.size > 0 && data.size <= 256 * 1024) {
          this.src = URL.createObjectURL(data);
          this.checkExpiry();
        }
      } catch {
        // The file type icon remains usable on cancellation or failure.
      } finally {
        if (this.request === request) {
          this.request = null;
        }
      }
    },
  },
};
</script>

<style scoped>
.file-icon { position: relative; overflow: hidden; }
.file-icon i { font-size: 24px; color: var(--subtle); }
.file-icon img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
</style>

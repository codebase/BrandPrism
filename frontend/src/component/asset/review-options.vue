<template>
  <dialog
    ref="dialog" class="review-options" :aria-label="$gettext('Compare Options')"
    @keydown.stop="onKey" @cancel.prevent="close" @click.self="close" @drop.prevent.stop @dragover.prevent.stop
  >
    <div class="option-panel">
      <header>
        <div v-if="!current">
          <h2><bdi>{{ sharedTitle || $gettext("Compare Options") }}</bdi></h2>
          <p v-if="!error">{{ $gettext("Only available options are shown. Select an image for a closer look.") }}</p>
        </div>
        <button v-else ref="back" type="button" class="option-grid-back" @click="back">
          <i class="mdi mdi-view-grid-outline" aria-hidden="true"></i>{{ $gettext("Back to Grid") }}
        </button>
        <button ref="close" class="option-close" type="button" :aria-label="$gettext('Close')" @click="close">
          <i class="mdi mdi-close" aria-hidden="true"></i>
        </button>
      </header>
      <p v-if="error" role="alert">{{ error }}</p>
      <p v-else-if="!options.length" role="status">{{ $gettext("Loading options…") }}</p>
      <template v-else-if="current">
        <div class="option-stage">
          <img v-if="current.src" :key="current.src" :src="current.src" :alt="title(current)" @error="failed(current, $event)" />
          <p v-else role="status">{{ current.failed ? $gettext("Preview unavailable") : $gettext("Loading preview…") }}</p>
        </div>
        <footer>
          <div class="navigation">
            <button type="button" class="option-previous" :aria-label="$gettext('Previous Option')" aria-keyshortcuts="ArrowLeft" @click="step(-1)">
              <i class="mdi mdi-chevron-left" aria-hidden="true"></i>
            </button>
            <button type="button" class="option-next" :aria-label="$gettext('Next Option')" aria-keyshortcuts="ArrowRight" @click="step(1)">
              <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
            </button>
          </div>
          <div class="option-caption" aria-live="polite" aria-atomic="true">
            <strong><bdi>{{ title(current) }}</bdi></strong>
            <p><bdi>{{ current.asset.FileName }}</bdi> · v{{ current.asset.Version }}<span v-if="states[current.asset.ApprovalState]"> · {{ states[current.asset.ApprovalState] }}</span></p>
          </div>
          <button type="button" class="review-option" :disabled="opening || !current.src" @click="review">
            {{ opening ? $gettext("Checking…") : canReview ? $gettext("Review this option") : $gettext("View Details") }}
            <i class="mdi mdi-arrow-right" aria-hidden="true"></i>
          </button>
        </footer>
      </template>
      <template v-else>
        <div class="option-grid" :class="{ pair: options.length === 2 }">
          <button
            v-for="(item, position) in options" :key="item.asset.UID" type="button" class="option-card"
            :disabled="!item.src" :aria-label="$gettext('Enlarge %{name}', { name: title(item) })" @click="zoom(position)"
          >
            <span class="option-stage">
              <img v-if="item.src" :src="item.src" alt="" @error="failed(item, $event)" />
              <span v-else>{{ item.failed ? $gettext("Preview unavailable") : $gettext("Loading…") }}</span>
            </span>
            <strong><bdi>{{ sharedTitle ? title(item).slice(sharedTitle.length + 3) : title(item) }}</bdi></strong>
          </button>
        </div>
        <p v-if="options.some(item => item.failed)" role="status">{{ $gettext("Some previews are unavailable. Reopen the comparison to try again.") }}</p>
      </template>
    </div>
  </dialog>
</template>

<script>
import api from "common/api";
import { assetStates, rightsStatus, recordPath } from "common/managed-assets";

// The API evaluates membership and visibility. Never infer a set from file names.
export function canCompare(asset) {
  return !!(asset?.CanCompare === true && asset.CanDownload === true && asset.UID && asset.VersionUID && asset.BrandID &&
    !asset.DeletedAt && !rightsStatus(asset));
}

// Match both the location and the exact revision shown before handing off to review.
function matches(asset, shown) {
  return canCompare(asset) && asset.UID === shown.UID && asset.VersionUID === shown.VersionUID &&
    asset.BrandID === shown.BrandID && asset.CampaignID === shown.CampaignID && asset.ApprovalState === shown.ApprovalState;
}

export default {
  name: "ReviewOptions",
  props: { anchor: { type: Object, required: true } },
  emits: ["close", "review"],
  data() {
    return { options: [], index: -1, error: "", opening: false, states: assetStates() };
  },
  computed: {
    // The server has already authorized the set. Show its common title once
    // so a narrow card can always show the distinguishing option number.
    sharedTitle() {
      if (this.options.length < 2) {
        return "";
      }
      const parts = this.options.map(item => item.asset.Title?.match(/^(.+) · (Option [1-4])$/));
      const prefix = parts[0]?.[1];
      return prefix && parts.every(match => match?.[1] === prefix) &&
        new Set(parts.map(match => match[2])).size === parts.length ? prefix : "";
    },
    current() {
      return this.options[this.index];
    },
    canReview() {
      return this.current?.asset.CanApprove === true && !this.$config.values.readonly;
    },
  },
  watch: {
    anchor: {
      deep: true,
      handler() {
        this.close();
      },
    },
  },
  mounted() {
    this.controller = new AbortController();
    this.opener = document.activeElement;
    this.$refs.dialog.showModal();
    this.$refs.close.focus();
    this.load();
  },
  beforeUnmount() {
    this.clear();
    this.$refs.dialog.close();
    this.opener?.focus({ preventScroll: true });
  },
  methods: {
    title(item) {
      return item.asset.Title || item.asset.FileName;
    },
    close() {
      this.clear();
      this.$emit("close");
    },
    cancelReview() {
      this.detail?.abort();
      this.opening = false;
    },
    // Drop private bytes and any pending decision handoff immediately.
    clear() {
      this.cancelReview();
      this.controller.abort();
      clearTimeout(this.expiryTimer);
      for (const item of this.options) {
        if (item.src) {
          URL.revokeObjectURL(item.src);
        }
      }
      this.options = [];
      this.index = -1;
    },
    unavailable() {
      this.clear();
      this.error = this.$gettext("These options are no longer available together. Refresh Managed Files and try again.");
      this.$refs.close.focus();
    },
    // Stop displaying the comparison when any member passes its last authorized UTC day.
    checkExpiry() {
      const dates = this.options.map(item => item.asset.ExpiresAt).filter(Boolean);
      if (dates.length) {
        const remaining = Date.parse(dates.sort()[0].slice(0, 10)) + 86400000 - Date.now();
        if (remaining > 0) {
          this.expiryTimer = setTimeout(this.checkExpiry, Math.min(remaining, 2147483647));
        } else {
          this.unavailable();
        }
      }
    },
    async load() {
      const { signal } = this.controller;
      const a = this.anchor;
      if (this.$staticDemo || this.$config.values.public || this.$config.values.demo || !canCompare(a)) {
        this.unavailable();
        return;
      }
      try {
        const params = { options_for: a.UID, options_version: a.VersionUID, count: 4 };
        const { data } = await api.get("assets", { params, signal });
        if (signal.aborted) {
          return;
        }
        if (!Array.isArray(data) || data.length < 2 || data.length > 4 || !data.some(item => matches(item, a)) ||
          data.some(item => !canCompare(item) || item.BrandID !== a.BrandID || item.CampaignID !== a.CampaignID) ||
          new Set(data.map(item => item.UID)).size !== data.length) {
          this.unavailable();
          return;
        }
        this.options = data.map(asset => ({ asset, src: "", failed: false }));
        this.checkExpiry();
        // Two concurrent PNG requests keep decoding and memory bounded on phones.
        await Promise.all([this.previews(0), this.previews(1)]);
      } catch {
        if (!signal.aborted) {
          this.unavailable();
        }
      }
    },
    async previews(start) {
      const { signal } = this.controller;
      for (let i = start; !signal.aborted && i < this.options.length; i += 2) {
        const item = this.options[i];
        try {
          const { data, status } = await api.get(recordPath(item.asset) + "/thumbnail", {
            params: { version: item.asset.VersionUID, size: 720 }, signal, responseType: "blob", timeout: 15000,
            headers: { "Cache-Control": "no-store" }, validateStatus: code => code !== 401,
          });
          if (signal.aborted) {
            return;
          }
          if (status !== 200 || !(data instanceof Blob) || data.type !== "image/png" || !data.size || data.size > 3 * 1024 * 1024) {
            item.failed = true;
          } else if (canCompare(item.asset)) {
            item.preview = data;
            item.src = URL.createObjectURL(data);
          } else {
            this.unavailable();
          }
        } catch {
          item.failed = true;
        }
      }
    },
    failed(item, event) {
      if (item?.src && item.src === event.target.getAttribute("src")) {
        URL.revokeObjectURL(item.src);
        item.src = "";
        item.failed = true;
      }
    },
    zoom(index) {
      this.index = index;
      this.$nextTick(() => this.$refs.back?.focus());
    },
    back() {
      this.cancelReview();
      const index = this.index;
      this.index = -1;
      this.$nextTick(() => {
        const card = this.$refs.dialog?.querySelectorAll(".option-card")[index];
        (card?.disabled ? this.$refs.close : card)?.focus();
      });
    },
    step(offset) {
      if (this.current) {
        this.cancelReview();
        this.index = (this.index + offset + this.options.length) % this.options.length;
      }
    },
    onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        this.close();
      } else if (this.current && ["ArrowLeft", "ArrowRight"].includes(event.key) && !event.altKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        this.step(event.key === "ArrowRight" ? 1 : -1);
      }
    },
    async review() {
      const selected = this.current;
      if (this.opening || !selected?.src || !canCompare(selected.asset)) {
        return;
      }
      this.opening = true;
      this.detail = new AbortController();
      const { signal } = this.detail;
      try {
        const { data } = await api.get(recordPath(selected.asset), { signal });
        if (signal.aborted || this.current !== selected) {
          return;
        }
        if (!selected.src || !matches(data, selected.asset)) {
          this.unavailable();
          return;
        }
        this.$emit("review", data, selected.preview, this.canReview);
      } catch {
        if (!signal.aborted && this.current === selected) {
          this.unavailable();
        }
      } finally {
        if (!signal.aborted) {
          this.opening = false;
        }
      }
    },
  },
};
</script>

<style scoped>
:global(html:has(.review-options[open])) { overflow: hidden; }
.review-options {
  --fill: rgba(var(--v-theme-on-surface), .065);
  --muted: rgba(var(--v-theme-on-surface), .68);
  width: min(960px, 96vw);
  max-width: none;
  max-height: 96dvh;
  overscroll-behavior: contain;
  margin: auto;
  padding: 0;
  border: none;
  border-radius: 22px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  font: 400 15px/1.42 var(--library-font);
  box-shadow: 0 20px 65px #0003;
  overflow-wrap: anywhere;
}
.review-options::backdrop { background: rgba(12,15,18,.5); }
.option-panel { padding: clamp(14px, 2.6vw, 24px); }
header, footer, button, .navigation { display: flex; align-items: center; gap: 10px; }
header { justify-content: space-between; margin-bottom: 16px; }
h2 { font-size: clamp(20px, 3vw, 24px); font-weight: 620; letter-spacing: -.035em; line-height: 1.25; }
p { margin: 3px 0 0; font-size: 14px; color: var(--muted); }
button { min-height: 42px; min-width: 42px; padding: 0; border-radius: 22px; justify-content: center; font: 550 14px/1.35 var(--library-font); color: inherit; }
button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
button:disabled { color: var(--muted); cursor: default; }
.mdi { font-size: 21px; }
.option-grid-back { gap: 6px; }
.option-close, .navigation button { background: var(--fill); }
.option-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
.option-card { border-radius: 13px; display: grid; grid-template-columns: minmax(0,1fr); gap: 6px; text-align: start; }
.option-card strong { font-weight: 540; padding-inline: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.option-stage { display: grid; grid-template: minmax(0,1fr) / minmax(0,1fr); place-items: center; min-width: 0; border-radius: 13px; height: min(64dvh, 80vw, 720px); overflow: hidden; background: var(--fill); }
.option-stage img { width: 100%; height: 100%; min-height: 0; object-fit: contain; }
.option-grid .option-stage { height: min(36vw, 32dvh, 300px); }
.option-grid.pair .option-stage { height: min(42vw, 54dvh, 430px); }
footer { margin-top: 16px; flex-wrap: wrap; }
.navigation { gap: 6px; }
.option-caption { flex: 1 1 140px; min-width: 0; }
.option-caption strong { font-weight: 580; }
.option-caption p { font-size: 13px; }
.review-option { gap: 6px; padding-inline: 16px; color: rgb(var(--v-theme-surface)); background: rgb(var(--v-theme-on-surface)); }
.review-option:disabled { opacity: .6; color: rgb(var(--v-theme-surface)); }
.option-grid + p { margin-top: 10px; }
@media (hover: hover) {
  .option-card:enabled { cursor: zoom-in; }
  .option-card:enabled:hover .option-stage { box-shadow: 0 0 0 2px var(--muted); }
  button:enabled:not(.option-card):hover { opacity: .78; }
}
@media (max-width: 560px) {
  .review-options { border-radius: 18px; }
  .option-grid { gap: 12px 8px; }
  .option-grid .option-stage { height: 37vw; }
  .option-card { font-size: 13px; }
  .review-option { width: 100%; }
}
</style>

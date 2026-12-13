<template>
  <dialog
    ref="dialog"
    class="variant-picker"
    :class="{ 'has-downloads': current }"
    :style="{ '--ratio': ratio }"
    aria-labelledby="variant-title"
    @cancel.prevent="dismiss"
    @click.self="dismiss"
    @keydown.stop
  >
    <div class="variant-panel">
      <header>
        <div>
          <h2 id="variant-title"><bdi>{{ title || $gettext("Image stack") }}</bdi></h2>
          <p>{{ $gettext("%{n} variations", { n: items.length }) }}</p>
        </div>
        <button type="button" class="variant-close" :aria-label="$gettext('Close')" @click="dismiss">
          <i class="mdi mdi-close" aria-hidden="true"></i>
        </button>
      </header>
      <div class="variant-grid" :style="{ '--columns': items.length === 3 || items.length > 4 ? 3 : 2 }">
        <button
          v-for="(item, index) in items"
          :key="item.Hash"
          type="button"
          class="variant-option"
          :class="{ chosen: current && index === (selected ?? 0) }"
          :aria-label="$gettext('View variation %{n}', { n: index + 1 })"
          @click="choose(index)"
        >
          <img :src="preview(item)" :loading="index < 6 ? 'eager' : 'lazy'" :width="item.Width" :height="item.Height" alt="" />
          <span aria-hidden="true">{{ index + 1 }}</span>
        </button>
      </div>
      <footer v-if="current" class="variant-details">
        <div class="variant-selection">
          <div class="variant-switch" role="radiogroup" :aria-label="$gettext('Variation to download')">
            <label v-for="(file, index) in previews" :key="file.url">
              <input
                type="radio"
                name="variant-preview"
                :aria-label="$gettext('Variation %{n}', { n: index + 1 })"
                :checked="index === (selected ?? 0)"
                @change="selected = index"
              />
              <span>{{ index + 1 }}</span>
            </label>
          </div>
          <div v-if="current.width && current.height" class="variant-size" aria-live="polite">
            <small>{{ $gettext("Source size") }}</small>
            <bdi dir="ltr">{{ current.width }} × {{ current.height }} px</bdi>
          </div>
        </div>
        <div class="variant-actions">
          <a
            class="variant-download"
            :href="current.url"
            :download="current.name"
            :aria-label="$gettext('Download JPEG preview of variation %{n}', { n: (selected ?? 0) + 1 })"
          >
            <i class="mdi mdi-download-outline" aria-hidden="true"></i>
            {{ $gettext("JPEG preview") }}
          </a>
          <button
            type="button"
            class="variant-zip"
            :disabled="packing"
            :aria-label="$gettext('Download all JPEG previews as a ZIP')"
            @click="downloadAll"
          >
            {{ packing ? $gettext("Preparing…") : $gettext("All %{n} (ZIP)", { n: previews.length }) }}
          </button>
        </div>
        <p v-if="failed" role="alert">{{ $gettext("Could not prepare the ZIP. Please try again.") }}</p>
      </footer>
    </div>
  </dialog>
</template>

<script>
import Thumb from "model/thumb";
import saveAs from "file-saver";
import { zipArchive } from "common/brand-kit";

export default {
  name: "VariantPicker",
  props: {
    title: { type: String, default: "" },
    items: { type: Array, required: true },
  },
  emits: ["dismiss"],
  data() {
    return { selected: null, subscription: null, packing: null, failed: false };
  },
  computed: {
    fileStem() {
      const name = this.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
      return "BrandPrism-" + (name || "Variations");
    },
    previews() {
      // Only the static demo publishes these JPEGs. Never use a library download token.
      if (!this.$staticDemo || !this.items.every((item) => /^[a-f0-9]{40}$/.test(item.Hash))) {
        return [];
      }
      return this.items.map((item, index) => ({
        width: item.Width,
        height: item.Height,
        url: `/api/v1/t/${item.Hash}/public/fit_1920`,
        name: `${this.fileStem}-${String(index + 1).padStart(2, "0")}.jpg`,
      }));
    },
    current() {
      return this.previews[this.selected ?? 0];
    },
    ratio() {
      // A two-by-two grid of like-sized frames can fit the viewport without letterboxing.
      const first = this.items[0];
      return this.items.length === 4 && first.Width && first.Height ? first.Width / first.Height : 2;
    },
  },
  mounted() {
    this.show();
    this.subscription = this.$event.subscribe("lightbox.leave", (_, data) => {
      if (this.selected !== null && !this.$refs.dialog.open) {
        if (this.previews[data?.variation]) {
          this.selected = data.variation;
        }
        this.show();
      }
    });
  },
  beforeUnmount() {
    this.packing?.abort();
    this.$event.unsubscribe(this.subscription);
    this.$refs.dialog.close();
  },
  methods: {
    async downloadAll() {
      if (!this.current || this.packing) {
        return;
      }
      this.packing = new AbortController();
      const { signal } = this.packing;
      this.failed = false;
      try {
        const files = await Promise.all(this.previews.map(async ({ url, name }) => {
          const response = await fetch(url, { signal });
          if (!response.ok || response.headers.get("Content-Type") !== "image/jpeg") {
            throw new Error("JPEG preview unavailable");
          }
          return [name, new Uint8Array(await response.arrayBuffer())];
        }));
        if (!signal.aborted) {
          saveAs(zipArchive(Object.fromEntries(files)), this.fileStem + ".zip");
        }
      } catch {
        this.failed = !signal.aborted;
        this.packing.abort();
      } finally {
        this.packing = null;
      }
    },
    preview(item) {
      return Thumb.thumbnailUrl(item, "fit_720");
    },
    show() {
      const dialog = this.$refs.dialog;
      dialog.showModal();
      dialog.querySelectorAll(".variant-option")[this.selected ?? 0]?.focus();
    },
    choose(index) {
      // Release the modal focus trap before PhotoSwipe takes keyboard control.
      this.selected = index;
      this.$refs.dialog.close();
      this.$lightbox.open({ models: this.items, index, context: "variations" });
    },
    dismiss() {
      this.$refs.dialog.close();
      this.$emit("dismiss");
    },
  },
};
</script>

<style scoped>
:global(html:has(.variant-picker[open])) {
  overflow: hidden;
}
.variant-picker {
  --inset: clamp(12px, 2vw, 22px);
  --gap: clamp(8px, 1vw, 14px);
  margin: auto;
  --footer: 0px;
  width: min(860px, calc(100vw - 28px), max(300px, calc((100dvh - 196px - var(--footer)) * var(--ratio) + 2 * var(--inset) + var(--gap))));
  max-width: none;
  max-height: calc(100dvh - 32px);
  padding: 0;
  border: none;
  border-radius: 24px;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  font-family: var(--library-font);
  box-shadow: 0 24px 100px #0003, 0 2px 10px #0001;
  overscroll-behavior: contain;
}
.variant-picker.has-downloads {
  --footer: 64px;
  container-type: inline-size;
}
.variant-picker::backdrop {
  background: rgb(16 18 21 / 38%);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
.variant-panel {
  padding: var(--inset);
}
.variant-panel header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin: 2px 4px 18px;
}
.variant-panel h2 {
  font: 650 clamp(20px, 2.2vw, 26px) / 1.2 var(--library-font);
  letter-spacing: -0.04em;
  overflow-wrap: anywhere;
}
.variant-panel p {
  font-size: 14px;
  margin: 3px 0 0;
  opacity: 0.66;
}
.variant-close {
  flex: 0 0 38px;
  height: 38px;
  font-size: 20px;
  border-radius: 50%;
  background: rgba(var(--v-theme-on-surface), 0.07);
}
.variant-grid {
  display: grid;
  grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  gap: var(--gap);
}
.variant-option {
  position: relative;
  background: rgba(var(--v-theme-on-surface), 0.045);
  border-radius: clamp(11px, 1.2vw, 16px);
  overflow: hidden;
}
.variant-option img {
  display: block;
  width: 100%;
  height: auto;
  max-height: max(95px, calc((100dvh - 180px - var(--footer)) / 2));
  object-fit: contain;
}
.variant-option span {
  position: absolute;
  left: 9px;
  bottom: 9px;
  min-width: 24px;
  padding: 0 6px;
  border-radius: 20px;
  background: #1119;
  color: #fff;
  font: 600 12px/24px var(--library-font);
  font-variant-numeric: tabular-nums;
}
.variant-option.chosen span {
  background: #fff;
  color: #111;
  box-shadow: 0 1px 6px #0003;
}
.variant-details,
.variant-selection,
.variant-actions,
.variant-switch,
.variant-download {
  display: flex;
  align-items: center;
  gap: 8px;
}
.variant-details {
  flex-wrap: wrap;
  padding: 0;
  justify-content: space-between;
  margin-top: 16px;
  font: 600 13px/1.3 var(--library-font);
}
.variant-selection {
  gap: clamp(8px, 2vw, 18px);
}
.variant-switch {
  background: rgba(var(--v-theme-on-surface), 0.065);
  border-radius: 13px;
  padding: 3px;
  gap: 0;
}
.variant-switch label {
  position: relative;
}
.variant-switch input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0;
  cursor: pointer;
}
.variant-switch span {
  display: grid;
  place-items: center;
  width: clamp(36px, 10vw, 40px);
  height: 38px;
  border-radius: 10px;
}
.variant-switch input:checked + span {
  background: rgb(var(--v-theme-surface));
  box-shadow: 0 1px 5px #0002;
}
.variant-size {
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
.variant-size small {
  display: block;
  opacity: 0.66;
  font-size: 12px;
  margin-bottom: 2px;
}
.variant-actions > * {
  justify-content: center;
  border-radius: 13px;
  min-height: 44px;
  padding: 0 14px;
  color: inherit;
  background: rgba(var(--v-theme-on-surface), 0.065);
  text-decoration: none;
}
.variant-actions .variant-download {
  background: rgb(var(--v-theme-on-surface));
  color: rgb(var(--v-theme-surface));
  gap: 6px;
}
.variant-download i {
  font-size: 18px;
}
.variant-actions > :hover {
  opacity: 0.84;
}
.variant-zip:disabled {
  opacity: 0.6;
  cursor: progress;
}
.variant-panel :is(button, a):focus-visible,
.variant-switch input:focus-visible + span {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
@container (max-width: 600px) {
  .variant-details {
    margin-top: 12px;
  }
  .variant-selection,
  .variant-actions {
    width: 100%;
    justify-content: space-between;
  }
  .variant-size {
    text-align: end;
    white-space: nowrap;
  }
  .variant-actions > * {
    flex: auto;
    padding: 0 8px;
  }
  .variant-option img {
    --footer: 112px;
  }
}
@container (max-width: 300px) {
  .variant-switch span { width: 32px; }
  .variant-size { font-size: 11px; }
}
@media (max-width: 600px) {
  .variant-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (prefers-reduced-motion: no-preference) {
  .variant-picker[open] {
    animation: show-variants 190ms cubic-bezier(0.2, 0.7, 0.2, 1);
  }
  .variant-option {
    transition: transform 160ms ease;
  }
  .variant-option:active {
    transform: scale(0.98);
  }
  @keyframes show-variants {
    from {
      opacity: 0;
      transform: translateY(8px) scale(0.98);
    }
  }
}
</style>

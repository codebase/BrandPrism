<template>
  <dialog
    ref="dialog"
    class="variant-picker"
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
          :aria-label="$gettext('View variation %{n}', { n: index + 1 })"
          @click="choose(index)"
        >
          <img :src="preview(item)" :loading="index < 6 ? 'eager' : 'lazy'" :width="item.Width" :height="item.Height" alt="" />
          <span aria-hidden="true">{{ index + 1 }}</span>
        </button>
      </div>
    </div>
  </dialog>
</template>

<script>
import Thumb from "model/thumb";

export default {
  name: "VariantPicker",
  props: {
    title: { type: String, default: "" },
    items: { type: Array, required: true },
  },
  emits: ["dismiss"],
  data() {
    return { selected: null, subscription: null };
  },
  computed: {
    ratio() {
      // A two-by-two grid of like-sized frames can fit the viewport without letterboxing.
      const first = this.items[0];
      return this.items.length === 4 && first.Width && first.Height ? first.Width / first.Height : 2;
    },
  },
  mounted() {
    this.show();
    this.subscription = this.$event.subscribe("lightbox.leave", () => {
      if (this.selected !== null && !this.$refs.dialog.open) {
        this.show();
      }
    });
  },
  beforeUnmount() {
    this.$event.unsubscribe(this.subscription);
    this.$refs.dialog.close();
  },
  methods: {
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
  width: min(860px, calc(100vw - 28px), max(300px, calc((100dvh - 196px) * var(--ratio) + 2 * var(--inset) + var(--gap))));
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
  max-height: max(95px, calc((100dvh - 180px) / 2));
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
.variant-panel button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 2px;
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

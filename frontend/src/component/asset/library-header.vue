<template>
  <section class="asset-heading" :aria-label="$gettext('Asset Library')">
    <h1>{{ $gettext("Asset Library") }}</h1>
    <div class="asset-controls">
      <div v-if="types.length" class="asset-types" role="group" :aria-label="$gettext('Media Type')">
        <button
          v-for="item in [{ value: '', text: $gettext('All') }, ...types]"
          :key="item.value"
          type="button"
          :aria-pressed="(filter.type || '') === item.value"
          :disabled="loading"
          @click="$emit('change', { type: item.value })"
        >
          {{ item.text }}
        </button>
      </div>
      <div class="asset-colors" role="group" :aria-label="$gettext('Color')">
        <button
          v-for="color in colors"
          :key="color.Slug"
          type="button"
          :title="color.Name"
          :aria-label="color.Name"
          :aria-pressed="filter.color === color.Slug"
          :disabled="loading"
          :style="{ '--swatch': color.Example }"
          @click="$emit('change', { color: filter.color === color.Slug ? '' : color.Slug })"
        ></button>
      </div>
    </div>
  </section>
</template>

<script>
import { Colors } from "options/options";
import { photoTypeOptions } from "common/photo-types";

export default {
  name: "AssetLibraryHeader",
  props: {
    filter: { type: Object, required: true },
    loading: Boolean,
  },
  emits: ["change"],
  computed: {
    types() {
      return photoTypeOptions({}, this.filter.q);
    },
    colors() {
      return Colors();
    },
  },
};
</script>

<style scoped>
.asset-heading {
  padding: 22px clamp(16px, 2vw, 36px) 14px;
  font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
}
.asset-heading h1 {
  margin: 0 0 14px;
  font: 650 clamp(26px, 3vw, 36px) / 1.15 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  letter-spacing: -0.04em;
}
.asset-controls, .asset-types, .asset-colors {
  display: flex;
  align-items: center;
}
.asset-controls {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 24px;
}
.asset-types, .asset-colors {
  max-width: 100%;
  overflow-x: auto;
  padding: 4px;
  scrollbar-width: thin;
}
.asset-types {
  background: rgb(var(--v-theme-on-background) / 6%);
  border-radius: 14px;
}
.asset-types button {
  padding: 0 13px;
  white-space: nowrap;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 550;
  letter-spacing: -0.01em;
  min-height: 34px;
}
.asset-types button:hover {
  background: rgb(var(--v-theme-on-background) / 6%);
}
.asset-types button[aria-pressed="true"] {
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 1px 5px #0002, 0 0 0 1px #00000009;
}
.asset-colors button {
  flex: 0 0 26px;
  height: 36px;
  display: grid;
  place-items: center;
  border-radius: 9px;
}
.asset-colors button::before {
  content: "";
  width: 17px;
  height: 17px;
  border-radius: 50%;
  background: var(--swatch);
  box-shadow: inset 0 0 0 1px #0002, 0 0 0 1px #ffffff30;
}
.asset-colors button[aria-pressed="true"]::before {
  outline: 2px solid currentColor;
  outline-offset: 2px;
}
.asset-heading button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -1px;
}
@media (hover: hover) and (prefers-reduced-motion: no-preference) {
  .asset-colors button::before { transition: transform 160ms ease; }
  .asset-colors button:hover::before { transform: scale(1.12); }
}
@media (pointer: coarse) {
  .asset-colors button { flex-basis: 36px; height: 44px; }
  .asset-types button { min-height: 44px; }
}
</style>

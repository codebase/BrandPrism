<template>
  <section class="asset-heading" :class="{ 'demo-heading': $staticDemo }" :aria-label="$gettext('Asset Library')">
    <div class="asset-title">
      <h1>{{ $gettext("Asset Library") }}</h1>
      <button v-if="canManage" class="managed-link" type="button" @click="$emit('manage')">
        <i class="mdi mdi-layers-outline" aria-hidden="true"></i>
        {{ $gettext("Managed Files") }}
        <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
      </button>
      <div v-if="filter.q || filter.color || filter.collection || filter.type" class="filter-summary">
        <span v-if="$staticDemo" class="asset-count" role="status">{{ resultCount === 1 ? $gettext("1 result") : $gettext("%{n} results", { n: resultCount }) }}</span>
        <button class="asset-reset" type="button" :disabled="loading" @click="clear">
          {{ $gettext("Clear Filters") }}
        </button>
      </div>
      <div v-else-if="$staticDemo" class="asset-count">
        <template v-if="filter.kind === 'files'">{{ $gettext("%{n} brand files", { n: fileCount }) }}</template>
        <template v-else>{{ $gettext("%{concepts} sets · %{images} images", { concepts: $config.values.count.all, images: $config.values.count.files }) }}</template>
      </div>
    </div>
    <div class="asset-controls" :class="{ 'demo-controls': $staticDemo }">
      <div v-if="$staticDemo" class="demo-kinds" role="group" :aria-label="$gettext('Asset type')">
        <button
          v-for="item in kinds"
          :key="item.value"
          type="button"
          :data-kind="item.value"
          :aria-pressed="(filter.kind || '') === item.value"
          @click="$emit('change', item.value === 'files' ? { kind: 'files', color: '', collection: '', type: '' } : { kind: item.value })"
        >
          {{ item.text }}
        </button>
      </div>
      <div v-else-if="types.length" class="asset-types" role="group" :aria-label="$gettext('Media Type')">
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
      <label v-if="$staticDemo && filter.kind !== 'files' && $config.values.collections?.length" class="collection-filter asset-picker" :class="{ chosen: filter.collection }">
        <i class="mdi mdi-folder-outline" aria-hidden="true"></i>
        <span>{{ filter.collection || $gettext("All collections") }}</span>
        <select :aria-label="$gettext('Image collection')" :value="filter.collection || ''" @change="$emit('change', { collection: $event.target.value })">
          <option value="">{{ $gettext("All collections") }}</option>
          <option v-for="name in $config.values.collections" :key="name" :value="name">{{ name }}</option>
        </select>
      </label>
      <div v-if="filter.kind !== 'files'" class="asset-colors" role="group" :aria-label="$gettext('Color')">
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
    resultCount: { type: Number, default: 0 },
    fileCount: { type: Number, default: 0 },
    canManage: Boolean,
  },
  emits: ["change", "manage"],
  computed: {
    kinds() {
      return [
        { value: "", text: this.$gettext("All") },
        { value: "images", text: this.$gettext("Images") },
        { value: "files", text: this.$gettext("Brand files") },
      ];
    },
    types() {
      return photoTypeOptions({}, this.filter.q);
    },
    colors() {
      const colors = Colors();
      const order = ["red", "orange", "gold", "yellow", "lime", "green", "teal", "cyan", "blue", "purple", "magenta", "pink", "brown", "white", "grey", "black"];
      return [...colors].sort((a, b) => order.indexOf(a.Slug) - order.indexOf(b.Slug));
    },
  },
  methods: {
    clear() {
      const empty = { q: "", color: "" };
      if (this.filter.type) {
        empty.type = "";
      }
      if (this.filter.collection) {
        empty.collection = "";
      }
      this.$emit("change", empty);
    },
  },
};
</script>

<style scoped>
.asset-heading {
  padding: clamp(22px, 2.5vw, 38px) var(--library-gutter, 20px) 18px;
  font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
}
.asset-title {
  display: flex;
  align-items: center;
  gap: 4px 20px;
  flex-wrap: wrap;
  margin: 0 0 14px;
}
.asset-heading h1 {
  margin: 0;
  font: 650 clamp(30px, 3vw, 44px) / 1.15 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  letter-spacing: -0.052em;
}
.managed-link {
  border-radius: 12px;
  background: rgba(var(--v-theme-on-background), 0.06);
  padding: 0 11px;
  min-height: 40px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 14px;
  font-weight: 540;
}
.managed-link i { font-size: 17px; }
.managed-link:hover { background: rgba(var(--v-theme-on-background), 0.1); }
.filter-summary {
  display: flex;
  align-items: center;
  gap: 15px;
}
.asset-reset {
  min-height: 30px;
  border-radius: 10px;
  background: rgba(var(--v-theme-on-background), 0.06);
  padding: 0 10px;
  font-size: 14px;
  font-weight: 500;
}
.asset-reset:disabled {
  opacity: 0.5;
  cursor: default;
}
.asset-count {
  line-height: 30px;
  font-size: 15px;
  letter-spacing: -0.015em;
  color: rgba(var(--v-theme-on-background), 0.64);
  font-variant-numeric: tabular-nums;
}
.asset-controls, .asset-types, .demo-kinds {
  display: flex;
  align-items: center;
}
.asset-controls {
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 24px;
}
.asset-types, .demo-kinds {
  max-width: 100%;
  overflow-x: auto;
  padding: 4px;
  scrollbar-width: thin;
  background: rgba(var(--v-theme-on-background), 0.06);
  border-radius: 14px;
}
.asset-types button, .demo-kinds button {
  padding: 0 13px;
  white-space: nowrap;
  border-radius: 10px;
  font-size: 13px;
  font-weight: 550;
  letter-spacing: -0.01em;
  min-height: 34px;
}
.asset-types button:hover, .demo-kinds button:hover {
  background: rgba(var(--v-theme-on-background), 0.06);
}
.asset-types button[aria-pressed="true"], .demo-kinds button[aria-pressed="true"] {
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 1px 5px #0002, 0 0 0 1px #00000009;
}
.asset-colors {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  width: min(100%, 400px);
  padding-inline: 8px;
  isolation: isolate;
}
/* Let the circles overlap while keeping the actual button targets separate. */
.asset-colors button {
  height: 44px;
  min-width: 0;
  display: grid;
  grid-template-columns: 100%;
  place-items: center;
  touch-action: manipulation;
}
.asset-colors button::before {
  content: "";
  width: calc(100% + 5px);
  aspect-ratio: 1;
  pointer-events: none;
  border-radius: 50%;
  border: 1.5px solid rgb(var(--v-theme-background));
  background: var(--swatch);
  box-shadow: inset 0 0 0 1px #00000012, inset 0 2px 3px #ffffff38;
}
.asset-colors button:is([aria-pressed="true"], :focus-visible) {
  z-index: 2;
}
.asset-colors button[aria-pressed="true"]::before {
  outline: 2px solid currentColor;
  outline-offset: 1px;
}
.asset-heading button:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: -1px;
  border-radius: 9px;
}
@media (hover: hover) {
  .asset-colors button:enabled:hover { z-index: 1; }
  .asset-colors button:enabled:hover::before { transform: translateY(-2px); }
}
@media (prefers-reduced-motion: no-preference) {
  .asset-colors button::before { transition: transform 150ms ease-out; }
}
@media (pointer: coarse) {
  .asset-types button { min-height: 44px; }
}

.demo-controls {
  justify-content: flex-start;
  gap: 8px 16px;
}
.collection-filter {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding-inline: 12px 36px;
  background: rgba(var(--v-theme-on-background), 0.05);
  font-size: 14px;
  font-weight: 500;
  border-radius: 10px;
  height: 42px;
}
.collection-filter i { flex: none; font-size: 17px; }
.collection-filter span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.collection-filter select {
  position: absolute;
  inset: 0;
  opacity: 0;
}
.collection-filter:hover { background: rgba(var(--v-theme-on-background), 0.085); }
.collection-filter:focus-within { outline: 2px solid currentColor; outline-offset: 2px; }
@media (min-width: 720px) {
  .demo-controls .asset-colors {
    flex: 1 0 284px;
    max-width: 400px;
    margin-inline-start: auto;
  }
}
@media (max-width: 520px) {
  .demo-controls { gap: 4px 8px; }
  .demo-kinds button { padding-inline: 9px; }
  .collection-filter { margin-inline-start: auto; font-size: 13px; }
  .collection-filter i:first-child { display: none; }
  .asset-title { margin-bottom: 9px; gap: 2px 12px; }
  .asset-count { font-size: 13px; }
}
@media (max-width: 389px) {
  .collection-filter:not(.chosen) span { display: none; }
  .collection-filter:not(.chosen) i:first-child { display: inline-block; font-size: 21px; }
  .collection-filter.chosen { margin-inline-start: 0; }
}
@media (max-width: 819px) {
  .asset-types {
    flex-wrap: wrap;
    width: 100%;
  }
  .asset-types button {
    flex: 1 0 auto;
    padding-inline: 10px;
  }
}
</style>

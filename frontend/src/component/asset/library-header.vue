<template>
  <section class="asset-heading" :class="{ 'demo-heading': $staticDemo }" :aria-label="$gettext('Asset Library')">
    <h1>{{ $gettext("Asset Library") }}</h1>
    <div class="asset-controls" :class="{ 'demo-controls': $staticDemo }">
      <template v-if="$staticDemo">
        <div v-if="filter.q || filter.color" class="filter-summary">
          <span class="asset-count" role="status">{{ resultCount === 1 ? $gettext("1 result") : $gettext("%{n} results", { n: resultCount }) }}</span>
          <button class="asset-reset" type="button" :disabled="loading" @click="$emit('change', { q: '', color: '' })">
            {{ $gettext("Clear Filters") }}
          </button>
        </div>
        <div v-else class="asset-count">
          {{ $gettext("%{concepts} concepts · %{images} images", { concepts: $config.values.count.all, images: $config.values.count.files }) }}
        </div>
      </template>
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
    resultCount: { type: Number, default: 0 },
  },
  emits: ["change"],
  computed: {
    types() {
      return photoTypeOptions({}, this.filter.q);
    },
    colors() {
      const colors = Colors();
      const order = ["red", "orange", "gold", "yellow", "lime", "green", "teal", "cyan", "blue", "purple", "magenta", "pink", "brown", "white", "grey", "black"];
      return [...colors].sort((a, b) => order.indexOf(a.Slug) - order.indexOf(b.Slug));
    },
  },
};
</script>

<style scoped>
.asset-heading {
  padding: clamp(22px, 2.5vw, 38px) var(--library-gutter, 20px) 18px;
  font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
}
.asset-heading h1 {
  margin: 0 0 14px;
  font: 650 clamp(30px, 3vw, 44px) / 1.15 -apple-system, BlinkMacSystemFont, "Helvetica Neue", sans-serif;
  letter-spacing: -0.052em;
}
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
  font-size: 15px;
  letter-spacing: -0.015em;
  color: rgba(var(--v-theme-on-background), 0.64);
  font-variant-numeric: tabular-nums;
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
  background: rgba(var(--v-theme-on-background), 0.06);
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
  background: rgba(var(--v-theme-on-background), 0.06);
}
.asset-types button[aria-pressed="true"] {
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  box-shadow: 0 1px 5px #0002, 0 0 0 1px #00000009;
}
.asset-colors button {
  flex: 0 0 28px;
  height: 36px;
  display: grid;
  place-items: center;
  border-radius: 9px;
}
.asset-colors button::before {
  content: "";
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--swatch);
  box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.08), 0 0 0 1px rgba(255, 255, 255, 0.22);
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
  .asset-colors button:hover::before { transform: scale(1.1); }
}
@media (pointer: coarse) {
  .asset-colors button { flex-basis: 36px; height: 44px; }
  .asset-types button { min-height: 44px; }
}

.demo-heading h1 {
  margin: 0;
}
.demo-controls {
  min-height: 42px;
}
.asset-colors button:nth-child(13) {
  margin-inline-start: 10px;
}
@media (min-width: 820px) {
  .demo-heading {
    padding-bottom: 16px;
  }
  .demo-controls {
    margin-top: 1px;
  }
  .demo-controls .asset-colors {
    margin-top: -32px;
    padding-block: 8px;
  }
}
@media (max-width: 819px) {
  .demo-controls {
    margin-top: 3px;
  }
  .asset-controls .asset-colors button {
    margin: 0;
    width: 100%;
    height: 40px;
  }
  .asset-controls .asset-colors button::before {
    width: min(4vw, 18px);
    height: min(4vw, 18px);
  }
  .asset-controls .asset-colors {
    width: 100%;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    padding: 0;
  }
  .asset-types {
    flex-wrap: wrap;
    width: 100%;
  }
  .asset-types button {
    flex: 1 0 auto;
    padding-inline: 10px;
  }
  .demo-controls .asset-count {
    line-height: 24px;
  }
}
</style>

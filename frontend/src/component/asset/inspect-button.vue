<template>
  <button
    type="button"
    class="asset-inspect"
    :title="$gettext('Asset Details')"
    :aria-label="$gettext('Details for %{title}', { title })"
    aria-haspopup="dialog"
    @mousedown.stop
    @touchstart.stop
    @touchend.stop
    @keydown.stop
    @click.stop="$emit('inspect')"
  >
    <i class="mdi mdi-information-outline" aria-hidden="true"></i>
  </button>
</template>

<script>
export default {
  name: "AssetInspectButton",
  props: { title: { type: String, required: true } },
  emits: ["inspect"],
};
</script>

<style scoped>
.asset-inspect {
  width: 32px;
  height: 32px;
  color: currentColor;
  border-radius: 50%;
  line-height: 1;
  font-size: 20px;
  display: grid;
  place-items: center;
}
.asset-inspect:hover { background: rgba(var(--v-theme-on-background), 0.09); }
.asset-inspect:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.search-results .result.preview .asset-inspect,
.search-results .result .preview .asset-inspect {
  inset: 5px auto auto 5px;
  background: rgb(18 20 26 / 60%);
  color: white;
  width: 29px;
  height: 29px;
  z-index: 1;
  box-shadow: inset 0 0 0 1px #ffffff38;
}
.search-results .preview .asset-inspect i { font-size: 19px; }
.search-results .preview:has(.preview-details > *) .asset-inspect { top: 28px; }
@media (hover: hover) and (pointer: fine) {
  .search-results .preview .asset-inspect { opacity: 0; }
  .search-results .result:hover .asset-inspect, .search-results .preview .asset-inspect:focus-visible { opacity: 1; }
}
</style>

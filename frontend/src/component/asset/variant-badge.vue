<template>
  <button
    type="button"
    class="variant-badge"
    :aria-label="$gettext('View %{count} Variations', { count })"
    :title="$gettext('View %{count} Variations', { count })"
    @mousedown.stop
    @touchstart.stop
    @touchend.stop
    @click.stop="$emit('open')"
  >
    <i class="mdi mdi-image-multiple-outline" aria-hidden="true"></i>
    {{ count }}
  </button>
</template>

<script>
export default {
  name: "PVariantBadge",
  props: {
    count: { type: Number, required: true },
  },
  emits: ["open"],
};
</script>

<style scoped>
.search-results .preview button.variant-badge {
  inset-block-start: 10px;
  inset-inline-end: 10px;
  gap: 4px;
  width: auto;
  min-width: 40px;
  height: 26px;
  padding-inline: 8px;
  border-radius: 13px;
  color: white;
  background: rgb(15 17 24 / 62%);
  box-shadow: inset 0 0 0 1px #ffffff30, 0 1px 4px #0002;
  backdrop-filter: blur(10px);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.variant-badge i {
  font-size: 15px;
}
.search-results .preview button.variant-badge:hover {
  background: rgb(15 17 24 / 90%);
}
.variant-badge:focus-visible {
  outline: 2px solid white;
  outline-offset: 2px;
}
</style>

<template>
  <span class="prism-panes page-loader" role="progressbar" :aria-label="$gettext('Loading…')">
    <span v-for="pane in 6" :key="pane" aria-hidden="true"></span>
  </span>
</template>

<script>
export default {
  name: "PLoading",
};
</script>

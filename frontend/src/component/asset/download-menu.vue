<template>
  <div class="p-asset-download-menu">
    <v-menu :model-value="visible" class="download-menu" @update:model-value="onMenu">
      <template #activator="{ props }">
        <v-btn
          v-bind="props"
          density="comfortable"
          icon="mdi-download"
          :tabindex="tabindex"
          class="download-menu__btn"
          :class="buttonClass"
          :title="$gettext('Download')"
        ></v-btn>
      </template>

      <v-list slim nav density="compact" bg-color="navigation" class="download-menu__list">
        <v-list-subheader>{{ $gettext('Download Size') }}</v-list-subheader>
        <v-list-item
          v-for="size in sizes"
          :key="size.value"
          :value="size.value"
          :prepend-icon="size.icon"
          :title="size.label"
          class="download-menu__item"
          @click="download(size.value)"
        >
          <template #append>
            <span class="download-menu__dimensions">{{ size.dimensions }}</span>
          </template>
        </v-list-item>
      </v-list>
    </v-menu>
  </div>
</template>

<script>
export default {
  name: "PAssetDownloadMenu",
  props: {
    assetUid: {
      type: String,
      required: true,
    },
    assetName: {
      type: String,
      default: "asset",
    },
    tabindex: {
      type: Number,
      default: 0,
    },
    buttonClass: {
      type: String,
      default: "",
    },
  },
  emits: ["download"],
  data() {
    return {
      visible: false,
      sizes: [
        {
          value: "small",
          label: this.$gettext("Small"),
          dimensions: "240×240",
          icon: "mdi-image-size-select-small",
        },
        {
          value: "medium",
          label: this.$gettext("Medium"),
          dimensions: "800×600",
          icon: "mdi-image-size-select-large",
        },
        {
          value: "large",
          label: this.$gettext("Large"),
          dimensions: "1920×1080",
          icon: "mdi-image-size-select-actual",
        },
        {
          value: "full",
          label: this.$gettext("Full Size"),
          dimensions: "Original",
          icon: "mdi-file-image",
        },
      ],
    };
  },
  methods: {
    show() {
      this.visible = true;
    },
    hide() {
      this.visible = false;
    },
    onMenu(show) {
      this.visible = show;
    },
    download(size) {
      const url = `/api/v1/assets/${this.assetUid}/download?size=${size}`;

      // Create a temporary link to trigger download
      const link = document.createElement("a");
      link.href = url;
      link.download = `${this.assetName}_${size}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      this.$emit("download", { size, uid: this.assetUid });
      this.hide();
    },
  },
};
</script>

<style lang="scss">
.p-asset-download-menu {
  display: inline-block;

  .download-menu__dimensions {
    font-size: 0.75rem;
    color: rgba(255, 255, 255, 0.6);
    margin-left: 8px;
  }

  .download-menu__list {
    min-width: 180px;
  }
}
</style>

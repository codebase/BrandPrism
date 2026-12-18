<template>
  <v-dialog
    :model-value="visible"
    :max-width="440"
    persistent
    class="p-meta-location-dialog"
    @keydown.esc.exact.stop="close"
    @after-enter="afterEnter"
    @after-leave="afterLeave"
  >
    <v-card>
      <v-toolbar flat color="navigation" density="comfortable">
        <v-toolbar-title>{{ $gettext("Adjust Location") }}</v-toolbar-title>
        <v-btn icon class="action-close" :aria-label="$gettext('Close')" @click.stop="close">
          <v-icon>mdi-close</v-icon>
        </v-btn>
      </v-toolbar>
      <v-card-text class="pt-5 pb-0">
        <v-text-field
          v-model="latitude"
          :label="$gettext('Latitude')"
          placeholder="37.75267"
          type="number"
          min="-90"
          max="90"
          step="any"
          :error="latitude !== '' && !inRange(latitude, 90)"
          @keydown.enter.exact.prevent="confirm"
        />
        <v-text-field
          v-model="longitude"
          :label="$gettext('Longitude')"
          placeholder="-122.543"
          type="number"
          min="-180"
          max="180"
          step="any"
          :error="longitude !== '' && !inRange(longitude, 180)"
          @keydown.enter.exact.prevent="confirm"
        />
      </v-card-text>
      <v-card-actions>
        <v-spacer />
        <v-btn class="action-cancel" @click.stop="close">{{ $gettext("Cancel") }}</v-btn>
        <v-btn variant="flat" color="highlight" class="action-confirm" :disabled="!valid" @click="confirm">
          {{ $gettext("Confirm") }}
        </v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>

<script>
export default {
  name: "PMetaLocationDialog",
  props: {
    visible: Boolean,
    latlng: {
      type: Array,
      default: () => [0, 0],
    },
  },
  emits: ["update:latlng", "close", "confirm"],
  data() {
    return { latitude: "", longitude: "" };
  },
  computed: {
    valid() {
      return this.inRange(this.latitude, 90) && this.inRange(this.longitude, 180);
    },
  },
  watch: {
    visible: {
      immediate: true,
      handler(show) {
        if (show) {
          const [lat, lng] = this.latlng;
          const empty = !lat && !lng;
          this.latitude = empty ? "" : lat ?? "";
          this.longitude = empty ? "" : lng ?? "";
        }
      },
    },
  },
  methods: {
    inRange(value, limit) {
      return value != null && String(value).trim() !== "" && Math.abs(Number(value)) <= limit;
    },
    afterEnter() {
      this.$view.enter(this);
    },
    afterLeave() {
      this.$view.leave(this);
    },
    close() {
      this.$emit("close");
    },
    confirm() {
      if (!this.visible || !this.valid) {
        return;
      }
      const lat = Number(this.latitude);
      const lng = Number(this.longitude);
      this.$emit("update:latlng", [lat, lng]);
      this.$emit("confirm", { lat, lng });
    },
  },
};
</script>

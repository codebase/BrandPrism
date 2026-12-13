<template>
  <div class="brand-fonts">
    <div class="type-controls">
      <label class="preview-text">
        <span>{{ $gettext("Preview Text") }}</span>
        <input v-model="text" type="text" maxlength="80" placeholder="BrandPrism" dir="auto" />
      </label>
      <label class="weight">
        <span>{{ $gettext("Weight") }}</span>
        <select v-model="weight">
          <option v-for="option in weights" :key="option.value" :value="option.value">{{ option.label }} · {{ option.value }}</option>
        </select>
        <i aria-hidden="true" class="mdi mdi-chevron-down"></i>
      </label>
    </div>
    <div class="specimens">
      <section v-for="font in fonts" :key="font.name" class="specimen">
        <div class="font-heading">
          <h2>{{ font.name }}</h2>
          <button type="button" :aria-label="$gettext('Copy CSS for %{name}', { name: font.name })" @click="copy($event.currentTarget)">
            <i aria-hidden="true" class="mdi mdi-content-copy"></i>
            {{ $gettext("Copy CSS") }}
          </button>
        </div>
        <div class="sample" :style="{ fontFamily: font.stack, fontWeight: weight }">
          <bdi dir="auto">{{ text.trim() || "BrandPrism" }}</bdi>
          <span dir="ltr" aria-hidden="true">Aa Bb Cc Dd Ee Ff Gg 0123456789</span>
        </div>
        <code dir="ltr">font-family: {{ font.stack }};</code>
      </section>
    </div>
    <p>{{ $gettext("These font stacks use fonts already on your device. The typeface and available weights vary by system.") }}</p>
  </div>
</template>

<script>
import { brandFonts, copyBrandValue } from "options/brand-palette";

export default {
  name: "BrandFonts",
  data() {
    return { fonts: brandFonts, text: "BrandPrism", weight: 500 };
  },
  computed: {
    weights() {
      return [
        { value: 400, label: this.$gettext("Regular") },
        { value: 500, label: this.$gettext("Medium") },
        { value: 600, label: this.$gettext("Semibold") },
        { value: 700, label: this.$gettext("Bold") },
      ];
    },
  },
  methods: {
    async copy(button) {
      const code = button.closest(".specimen").querySelector("code");
      if (await copyBrandValue(code)) {
        this.$notify.success(this.$gettext("Copied CSS"));
      } else {
        this.$notify.info(this.$gettext("Clipboard unavailable. Copy the selected CSS manually."));
      }
    },
  },
};
</script>

<style scoped>
.brand-fonts {
  container-type: inline-size;
}
.type-controls,
.font-heading,
.font-heading button {
  display: flex;
  align-items: center;
}
.type-controls {
  gap: 16px;
  margin-bottom: 24px;
}
.type-controls label {
  display: grid;
  min-width: 0;
  gap: 6px;
  font-size: 14px;
  letter-spacing: -0.015em;
  font-weight: 540;
}
.preview-text {
  flex: 1;
}
.type-controls select,
.type-controls input {
  appearance: none;
  height: 48px;
  font: 400 16px/1.3 var(--library-font, sans-serif);
  padding-inline: 16px;
  min-width: 0;
  width: 100%;
  color: rgb(var(--v-theme-on-surface));
  background-color: rgb(var(--v-theme-surface));
  border: 1px solid rgba(var(--v-theme-on-background), 0.18);
  border-radius: 14px;
}
.weight {
  position: relative;
}
.type-controls select {
  cursor: pointer;
  padding-inline-end: 46px;
}
.weight i {
  position: absolute;
  inset-inline-end: 15px;
  bottom: 12px;
  font-size: 18px;
  line-height: 24px;
  pointer-events: none;
}
.specimens {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: clamp(16px, 2cqw, 32px);
}
.specimen {
  container-type: inline-size;
  min-width: 0;
  padding: clamp(18px, 2.6cqw, 42px);
  border-radius: 24px;
  border: 1px solid rgba(var(--v-theme-on-background), 0.1);
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  display: flex;
  flex-direction: column;
  gap: clamp(22px, 3vw, 50px);
}
.font-heading {
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.font-heading h2 {
  font-size: clamp(19px, 4.2cqw, 26px);
  letter-spacing: -0.038em;
  font-weight: 620;
}
.font-heading button {
  gap: 6px;
  min-height: 40px;
  font: 520 13px/1.2 var(--library-font, sans-serif);
  color: inherit;
  padding-inline: 12px;
  border-radius: 30px;
  background: rgba(var(--v-theme-on-surface), 0.065);
}
.font-heading button:hover {
  background: rgba(var(--v-theme-on-surface), 0.11);
}
.sample {
  margin-block: auto;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.sample bdi {
  display: block;
  font-size: min(15cqw, 100px);
  line-height: 1.16;
  letter-spacing: -0.055em;
}
.sample span {
  display: block;
  font-size: clamp(13px, 3.6cqw, 23px);
  opacity: 0.72;
  margin-top: 20px;
  letter-spacing: -0.018em;
}
.specimen code {
  display: block;
  padding: 16px 0 0;
  background: none;
  border-top: 1px solid rgba(var(--v-theme-on-surface), 0.12);
  -webkit-user-select: text;
  user-select: text;
  text-align: start;
  font: 400 13px/1.6 var(--v-font-family-mono, monospace);
  white-space: normal;
  overflow-wrap: anywhere;
  opacity: 0.78;
}
.brand-fonts p {
  margin: 20px 0;
  font-size: 14px;
  opacity: 0.72;
}
.brand-fonts :focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 3px;
}
@container (max-width: 800px) {
  .specimens {
    grid-template-columns: minmax(0, 1fr);
  }
}
@container (max-width: 480px) {
  .type-controls {
    display: grid;
  }
}
</style>

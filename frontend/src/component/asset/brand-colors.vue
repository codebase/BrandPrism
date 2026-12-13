<template>
  <div class="brand-colors">
    <section v-for="(group, index) in groups" :key="group.name" :aria-label="group.name">
      <div class="palette-heading">
        <h2>{{ group.name }}</h2>
        <a v-if="index === 0" class="palette-export" download="brandprism-colors.css" :href="paletteFile">
          <i aria-hidden="true" class="mdi mdi-tray-arrow-down"></i>
          {{ $gettext("Download CSS") }}
        </a>
      </div>
      <div class="swatches">
        <button
          v-for="color in group.colors"
          :key="color.hex"
          type="button"
          class="swatch"
          :aria-label="$gettext('Copy %{name} %{hex}', { name: color.name, hex: color.hex })"
          @click="copy($event.currentTarget)"
        >
          <span class="chip" :style="{ backgroundColor: color.hex }"></span>
          <span class="name">{{ color.name }}</span>
          <span class="value">
            <code dir="ltr">{{ color.hex }}</code>
            <i class="mdi mdi-content-copy" aria-hidden="true"></i>
          </span>
        </button>
      </div>
    </section>
  </div>
</template>

<script>
import { brandPalette, copyBrandValue } from "options/brand-palette";

export default {
  name: "BrandColors",
  computed: {
    groups() {
      return [
        { name: this.$gettext("Spectrum"), colors: brandPalette.slice(0, 6) },
        { name: this.$gettext("Neutrals"), colors: brandPalette.slice(6) },
      ];
    },
    paletteFile() {
      const properties = brandPalette.map(({ name, hex }) => "  --bp-" + name.toLowerCase() + ": " + hex + ";");
      return "data:text/css;charset=utf-8," + encodeURIComponent(":root {\n" + properties.join("\n") + "\n}\n");
    },
  },
  methods: {
    async copy(button) {
      const code = button.querySelector("code");
      if (await copyBrandValue(code)) {
        this.$notify.success(this.$gettext("Copied %{hex}", { hex: code.textContent }));
      } else {
        this.$notify.info(this.$gettext("Clipboard unavailable. Copy the selected hex value manually."));
      }
    },
  },
};
</script>

<style scoped>
.brand-colors {
  container-type: inline-size;
}
section + section {
  margin-top: clamp(28px, 4vw, 54px);
}
.palette-heading,
.palette-export,
.value {
  display: flex;
  align-items: center;
}
.palette-heading {
  gap: 10px;
  flex-wrap: wrap;
  justify-content: space-between;
  min-height: 42px;
  margin-bottom: 16px;
}
.palette-heading h2 {
  font-size: clamp(21px, 2vw, 27px);
  line-height: 1.2;
  letter-spacing: -0.04em;
  font-weight: 630;
}
.palette-export {
  gap: 7px;
  padding: 0 14px;
  min-height: 40px;
  font-size: 14px;
  font-weight: 540;
  border-radius: 99px;
  color: inherit;
  text-decoration: none;
  background: rgba(var(--v-theme-on-background), 0.065);
}
.palette-export i {
  font-size: 18px;
}
.palette-export:hover {
  background: rgba(var(--v-theme-on-background), 0.11);
}
.swatches {
  display: grid;
  grid-template-columns: repeat(6, minmax(0, 1fr));
  gap: clamp(10px, 1.35cqw, 24px);
}
.swatch {
  display: flex;
  flex-direction: column;
  align-items: center;
  border: 1px solid rgba(var(--v-theme-on-background), 0.09);
  border-radius: 21px;
  color: rgb(var(--v-theme-on-surface));
  background-color: rgb(var(--v-theme-surface));
  padding: clamp(20px, 2.4cqw, 40px) 4px clamp(15px, 1.7cqw, 26px);
  cursor: copy;
}
.swatch:hover {
  border-color: rgba(var(--v-theme-on-background), 0.23);
  box-shadow: 0 6px 20px #1415190c;
}
.chip {
  display: block;
  width: min(68%, 160px);
  aspect-ratio: 1;
  margin-bottom: clamp(16px, 1.8cqw, 28px);
  border-radius: 50%;
  box-shadow: inset 0 0 0 1px #00000012, 0 0 0 1px #ffffff1a;
}
.name {
  font-size: clamp(16px, 1.4cqw, 20px);
  letter-spacing: -0.035em;
  font-weight: 610;
  line-height: 1.3;
}
.value {
  gap: 6px;
  font-size: 13px;
  margin-top: 5px;
  opacity: 0.72;
}
.value code {
  font: 400 13px/1.4 var(--v-font-family-mono, monospace);
  -webkit-user-select: text;
  user-select: text;
  background: none;
  padding: 0;
}
.swatch:focus-visible,
.palette-export:focus-visible {
  outline: 2px solid currentColor;
  outline-offset: 3px;
}
@container (max-width: 840px) {
  .swatches {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
@container (max-width: 440px) {
  .swatches {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .palette-export {
    padding: 0 11px;
    font-size: 13px;
  }
}
</style>

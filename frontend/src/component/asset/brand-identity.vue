<template>
  <section class="brand-identity" :aria-label="heading">
    <p v-if="!hasContent" class="identity-empty" role="status">{{ missing }}</p>
    <template v-else>
      <div class="identity-tools">
        <div>
          <h2>{{ heading }}</h2>
          <p v-if="colors">{{ $gettext("Select a swatch to copy its hex value.") }}</p>
        </div>
        <div class="identity-actions">
          <button v-if="!colors" type="button" @click="copy($refs.text)">
            <i class="mdi mdi-content-copy" aria-hidden="true"></i>{{ $gettext("Copy Text") }}
          </button>
          <a v-if="canDownload" :download="filename" :href="file">
            <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>
            {{ colors ? $gettext("Download CSS") : $gettext("Download TXT") }}
          </a>
        </div>
      </div>
      <div v-if="colors" class="identity-swatches">
        <button
          v-for="color in colors" :key="color.Token" type="button"
          :aria-label="$gettext('Copy %{name} %{hex}', { name: color.Name, hex: color.Hex })"
          @click="copy($event.currentTarget.querySelector('code'))"
        >
          <span class="identity-chip" aria-hidden="true" :style="{ backgroundColor: color.Hex }"></span>
          <bdi>{{ color.Name }}</bdi>
          <span class="identity-value">
            <code dir="ltr">{{ color.Hex }}</code>
            <i class="mdi mdi-content-copy" aria-hidden="true"></i>
          </span>
        </button>
      </div>
      <p v-else ref="text" dir="auto" class="identity-text">{{ text }}</p>
    </template>
  </section>
</template>

<script>
import { identityColors, identityCSS } from "common/identity-export";
import { canDownloadIdentity } from "common/saved-brands";
import util from "common/util";
import { copyBrandValue } from "options/brand-palette";

export default {
  name: "BrandIdentity",
  props: {
    brand: { type: Object, required: true },
    section: { type: String, required: true },
  },
  computed: {
    heading() {
      if (this.section === "colors") {
        return this.$gettext("Brand Palette");
      }
      return this.section === "fonts" ? this.$gettext("Typography") : this.$gettext("Usage Guidelines");
    },
    // Only the two reserved CSS variables have translated names.
    colors() {
      if (this.section !== "colors") {
        return null;
      }
      const names = { "--brand-primary": this.$gettext("Primary"), "--brand-secondary": this.$gettext("Secondary") };
      return identityColors(this.brand).map(color => ({
        ...color, Name: names[color.Token] || util.stripBidiControls(color.Name),
      }));
    },
    // Both fields are plain editorial text. A typeface description is never CSS.
    text() {
      const value = this.section === "fonts" ? this.brand.Typography : this.brand.Guidelines;
      return typeof value === "string" ? value : "";
    },
    hasContent() {
      return this.colors ? this.colors.length > 0 : Boolean(this.text.trim());
    },
    missing() {
      if (this.section === "colors") {
        return this.$gettext("This brand kit has no saved colors.");
      }
      return this.section === "fonts" ? this.$gettext("This brand kit has no typography notes.") : this.$gettext("This brand kit has no guidelines.");
    },
    canDownload() {
      return canDownloadIdentity(this.$config);
    },
    filename() {
      if (this.colors) {
        return "colors.css";
      }
      return this.section === "fonts" ? "typography.txt" : "guidelines.txt";
    },
    file() {
      return this.colors ? "data:text/css;charset=utf-8," + encodeURIComponent(identityCSS(this.brand))
        : "data:text/plain;charset=utf-8," + encodeURIComponent(this.text);
    },
  },
  methods: {
    // Copy only the visible value. On clipboard failure the helper selects it for manual copying.
    async copy(element) {
      if (await copyBrandValue(element)) {
        this.$notify.success(this.$gettext("Copied to clipboard."));
      } else {
        this.$notify.info(this.$gettext("Clipboard unavailable. Copy the selected text manually."));
      }
    },
  },
};
</script>

<style scoped>
.brand-identity {
  --line: rgba(var(--v-theme-on-background), .10);
  --soft: rgba(var(--v-theme-on-background), .06);
  --muted: rgba(var(--v-theme-on-background), .72);
  container-type: inline-size;
  font: 400 1rem/1.5 var(--library-font);
  overflow-wrap: anywhere;
}
.identity-tools, .identity-actions, .identity-actions > *, .identity-value {
  display: flex;
  align-items: center;
  gap: 8px;
}
.identity-tools, .identity-actions { flex-wrap: wrap; }
.identity-tools { justify-content: space-between; gap: 14px; margin-bottom: 20px; }
.identity-tools h2 { font-size: 1.25rem; font-weight: 620; line-height: 1.25; letter-spacing: -.035em; margin: 0; }
.identity-tools p { margin: 4px 0 0; font-size: .9rem; color: var(--muted); }
.identity-actions > * {
  background: var(--soft);
  color: inherit;
  font: 540 .875rem/1.3 var(--library-font);
  text-decoration: none;
  border-radius: 99px;
  padding: 8px 14px;
  min-height: 44px;
  justify-content: center;
}
.identity-actions i { font-size: 1.1rem; }
.identity-actions > *:hover { background: var(--line); }
.identity-empty { padding-block: 24px; color: var(--muted); border-block: 1px solid var(--line); }
.identity-text {
  margin: 0;
  max-width: 74ch;
  padding-block: 20px;
  border-block-start: 1px solid var(--line);
  line-height: 1.7;
  white-space: pre-wrap;
  unicode-bidi: plaintext;
  -webkit-user-select: text;
  user-select: text;
}
.identity-swatches {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, clamp(7.25rem, 14cqw, 13rem)), 1fr));
  gap: clamp(10px, 1.5cqw, 20px);
}
.identity-swatches button {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: clamp(16px, 2cqw, 28px) 8px;
  min-width: 0;
  border-radius: 18px;
  border: 1px solid var(--line);
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  font: 590 1rem/1.3 var(--library-font);
  letter-spacing: -.025em;
  cursor: copy;
}
.identity-swatches button:hover { border-color: rgba(var(--v-theme-on-background), .3); }
.identity-swatches bdi { max-width: 100%; }
.identity-chip {
  width: min(72%, 8rem);
  aspect-ratio: 1;
  border-radius: 50%;
  margin-bottom: clamp(16px, 1.5cqw, 24px);
  box-shadow: inset 0 0 0 1px rgba(128,128,128,.18);
}
.identity-value { margin-top: 5px; font-size: .84rem; opacity: .76; }
.identity-value code {
  padding: 0;
  font: inherit;
  font-family: var(--v-font-family-mono, monospace);
  letter-spacing: normal;
  background: none;
  -webkit-user-select: text;
  user-select: text;
}
.brand-identity :focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
</style>

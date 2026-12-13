<template>
  <div class="brand-artwork" :class="{ templates }">
    <article v-for="item in items" :key="item.id" class="brand-art-item">
      <button class="art-preview" :style="{ backgroundColor: item.background }" :aria-label="$gettext('Preview %{title}', { title: item.title })" @click="preview(item)">
        <img :src="uri(item)" :alt="item.title" />
        <span class="mdi mdi-arrow-expand" aria-hidden="true"></span>
      </button>
      <div class="art-caption">
        <div>
          <h2>{{ item.title }}</h2>
          <p v-if="templates">{{ item.width }} × {{ item.height }} px</p>
          <p v-else>{{ item.description }}</p>
        </div>
        <div class="formats">
          <a :href="uri(item)" :download="filename(item, 'svg')" :aria-label="$gettext('Download %{name} SVG', { name: item.title })">SVG</a>
          <button :aria-label="$gettext('Download %{name} PNG', { name: item.title })" @click="savePng(item)">PNG</button>
        </div>
      </div>
    </article>
    <dialog ref="preview" class="art-dialog" aria-labelledby="art-title" @click.self="$refs.preview.close()" @keydown.stop>
      <div v-if="current">
        <header>
          <h2 id="art-title">{{ current.title }}</h2>
          <button :aria-label="$gettext('Close')" @click="$refs.preview.close()"><i class="mdi mdi-close" aria-hidden="true"></i></button>
        </header>
        <div class="art-preview" :style="{ backgroundColor: current.background }">
          <img :src="uri(current)" :alt="current.title" />
        </div>
        <div class="art-caption">
          <p>{{ current.description }}</p>
          <div class="formats">
            <a :href="uri(current)" :download="filename(current, 'svg')">SVG</a>
            <button @click="savePng(current)">PNG</button>
          </div>
        </div>
      </div>
    </dialog>
  </div>
</template>

<script>
import saveAs from "file-saver";

export default {
  name: "BrandArtwork",
  props: {
    items: { type: Array, required: true },
    templates: Boolean,
  },
  data() {
    return { current: null };
  },
  methods: {
    uri(item) {
      return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(item.svg);
    },
    filename(item, extension) {
      return "BrandPrism-" + item.id + "." + extension;
    },
    async preview(item) {
      this.current = item;
      await this.$nextTick();
      this.$refs.preview.showModal();
    },
    async savePng(item) {
      try {
        const image = new Image();
        image.src = this.uri(item);
        await image.decode();
        const canvas = document.createElement("canvas");
        const scale = this.templates ? 1 : Math.max(1, 1600 / item.width);
        canvas.width = Math.round(item.width * scale);
        canvas.height = Math.round(item.height * scale);
        canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
        const png = await new Promise((resolve) => canvas.toBlob(resolve));
        if (!png) {
          throw new Error("Missing PNG");
        }
        saveAs(png, this.filename(item, "png"));
      } catch {
        this.$notify.error(this.$gettext("Unable to export the PNG. Try the SVG instead."));
      }
    },
  },
};
</script>

<style scoped>
.brand-artwork {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 360px), 1fr));
  gap: 26px var(--library-gap);
}
.brand-artwork.templates {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 275px), 1fr));
}
.art-preview {
  position: relative;
  display: grid;
  place-items: center;
  width: 100%;
  height: clamp(184px, 24vh, 310px);
  overflow: hidden;
  border-radius: 18px;
  box-shadow: inset 0 0 0 1px #0000000e;
}
.art-preview img {
  width: 68%;
  height: 46%;
  object-fit: contain;
  position: absolute;
}
.templates .art-preview {
  height: clamp(280px, 35vh, 420px);
  background: rgba(var(--v-theme-on-background), 0.055) !important;
}
.templates .art-preview img {
  width: 86%;
  height: 84%;
  filter: drop-shadow(0 5px 12px #15161a19);
}
.art-preview span {
  position: absolute;
  inset: 12px 12px auto auto;
  color: #18181a;
  background: #ffffffcc;
  border-radius: 50%;
  width: 32px;
  line-height: 32px;
  opacity: 0;
}
.art-preview:is(:hover, :focus-visible) span { opacity: 1; }
.art-caption, .art-dialog header, .formats {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.art-caption { margin: 14px 2px 0; flex-wrap: wrap; }
.art-caption > div:first-child { flex: 1 1 160px; }
.art-caption h2, .art-dialog h2 {
  font: 600 17px / 1.3 var(--library-font);
  letter-spacing: -0.024em;
}
.art-caption p {
  font: 400 14px / 1.45 var(--library-font);
  opacity: 0.68;
  margin: 3px 0 0;
}
.formats { gap: 6px; }
.formats a, .formats button, .art-dialog header button {
  font: 600 12px / 36px var(--library-font);
  color: inherit;
  text-decoration: none;
  padding: 0 12px;
  border-radius: 11px;
  background: rgba(var(--v-theme-on-background), 0.06);
}
.formats :is(a, button):hover { background: rgba(var(--v-theme-on-background), 0.12); }
.art-dialog {
  margin: auto;
  width: min(920px, calc(100vw - 28px));
  padding: 0;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  border-radius: 22px;
  border: none;
  overscroll-behavior: contain;
}
.art-dialog > div { padding: 18px; }
.art-dialog header { margin-bottom: 14px; }
.art-dialog header button { font-size: 18px; border-radius: 50%; }
.art-dialog::backdrop { background: #14151966; backdrop-filter: blur(12px); }
.art-dialog .art-preview { height: clamp(190px, 60dvh, 660px); }
.art-dialog .art-preview img { width: 88%; height: 90%; }
@media (pointer: coarse) {
  .formats a, .formats button { line-height: 44px; }
}
</style>

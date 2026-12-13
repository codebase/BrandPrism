<template>
  <dialog ref="panel" class="asset-inspector" aria-labelledby="inspector-title" @cancel.prevent="close" @click.self="close" @keydown.stop>
    <div class="inner">
      <header>
        <strong>{{ $gettext("Asset Details") }}</strong>
        <button type="button" :disabled="index === 0" :aria-label="$gettext('Previous Asset')" @click="$emit('change', index - 1)">
          <i class="mdi mdi-chevron-left" aria-hidden="true"></i>
        </button>
        <button type="button" :disabled="index + 1 >= photos.length" :aria-label="$gettext('Next Asset')" @click="$emit('change', index + 1)">
          <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
        </button>
        <button type="button" class="close-inspector" autofocus :aria-label="$gettext('Close')" @click="close">
          <i class="mdi mdi-close" aria-hidden="true"></i>
        </button>
      </header>
      <div ref="body" class="inspector-body">
        <button class="hero-preview" type="button" :aria-label="$gettext('Preview')" @click="$emit('preview', index, variation)">
          <img :key="current.Hash" :src="thumbnail(current)" :alt="title" />
          <i aria-hidden="true" class="mdi mdi-arrow-expand"></i>
        </button>
        <div v-if="variants.length > 1" class="inspector-options" role="group" :aria-label="$gettext('Variations')">
          <button
            v-for="(item, n) in variants"
            :key="item.UID"
            type="button"
            :aria-label="$gettext('Variation %{n}', { n: n + 1 })"
            :aria-pressed="variation === n"
            @click="variation = n"
          >
            <img :src="thumbnail(item, 'tile_224')" alt="" />
          </button>
        </div>
        <h2 id="inspector-title"><bdi>{{ title }}</bdi></h2>
        <p v-if="current.Caption">{{ current.Caption }}</p>
        <dl>
          <template v-for="[label, value] in rows" :key="label">
            <dt>{{ label }}</dt>
            <dd><bdi>{{ value }}</bdi></dd>
          </template>
        </dl>
        <p v-if="failed" role="status">{{ $gettext("Additional metadata is unavailable.") }}</p>
        <div v-if="tags.length" class="inspector-keywords">
          <h3>{{ $gettext("Keywords") }}</h3>
          <button v-for="tag in tags" :key="tag" type="button" @click="$emit('search', tag)">{{ tag }}</button>
        </div>
      </div>
      <footer>
        <a v-if="$staticDemo" class="inspector-action" :href="thumbnail(current, 'fit_1920')" :download="jpegName">
          <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>{{ $gettext("JPEG Preview") }}
        </a>
        <button v-if="canManage" type="button" class="inspector-action" @click="$emit('manage', photo)">
          <i class="mdi mdi-layers-outline" aria-hidden="true"></i>{{ $gettext("Manage Versions") }}
        </button>
        <button v-if="canEdit" type="button" @click="$emit('edit', index)">{{ $gettext("Edit") }}</button>
        <button v-else type="button" @click="$emit('preview', index, variation)">{{ $gettext("Preview") }}</button>
      </footer>
    </div>
  </dialog>
</template>

<script>
import api from "common/api";
import Util from "common/util";
import Thumb from "model/thumb";

export default {
  name: "AssetInspector",
  props: {
    photos: { type: Array, required: true },
    index: { type: Number, required: true },
    canManage: Boolean,
    canEdit: Boolean,
  },
  emits: ["close", "change", "edit", "manage", "preview", "search"],
  data() {
    return { variation: 0, details: {}, failed: false, request: null };
  },
  computed: {
    photo() {
      return this.photos[this.index];
    },
    variants() {
      return this.$staticDemo && this.photo.Variants?.length ? this.photo.Variants : [this.photo];
    },
    current() {
      return this.variants[this.variation] || this.photo;
    },
    file() {
      return this.current.originalFile?.() || this.current.Files?.[0] || {};
    },
    title() {
      return this.current.Title || this.current.getOriginalName?.() || this.file.Name;
    },
    jpegName() {
      return (this.current.FileName || this.current.UID).replace(/\.[^.]+$/, "") + ".jpg";
    },
    rows() {
      const file = this.file;
      const width = file.Width || this.current.Width;
      const height = file.Height || this.current.Height;
      return [
        [this.$gettext("Collection"), this.current.Collection],
        [this.$gettext("File Name"), this.current.FileName || file.Name],
        [this.$gettext("Format"), file.FileType?.toUpperCase() || file.Mime],
        [this.$gettext("Dimensions"), width && height && width + " × " + height + " px"],
        [this.$gettext("File Size"), file.Size > 0 && Util.formatBytes(file.Size)],
        [this.$gettext("Color"), file.MainColor],
        [this.$gettext("Artist"), this.details.Artist],
        [this.$gettext("Copyright"), this.details.Copyright],
        [this.$gettext("License"), this.details.License],
        [this.$gettext("Source"), this.$staticDemo && this.$gettext("AI-generated sample")],
      ].filter(([, value]) => value);
    },
    tags() {
      return [...new Set((this.details.Keywords || "").split(",").map((tag) => tag.trim()).filter(Boolean))];
    },
  },
  watch: {
    index() {
      this.variation = 0;
      this.$refs.body.scrollTop = 0;
    },
    "current.UID": {
      immediate: true,
      async handler(uid) {
        const request = Symbol();
        this.request = request;
        this.details = this.current.Details || {};
        this.failed = false;
        try {
          const { data } = await api.get("photos/" + encodeURIComponent(uid));
          if (this.request === request && data.UID === uid) {
            this.details = data.Details || {};
          }
        } catch {
          if (this.request === request) {
            this.failed = true;
          }
        }
      },
    },
  },
  mounted() {
    this.$refs.panel.showModal();
  },
  beforeUnmount() {
    this.request = null;
    this.$refs.panel.close();
  },
  methods: {
    thumbnail(item, size = "fit_720") {
      return item.thumbnailUrl ? item.thumbnailUrl(size) : Thumb.thumbnailUrl(item, size);
    },
    close() {
      this.$emit("close");
    },
  },
};
</script>

<style scoped>
:global(html:has(.asset-inspector[open])) { overflow: hidden; }
.asset-inspector {
  --edge: clamp(16px, 4vw, 24px);
  --line: rgba(var(--v-theme-on-surface), 0.10);
  --fill: rgba(var(--v-theme-on-surface), 0.055);
  padding: 0;
  margin: 0 0 0 auto;
  border: 0;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
  box-shadow: -16px 0 70px #0002;
  font: 400 14px/1.45 var(--library-font);
  width: min(430px, 100%);
  height: 100dvh;
  max-width: none;
  max-height: none;
}
.asset-inspector::backdrop { background: #12141a45; }
.inner { display: flex; height: 100%; flex-direction: column; }
header, footer { display: flex; gap: 8px; align-items: center; padding: 16px var(--edge); }
header { border-bottom: 1px solid var(--line); padding-top: max(env(safe-area-inset-top), 14px); }
header strong { font-size: 18px; font-weight: 620; letter-spacing: -0.035em; margin-right: auto; }
header button { width: 34px; height: 34px; border-radius: 50%; font-size: 20px; }
button:disabled { opacity: 0.25; }
header .close-inspector, header button:enabled:hover, footer button { background: var(--fill); }
.inspector-body { padding: var(--edge); overflow: auto; flex: 1; overscroll-behavior: contain; overflow-wrap: anywhere; }
.hero-preview { display: grid; place-items: center; width: 100%; border-radius: 16px; position: relative; background: var(--fill); overflow: hidden; }
.hero-preview img { width: 100%; height: min(30dvh, 330px); object-fit: contain; }
.hero-preview i { position: absolute; inset: auto 10px 10px auto; color: white; background: #15171a99; border-radius: 50%; font-size: 17px; width: 30px; line-height: 30px; }
.inspector-options { display: flex; gap: 10px; margin-top: 14px; }
.inspector-options button, .inspector-options img { width: 52px; height: 52px; border-radius: 9px; }
.inspector-options button[aria-pressed=true] { outline: 2px solid currentColor; outline-offset: 2px; }
h2 { font-size: 24px; line-height: 1.16; letter-spacing: -0.045em; margin: 23px 0 4px; }
p, dt { opacity: 0.7; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 10px 16px; border-block: 1px solid var(--line); padding-block: 18px; margin-block: 19px; }
dd { text-align: end; font-variant-numeric: tabular-nums; }
h3 { font-size: 14px; margin-bottom: 9px; }
.inspector-keywords button { padding: 6px 12px; border-radius: 20px; background: var(--fill); margin: 0 5px 6px 0; }
.inspector-keywords button:hover { background: var(--line); }
footer { border-top: 1px solid var(--line); padding-bottom: max(18px, env(safe-area-inset-bottom)); }
footer > * { border-radius: 13px; min-height: 44px; font-weight: 580; padding-inline: 16px; display: flex; align-items: center; justify-content: center; gap: 7px; }
footer .inspector-action { flex: 1; background: rgb(var(--v-theme-on-surface)); color: rgb(var(--v-theme-surface)); text-decoration: none; }
.asset-inspector :is(a, button):focus-visible { outline: 2px solid #168af0; outline-offset: 2px; }
@media (prefers-reduced-motion: no-preference) {
  .asset-inspector[open] { animation: open-inspector 210ms cubic-bezier(.2,.78,.32,1); }
  @keyframes open-inspector { from { transform: translateX(60px); opacity: 0; } }
}
</style>

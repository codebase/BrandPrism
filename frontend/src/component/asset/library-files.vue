<template>
  <div class="library-files" :class="{ compact }">
    <ul class="file-list">
      <li v-for="item in visible" :key="item.id" class="library-file" :data-file="item.id">
        <button
          type="button"
          class="file-open"
          :title="item.filename"
          :aria-label="$gettext('Preview %{title}', { title: item.title })"
          aria-haspopup="dialog"
          @click="open(item)"
        >
          <span class="file-thumb" :style="{ backgroundColor: item.background }">
            <i v-if="item.video" class="mdi mdi-play-circle-outline" aria-hidden="true"></i>
            <img v-else-if="item.preview" :src="item.preview" loading="lazy" alt="" />
            <i v-else :class="['mdi', icons[item.format]]" aria-hidden="true"></i>
          </span>
          <span class="file-info">
            <bdi>{{ compact ? shortTitles[item.id] || item.title : item.title }}</bdi>
            <span class="metadata">{{ item.format }}<span v-if="item.width" dir="ltr"> · {{ item.width }} × {{ item.height }}</span></span>
          </span>
        </button>
        <button
          class="file-download"
          type="button"
          :aria-label="$gettext('Download %{name}', { name: item.filename })"
          :title="$gettext('Download %{name}', { name: item.filename })"
          @click="download(item)"
        >
          <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>
        </button>
      </li>
    </ul>
    <dialog ref="dialog" class="file-dialog" aria-labelledby="file-title" @click.self="$refs.dialog.close()" @keydown.stop @close="current = null">
      <div v-if="current" class="file-content">
        <header>
          <div>
            <h2 id="file-title">{{ current.title }}</h2>
            <div class="metadata">
              <bdi>{{ current.filename }}</bdi>
              <span v-if="current.width" dir="ltr"> · {{ current.width }} × {{ current.height }} px</span>
            </div>
          </div>
          <button type="button" :aria-label="$gettext('Close')" @click="$refs.dialog.close()">
            <i class="mdi mdi-close" aria-hidden="true"></i>
          </button>
        </header>
        <video v-if="current.video" :src="current.video" class="file-video" controls playsinline preload="metadata" :aria-label="current.title"></video>
        <div v-else-if="current.preview" class="file-image" :style="{ backgroundColor: current.background }">
          <img :src="current.preview" :alt="current.title" />
        </div>
        <ul v-else-if="current.contents" class="file-contents" :aria-label="$gettext('Archive contents')">
          <li v-for="name in current.contents" :key="name"><bdi>{{ name }}</bdi></li>
        </ul>
        <pre v-else>{{ current.text }}</pre>
        <footer>
          <router-link :to="{ name: 'brand_' + current.section }">{{ current.sectionTitle }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i></router-link>
          <button type="button" @click="download(current)"><i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>{{ $gettext("Download") }}</button>
        </footer>
      </div>
    </dialog>
  </div>
</template>

<script>
import saveAs from "file-saver";
import { kitArchive } from "common/brand-kit";

export default {
  name: "LibraryFiles",
  props: {
    items: { type: Array, required: true },
    compact: Boolean,
  },
  data() {
    return {
      current: null,
      shortTitles: {
        wordmark: this.$gettext("Wordmark"),
        launch: this.$gettext("Launch"),
        motion: this.$gettext("Rails video"),
      },
      icons: { TXT: "mdi-file-document-outline", ZIP: "mdi-folder-zip-outline", CSS: "mdi-file-code-outline" },
    };
  },
  computed: {
    visible() {
      return this.compact ? this.items.slice(0, 4) : this.items;
    },
  },
  methods: {
    async open(item) {
      this.current = item;
      await this.$nextTick();
      this.$refs.dialog.showModal();
    },
    download(item) {
      if (item.contents) {
        saveAs(kitArchive(item.section), item.filename);
      } else if (item.svg) {
        saveAs(new Blob([item.svg], { type: "image/svg+xml;charset=utf-8" }), item.filename);
      } else if (item.preview || item.video) {
        saveAs(item.preview || item.video, item.filename);
      } else {
        const type = item.format === "CSS" ? "text/css" : "text/plain";
        saveAs(new Blob([item.text], { type: type + ";charset=utf-8" }), item.filename);
      }
    },
  },
};
</script>

<style scoped>
.library-files {
  margin-inline: var(--library-gutter, 20px);
  container-type: inline-size;
  font: 400 14px / 1.35 var(--library-font);
  --file-fill: rgba(var(--v-theme-on-background), 0.045);
}
.file-list, .file-contents {
  list-style: none;
  padding: 0;
  margin: 0;
}
.library-files li { margin: 0; }
.file-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 324px), 1fr));
  gap: 12px;
}
.library-file, .file-open, .file-content header, .file-content footer, .file-content footer button {
  display: flex;
  align-items: center;
}
.library-file {
  min-width: 0;
  background: var(--file-fill);
  border-radius: 15px;
  padding-inline-end: 4px;
}
.file-open {
  min-width: 0;
  flex: 1;
  text-align: start;
  gap: 14px;
  padding: 10px;
  border-radius: inherit;
}
.file-thumb {
  flex: none;
  display: grid;
  place-items: center;
  width: 100px;
  height: 72px;
  font-size: 30px;
  border-radius: 9px;
  background: var(--file-fill);
  overflow: hidden;
}
.file-thumb img, .file-image img {
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: contain;
}
.file-info { min-width: 0; }
.file-info bdi, .file-info .metadata {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file-info bdi { font-weight: 560; letter-spacing: -0.015em; }
.library-files:not(.compact) .file-info bdi { white-space: normal; overflow-wrap: anywhere; }
.file-video { display: block; width: 100%; aspect-ratio: 16/9; margin: 16px auto; border-radius: 12px; }
.library-file[data-file="motion"] .file-thumb { background: #202124; color: white; }
.metadata { font-size: 12px; margin-top: 3px; opacity: 0.65; font-variant-numeric: tabular-nums; }
.file-download, .file-content header button {
  flex: none;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  font-size: 18px;
}
.file-download { opacity: 0.7; }
.library-files :is(button, a):focus-visible { outline: 2px solid currentColor; outline-offset: -2px; }
@media (hover: hover) {
  .library-file:hover, .file-download:hover, .file-content header button:hover {
    opacity: 1;
    background: rgba(var(--v-theme-on-background), 0.08);
  }
}
.compact .file-list { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.compact .file-open { padding: 8px; gap: 10px; }
.compact .file-thumb { width: 56px; height: 44px; font-size: 22px; }
@container (max-width: 899px) {
  .compact .file-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container (max-width: 449px) {
  .compact .file-list { display: flex; gap: 8px; overflow-x: auto; scroll-snap-type: x proximity; scrollbar-width: none; }
  .compact .library-file { flex: 0 0 min(222px, 82%); scroll-snap-align: start; }
  .compact .file-thumb { width: 42px; height: 42px; border-radius: 8px; }
  .compact .file-open { gap: 7px; padding-inline-end: 0; }
  .file-thumb { width: 74px; height: 56px; }
}
.file-dialog {
  width: min(780px, calc(100vw - 28px));
  margin: auto;
  padding: 0;
  color: rgb(var(--v-theme-on-surface));
  background: rgb(var(--v-theme-surface));
  border-radius: 20px;
  border: 0;
  overscroll-behavior: contain;
}
.file-dialog::backdrop { background: #14151966; backdrop-filter: blur(8px); }
.file-content { padding: 18px; overflow-wrap: anywhere; }
.file-content header, .file-content footer { justify-content: space-between; gap: 8px; }
.file-content h2 { font: 600 18px / 1.25 var(--library-font); margin: 0; }
.file-content footer { flex-wrap: wrap; padding: 0; }
.file-content footer a { color: inherit; text-decoration: none; padding-block: 10px; }
.file-content footer a:hover { text-decoration: underline; }
.file-content footer button {
  gap: 8px;
  padding: 0 16px;
  min-height: 42px;
  background: rgb(var(--v-theme-on-surface));
  color: rgb(var(--v-theme-surface));
  border-radius: 14px;
  font-weight: 550;
}
.file-content :is(.file-image, pre, .file-contents) {
  margin-block: 16px;
  background: var(--file-fill);
  border-radius: 12px;
  padding: 16px;
  user-select: text;
}
.file-image { height: clamp(180px, 52dvh, 560px); }
.file-content pre { white-space: pre-wrap; font: 400 13px / 1.6 ui-monospace, monospace; }
.file-contents li { line-height: 2; }
</style>

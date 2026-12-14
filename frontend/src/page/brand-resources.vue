<template>
  <div ref="page" tabindex="-1" class="p-page asset-library brand-page" :class="{ 'demo-library': $staticDemo }">
    <div v-if="$vuetify.display.mdAndUp" class="p-page__navigation">
      <div class="resource-toolbar">
        <router-link :to="resultsRoute || { name: 'browse' }">
          <i aria-hidden="true" class="mdi mdi-chevron-left"></i>{{ resultsRoute ? $gettext("Back to Results") : $gettext("All Assets") }}
        </router-link>
        <demo-links v-if="$staticDemo" />
      </div>
    </div>
    <div class="p-page__content">
      <router-link v-if="resultsRoute && !$vuetify.display.mdAndUp" :to="resultsRoute" class="back-results">
        <i aria-hidden="true" class="mdi mdi-chevron-left"></i>{{ $gettext("Back to Results") }}
      </router-link>
      <header v-if="showLibrary || hasBrandKits" class="resource-title" :class="{ 'mobile-title': hasBrandKits && !$vuetify.display.mdAndUp }">
        <h1>{{ title }}</h1>
      </header>
      <section v-if="!hasBrandKits && canBrowseManaged" class="tagged managed-entry">
        <div class="tagged-heading">
          <div>
            <h2>{{ $gettext("Approved Files") }}</h2>
            <p>{{ $gettext("Choose approved files for your brand and download them as a kit.") }}</p>
          </div>
          <router-link :to="{ name: 'browse', query: { panel: 'managed', status: 'approved' } }">
            {{ $gettext("Build a Kit") }} <i aria-hidden="true" class="mdi mdi-chevron-right"></i>
          </router-link>
        </div>
      </section>
      <section v-if="showLibrary" class="tagged">
        <div class="tagged-heading">
          <div>
            <h2>{{ $gettext("Your Library") }}</h2>
            <p>{{ $gettext("Assets tagged “%{tag}” appear here.", { tag }) }}</p>
          </div>
          <router-link v-if="tagged.length" :to="{ name: 'browse', query: { q: 'label:' + tag } }">{{ $gettext("View All") }}</router-link>
          <router-link v-else :to="{ name: 'browse' }">{{ $gettext("Browse Assets") }}</router-link>
        </div>
        <p v-if="failed" role="status">{{ $gettext("Could not load the tagged assets.") }}</p>
        <div v-if="tagged.length" class="tagged-files">
          <article v-for="({ photo, file, info }, index) in taggedFiles" :key="photo.UID">
            <button type="button" @click="open(index)">
              <img :src="photo.thumbnailUrl('tile_224')" alt="" />
              <bdi>{{ photo.Title || photo.getOriginalName() }}</bdi>
            </button>
            <small v-if="info" dir="ltr">{{ info }}</small>
            <button
              v-if="canDownload(file)"
              type="button"
              class="download-original"
              :aria-label="$gettext('Download original %{name}', { name: photo.getOriginalName() })"
              @click="downloadOriginal(photo, file)"
            >
              <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i> {{ $gettext("Download Original") }}
            </button>
          </article>
        </div>
      </section>
      <header v-if="!hasBrandKits" class="resource-title">
        <div>
          <h2 v-if="showLibrary" class="sample-heading">{{ $gettext("BrandPrism Starter Kit") }}</h2>
          <h1 v-else>{{ title }}</h1>
          <p>{{ description }}</p>
        </div>
        <button v-if="art || isKit" type="button" class="download-kit" @click="downloadKit">
          <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>
          {{ downloadLabel }}
        </button>
        <button v-else-if="section === 'guidelines'" type="button" class="download-kit" @click="print">
          <i class="mdi mdi-printer-outline" aria-hidden="true"></i>
          {{ $gettext("Print Guidelines") }}
        </button>
      </header>
      <saved-brand-kits v-if="hasBrandKits && section === 'kits'" />
      <saved-brand-resources v-else-if="hasBrandKits" :key="section" :section="section" :tag="tag" />
      <brand-artwork v-else-if="art" :key="section" :items="art" :templates="section === 'templates'" />
      <brand-colors v-else-if="section === 'colors'" />
      <brand-fonts v-else-if="section === 'fonts'" />
      <div v-else-if="section === 'guidelines'" class="rules">
        <article v-for="(rule, index) in rules" :key="rule.title">
          <div class="illustration" :class="{ inverse: index === 1 }">
            <img v-if="index < 2" :src="preview(logos[index])" alt="BrandPrism" />
            <div v-else-if="index === 2" class="palette" aria-hidden="true">
              <span v-for="color in colors" :key="color.name" :style="{ backgroundColor: color.hex }"></span>
            </div>
            <span v-else class="specimen" aria-hidden="true">Aa</span>
          </div>
          <div>
            <h2>{{ rule.title }}</h2>
            <p>{{ rule.text }}</p>
            <router-link :to="{ name: 'brand_' + rule.section }">{{ sectionName(rule.section) }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i></router-link>
          </div>
        </article>
      </div>
      <div v-else class="kit">
        <div class="cover" :class="{ inverse: section === 'press' }">
          <img :src="preview(logos[section === 'press' ? 1 : 0])" alt="BrandPrism" />
          <div class="palette" aria-hidden="true">
            <span v-for="color in colors" :key="color.name" :style="{ backgroundColor: color.hex }"></span>
          </div>
        </div>
        <div class="kit-info">
          <h2>{{ section === "press" ? $gettext("BrandPrism Press Kit") : $gettext("Spectrum Brand Kit") }}</h2>
          <p>{{ section === "press" ? summary : $gettext("The visual identity, design tokens and editable layouts in one ZIP file.") }}</p>
          <button v-if="section === 'press'" class="copy-summary" type="button" @click="$util.copyText(summary)">
            <i class="mdi mdi-content-copy" aria-hidden="true"></i> {{ $gettext("Copy Description") }}
          </button>
          <router-link v-for="entry in included" :key="entry.id" :to="{ name: 'brand_' + entry.id }">
            <i :class="['mdi', entry.icon]" aria-hidden="true"></i>{{ entry.title }}<i class="mdi mdi-chevron-right" aria-hidden="true"></i>
          </router-link>
          <template v-if="$staticDemo && section === 'press'">
            <a href="/media/rails-motion.mp4" download="BrandPrism-Rails.mp4">
              <i class="mdi mdi-play-circle-outline" aria-hidden="true"></i>{{ $gettext("Motion Logo") }}<i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>
            </a>
            <a href="/media/library.jpg" download="BrandPrism-Library.jpg">
              <i class="mdi mdi-monitor" aria-hidden="true"></i>{{ $gettext("Product Screenshot") }}<i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>
            </a>
            <a href="/media/spectrum-og.jpg" download="BrandPrism-Spectrum.jpg">
              <i class="mdi mdi-image-outline" aria-hidden="true"></i>{{ $gettext("Social Image") }}<i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>
            </a>
          </template>
        </div>
      </div>
      <footer v-if="$staticDemo" class="demo-attribution">
        BrandPrism · PhotoPrism® · <a href="/source.tar.gz" download>{{ $gettext("Download demo source") }}</a>
      </footer>
    </div>
  </div>
</template>

<script>
import saveAs from "file-saver";
import { parseQuery } from "vue-router";
import download from "common/download";
import * as media from "common/media";
import { Photo } from "model/photo";
import Thumb from "model/thumb";
import { brandSections } from "options/brand";
import { brandPalette } from "options/brand-palette";
import { logos, templates } from "common/brand-art";
import { brandGuidelines, brandSummary, kitArchive } from "common/brand-kit";
import BrandArtwork from "component/asset/brand-artwork.vue";
import BrandColors from "component/asset/brand-colors.vue";
import BrandFonts from "component/asset/brand-fonts.vue";
import SavedBrandKits from "component/asset/saved-brand-kits.vue";
import SavedBrandResources from "component/asset/saved-brand-resources.vue";
import { canReadBrands } from "common/saved-brands";
import DemoLinks from "component/asset/demo-links.vue";

// Vue Router stores history relative to its base. Restore only library filters,
// never a navigation target supplied in a URL or a previous external page.
function previousResults(back) {
  if (typeof back !== "string" || !/^\/browse\/?\?/.test(back)) {
    return null;
  }
  const params = parseQuery(back.split("#")[0].slice(back.indexOf("?")));
  const query = {};
  for (const key of ["q", "color", "type", "kind", "collection", "view", "order", "reverse", "label", "year", "month", "camera", "lens", "country", "latlng"]) {
    if (typeof params[key] === "string" && params[key]) {
      query[key] = params[key];
    }
  }
  return Object.keys(query).length ? { name: "browse", query } : null;
}

export default {
  name: "PPageBrandResources",
  components: { BrandArtwork, BrandColors, BrandFonts, DemoLinks, SavedBrandKits, SavedBrandResources },
  props: {
    section: { type: String, required: true },
    tag: { type: String, required: true },
    title: { type: String, required: true },
  },
  data() {
    return {
      resultsRoute: previousResults(this.$router?.options?.history?.state?.back),
      tagged: [],
      failed: false,
      request: null,
      logos,
      colors: brandPalette.slice(0, 6),
      summary: brandSummary,
    };
  },
  computed: {
    hasBrandKits() {
      return !this.$session?.hasScope?.() && canReadBrands(this.$config, this.$staticDemo);
    },
    canBrowseManaged() {
      return this.isKit && !this.$staticDemo && !this.$config.values?.public && this.$config.allow("assets", "search");
    },
    downloadLabel() {
      if (!this.$staticDemo) {
        return this.isKit ? this.$gettext("Download BrandPrism Kit") : this.$gettext("Download Samples");
      }
      return this.isKit ? this.$gettext("Download Kit") : this.$gettext("Download All");
    },
    description() {
      return {
        logos: this.$gettext("Wordmarks and symbols for light and dark backgrounds."),
        colors: this.$gettext("Select a color to copy its hex value."),
        fonts: this.$gettext("Try your own text and copy the CSS for each typeface."),
        templates: this.$gettext("Start with an editable SVG or download a ready-to-use PNG."),
        guidelines: this.$gettext("How to use the BrandPrism identity across print and digital."),
        kits: this.$gettext("Everything you need to design with BrandPrism."),
        press: this.$gettext("Logos, usage guidance and a short description for publication."),
      }[this.section];
    },
    art() {
      return this.section === "logos" ? logos : this.section === "templates" ? templates : null;
    },
    rules() {
      return brandGuidelines();
    },
    isKit() {
      return this.section === "kits" || this.section === "press";
    },
    included() {
      const sections = this.section === "press" ? ["logos", "guidelines"] : ["logos", "colors", "fonts", "templates", "guidelines"];
      return brandSections().filter(({ id }) => sections.includes(id));
    },
    showLibrary() {
      return !this.hasBrandKits && !this.$staticDemo && this.$config.feature("labels") && this.$config.allow("labels", "search") && this.$config.allow("photos", "search");
    },
    taggedFiles() {
      return this.tagged.map((photo) => {
        const file = photo.originalFile?.();
        const extension = (file?.Name || photo.FileName)?.match(/\.([a-z0-9]+)$/i)?.[1] || file?.FileType;
        const width = file?.Width || photo.Width;
        const height = file?.Height || photo.Height;
        const info = [extension?.toUpperCase(), width && height ? width + " × " + height : ""].filter(Boolean).join(" · ");
        return { photo, file, info };
      });
    },
  },
  watch: {
    tag: { immediate: true, handler: "loadTagged" },
  },
  mounted() {
    this.$view.enter(this, this.$refs.page);
  },
  beforeUnmount() {
    this.request = null;
    this.$view.leave(this);
  },
  methods: {
    sectionName(id) {
      return brandSections().find((s) => s.id === id).title;
    },
    preview(item) {
      return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(item.svg);
    },
    async loadTagged() {
      const request = Symbol();
      this.request = request;
      this.tagged = [];
      this.failed = false;
      if (!this.showLibrary) {
        return;
      }
      const params = { count: 24, merged: true, q: "label:" + this.tag };
      if (this.$config.feature("private")) {
        params.public = true;
      }
      if (this.$config.feature("review")) {
        params.quality = 3;
      }
      try {
        const result = await Photo.search(params);
        if (request === this.request) {
          this.tagged = result.models.slice(0, 6);
        }
      } catch {
        if (request === this.request) {
          this.failed = true;
        }
      }
    },
    open(index) {
      this.$lightbox.openModels(Thumb.fromPhotos(this.tagged), index);
    },
    canDownload(file) {
      if (!this.showLibrary || !this.$config.allow("photos", "download") || !this.$config.feature("download")) {
        return false;
      }
      const settings = this.$config.getSettings()?.download;
      if (!settings || settings.disabled || !file?.Hash || file.Missing || file.Root !== "/" || file.Sidecar || file.MediaType === media.Sidecar) {
        return false;
      }
      return settings.mediaRaw || (file.MediaType !== media.Raw && file.FileType !== media.Raw);
    },
    downloadOriginal(photo, file) {
      if (this.canDownload(file)) {
        download(Thumb.downloadUrl(file), photo.getOriginalName());
      }
    },
    downloadKit() {
      saveAs(kitArchive(this.section), "BrandPrism-" + this.section + ".zip");
    },
    print() {
      window.print();
    },
  },
};
</script>

<style src="../css/brand-resources.css"></style>
<style scoped>
/* The narrow app bar already shows the section name. Keep its heading for screen readers. */
@media screen {
  .resource-title.mobile-title {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
.back-results {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-block: -12px 8px;
  text-decoration: none;
}
.resource-title .sample-heading {
  margin: 0;
}
.tagged-files article {
  flex: 0 0 156px;
}
.tagged-files article button {
  width: 100%;
}
.tagged-files small {
  display: block;
  color: rgba(var(--v-theme-on-background), 0.7);
  font-size: 12px;
}
.download-original {
  min-height: 40px;
  font: 550 13px var(--library-font);
}
.download-original:hover,
.back-results:hover {
  text-decoration: underline;
}
@media print {
  .back-results {
    display: none;
  }
}
</style>

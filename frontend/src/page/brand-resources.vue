<template>
  <div ref="page" tabindex="-1" class="p-page asset-library brand-page" :class="{ 'demo-library': $staticDemo }">
    <div v-if="$staticDemo && $vuetify.display.mdAndUp" class="p-page__navigation">
      <div class="resource-toolbar">
        <router-link :to="{ name: 'browse' }"><i aria-hidden="true" class="mdi mdi-chevron-left"></i>{{ $gettext("All Assets") }}</router-link>
        <demo-links />
      </div>
    </div>
    <div class="p-page__content">
      <header class="resource-title">
        <div>
          <h1>{{ title }}</h1>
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
          <button v-for="(photo, index) in tagged" :key="photo.UID" type="button" @click="open(index)">
            <img :src="photo.thumbnailUrl('tile_224')" alt="" />
            <bdi>{{ photo.Title || photo.getOriginalName() }}</bdi>
          </button>
        </div>
      </section>
      <h2 v-if="showLibrary" class="sample-heading">{{ $gettext("BrandPrism Starter Kit") }}</h2>
      <brand-artwork v-if="art" :key="section" :items="art" :templates="section === 'templates'" />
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
import { Photo } from "model/photo";
import Thumb from "model/thumb";
import { brandSections } from "options/brand";
import { brandPalette } from "options/brand-palette";
import { logos, templates } from "common/brand-art";
import { brandGuidelines, brandSummary, kitArchive } from "common/brand-kit";
import BrandArtwork from "component/asset/brand-artwork.vue";
import BrandColors from "component/asset/brand-colors.vue";
import BrandFonts from "component/asset/brand-fonts.vue";
import DemoLinks from "component/asset/demo-links.vue";

export default {
  name: "PPageBrandResources",
  components: { BrandArtwork, BrandColors, BrandFonts, DemoLinks },
  props: {
    section: { type: String, required: true },
    tag: { type: String, required: true },
    title: { type: String, required: true },
  },
  data() {
    return { tagged: [], failed: false, request: null, logos, colors: brandPalette.slice(0, 6), summary: brandSummary };
  },
  computed: {
    downloadLabel() {
      if (this.showLibrary) {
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
      return !this.$staticDemo && this.$config.feature("labels") && this.$config.allow("labels", "search") && this.$config.allow("photos", "search");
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

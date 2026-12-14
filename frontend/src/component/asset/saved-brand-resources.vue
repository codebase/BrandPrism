<template>
  <div class="saved-resources" :aria-busy="loading">
    <p v-if="loading" role="status">{{ $gettext("Loading brand kits…") }}</p>
    <div v-else-if="failed" class="empty">
      <p role="alert">{{ $gettext("Could not load brand kits.") }}</p>
      <button type="button" @click="load">{{ $gettext("Try Again") }}</button>
    </div>
    <div v-else-if="!brands.length" class="empty">
      <i class="mdi mdi-package-variant-closed" aria-hidden="true"></i>
      <h2>{{ $gettext("No brand kits yet") }}</h2>
      <p v-if="canCreate">{{ $gettext("Create a kit to bring your brand’s logos, colors and guidelines here.") }}</p>
      <p v-else>{{ $gettext("Your team’s resources will appear here when a brand kit is available.") }}</p>
      <router-link :to="kitLink">{{ $gettext("Open Brand Kits") }}</router-link>
    </div>
    <template v-else>
      <div class="brand-bar">
        <select
          v-if="brands.length > 1 || !brand" :value="brand?.UID || ''" :aria-label="$gettext('Select brand')"
          @change="changeBrand($event.target.value)"
        >
          <option value="" disabled>{{ $gettext("Select a Brand Kit") }}</option>
          <option v-for="entry of brands" :key="entry.UID" :value="entry.UID">{{ entry.Name }}</option>
        </select>
        <h2 v-else><bdi>{{ brand.Name }}</bdi></h2>
        <router-link :to="kitLink" class="open-brands">
          {{ $gettext("Brand Kits") }} <i aria-hidden="true" class="mdi mdi-chevron-right"></i>
        </router-link>
      </div>
      <p v-if="!brand" role="status">
        {{ requested === undefined ? $gettext("Select a brand to view its resources.") : $gettext("That brand kit is unavailable. Select a different kit.") }}
      </p>
      <p v-else-if="section === 'logos' && !$config.allow('assets', 'view')" role="status">{{ $gettext("You need permission to view the logo files.") }}</p>
      <brand-logo-library v-else-if="section === 'logos'" :key="brand.UID" :brand="brand" />
      <brand-files v-else-if="section === 'press' || section === 'templates'" :key="brand.UID" :brand="brand" :tag="tag" />
      <brand-identity v-else :key="brand.UID" :brand="brand" :section="section" />
    </template>
  </div>
</template>

<script>
import { brandRoute, savedBrands, selectedBrand } from "common/saved-brands";
import BrandFiles from "./brand-files.vue";
import BrandIdentity from "./brand-identity.vue";
import BrandLogoLibrary from "./brand-logo-library.vue";

export default {
  name: "SavedBrandResources",
  components: { BrandFiles, BrandIdentity, BrandLogoLibrary },
  props: {
    section: { type: String, required: true },
    tag: { type: String, required: true },
  },
  data() {
    return { loading: true, failed: false, brands: [] };
  },
  computed: {
    requested() {
      return this.$route.query.brand;
    },
    brand() {
      return selectedBrand(this.brands, this.requested);
    },
    kitLink() {
      return brandRoute("kits", this.brand?.UID);
    },
    canCreate() {
      return !this.$config.values.readonly && this.$config.feature("edit") && this.$config.allow("brands", "create");
    },
  },
  mounted() {
    this.load();
  },
  beforeUnmount() {
    this.request?.abort();
  },
  methods: {
    // Bind the selection to the URL so history and sidebar links agree.
    changeBrand(uid) {
      if (selectedBrand(this.brands, uid)) {
        this.$router.replace(brandRoute(this.section, uid));
      }
    },
    // Never substitute examples or a previous brand when the catalog fails.
    async load() {
      this.request?.abort();
      this.request = new AbortController();
      const { signal } = this.request;
      this.loading = true;
      this.failed = false;
      try {
        const list = await savedBrands(signal);
        if (!signal.aborted) {
          this.brands = list.filter(item => item?.UID && item.Name && !item.DeletedAt);
        }
      } catch {
        if (!signal.aborted) {
          this.failed = true;
        }
      } finally {
        if (!signal.aborted) {
          this.loading = false;
        }
      }
    },
  },
};
</script>

<style scoped>
.saved-resources {
  --fill: rgba(var(--v-theme-on-background), .055);
  overflow-wrap: anywhere;
}
.brand-bar, a, button { display: flex; align-items: center; gap: 4px; }
.brand-bar { justify-content: space-between; flex-wrap: wrap; gap: 6px 16px; margin-bottom: 26px; }
h2 { font: 600 21px/1.3 var(--library-font); letter-spacing: -.025em; }
select, button, a { min-height: 44px; color: inherit; font: 550 15px/1.4 var(--library-font); }
select, button, .empty a { border-radius: 12px; padding: 0 15px; background: var(--fill); }
select { appearance: auto; flex: 1 1 150px; min-width: 0; max-width: 300px; font-size: 16px; text-overflow: ellipsis; }
option { background: rgb(var(--v-theme-background)); }
a { text-decoration: none; }
a:hover { text-decoration: underline; }
button:hover { opacity: .78; }
.empty { display: grid; gap: 12px; text-align: center; justify-items: center; padding: clamp(26px,8vw,112px) 12px; }
.empty > i { font-size: 36px; }
.empty p { max-width: 46ch; margin: 0 0 8px; }
p { font-size: 15px; opacity: .7; }
:is(select, a, button):focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
</style>

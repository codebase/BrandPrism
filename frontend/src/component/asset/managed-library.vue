<template>
  <section
    class="managed-library"
    :aria-label="$gettext('Managed Files')"
    @dragover.prevent.stop="dragging = canUpload && !busy"
    @dragleave.self="dragging = false"
    @drop.prevent.stop="drop"
  >
    <router-link v-if="guiding" class="back-link setup-back" :to="{ name: 'browse', query: setupQuery }">
      <i class="mdi mdi-chevron-left" aria-hidden="true"></i>{{ $gettext("Back to setup") }}
    </router-link>
    <button v-else type="button" class="back-link" @click="$emit('close')">
      <i class="mdi mdi-chevron-left" aria-hidden="true"></i>{{ $gettext("Asset Library") }}
    </button>
    <header>
      <h1>{{ $gettext("Managed Files") }}</h1>
      <input ref="upload" type="file" multiple hidden @change="picked" />
      <div v-if="canCreate" class="file-actions">
        <button class="action-muted open-import" type="button" aria-haspopup="dialog" :disabled="!!busy || !canUpload" @click="beginImport([])">
          <i class="mdi mdi-folder-upload-outline" aria-hidden="true"></i>{{ $gettext("Import") }}
        </button>
      <button type="button" class="action-filled upload" :disabled="!!busy || !canUpload"
        :aria-describedby="showDestination ? 'upload-destination' : undefined" @click="chooseUpload">
        <i class="mdi mdi-upload-outline" aria-hidden="true"></i>{{ $gettext("Upload") }}
      </button>
      </div>
    </header>
    <import-dialog
      v-if="importPlan && canCreate" :files="importPlan.files" :brands="brands" :locked-brand="guiding"
      :brand-id="importPlan.brandID" :campaign-id="importPlan.campaignID" :folder="importPlan.folder" :collection-id="importPlan.collectionID"
      @close="importPlan = null" @complete="imported" />
    <template v-if="allowed">
      <div v-if="showDestination" class="upload-row" :class="{ 'setup-row': setupBrand }">
        <span id="upload-destination" role="status">
          <template v-if="destination.checking">{{ $gettext("Checking the upload destination…") }}</template>
          <template v-else-if="destination.unavailable">{{ $gettext("This brand or campaign is unavailable. Change or clear the filter to upload.") }}</template>
          <template v-else-if="destination.brand">
            {{ $gettext("Uploads go to") }} <bdi>{{ destination.brand.Name }}</bdi>
            <template v-if="destination.campaign"> / <bdi>{{ destination.campaign.Name }}</bdi></template>
            <template v-else-if="filters.campaign"> · {{ $gettext("No campaign") }}</template>
          </template>
          <template v-else>{{ $gettext("Text filters don’t assign uploads to a brand.") }}</template>
        </span>
        <router-link v-if="canChooseLogo" class="setup-action" :to="{ name: 'brand_kits', query: { ...setupQuery, choose: 'logo' } }">
          {{ $gettext("Choose official logo") }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i>
        </router-link>
        <button v-else-if="needsRights" class="setup-action" type="button" :disabled="!!busy"
          :aria-label="$gettext('Add usage rights for %{name}', { name: needsRights.Title || needsRights.FileName })"
          @click="inspect(needsRights, true)">
          {{ $gettext("Add usage rights") }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i>
        </button>
      </div>
      <p v-else-if="guiding" class="message" role="status">
        {{ catalogReady ? $gettext("This brand is unavailable. Return to setup to choose a saved brand.") : $gettext("Checking the selected brand…") }}
      </p>
      <p v-if="versioningOff && (canCreate || files.some(item => item.CanRestore))" class="message policy">
        {{ $gettext("Versioning is off. Replacements overwrite the current file. Previously saved versions remain available.") }}
      </p>
      <div v-if="photo && !checkingPhoto && !linked && canLink" class="import-row">
        <img v-if="photo.thumbnailUrl" :src="photo.thumbnailUrl('tile_224')" alt="" />
        <div>
          <strong><bdi>{{ photo.Title || photo.FileName }}</bdi></strong>
          <p>{{ versioningOff ? $gettext("Add a managed copy of the indexed original.") : $gettext("Start a version history from the indexed original.") }}</p>
        </div>
        <button type="button" class="action-muted link-asset" :disabled="!!busy" @click="link">{{ $gettext("Add to Managed Files") }}</button>
      </div>
      <form v-if="!guiding || setupBrand" class="search-tools" role="search" @submit.prevent="applyFilters()">
        <label class="search-field">
          <i aria-hidden="true" class="mdi mdi-magnify"></i>
          <input v-model="filters.q" name="q" type="search" :aria-label="$gettext('Search managed files')" :placeholder="$gettext('Search names and tags')" />
        </label>
        <span class="asset-picker">
          <select v-model="filters.status" name="status" :aria-label="$gettext('Approval status')">
            <option value="">{{ $gettext("All statuses") }}</option>
            <option v-for="(title, value) in states" :key="value" :value="value">{{ title }}</option>
          </select>
        </span>
        <brand-field v-if="!guiding" :model-value="filters.brand" :items="brands" search name="brand" :placeholder="$gettext('Brand')" :label="$gettext('Brand')" @update:model-value="changeBrand(filters, $event)" />
        <brand-field v-model="filters.campaign" :items="campaignsFor(brands, filters.brand)" search name="campaign" :placeholder="$gettext('Campaign')" :label="$gettext('Campaign')" />
        <button v-if="canCreate" type="button" class="action-muted folder-toggle" :aria-expanded="foldersOpen" @click="toggleFolders">
          <i class="mdi mdi-folder-outline" aria-hidden="true"></i>{{ $gettext("Folders & Collections") }}
        </button>
        <button v-if="hasFilters" type="button" class="clear" @click="reset">{{ $gettext("Clear Filters") }}</button>
      </form>
      <nav v-if="filters.folder || filters.collectionID || foldersOpen" class="folder-path" :aria-label="$gettext('Managed folders')">
        <button v-if="filters.collectionID" class="action-muted" type="button" @click="filters.collectionID = ''">
          <i class="mdi mdi-layers-outline" aria-hidden="true"></i>
          <bdi>{{ savedCollections.find(c => c.UID === filters.collectionID)?.Name || $gettext("Collection") }}</bdi>
          <i class="mdi mdi-close" :aria-label="$gettext('Clear collection')"></i>
        </button>
        <button type="button" @click="selectFolder('')">{{ $gettext("All folders") }}</button>
        <template v-for="(part, index) in folderParts" :key="index">
          <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
          <button type="button" @click="selectFolder(folderParts.slice(0, index + 1).join('/'))"><bdi>{{ part }}</bdi></button>
        </template>
        <span v-if="foldersOpen && loadingFolders">{{ $gettext("Loading…") }}</span>
        <div v-else-if="foldersOpen" class="folder-choices">
          <button v-for="c in savedCollections" :key="c.UID" type="button" class="action-muted" :aria-pressed="filters.collectionID === c.UID"
            @click="selectCollection(c)">
            <i class="mdi mdi-layers-outline" aria-hidden="true"></i><bdi>{{ c.Name }}</bdi>
            <small v-if="!filters.brand && c.BrandID">{{ savedName(brands, c.BrandID) }}</small>
          </button>
          <span v-if="!childFolders.length && !savedCollections.length">{{ $gettext("No subfolders") }}</span>
          <button v-for="path in childFolders" :key="path" type="button" class="action-muted" @click="selectFolder(path)">
            <i class="mdi mdi-folder-outline" aria-hidden="true"></i><bdi>{{ path.split("/").pop() }}</bdi>
          </button>
        </div>
      </nav>
      <div v-if="busy" class="progress" role="status">
        <span>{{ busy }}</span>
        <progress v-if="progress !== null" :value="progress" max="1"></progress>
        <button type="button" @click="operation?.abort()">{{ $gettext("Cancel") }}</button>
      </div>
      <p v-else-if="notice" role="status" class="message">{{ notice }}</p>
      <p v-if="error" role="alert" class="message bg-warning">{{ error }}</p>
      <div v-if="selected.length" class="actions">
        <span>{{ $gettext("%{n} selected", { n: selected.length }) }}</span>
        <button v-if="canBatch" type="button" class="action-muted" :disabled="!!busy" @click="editing = !editing">{{ editing ? $gettext("Cancel") : $gettext("Edit Selected") }}</button>
        <button v-if="canExport" type="button" class="action-muted export-kit" :disabled="!!busy" @click="exportKit">
          <i class="mdi mdi-folder-zip-outline" aria-hidden="true"></i>{{ $gettext("Download Kit") }}
        </button>
        <small v-else-if="kitTooLarge">{{ $gettext("Select up to 100 MB per ZIP.") }}</small>
        <small v-else>{{ $gettext("Kits require approved files with valid download rights.") }}</small>
        <button type="button" class="clear" :disabled="!!busy" @click="deselect">{{ $gettext("Deselect") }}</button>
      </div>
      <form v-if="editing && canBatch" class="bulk" @submit.prevent="saveBatch">
        <small v-if="selected.some(item => item.ApprovalState !== 'draft')">{{ $gettext("Edited files return to Draft and their existing share links stop working.") }}</small>
        <brand-field :model-value="bulk.brand" :items="brands" :placeholder="$gettext('Set brand')" :label="$gettext('Set brand')" @update:model-value="changeBrand(bulk, $event)" />
        <brand-field v-model="bulk.campaign" :items="campaignsFor(brands, bulk.brand)" :placeholder="$gettext('Set campaign')" :label="$gettext('Set campaign')" />
        <input v-model.trim="bulk.tags" :placeholder="$gettext('Add tags, separated by commas')" :aria-label="$gettext('Add tags')" />
        <button type="submit" class="action-filled" :disabled="!!busy || !Object.values(bulk).some(Boolean)">{{ $gettext("Apply Changes") }}</button>
      </form>
      <div v-if="files.length" class="file-table" :aria-busy="loading">
        <div class="file-row column-labels">
          <input type="checkbox" :checked="allSelected" :indeterminate="!!selected.length && !allSelected" :aria-label="$gettext('Select loaded files')" :disabled="!!busy" @change="toggleAll" />
          <span>{{ $gettext("Name") }}</span>
          <span class="classification">{{ $gettext("Brand / Campaign") }}</span>
          <span class="version">{{ $gettext("Version") }}</span>
          <span>{{ $gettext("Status") }}</span>
          <span></span>
        </div>
        <div ref="windowRoot" role="list">
          <template v-for="{ item, index, key, style } in windowItems" :key="key">
            <div v-if="style" aria-hidden="true" :style="style"></div>
            <div
              v-else role="listitem" :aria-posinset="index + 1" :aria-setsize="files.length"
              :data-index="index" class="file-row" :class="{ chosen: checked.has(item.UID) }"
            >
              <input v-model="checked" type="checkbox" :aria-label="$gettext('Select %{name}', { name: item.Title || item.FileName })" :value="item.UID" :disabled="!!busy" />
              <div class="file-name">
                <button type="button" class="file-open" :disabled="!!busy" @click="inspect(item)">
                  <managed-thumbnail :asset="item" />
                  <span class="identity">
                    <bdi>{{ item.Title || item.FileName }}</bdi>
                    <small><bdi>{{ item.Folder ? item.Folder + "/" + item.FileName : item.FileName }}</bdi> · {{ size(item.FileSize) }}</small>
                    <small v-if="item.ReferencesChanged" class="reference-warning">
                      <i class="mdi mdi-alert-outline" aria-hidden="true"></i> {{ $gettext("References Changed") }}
                    </small>
                  </span>
                </button>
                <button v-if="canUpload && item.CanDownload && item.FileSize <= 33554432 && /\.zip$/i.test(item.FileName)"
                  class="compare-options expand-zip" type="button" aria-haspopup="dialog" :disabled="!!busy"
                  :aria-label="$gettext('Expand ZIP')" :title="$gettext('Expand ZIP')" @click="expandArchive(item)">
                  <i class="mdi mdi-folder-zip-outline" aria-hidden="true"></i><span>{{ $gettext("Expand") }}</span>
                </button>
                <button
                  v-if="canCompare(item)" type="button" class="compare-options" :disabled="!!busy || loading" aria-haspopup="dialog"
                  :aria-label="$gettext('Compare options for %{name}', { name: item.Title || item.FileName })"
                  :title="$gettext('Compare Options')" @click="compare(item, $event)"
                >
                  <i class="mdi mdi-compare-horizontal" aria-hidden="true"></i><span>{{ $gettext("Compare") }}</span>
                </button>
              </div>
              <span class="classification">
                <bdi>{{ savedName(brands, item.BrandID) || "—" }}</bdi>
                <small v-if="item.CampaignID"><bdi>{{ savedName(campaignsFor(brands, item.BrandID), item.CampaignID) }}</bdi></small>
              </span>
              <span class="version">v{{ item.Version }}</span>
              <span class="status" :class="rightsStatus(item, today) || item.ApprovalState" :title="rightsNotice(item, today) || undefined">
                {{ statusLabel(item) }}
              </span>
              <button type="button" class="details" :disabled="!!busy" :aria-label="$gettext('Details for %{name}', { name: item.Title || item.FileName })" @click="inspect(item)">
                <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
              </button>
            </div>
          </template>
        </div>
      </div>
      <div v-else-if="!loading && !error && (!guiding || setupBrand)" class="empty">
        <i :class="['mdi', hasFilters ? 'mdi-magnify' : 'mdi-folder-plus-outline']" aria-hidden="true"></i>
        <h2>{{ hasFilters ? $gettext("No matching files") : $gettext("No managed files yet") }}</h2>
        <p v-if="hasFilters">{{ $gettext("Try a different name, tag or filter.") }}</p>
        <p v-else-if="setupBrand">{{ $gettext("Drop an image or vector here to add your logo.") }}</p>
        <p v-else-if="canCreate">{{ versioningOff ? $gettext("Drop files here to review work and build kits.") : $gettext("Drop files here to track versions, review work and build kits.") }}</p>
        <p v-else>{{ $gettext("Files shared with you will appear here.") }}</p>
      </div>
      <div v-if="loading" class="loading" role="status">{{ $gettext("Loading…") }}</div>
      <button v-else-if="more" type="button" class="action-muted load-more" @click="load(true)">{{ $gettext("Load More") }}</button>
      <div v-if="dragging" class="drop-target">{{ $gettext("Drop files to upload") }}</div>
      <review-options v-if="comparison && !active && canCompare(comparison)" :anchor="comparison" @close="comparison = null" @review="openOption" />
      <managed-inspector v-if="active" ref="inspector" :key="active.UID" :brands="brands" :asset="active" @close="closeInspector" @change="changed" />
    </template>
    <p v-else>{{ $gettext("Sign in with library access to manage files.") }}</p>
  </section>
</template>

<script>
import saveAs from "file-saver";
import $api from "common/api";
import $util from "common/util";
import ImportDialog from "./import-dialog.vue";
import { collections, destinations, droppedFiles } from "common/import-destination";
import ManagedInspector from "./managed-inspector.vue";
import ManagedThumbnail from "./managed-thumbnail.vue";
import ReviewOptions, { canCompare } from "./review-options.vue";
import BrandField from "./brand-field.vue";
import { resultWindow } from "common/result-window";
import { canGuideSetup, logoReady } from "common/library-setup";
import { campaignsFor, canReadBrands, savedBrands, savedName } from "common/saved-brands";
import {
  approvedKit, archiveLimit, assetBlob, assetError, assetFilters, assetStates, eligibleForKit, rightsNotice, rightsStatus, useRightsDay,
  fileName, findAssetPage, findAssets, pageSize, recordPath, storageFull, updateAssetBatch, uploadAsset, uploadFiles, versioningDisabled,
} from "common/managed-assets";

export default {
  name: "ManagedLibrary",
  components: { ImportDialog, ManagedThumbnail, ManagedInspector, ReviewOptions, BrandField },
  mixins: [resultWindow("files")],
  props: {
    photo: { type: Object, default: null },
    query: { type: Object, default: () => ({}) },
  },
  emits: ["close", "filter"],
  setup() {
    return { today: useRightsDay() };
  },
  data() {
    const filters = assetFilters(this.query);
    const route = this.$route?.query;
    // Pin the destination for this visit, including while a file picker or upload is open.
    const setupUID = route?.setup === "guide" && typeof route.brand === "string" ? route.brand : "";
    if (setupUID && !filters.brand && canGuideSetup(this.$config, this.$session, this.$staticDemo)) {
      filters.brand = setupUID;
    }
    return {
      importPlan: null, savedCollections: [], foldersOpen: false, loadingFolders: false, folders: [],
      setupUID, catalogReady: false, setupFile: null,
      filters, states: assetStates(), files: [], checked: new Set(), active: null, comparison: null,
      loading: false, more: false, cursor: "", offset: 0, linked: false, checkingPhoto: false, dragging: false,
      error: "", notice: "", busy: "", progress: null, operation: null, request: null,
      editing: false, bulk: { brand: "", campaign: "", tags: "" },
      brands: [],
    };
  },
  computed: {
    versioningOff() {
      return versioningDisabled(this.$config);
    },
    allowed() {
      return !this.$staticDemo && !this.$config.values.public && this.$config.allow("assets", "search");
    },
    guiding() {
      return this.$route?.query?.setup === "guide" && this.allowed && canGuideSetup(this.$config, this.$session, this.$staticDemo);
    },
    setupBrand() {
      if (!this.guiding || !this.setupUID || this.setupUID !== this.$route?.query?.brand || this.filters.brand !== this.setupUID) {
        return null;
      }
      return this.brands.find(item => item.UID === this.setupUID && item.Name && !item.DeletedAt) || null;
    },
    setupQuery() {
      return this.setupBrand ? { setup: "guide", brand: this.setupBrand.UID } : { setup: "guide" };
    },
    // An activity link pins both IDs. Never substitute the newest revision.
    submissionLink() {
      const query = this.$route?.query;
      if (!this.allowed || !this.$config.allow("assets", "view") || query?.panel !== "managed" || query.setup ||
        (query.submission === undefined && query.revision === undefined)) {
        return null;
      }
      const { submission, revision } = query;
      return typeof submission === "string" && /^a[a-zA-Z0-9]{15}$/.test(submission) &&
        typeof revision === "string" && /^v[a-zA-Z0-9]{15}$/.test(revision) ? submission + "/" + revision : "";
    },
    // A guide may link to a visible revision outside the first page of results.
    setupAsset() {
      const uid = this.$route?.query?.asset;
      return this.setupBrand && this.$config.allow("assets", "view") && typeof uid === "string" && /^a[a-zA-Z0-9]{15}$/.test(uid) ? uid : "";
    },
    setupFiles() {
      return this.setupFile && !this.files.some(a => a.UID === this.setupFile.UID) ? [this.setupFile, ...this.files] : this.files;
    },
    canChooseLogo() {
      return !!this.setupBrand && this.setupFiles.some(item => !rightsStatus(item, this.today) && logoReady(item, this.setupBrand.UID, this.$config));
    },
    needsRights() {
      if (!this.setupBrand || !this.$config.allow("assets", "view") || !this.$config.allow("assets", "update") ||
        !this.$config.allow("assets", "access_all")) {
        return null;
      }
      return this.setupFiles.find(item => item.BrandID === this.setupBrand.UID && item.CanEdit && item.VersionUID &&
        ["image", "vector"].includes(item.Type) && !item.DeletedAt && !rightsStatus(item, this.today) && !item.License?.trim());
    },
    canCreate() {
      return this.allowed && (!this.guiding || !!this.setupBrand) && !this.$config.values.readonly &&
        this.$config.allow("assets", "create") && this.$config.feature?.("upload") !== false;
    },
    showDestination() {
      return !!this.setupBrand || (this.canCreate && !!(this.filters.brand || this.filters.campaign));
    },
    // Keep this snapshot independent of search text and approval status. Pickers and batches pin it.
    destination() {
      const brandID = this.filters.brand.trim();
      const campaignID = this.filters.campaign.trim();
      if (!brandID && !campaignID) {
        return {};
      }
      const readable = canReadBrands(this.$config, this.$staticDemo);
      if (readable && !this.catalogReady) {
        return { checking: true };
      }
      const brand = this.guiding ? this.setupBrand : this.brands.find(item => item.UID && item.UID === brandID);
      const campaign = brand?.Campaigns?.find(item => item.UID && item.UID === campaignID);
      // A stale saved ID must not silently become an unassigned upload. Legacy text labels only filter.
      const invalidBrand = brand ? !readable || !brand.Name || brand.DeletedAt : /^b[a-zA-Z0-9]{15}$/.test(brandID);
      const invalidCampaign = campaign ? !campaign.Name || campaign.DeletedAt || (campaign.BrandID && campaign.BrandID !== brandID)
        : /^c[a-zA-Z0-9]{15}$/.test(campaignID);
      if (invalidBrand || invalidCampaign) {
        return { unavailable: true };
      }
      return { brand, campaign };
    },
    canUpload() {
      return this.canCreate && !this.destination.checking && !this.destination.unavailable;
    },
    canLink() {
      return this.canCreate && !this.guiding && this.$config.allow("photos", "download") && this.$config.feature?.("download") !== false && this.$config.getSettings?.()?.download?.originals !== false;
    },
    folderParts() {
      return this.filters.folder ? this.filters.folder.split("/") : [];
    },
    childFolders() {
      const prefix = this.filters.folder ? this.filters.folder + "/" : "";
      return this.folders.filter(path => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"));
    },
    hasFilters() {
      return Object.entries(this.filters).some(([key, value]) => value && (!this.guiding || key !== "brand"));
    },
    selected() {
      if (!this.checked.size) {
        return [];
      }
      if (this.checked.size < this.files.length / 2) {
        // Preserve library order without scanning a large list for a small selection.
        return [...this.checked].map((uid) => this.rowIndex.get(uid)).filter((index) => index !== undefined)
          .sort((a, b) => a - b).map((index) => this.files[index]);
      }
      return this.files.filter((asset) => this.checked.has(asset.UID));
    },
    allSelected() {
      return this.files.length > 0 && this.selected.length === this.files.length;
    },
    canBatch() {
      return !this.$config.values.readonly && this.selected.length > 0 && this.selected.every((item) => item.CanEdit);
    },
    kitTooLarge() {
      return this.selected.reduce((sum, item) => sum + item.FileSize, 0) > archiveLimit;
    },
    canExport() {
      return eligibleForKit(this.selected, this.today) && !this.kitTooLarge;
    },
  },
  watch: {
    "filters.collectionID": {
      immediate: true,
      async handler(id) {
        this.collectionRequest?.abort();
        if (!id || this.savedCollections.some(c => c.UID === id) || !this.canCreate) {
          return;
        }
        const request = new AbortController();
        this.collectionRequest = request;
        try {
          const saved = await collections({ brandID: this.filters.brand || undefined, signal: request.signal });
          if (!request.signal.aborted) {
            this.savedCollections = saved;
          }
        } catch {
          // Keep the collection filter usable if its label is unavailable.
        }
      },
    },
    query(query, previous) {
      if (query.collectionID !== previous.collectionID) {
        this.filters.collectionID = assetFilters(query).collectionID || "";
      }
      if (query.folder !== previous.folder) {
        this.filters.folder = assetFilters(query).folder || "";
      }
      if (!this.guiding && (query.brand !== previous.brand || query.campaign !== previous.campaign)) {
        const { brand, campaign } = assetFilters(query);
        this.filters.brand = brand;
        this.filters.campaign = campaign;
      }
    },
    destination() {
      this.folderRequest?.abort();
      this.foldersOpen = false;
      this.uploadOperation?.abort();
    },
    setupBrand(brand) {
      this.comparison = null;
      this.detail?.abort();
      this.active = this.setupFile = null;
      if (brand) {
        this.load();
      } else {
        this.operation?.abort();
        this.request?.abort();
        this.loading = this.more = false;
        this.files = [];
        this.deselect();
      }
    },
    submissionLink(link) {
      this.openSubmission(link);
    },
    setupAsset(uid) {
      this.comparison = null;
      this.detail?.abort();
      this.active = this.setupFile = null;
      if (uid) {
        this.inspect({ UID: uid }, true);
      }
    },
    photo() {
      this.checkLinked();
    },
    filters: {
      deep: true,
      handler() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.applyFilters(), 240);
      },
    },
  },
  mounted() {
    if (!this.guiding) {
      this.load();
      this.checkLinked();
      this.openSubmission(this.submissionLink);
    }
    this.loadBrands();
  },
  beforeUnmount() {
    this.collectionRequest?.abort();
    this.folderRequest?.abort();
    this.disposed = true;
    clearTimeout(this.timer);
    this.operation?.abort();
    this.request?.abort();
    this.lookup?.abort();
    this.detail?.abort();
    this.catalog?.abort();
  },
  methods: {
    campaignsFor,
    savedName,
    async loadBrands() {
      if (!this.allowed || !canReadBrands(this.$config, this.$staticDemo)) {
        return;
      }
      this.catalog = new AbortController();
      try {
        const brands = await savedBrands(this.catalog.signal);
        if (!this.disposed) {
          this.brands = brands;
        }
      } catch {
        if (!this.disposed && !this.guiding) {
          this.notice = this.$gettext("Saved brands could not be loaded. Text labels are still available.");
        }
      } finally {
        this.catalogReady = true;
      }
    },
    changeBrand(fields, uid) {
      if (fields.brand !== uid && campaignsFor(this.brands, fields.brand).some((item) => item.UID === fields.campaign)) {
        fields.campaign = "";
      }
      if (fields === this.filters && fields.brand !== uid) {
        fields.collectionID = "";
      }
      fields.brand = uid;
    },
    size: $util.formatBytes,
    rightsNotice,
    rightsStatus,
    statusLabel(item) {
      switch (rightsStatus(item, this.today)) {
        case "expired":
          return this.$gettext("Expired");
        case "upcoming":
          return this.$gettext("Upcoming");
        default:
          return this.states[item.ApprovalState];
      }
    },
    deselect() {
      this.checked = new Set();
      this.editing = false;
      this.bulk = { brand: "", campaign: "", tags: "" };
    },
    toggleAll() {
      if (this.allSelected) {
        this.deselect();
      } else {
        this.checked = new Set(this.files.map((item) => item.UID));
      }
    },
    applyFilters() {
      clearTimeout(this.timer);
      if (this.guiding && !this.setupBrand) {
        return;
      }
      this.$emit("filter", assetFilters(this.filters));
      this.deselect();
      this.notice = this.importNotice || "";
      this.importNotice = "";
      this.error = "";
      this.load();
    },
    reset() {
      this.filters = assetFilters(this.guiding ? { brand: this.setupUID } : {});
    },
    async load(append = false) {
      this.comparison = null;
      if (this.disposed || !this.allowed || (this.guiding && !this.setupBrand)) {
        return;
      }
      const filter = assetFilters(this.filters);
      const filterKey = JSON.stringify(filter);
      if (append && this.pageFilter !== filterKey) {
        return;
      }
      this.request?.abort();
      const request = new AbortController();
      this.request = request;
      this.loading = true;
      try {
        const { rows, cursor, more } = await findAssetPage(filter, request.signal, append ? this.offset : 0, append ? this.cursor : "");
        if (request.signal.aborted) {
          return;
        }
        if (!append) {
          this.files = [];
          this.pageFilter = filterKey;
          this.rowIndex = new Map();
          this.offset = 0;
        }
        for (const row of rows) {
          const index = this.rowIndex.get(row.UID);
          if (index === undefined) {
            this.rowIndex.set(row.UID, this.files.length);
            this.files.push(row);
          } else {
            this.files[index] = row;
          }
        }
        this.offset += rows.length;
        this.cursor = cursor;
        this.more = more;
      } catch (error) {
        if (!request.signal.aborted) {
          this.error = assetError(error);
          if (!append) {
            this.files = [];
            this.more = false;
          }
        }
      } finally {
        if (!request.signal.aborted) {
          this.loading = false;
        }
      }
    },
    async checkLinked() {
      this.lookup?.abort();
      this.linked = false;
      if (!this.allowed || this.guiding || !this.photo?.UID) {
        return;
      }
      const request = new AbortController();
      this.lookup = request;
      this.checkingPhoto = true;
      try {
        const [match] = await findAssets({ photo: this.photo.UID }, request.signal);
        if (match && !request.signal.aborted) {
          this.linked = true;
          await this.inspect(match);
        }
      } catch (error) {
        if (!request.signal.aborted) {
          this.error = assetError(error);
        }
      } finally {
        if (!request.signal.aborted) {
          this.checkingPhoto = false;
        }
      }
    },
    // A comparison starts from one visible row. The server resolves its siblings.
    canCompare(item) {
      return this.allowed && !this.$config.values.demo && canCompare(item) &&
        (!this.guiding || this.setupBrand?.UID === item.BrandID);
    },
    compare(item, event) {
      if (this.busy || this.loading || this.active || !this.canCompare(item)) {
        return;
      }
      this.detail?.abort();
      event.currentTarget.focus({ preventScroll: true });
      this.comparison = item;
    },
    // The modal returns a freshly checked detail. Only the inspector can change its status.
    openOption(asset, preview, review) {
      if (this.comparison && this.canCompare(asset)) {
        this.comparison = null;
        this.active = asset;
        this.$nextTick(() => this.$refs.inspector?.openCompared(asset, preview, review));
      }
    },
    closeInspector() {
      this.active = null;
      if (this.submissionLink !== null) {
        const query = { ...this.$route.query };
        delete query.submission;
        delete query.revision;
        this.$router.replace({ query });
      }
    },
    openSubmission(link) {
      if (this.active || this.busy || link === null) {
        return;
      }
      if (!link) {
        this.error = this.$gettext("This submission link is incomplete. Open Recent Activity and select the file again.");
        return;
      }
      const [uid, revision] = link.split("/");
      this.inspect({ UID: uid }, false, revision);
    },
    async inspect(item, focusRights = false, revision = "") {
      this.comparison = null;
      const brandID = this.setupBrand?.UID;
      if (this.guiding && !brandID) {
        return;
      }
      this.detail?.abort();
      const request = new AbortController();
      this.detail = request;
      this.error = "";
      try {
        const { data } = await $api.get(recordPath(item), { signal: request.signal });
        if (!request.signal.aborted) {
          if (revision) {
            if (this.submissionLink !== item.UID + "/" + revision || this.busy || this.active) {
              return;
            }
            if (data?.UID !== item.UID || data.VersionUID !== revision || data.DeletedAt || !data.Submission?.Agent) {
              this.error = this.$gettext("This submission is no longer current. Refresh Recent Activity to find the latest version.");
              return;
            }
          }
          if (brandID) {
            if (brandID !== this.setupBrand?.UID || data?.UID !== item.UID || data.BrandID !== brandID || data.DeletedAt || !data.VersionUID) {
              this.error = this.$gettext("This file is unavailable for the selected brand.");
              return;
            }
            this.setupFile = data;
          }
          this.active = data;
          if (revision && data.ApprovalState === "in_review") {
            await this.$nextTick();
            if (this.active?.VersionUID === revision) {
              this.$refs.inspector?.openSubmission();
            }
          }
          if (focusRights && data.CanEdit && !data.License?.trim()) {
            await this.$nextTick();
            this.$el.querySelector(".managed-inspector [name=License]")?.focus();
          }
        }
      } catch (error) {
        if (!request.signal.aborted) {
          this.error = assetError(error);
        }
      }
    },
    async run(label, task) {
      if (this.busy || !this.allowed) {
        return;
      }
      const operation = new AbortController();
      this.operation = operation;
      this.busy = label;
      this.error = "";
      this.notice = "";
      try {
        await task(operation.signal);
      } catch (error) {
        this.error = operation.signal.aborted ? this.$gettext("Canceled. Completed changes have been kept.") : assetError(error);
      } finally {
        this.busy = "";
        this.progress = null;
        this.operation = this.uploadOperation = null;
      }
    },
    link() {
      if (!this.canLink || !this.photo?.UID) {
        return;
      }
      return this.run(this.$gettext("Adding file…"), async (signal) => {
        const { data } = await $api.post("assets", { PhotoUID: this.photo.UID }, { signal });
        this.linked = true;
        this.changed(data);
      });
    },
    changed(asset) {
      if (this.guiding) {
        this.setupFile = asset?.BrandID === this.setupBrand?.UID ? asset : null;
      }
      this.active = asset;
      this.deselect();
      this.load();
    },
    async toggleFolders() {
      this.foldersOpen = !this.foldersOpen;
      this.folderRequest?.abort();
      if (!this.foldersOpen) {
        return;
      }
      this.loadingFolders = true;
      const request = new AbortController();
      this.folderRequest = request;
      try {
        const scope = { brandID: this.filters.brand || undefined, signal: request.signal };
        const [folders, saved] = await Promise.all([destinations({ ...scope, campaignID: this.filters.campaign || undefined }), collections(scope)]);
        if (!request.signal.aborted) {
          this.folders = folders;
          this.savedCollections = saved;
        }
      } catch {
        if (!request.signal.aborted) {
          this.foldersOpen = false;
          this.error = this.$gettext("Could not load folders.");
        }
      } finally {
        if (!request.signal.aborted) {
          this.loadingFolders = false;
        }
      }
    },
    selectCollection(item) {
      if (!this.guiding) {
        this.changeBrand(this.filters, item.BrandID || "");
      }
      this.filters.folder = "";
      this.filters.collectionID = item.UID;
      this.foldersOpen = false;
    },
    selectFolder(folder) {
      this.filters.folder = folder;
    },
    beginImport(files, item) {
      if (!this.canUpload || this.importPlan) {
        return;
      }
      this.importPlan = { files, collectionID: this.filters.collectionID || "", folder: item?.Folder || this.filters.folder || "",
        brandID: this.destination.brand?.UID || this.brands.find(brand => brand.UID === item?.BrandID)?.UID || "",
        campaignID: this.destination.campaign?.UID || (item?.BrandID && !this.destination.brand ? item.CampaignID || "" : "") };
    },
    expandArchive(item) {
      const target = this.destination;
      return this.run(this.$gettext("Opening ZIP…"), async (signal) => {
        const blob = await assetBlob(item, signal);
        if (!signal.aborted && target === this.destination) {
          this.beginImport([new File([blob], item.FileName, { type: "application/zip" })], item);
        }
      });
    },
    imported({ brandID, campaignID, collectionID, folder, count }) {
      this.importPlan = null;
      this.foldersOpen = false;
      this.importNotice = this.$gettext("%{n} imported", { n: count });
      this.filters = assetFilters({ brand: this.guiding ? this.setupUID : brandID, campaign: campaignID, collectionID, folder });
    },
    drop(event) {
      this.dragging = false;
      const entries = Array.from(event.dataTransfer.items || [], item => item.webkitGetAsEntry?.());
      if (entries.some(item => item?.isDirectory) && this.canUpload) {
        const target = this.destination;
        return this.run(this.$gettext("Reading folder…"), async (signal) => {
          const files = await droppedFiles(entries);
          if (!signal.aborted && target === this.destination) {
            this.beginImport(files);
          }
        });
      }
      this.upload(event.dataTransfer.files);
    },
    chooseUpload() {
      this.pickerDestination = this.destination;
      this.$refs.upload.click();
    },
    picked(event) {
      const files = Array.from(event.target.files);
      event.target.value = "";
      const destination = this.pickerDestination;
      this.pickerDestination = undefined;
      if (destination && destination !== this.destination) {
        this.notice = this.$gettext("Upload canceled because the destination changed.");
        return;
      }
      this.upload(files);
    },
    upload(input) {
      if (!this.canUpload || !input?.length) {
        return;
      }
      const files = Array.from(input);
      if (this.filters.folder || this.filters.collectionID || files.some(file => file.webkitRelativePath || /\.zip$/i.test(file.name))) {
        return this.beginImport(files);
      }
      const destination = this.destination;
      const brandID = destination.brand?.UID;
      const campaignID = destination.campaign?.UID;
      if (brandID) {
        this.detail?.abort();
      }
      return this.run(this.$gettext("Uploading…"), async (signal) => {
        this.uploadOperation = this.operation;
        const failures = [];
        let last;
        const attempted = await uploadFiles(files, signal, async (file, update) => {
          if (signal.aborted || destination !== this.destination || !this.canUpload) {
            this.operation?.abort();
            return;
          }
          try {
            last = await uploadAsset(file, { brandID, campaignID, signal, onUploadProgress: ({ progress }) => update(progress) });
          } catch (error) {
            if (!signal.aborted) {
              failures.push(file.name + " — " + assetError(error));
              if (storageFull(error)) {
                return false;
              }
            }
          }
        }, (i, progress) => {
          this.busy = this.$gettext("Uploading %{i} of %{total}", { i, total: files.length });
          this.progress = progress;
        });
        this.error = failures.join(" · ");
        const uploaded = attempted - failures.length;
        if (signal.aborted) {
          this.notice = this.$gettext("Upload canceled. Completed files have been kept.");
        } else if (attempted < files.length) {
          this.notice = this.$gettext("%{n} uploaded · %{skipped} skipped", { n: uploaded, skipped: files.length - attempted });
        } else {
          this.notice = this.$gettext("%{n} uploaded", { n: uploaded });
        }
        if (files.length === 1 && last && !signal.aborted && this.canUpload && destination === this.destination &&
          (!brandID || last.BrandID === brandID) && (!campaignID || last.CampaignID === campaignID)) {
          this.active = last;
        }
        this.deselect();
        await this.load();
      });
    },
    saveBatch() {
      if (!this.canBatch) {
        return;
      }
      const items = this.selected.slice();
      const { brand, campaign, tags } = this.bulk;
      return this.run(this.$gettext("Saving changes…"), async (signal) => {
        const failed = [];
        let updated = 0;
        const changes = [];
        const addedTags = tags.split(",").map((tag) => tag.trim()).filter(Boolean);
        for (const item of items) {
          const updates = {};
          if (brand && brand !== item.BrandID) {
            updates.BrandID = brand;
            if (campaignsFor(this.brands, item.BrandID).some((entry) => entry.UID === item.CampaignID)) {
              updates.CampaignID = "";
            }
          }
          if (campaign && campaign !== item.CampaignID) {
            updates.CampaignID = campaign;
          }
          if (tags) {
            const list = (value) => (value || "").split(",").map((tag) => tag.trim()).filter(Boolean);
            const current = new Set(list(item.Keywords));
            const merged = new Set([...current, ...addedTags]);
            if (merged.size !== current.size) {
              updates.Keywords = [...merged].join(", ");
            }
          }
          if (Object.keys(updates).length) {
            changes.push({ item, update: { UID: item.UID, Version: item.Version, ...updates } });
          }
        }
        for (let start = 0; start < changes.length && !signal.aborted; start += pageSize) {
          const chunk = changes.slice(start, start + pageSize);
          let results;
          try {
            results = await updateAssetBatch(chunk.map(({ update }) => update), signal);
          } catch {
            // Earlier batches may have committed. Reconcile without replay.
            if (!this.disposed) {
              this.deselect();
              await this.load();
              this.error = this.$gettext("Could not confirm all changes. Check the files before retrying.");
            }
            return;
          }
          results.forEach(({ Status }, i) => {
            if (Status >= 200 && Status < 300) {
              updated++;
            } else {
              failed.push(chunk[i].item.FileName);
            }
          });
          this.progress = (start + results.length) / changes.length;
        }
        this.error = failed.length ? this.$gettext("Could not update %{files}", { files: failed.join(", ") }) : "";
        this.notice = signal.aborted ? this.$gettext("Canceled. Completed changes have been kept.") : this.$gettext("%{n} updated", { n: updated });
        this.deselect();
        await this.load();
      });
    },
    exportKit() {
      if (!this.canExport) {
        return;
      }
      const items = this.selected.slice();
      return this.run(this.$gettext("Preparing kit…"), async (signal) => {
        const archive = await approvedKit(items, signal);
        if (!signal.aborted) {
          const brand = items[0].BrandID && items.every((item) => item.BrandID === items[0].BrandID) ? items[0].BrandID : "BrandPrism";
          saveAs(archive, fileName(savedName(this.brands, brand)) + "-kit.zip");
        }
      });
    },
  },
};
</script>
<style scoped>
.managed-library {
  --soft: rgba(var(--v-theme-on-background), 0.055);
  --line: rgba(var(--v-theme-on-background), 0.1);
  --subtle: rgba(var(--v-theme-on-background), 0.67);
  margin-inline: var(--library-gutter, 24px);
  padding-block: 22px 68px;
  container-type: inline-size;
  font: 400 15px/1.42 var(--library-font);
  letter-spacing: -0.013em;
}
.managed-library h1 {
  font: 650 clamp(29px, 3.1vw, 44px)/1.1 var(--library-font);
  letter-spacing: -0.05em;
}
.managed-library :is(button, input, select):focus-visible, .search-field:focus-within {
  outline: 2px solid currentColor;
  outline-offset: 1px;
}
button, header, .actions, .progress, .import-row, .search-field, .bulk, .search-tools {
  display: flex;
  align-items: center;
  gap: 10px;
}
button {
  font-weight: 550;
  font-size: 14px;
  letter-spacing: -0.01em;
  justify-content: center;
  min-height: 38px;
  border-radius: 11px;
  gap: 5px;
}
button:disabled { opacity: 0.55; cursor: default; }
.mdi { font-size: 19px; }
header { justify-content: space-between; flex-wrap: wrap; margin: 12px 0 24px; }
.back-link, .clear, .details { color: var(--subtle); }
.setup-back, .setup-action { display: inline-flex; align-items: center; gap: 4px; min-height: 38px; font-size: 14px; font-weight: 550; text-decoration: none; }
.file-actions, .folder-path, .folder-choices { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.folder-path { margin: -8px 0 22px; color: var(--subtle); }
.folder-choices { width: 100%; max-height: 200px; overflow: auto; padding: 3px; }
.folder-path button { text-align: start; overflow-wrap: anywhere; max-width: 100%; }
.folder-choices button { color: rgb(var(--v-theme-on-background)); }
.folder-path button:hover { color: rgb(var(--v-theme-primary)); }
.upload-row { display: flex; align-items: center; flex-wrap: wrap; justify-content: space-between; gap: 4px 12px; color: var(--subtle); font-size: 14px; margin: -10px 0 16px; }
.upload-row bdi { font-weight: 600; overflow-wrap: anywhere; color: rgb(var(--v-theme-on-background)); }
.setup-action { color: rgb(var(--v-theme-primary)); }
.setup-action .mdi { font-size: 16px; }
.action-filled, .action-muted { padding-inline: 15px; }
.action-filled { color: rgb(var(--v-theme-background)); background: rgb(var(--v-theme-on-background)); }
.action-muted { background: var(--soft); }
.load-more { margin: 16px auto; }
.search-tools, .bulk { flex-wrap: wrap; margin-block-end: 22px; }
.brand-field { flex: 1 0 118px; }
.bulk .brand-field { flex-basis: 158px; }
.search-tools input, select, .search-field, .bulk input {
  border-radius: 12px;
  min-width: 0;
  flex: 1 0 118px;
  min-height: 42px;
  background-color: var(--soft);
  color: inherit;
  padding: 0 12px;
  font-size: 14px;
}
.search-field { flex: 2 1 220px; gap: 7px; }
.search-tools .search-field input { flex: 1; padding: 0; background: none; outline: none; }
.search-tools .asset-picker { flex: 1 0 146px; }
.search-tools select { padding-inline-end: 36px; }
.search-tools option { background-color: rgb(var(--v-theme-background)); }
input::placeholder { color: var(--subtle); }
.bulk input { flex: 1 0 158px; }
.bulk small { flex-basis: 100%; }
.bulk input:last-of-type { flex: 2 0 216px; }
.import-row, .actions, .progress {
  flex-wrap: wrap;
  padding-block: 12px;
  font-size: 14px;
  margin-block-end: 10px;
}
.actions { border-top: 1px solid var(--line); }
.actions .clear, .progress button, .import-row button { margin-inline-start: auto; }
.import-row img { width: 64px; height: 64px; object-fit: cover; border-radius: 10px; }
.import-row p, small, .message, .loading { font-size: 13px; color: var(--subtle); }
.import-row div, .message { overflow-wrap: anywhere; }
.message, .loading { padding-block-end: 12px; }
.file-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 2fr) minmax(0, 1fr) 64px 96px 36px;
  gap: 16px;
  align-items: center;
  border-bottom: 1px solid var(--line);
  padding-inline: 7px;
  min-height: 76px;
}
.file-row.chosen { background: var(--soft); }
.column-labels { color: var(--subtle); font-size: 13px; font-weight: 540; min-height: 43px; }
input[type=checkbox] { appearance: auto; height: 17px; width: 17px; cursor: pointer; justify-self: center; }
.file-name { display: flex; align-items: center; gap: 8px; min-width: 0; }
.file-open { flex: 1; text-align: start; justify-content: flex-start; gap: 12px; min-width: 0; min-height: 60px; }
.compare-options { flex: none; padding-inline: 11px; border-radius: 24px; background: var(--soft); font-size: 13px; }
.compare-options:hover { background: var(--line); }
@container (max-width: 900px) {
  .compare-options { width: 38px; padding: 0; }
  .compare-options span { display: none; }
}
.file-icon { width: 42px; height: 48px; background: var(--soft); display: grid; place-items: center; border-radius: 9px; flex: none; }
.identity, .classification { min-width: 0; }
.identity > bdi { font-size: 15px; font-weight: 590; }
.identity > bdi, .classification > bdi, .file-row small { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.file-row small { margin-top: 3px; font-weight: 400; }
.file-row .reference-warning { color: inherit; font-weight: 560; }
.reference-warning i { color: #e79b14; }
.version { font-size: 14px; font-variant-numeric: tabular-nums; }
.status { font-size: 12px; font-weight: 550; display: flex; align-items: center; gap: 6px; }
.status::before { content: ""; width: 7px; height: 7px; border-radius: 50%; background: #999; flex: none; }
.status.approved::before { background: #25ac66; }
.status.in_review::before, .status.upcoming::before { background: #e79b14; }
.status.rejected::before, .status.expired::before { background: #e94b45; }
.empty, .drop-target {
  text-align: center;
  border-radius: 20px;
  border: 1px dashed rgba(var(--v-theme-on-background), 0.26);
  padding: clamp(50px, 10vh, 120px) 20px;
}
.empty > i { font-size: 38px; color: var(--subtle); }
.empty h2 { font-weight: 600; font-size: 22px; margin: 12px auto 5px; letter-spacing: -0.03em; }
.empty p { color: var(--subtle); max-width: 370px; margin: auto; }
.drop-target { position: absolute; inset: 0; background: rgba(var(--v-theme-background), 0.92); font-size: 21px; font-weight: 600; pointer-events: none; }
@media (hover: hover) {
  .file-row:not(.column-labels):hover, .details:hover, .action-muted:hover { background: var(--soft); }
  .action-filled:hover { opacity: 0.85; }
  .clear:hover, .back-link:hover { color: inherit; }
}
@container (max-width: 760px) {
  .file-row { grid-template-columns: 24px minmax(0, 1fr) 80px 30px; gap: 8px; padding-inline: 0; }
  .classification, .version { display: none; }
  .search-field { flex-basis: 100%; }
  .search-tools input, .search-tools select { font-size: 16px; }
}
@container (max-width: 485px) {
  .search-tools .brand-field { width: 100%; }
  .file-row { grid-template-columns: 23px minmax(0, 1fr) 74px; }
  .details, .column-labels span:last-child { display: none; }
  .file-open { gap: 8px; }
  .file-icon { width: 36px; height: 40px; border-radius: 8px; }
  .search-tools { display: grid; grid-template-columns: 1fr 1fr; }
  .search-field, .search-tools .asset-picker { grid-column: 1 / -1; width: 100%; }
  header { margin-block: 8px 19px; }
  .action-filled { padding-inline: 10px; }
  .clear { justify-self: start; }
  .actions { gap: 7px; }
}
</style>

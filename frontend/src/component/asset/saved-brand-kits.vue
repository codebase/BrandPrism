<template>
  <section class="saved-kits" :aria-label="$gettext('Saved brand kits')" :aria-busy="loading || busy">
    <router-link v-if="setupMode && !loading && !busy" class="setup-back" :to="setupRoute()">
      <i aria-hidden="true" class="mdi mdi-arrow-left"></i>{{ $gettext("Back to setup") }}
    </router-link>
    <p v-if="loading" role="status">{{ $gettext("Loading brand kits…") }}</p>
    <div v-else-if="failed" class="row">
      <p role="alert">{{ $gettext("Could not load brand kits.") }}</p>
      <button type="button" class="kit-secondary" @click="load">{{ $gettext("Try Again") }}</button>
    </div>
    <template v-else>
      <header v-if="brands.length && !draft" class="row">
        <select v-if="brands.length > 1 || !current" v-model="selected" class="switch-kit" :aria-label="$gettext('Select brand')" :disabled="kitLocked" @change="rememberSelection">
          <option v-if="!current" value="" disabled>{{ $gettext("Select a Brand Kit") }}</option>
          <option v-for="b in brands" :key="b.UID" :value="b.UID">{{ b.Name }}</option>
        </select>
        <h2 v-else><bdi>{{ current?.Name }}</bdi></h2>
        <div class="buttons">
          <button v-if="canExport" type="button" class="download-identity kit-secondary" :disabled="kitLocked" @click="downloadIdentity">
            <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>{{ exporting ? $gettext("Preparing Kit…") : $gettext("Download Kit") }}
          </button>
          <button v-if="canCreate" type="button" class="new-kit kit-secondary" :disabled="kitLocked" @click="edit(null)">
            <i class="mdi mdi-plus" aria-hidden="true"></i>{{ $gettext("New Brand") }}
          </button>
          <button v-if="canEdit && current" type="button" class="edit-kit kit-primary" :disabled="kitLocked" @click="edit(current)">{{ $gettext("Edit Kit") }}</button>
        </div>
      </header>
      <p v-if="error" class="feedback" role="alert">{{ error }}</p>
      <p v-else-if="notice" class="feedback" role="status">{{ notice }}</p>
      <p v-if="!current && !draft && $route?.query?.brand !== undefined" class="feedback" role="status">
        {{ $gettext("That brand kit is unavailable.") }}
      </p>
      <p v-else-if="brands.length && !current && !draft" class="feedback" role="status">
        {{ $gettext("Select a brand to view its kit.") }}
      </p>
      <div v-if="setupMode && current && !current.LogoAssetID && !draft && !adding && !editingCampaign" class="setup-next row">
        <p>{{ $gettext("Upload your logo in Managed Files, add usage rights and submit it for review. After approval, choose it under Official Logo in Edit Kit.") }}</p>
        <router-link class="setup-logo kit-secondary" :to="setupRoute(true)">
          {{ $gettext("Add a logo") }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i>
        </router-link>
      </div>
      <section v-if="!brands.length && !draft" class="start-kit">
        <img :src="mark" width="44" height="44" alt="" />
        <h2>{{ $gettext("Your brand identity") }}</h2>
        <p>{{ $gettext("Keep logos, colors, typography and guidelines together for your team and connected agents.") }}</p>
        <button v-if="canCreate" type="button" class="new-kit kit-primary" @click="edit(null)">
          <i aria-hidden="true" class="mdi mdi-plus"></i>{{ $gettext("Create Brand Kit") }}
        </button>
      </section>
      <form v-else-if="draft" ref="editor" class="editor" @submit.prevent="save">
        <div class="row">
          <h2>{{ draft.UID ? $gettext("Edit Brand Kit") : $gettext("New Brand Kit") }}</h2>
          <div class="buttons">
            <button type="button" class="kit-secondary" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
            <button type="submit" class="kit-primary" :disabled="!canSave">
              {{ busy ? $gettext("Saving…") : $gettext("Save Kit") }}
            </button>
          </div>
        </div>
        <fieldset class="kit-grid" :disabled="busy || !canEdit">
          <div class="stack">
            <label>{{ $gettext("Brand Name") }}<input ref="name" v-model="draft.Name" name="Name" maxlength="160" required autocomplete="off" /></label>
            <div class="colors">
              <label v-for="field in colors" :key="field.id">{{ field.label }}
                <span class="color-control">
                  <input
                    type="color" :value="color(draft[field.id])" :aria-label="field.label"
                    @input="draft[field.id] = $event.target.value.toUpperCase()"
                  />
                  <input v-model="draft[field.id]" :name="field.id" :aria-label="$gettext('%{name} hex', { name: field.label })" placeholder="#RRGGBB" pattern="#[0-9a-fA-F]{6}" maxlength="7" />
                </span>
              </label>
            </div>
            <label v-if="draft.UID">{{ $gettext("Official Logo") }}
              <select ref="logo" v-model="draft.LogoAssetID" name="LogoAssetID" :aria-busy="finding">
                <option value="">{{ $gettext("No logo selected") }}</option>
                <option v-if="draft.LogoAssetID && !options.some((o) => o.UID === draft.LogoAssetID)" :value="draft.LogoAssetID">{{ $gettext("Current logo") }}</option>
                <option v-for="asset in options" :key="asset.UID" :value="asset.UID" :disabled="logoTaken(asset.UID)">{{ asset.Title || asset.FileName }} · v{{ asset.Version }}</option>
              </select>
              <small>{{ $gettext("Choose an approved image or vector assigned to this brand in Managed Files.") }}</small>
            </label>
            <small v-else>{{ $gettext("Save the kit, then assign an approved image to this brand in Managed Files to choose it as your logo.") }}</small>
          </div>
          <div class="stack">
            <label>{{ $gettext("Typography") }}
              <textarea v-model="draft.Typography" name="Typography" rows="2" :placeholder="$gettext('Typefaces, weights and sizes')" maxlength="2048"></textarea>
            </label>
            <label>{{ $gettext("Guidelines") }}
              <textarea v-model="draft.Guidelines" name="Guidelines" rows="5" :placeholder="$gettext('How to use the logo, palette and voice')" maxlength="16384"></textarea>
            </label>
          </div>
        </fieldset>
        <fieldset v-for="group in groups" :key="group.key" class="extras" :class="group.key" :disabled="busy || !canEdit" :aria-label="group.title">
          <div class="row">
            <h3>{{ group.title }}</h3>
            <button type="button" class="kit-secondary" :class="group.palette ? 'add-color' : 'add-logo'" :disabled="draft[group.key].length >= group.limit" @click="addEntry(group)">
              <i aria-hidden="true" class="mdi mdi-plus"></i>{{ group.add }}
            </button>
          </div>
          <div v-for="(item, index) in draft[group.key]" :key="item.key" class="entry">
            <input v-model="item.Name" :name="group.input" :aria-label="group.label + ' ' + (index + 1)" :placeholder="group.label" autocomplete="off" required />
            <span v-if="group.palette" class="color-control">
              <input type="color" :value="color(item.Hex)" :aria-label="$gettext('Choose Color %{n}', { n: index + 1 })" @input="item.Hex = $event.target.value.toUpperCase()" />
              <input v-model="item.Hex" name="PaletteHex" dir="ltr" :aria-label="$gettext('Color %{n} Hex', { n: index + 1 })" placeholder="#RRGGBB" pattern="#[0-9a-fA-F]{6}" maxlength="7" required />
            </span>
            <select v-else v-model="item.AssetID" name="VariantAssetID" :aria-label="$gettext('Logo %{n} File', { n: index + 1 })" required>
              <option value="" disabled>{{ $gettext("Choose an Approved File") }}</option>
              <option v-if="item.AssetID && !options.some(asset => asset.UID === item.AssetID)" :value="item.AssetID">{{ $gettext("Current Logo") }}</option>
              <option v-for="asset in options" :key="asset.UID" :value="asset.UID" :disabled="asset.UID === draft.LogoAssetID || logoTaken(asset.UID, index)">
                {{ asset.Title || asset.FileName }} · v{{ asset.Version }}
              </option>
            </select>
            <div class="entry-actions">
              <button type="button" class="move-up" :disabled="!index" :aria-label="$gettext('Move %{name} Up', { name: item.Name || group.label })" @click="moveEntry(group, index, -1)"><i class="mdi mdi-arrow-up" aria-hidden="true"></i></button>
              <button type="button" class="move-down" :disabled="index + 1 === draft[group.key].length" :aria-label="$gettext('Move %{name} Down', { name: item.Name || group.label })" @click="moveEntry(group, index, 1)"><i class="mdi mdi-arrow-down" aria-hidden="true"></i></button>
              <button type="button" class="remove-entry" :aria-label="$gettext('Remove %{name}', { name: item.Name || group.label })" @click="moveEntry(group, index, 0)"><i class="mdi mdi-close" aria-hidden="true"></i></button>
            </div>
          </div>
          <small v-if="listError(group)" role="status">{{ listError(group) }}</small>
          <button v-if="!group.palette && more" type="button" class="kit-secondary" :disabled="finding" @click="loadLogos()">{{ $gettext("Load More Logos") }}</button>
        </fieldset>
      </form>
      <template v-else-if="current">
        <div class="kit-grid summary">
          <div class="identity">
            <div class="art" :class="{ 'with-preview': preview, 'dark-art': preview && charcoal }">
              <template v-if="preview">
                <img :src="preview" :alt="variant?.Name || current.Name" @error="clearPreview" />
                <div class="art-backdrop" role="group" :aria-label="$gettext('Logo Background')">
                  <button type="button" class="white-art" :aria-pressed="!charcoal" :aria-label="$gettext('White Background')" @click="charcoal = false"></button>
                  <button type="button" class="charcoal" :aria-pressed="charcoal" :aria-label="$gettext('Charcoal Background')" @click="charcoal = true"></button>
                </div>
              </template>
              <strong v-else><bdi>{{ current.Name }}</bdi></strong>
            </div>
            <div v-if="current.LogoVariants?.length" class="logo-choices" role="group" :aria-label="$gettext('Preview Logos')">
              <button v-if="current.LogoAssetID" type="button" :aria-pressed="!variant" @click="loadPreview()">{{ $gettext("Official Logo") }}</button>
              <button v-for="item in current.LogoVariants" :key="item.AssetID" type="button" :aria-pressed="variant?.AssetID === item.AssetID" @click="loadPreview(item)">
                <bdi>{{ item.Name }}</bdi>
              </button>
            </div>
          </div>
          <div>
            <dl>
              <dt>{{ variant ? $gettext("Logo Variant") : $gettext("Official Logo") }}</dt>
              <dd>
                <span v-if="logoNotice" role="status" class="logo-rights">{{ logoNotice }}</span>
                <bdi v-else>{{ logoName || (variant || current.LogoAssetID ? $gettext("Approved logo") : $gettext("No approved logo selected")) }}</bdi>
              </dd>
              <dt>{{ $gettext("Typography") }}</dt>
              <dd>{{ current.Typography || "—" }}</dd>
              <dt>{{ $gettext("Guidelines") }}</dt>
              <dd>{{ current.Guidelines || "—" }}</dd>
            </dl>
            <div class="file-links">
              <router-link :to="filesRoute()">{{ $gettext("View Managed Files") }} <i class="mdi mdi-chevron-right" aria-hidden="true"></i></router-link>
              <router-link v-if="canExport" :to="filesRoute('', 'approved')">{{ $gettext("Build a Kit") }} <i class="mdi mdi-chevron-right" aria-hidden="true"></i></router-link>
            </div>
          </div>
        </div>
        <section v-if="swatches.length" class="kit-palette">
          <h3>{{ $gettext("Brand Colors") }}</h3>
          <div class="swatches">
            <button v-for="(item, index) in swatches" :key="index" type="button" :aria-label="$gettext('Copy %{name} %{hex}', { name: item.Name, hex: item.Hex })" @click="$util.copyText(item.Hex)">
              <span class="chip" :style="{ backgroundColor: color(item.Hex) }"></span>
              <span><bdi>{{ item.Name }}</bdi><code dir="ltr">{{ item.Hex }}</code></span>
              <i class="mdi mdi-content-copy" aria-hidden="true"></i>
            </button>
          </div>
        </section>
        <section class="campaigns">
          <div class="row">
            <h3>{{ $gettext("Campaigns") }}</h3>
            <button v-if="canEdit && !adding && $config.allow('campaigns', 'create')" type="button" class="kit-secondary new-campaign" :disabled="busy || editingCampaign" @click="openCampaign">
              <i class="mdi mdi-plus" aria-hidden="true"></i>{{ $gettext("New Campaign") }}
            </button>
          </div>
          <form v-if="adding" class="campaign-form" @submit.prevent="createCampaign">
            <input ref="campaign" v-model="campaign" name="CampaignName" maxlength="160" :placeholder="$gettext('Campaign name')" :aria-label="$gettext('Campaign name')" required />
            <button type="button" class="kit-secondary" :disabled="busy" @click="adding = false">{{ $gettext("Cancel") }}</button>
            <button type="submit" class="kit-primary" :disabled="busy || !campaign.trim()">{{ $gettext("Create") }}</button>
          </form>
          <ul v-if="current.Campaigns?.length" class="campaign-list">
            <li v-for="entry in current.Campaigns" :key="entry.UID">
              <div class="campaign-row">
                <router-link class="campaign-files" :to="filesRoute(entry.UID)" :aria-label="$gettext('View Files for %{name}', { name: entry.Name })">
                  <bdi>{{ entry.Name }}</bdi><i class="mdi mdi-chevron-right" aria-hidden="true"></i>
                </router-link>
                <button
                  v-if="$config.allow('campaigns', 'view')" type="button" class="campaign-details kit-secondary"
                  :aria-label="$gettext('Details for %{name}', { name: entry.Name })" :aria-expanded="expanded === entry.UID"
                  :disabled="editingCampaign || busy" @click="expanded = expanded === entry.UID ? '' : entry.UID"
                >
                  {{ $gettext("Details") }}<i class="mdi" :class="expanded === entry.UID ? 'mdi-chevron-up' : 'mdi-chevron-down'" aria-hidden="true"></i>
                </button>
              </div>
              <campaign-detail
                v-if="expanded === entry.UID && $config.allow('campaigns', 'view')" :brand="selected" :campaign="entry.UID"
                :editable="canEdit && !busy && !adding && $config.allow('campaigns', 'update')" :files-route="filesRoute(entry.UID)"
                @editing="editingCampaign = $event" @summary="updateCampaign(entry, $event)"
              />
            </li>
          </ul>
          <small v-else-if="!adding">{{ $gettext("No campaigns yet.") }}</small>
        </section>
      </template>
    </template>
  </section>
</template>

<script>
import api from "common/api";
import mark from "../../../../assets/static/icons/logo.svg?url";
import { assetBlob, fileName, rightsNotice, rightsStatus, useRightsDay, recordPath } from "common/managed-assets";
import { brandPath, brandRoute, canDownloadIdentity, savedBrands, selectedBrand } from "common/saved-brands";
import { identityArchive } from "common/identity-export";
import saveAs from "file-saver";
import { approvedLogo, canGuideSetup } from "common/library-setup";
import CampaignDetail from "component/asset/campaign-detail.vue";

const fields = ["Name", "PrimaryColor", "SecondaryColor", "Typography", "Guidelines", "LogoAssetID"];
const hexColor = /^#[0-9a-f]{6}$/i;

// entries returns independent, ordered API values, omitting any editor-only keys.
function entries(brand, key) {
  const rows = brand?.[key];
  if (!Array.isArray(rows)) {
    return [];
  }
  return rows.map(item => {
    const Name = item?.Name?.trim() || "";
    return key === "Palette" ? { Name, Hex: item?.Hex?.toUpperCase() || "" } : { Name, AssetID: item?.AssetID || "" };
  });
}

export default {
  name: "SavedBrandKits",
  components: { CampaignDetail },
  setup() {
    return { today: useRightsDay() };
  },
  data() {
    return {
      mark, brands: [], selected: "", draft: null, options: [], campaign: "", adding: false,
      expanded: "", editingCampaign: false,
      loading: true, failed: false, busy: false, exporting: false, error: "", notice: "",
      preview: "", logoName: "", logoDates: null, variant: null, charcoal: false, more: false, offset: 0, finding: false,
    };
  },
  computed: {
    logoNotice() {
      return this.logoDates && rightsNotice(this.logoDates, this.today);
    },
    current() {
      return this.brands.find((item) => item.UID === this.selected);
    },
    kitLocked() {
      return this.busy || this.adding || this.editingCampaign;
    },
    canExport() {
      return Boolean(this.current && !this.$staticDemo && !this.$config.values.public && !this.$session?.hasScope?.() && canDownloadIdentity(this.$config));
    },
    setupMode() {
      const mode = this.$route?.query?.setup;
      return (mode === "first" || mode === "guide") && canGuideSetup(this.$config, this.$session, this.$staticDemo) ? mode : "";
    },
    canEdit() {
      return !this.$config.values.readonly && this.$config.feature("edit") && this.$config.allow("brands", "update");
    },
    canCreate() {
      return this.canEdit && this.$config.allow("brands", "create");
    },
    colors() {
      return [{ id: "PrimaryColor", label: this.$gettext("Primary Color") }, { id: "SecondaryColor", label: this.$gettext("Secondary Color") }];
    },
    // swatches keeps primary and secondary colors first in older and newer kits.
    swatches() {
      const main = this.colors.filter(c => this.current[c.id]).map(c => ({ Name: c.label, Hex: this.current[c.id] }));
      return main.concat(entries(this.current, "Palette"));
    },
    // groups exposes alternate logo selection only after the brand has an ID.
    groups() {
      const groups = [{
        key: "Palette", input: "PaletteName", limit: 24, palette: true,
        title: this.$gettext("Named Colors"), add: this.$gettext("Add Color"), label: this.$gettext("Color Name"),
      }];
      if (this.draft?.UID) {
        groups.push({
          key: "LogoVariants", input: "VariantName", limit: 12,
          title: this.$gettext("Alternate Logos"), add: this.$gettext("Add Logo"), label: this.$gettext("Logo Name"),
        });
      }
      return groups;
    },
    // canSave checks permissions and both lists even for keyboard submissions.
    canSave() {
      return !this.busy && !!this.draft?.Name.trim() && (this.draft.UID ? this.canEdit : this.canCreate) &&
        this.groups.every(group => !this.listError(group));
    },
  },
  watch: {
    today() {
      this.options = this.options.filter(item => approvedLogo(item, this.selected));
      if (this.logoNotice) {
        this.logoRequest?.abort();
        this.clearPreview();
      }
    },
    "$route.query"(query, old) {
      if (!["setup", "brand", "choose"].some(key => query[key] !== old?.[key])) {
        return;
      }
      if (this.exporting) {
        this.exportRequest.abort();
        this.busy = this.exporting = false;
      }
      if (!this.loading && !this.failed && !this.draft && !this.kitLocked) {
        this.selectKit();
      }
    },
    selected() {
      this.expanded = "";
      this.editingCampaign = false;
      this.campaign = "";
      this.adding = false;
      this.error = "";
      this.notice = "";
      this.loadPreview();
    },
  },
  mounted() {
    this.controller = new AbortController();
    this.load();
  },
  beforeUnmount() {
    this.controller.abort();
    this.exportRequest?.abort();
    this.logoRequest?.abort();
    this.choicesRequest?.abort();
    this.clearPreview();
  },
  methods: {
    // Selecting a kit changes only the resource context, never the setup action.
    rememberSelection() {
      if (this.current && !this.setupMode) {
        this.$router?.replace?.(brandRoute("kits", this.current.UID));
      }
    },
    async downloadIdentity() {
      if (!this.canExport || this.kitLocked || this.draft) {
        return;
      }
      const brand = this.current;
      this.exportRequest = new AbortController();
      const { signal } = this.exportRequest;
      this.busy = this.exporting = true;
      this.error = this.notice = "";
      try {
        const zip = await identityArchive(brand, signal);
        if (signal.aborted || !this.canExport || this.current !== brand) {
          return;
        }
        saveAs(zip, fileName(brand.Name) + "-kit.zip");
        this.notice = this.$gettext("Kit prepared. Check the usage terms in Manifest.txt before sharing.");
      } catch {
        if (!signal.aborted) {
          this.error = this.$gettext("Could not download this kit. Refresh the page and check that its logos are still approved and available.");
        }
      } finally {
        if (!signal.aborted) {
          this.busy = this.exporting = false;
        }
      }
    },
    color(value) {
      return hexColor.test(value) ? value : "#8C8C92";
    },
    // logoTaken prevents reusing the same file across logo slots.
    logoTaken(uid, except = -1) {
      return this.draft.LogoVariants.some((item, index) => index !== except && item.AssetID === uid);
    },
    // listError validates each ordered list independently before a save.
    listError(group) {
      const rows = entries(this.draft, group.key);
      const names = rows.map(item => item.Name.toLowerCase());
      if (rows.length > group.limit || rows.some(item => !item.Name || [...item.Name].length > 48) || new Set(names).size !== names.length) {
        return this.$gettext("Use a unique name of 1 to 48 characters for each entry.");
      }
      if (group.palette) {
        return rows.some(item => !hexColor.test(item.Hex)) ? this.$gettext("Choose a color or enter a six-digit hex code.") : "";
      }
      const available = new Set(this.options.map(item => item.UID));
      entries(this.current, "LogoVariants").forEach(item => available.add(item.AssetID));
      const used = new Set([this.draft.LogoAssetID]);
      for (const { AssetID } of rows) {
        if (!AssetID || used.has(AssetID) || !available.has(AssetID)) {
          return this.$gettext("Choose a different approved file for each logo.");
        }
        used.add(AssetID);
      }
      return "";
    },
    // addEntry keeps focus on the newly inserted row.
    addEntry(group) {
      const rows = this.draft[group.key];
      if (!this.canEdit || this.busy || rows.length >= group.limit) {
        return;
      }
      rows.push({ key: Symbol(), Name: "", [group.palette ? "Hex" : "AssetID"]: "" });
      this.focusEntry(group, rows.length - 1);
    },
    // moveEntry reorders a row by one position or removes it for a zero offset.
    moveEntry(group, index, offset) {
      const rows = this.draft[group.key];
      const target = index + offset;
      if (!this.canEdit || this.busy || target < 0 || target >= rows.length) {
        return;
      }
      const [item] = rows.splice(index, 1);
      if (offset) {
        rows.splice(target, 0, item);
      }
      this.focusEntry(group, Math.min(target, rows.length - 1));
    },
    // focusEntry restores keyboard focus after list mutations.
    focusEntry(group, index) {
      this.$nextTick(() => {
        const editor = this.$refs.editor;
        const next = editor?.querySelectorAll('[name="' + group.input + '"]')[index] || editor?.querySelector("." + group.key + " .kit-secondary");
        next?.focus();
      });
    },
    filesRoute(campaign, status) {
      const query = { panel: "managed", brand: this.selected };
      if (campaign) {
        query.campaign = campaign;
      }
      if (status) {
        query.status = status;
      }
      return { name: "browse", query };
    },
    // Setup follows the operator's current selection, never a stale URL value.
    setupRoute(managed = false) {
      const query = { setup: "guide" };
      if (this.current) {
        query.brand = this.current.UID;
      }
      if (managed) {
        query.panel = "managed";
      }
      return { name: "browse", query };
    },
    // Only a single exact UID may lead directly to the logo picker.
    selectKit() {
      if (this.setupMode === "guide") {
        const { brand, choose } = this.$route.query;
        const target = typeof brand === "string" && this.brands.find(item => item.UID === brand);
        this.selected = target?.UID || "";
        if (target && choose === "logo" && this.canEdit) {
          this.edit(target, true);
        }
        return;
      }
      this.selected = selectedBrand(this.brands, this.$route?.query?.brand)?.UID || "";
      if (!this.brands.length && this.canCreate && this.setupMode === "first") {
        this.edit(null);
      }
    },
    async load() {
      this.loading = true;
      this.failed = false;
      try {
        const brands = await savedBrands(this.controller.signal);
        if (this.controller.signal.aborted) {
          return;
        }
        this.brands = brands.filter(item => item?.UID && item.Name && !item.DeletedAt);
        this.selectKit();
      } catch {
        this.failed = true;
      } finally {
        this.loading = false;
      }
    },
    clearPreview() {
      if (this.preview) {
        URL.revokeObjectURL(this.preview);
      }
      this.preview = "";
    },
    // loadPreview fetches a single approved image. Alternates require an explicit choice.
    async loadPreview(variant = null) {
      this.logoRequest?.abort();
      this.clearPreview();
      this.variant = variant;
      this.logoName = "";
      this.logoDates = null;
      const uid = variant?.AssetID || this.current?.LogoAssetID;
      if (!uid) {
        return;
      }
      this.logoRequest = new AbortController();
      const { signal } = this.logoRequest;
      try {
        const { data } = await api.get(recordPath({ UID: uid }), { signal });
        if (signal.aborted || data.UID !== uid || data.BrandID !== this.selected || data.DeletedAt) {
          return;
        }
        this.logoDates = { StartsAt: data.StartsAt, ExpiresAt: data.ExpiresAt };
        if (!approvedLogo(data, this.selected)) {
          return;
        }
        this.logoName = data.Title || data.FileName;
        if (!data.CanDownload || !data.VersionUID || !canDownloadIdentity(this.$config) ||
          data.FileSize > 8 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"].includes(data.MimeType)) {
          return;
        }
        const blob = await assetBlob(data, signal, null, true);
        if (!signal.aborted && !rightsStatus(data)) {
          this.preview = URL.createObjectURL(blob.slice(0, blob.size, data.MimeType));
        }
      } catch {
        // Keep the brand name visible if downloads are disabled or the file changes.
      }
    },
    async loadLogos(focusLogo = false) {
      this.choicesRequest?.abort();
      this.choicesRequest = new AbortController();
      const { signal } = this.choicesRequest;
      this.finding = true;
      try {
        const params = { count: 100, offset: this.offset, kit_logo: true, brand_id: this.selected };
        const { data } = await api.get("assets", { params, signal });
        if (signal.aborted) {
          return;
        }
        this.options.push(...data.filter(item => approvedLogo(item, this.selected)));
        this.offset += data.length;
        this.more = data.length === params.count;
      } catch {
        if (!signal.aborted) {
          this.error = this.$gettext("Could not load approved logos.");
        }
      } finally {
        if (!signal.aborted) {
          this.finding = false;
          if (focusLogo) {
            await this.$nextTick();
            if (!signal.aborted && this.setupMode === "guide" && !this.$el.contains(document.activeElement)) {
              this.$refs.logo?.focus();
            }
          }
        }
      }
    },
    edit(brand, focusLogo = false) {
      if (this.kitLocked || !(brand ? this.canEdit : this.canCreate)) {
        return;
      }
      this.expanded = "";
      this.draft = { ...brand, ...Object.fromEntries(fields.map((field) => [field, brand?.[field] || ""])) };
      for (const key of ["Palette", "LogoVariants"]) {
        this.draft[key] = entries(brand, key).map(item => ({ ...item, key: Symbol() }));
      }
      this.error = "";
      this.notice = "";
      this.adding = false;
      this.options = [];
      this.offset = 0;
      this.more = false;
      if (brand) {
        this.loadLogos(focusLogo);
      }
      if (!focusLogo) {
        this.$nextTick(() => this.$refs.name?.focus());
      }
    },
    cancel() {
      this.choicesRequest?.abort();
      this.error = "";
      this.draft = null;
    },
    async save() {
      if (!this.canSave) {
        return;
      }
      this.busy = true;
      this.error = "";
      const uid = this.draft.UID;
      const options = { signal: this.controller.signal };
      try {
        const original = uid ? this.current : null;
        const body = Object.fromEntries(fields.filter(key => this.draft[key] !== (original?.[key] || "")).map(key => [key, this.draft[key].trim()]));
        for (const { key } of this.groups) {
          const values = entries(this.draft, key);
          if (JSON.stringify(values) !== JSON.stringify(entries(original, key))) {
            body[key] = values;
          }
        }
        const { data } = uid
          ? await api.put(brandPath(uid), { ...body, Revision: this.draft.Revision }, options)
          : await api.post("brands", body, options);
        this.cancel();
        if (uid) {
          this.brands = this.brands.map((item) => item.UID === uid ? data : item);
          if (this.variant || original.LogoAssetID !== data.LogoAssetID) {
            this.loadPreview();
          }
        } else {
          this.brands.push(data);
          this.selected = data.UID;
          await this.$nextTick();
          this.rememberSelection();
        }
        this.notice = this.setupMode && data.LogoAssetID
          ? this.$gettext("Brand kit saved. Return to setup for your next step.")
          : this.$gettext("Brand kit saved.");
      } catch (err) {
        this.error = err.response?.status === 409
          ? this.$gettext("This name is in use or someone updated the kit. Check the name or reload the page.")
          : this.$gettext("Could not save. Check the colors, text lengths and logo approval.");
      } finally {
        this.busy = false;
      }
    },
    // Only list metadata belongs in the kit. The open panel owns the brief and file counts.
    updateCampaign(entry, { Name, Revision }) {
      entry.Name = Name;
      entry.Revision = Revision;
    },
    openCampaign() {
      this.notice = "";
      this.error = "";
      this.campaign = "";
      this.adding = true;
      this.$nextTick(() => this.$refs.campaign?.focus());
    },
    async createCampaign() {
      if (!this.canEdit || !this.current || !this.campaign.trim() || this.busy) {
        return;
      }
      this.busy = true;
      this.error = "";
      try {
        const { data } = await api.post(brandPath(this.selected) + "/campaigns", { Name: this.campaign.trim() }, { signal: this.controller.signal });
        const { UID, BrandID, Name, Revision } = data;
        (this.current.Campaigns ??= []).push({ UID, BrandID, Name, Revision });
        this.adding = false;
        this.notice = this.$gettext("Campaign created.");
      } catch (err) {
        this.error = err.response?.status === 409 ? this.$gettext("That campaign already exists.") : this.$gettext("Could not create the campaign.");
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style scoped>
.saved-kits {
  --line: rgba(var(--v-theme-on-background), .11);
  --soft: rgba(var(--v-theme-on-background), .055);
  --muted: rgba(var(--v-theme-on-background), .66);
  margin-bottom: 36px;
  font: 400 15px/1.45 var(--library-font);
  container-type: inline-size;
  overflow-wrap: anywhere;
  user-select: text;
}
h2, h3 { margin: 0; font-weight: 620; letter-spacing: -.035em; line-height: 1.22; }
h2 { font-size: 24px; }
h3 { font-size: 19px; }
.buttons, .row, .campaign-form, .colors, .color-control, .campaign-row, .logo-choices { display: flex; gap: 10px; align-items: center; }
.row { justify-content: space-between; flex-wrap: wrap; gap: 14px; }
.buttons, .campaign-form { flex-wrap: wrap; }
button, .saved-kits a {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  min-height: 40px;
  padding: 0 16px;
  border-radius: 22px;
  font: 550 14px/1.3 var(--library-font);
  text-decoration: none;
  color: inherit;
  gap: 5px;
}
button.kit-primary { background: rgb(var(--v-theme-on-background)); color: rgb(var(--v-theme-background)); }
.kit-secondary { background: var(--soft); }
.saved-kits a.setup-back { padding: 0; margin-bottom: 10px; color: var(--muted); }
.setup-next { margin-block: 16px; padding: 12px 16px; border-radius: 16px; background: var(--soft); }
.setup-next p { flex: 1 1 300px; margin: 0; font-size: 14px; }
.saved-kits a.setup-logo { background: rgb(var(--v-theme-surface)); }
button:disabled { opacity: .55; }
button:hover, a:hover { opacity: .8; }
:is(button, input, select, textarea, a):focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.mdi { font-size: 17px; }
.kit-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr); gap: clamp(22px, 4vw, 56px); margin: 24px 0; border: none; min-width: 0; }
.summary { align-items: center; }
.art, .start-kit { display: grid; place-items: center; text-align: center; padding: clamp(28px, 5vw, 68px) 20px; border: 1px solid var(--line); border-radius: 22px; }
.start-kit { gap: 11px; }
.start-kit p { max-width: 45ch; color: var(--muted); margin: 0 0 10px; }
.art { min-height: 165px; background: var(--soft); }
.art.with-preview { position: relative; background: #fff; color: #242428; padding-block: clamp(44px, 5vw, 68px); }
.art.dark-art { background: #242428; color: #fff; }
.art-backdrop { position: absolute; bottom: 6px; inset-inline-end: 8px; display: flex; }
.art-backdrop button { min-height: 36px; width: 36px; padding: 0; }
.art-backdrop button::before { content: ""; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: inset 0 0 0 1px #80808666; }
.art-backdrop .charcoal::before { background: #242428; }
.art-backdrop [aria-pressed=true]::before { outline: 2px solid currentColor; outline-offset: 2px; }
.art img { width: 100%; max-height: 134px; object-fit: contain; }
.art strong { font-size: clamp(28px, 3vw, 54px); letter-spacing: -.055em; }
.logo-choices { flex-wrap: wrap; gap: 6px; margin-top: 12px; }
.logo-choices button { background: var(--soft); min-height: 36px; padding: 7px 12px; font-size: 13px; max-width: 100%; }
.logo-choices [aria-pressed=true] { color: rgb(var(--v-theme-background)); background: rgb(var(--v-theme-on-background)); }
.kit-palette, .extras { border: 0; border-top: 1px solid var(--line); padding: 18px 0; min-width: 0; }
.swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 172px), 1fr)); gap: 8px; margin-top: 14px; }
.swatches button { padding: 10px 12px; justify-content: flex-start; text-align: start; gap: 10px; font-size: 14px; border-radius: 13px; background: var(--soft); }
.chip { width: 32px; height: 32px; flex: none; box-shadow: inset 0 0 0 1px var(--line); border-radius: 50%; }
.swatches code { display: block; margin-top: 3px; color: var(--muted); font: 400 12px/1.25 ui-monospace, monospace; }
.swatches i { color: var(--muted); margin-inline-start: auto; font-size: 15px; }
.extras { display: grid; gap: 10px; }
.entry { display: grid; grid-template-columns: minmax(0, 1fr) minmax(150px, 1fr) auto; gap: 10px; align-items: center; }
.entry-actions { display: flex; }
.entry-actions button { padding: 0; width: 40px; border-radius: 12px; }
.entry-actions button:enabled:hover { background: var(--soft); }
.entry-actions button:disabled { opacity: .25; }
dl, dd, dt { margin: 0; }
dt, small { font-size: 13px; color: var(--muted); font-weight: 460; }
dd { margin: 4px 0 18px; white-space: pre-wrap; max-height: 230px; overflow: auto; }
.file-links { display: flex; flex-wrap: wrap; gap: 0 24px; }
.saved-kits .file-links a { padding: 0; }
.campaigns { border-top: 1px solid var(--line); padding-top: 15px; }
.campaigns small, .campaign-form { display: flex; margin-top: 10px; }
.campaign-list { margin: 10px 0 0; padding: 0; list-style: none; }
.campaign-list li + li { border-top: 1px solid var(--line); }
.campaign-row { justify-content: space-between; padding-block: 9px; }
.saved-kits a.campaign-files { min-width: 0; text-align: start; padding: 0; font-size: 16px; }
.campaign-files i { color: var(--muted); }
.campaign-details { font-size: 13px; padding: 0 12px; flex-shrink: 0; max-width: 52%; }
.campaign-form input { flex: 1 1 230px; }
.stack, .stack label { display: grid; align-content: start; gap: 15px; min-width: 0; }
.stack label { font-size: 13px; font-weight: 570; gap: 6px; }
.colors label { flex: 1; }
input, textarea, select, .color-control {
  width: 100%;
  min-width: 0;
  min-height: 42px;
  font: 400 15px/1.45 var(--library-font);
  color: inherit;
  background: var(--soft);
  padding: 9px 12px;
  border-radius: 12px;
}
textarea { resize: vertical; }
select { appearance: auto; text-overflow: ellipsis; }
option { background-color: rgb(var(--v-theme-background)); }
.switch-kit { width: min(100%, 300px); font-weight: 590; }
.color-control { padding: 0 8px; gap: 6px; }
.color-control input { padding: 0; background: transparent; font-variant-numeric: tabular-nums; }
.color-control input[type=color] { width: 30px; height: 30px; min-height: 30px; flex: none; overflow: hidden; border-radius: 50%; cursor: pointer; }
.color-control input::-webkit-color-swatch-wrapper { padding: 0; }
.color-control input::-webkit-color-swatch { border: 1px solid var(--line); border-radius: 50%; }
.feedback { margin: 10px 0; font-size: 14px; }
[role=alert] { color: rgb(var(--v-theme-error)); }
@container (max-width: 720px) {
  .kit-grid { grid-template-columns: minmax(0, 1fr); }
  .art { min-height: 125px; }
  .buttons { gap: 6px; }
  .buttons button { padding-inline: 13px; }
  input, textarea, select { font-size: 16px; }
}
@container (max-width: 520px) {
  .entry { grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
  .entry > input { grid-column: 1/-1; }
  .entry + .entry { padding-top: 10px; border-top: 1px solid var(--line); }
  .swatches { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .swatches i { display: none; }
}
@container (max-width: 340px) {
  .colors { display: grid; }
  .entry, .swatches { grid-template-columns: minmax(0, 1fr); }
  .entry-actions { justify-self: end; }
}
</style>

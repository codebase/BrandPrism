<template>
  <section class="saved-kits" :aria-label="$gettext('Saved brand kits')" :aria-busy="loading || busy">
    <p v-if="loading" role="status">{{ $gettext("Loading brand kits…") }}</p>
    <div v-else-if="failed" class="row">
      <p role="alert">{{ $gettext("Could not load brand kits.") }}</p>
      <button type="button" class="kit-secondary" @click="load">{{ $gettext("Try Again") }}</button>
    </div>
    <template v-else>
      <header v-if="brands.length && !draft" class="row">
        <select v-if="brands.length > 1" v-model="selected" class="switch-kit" :aria-label="$gettext('Select brand')" :disabled="busy">
          <option v-for="b in brands" :key="b.UID" :value="b.UID">{{ b.Name }}</option>
        </select>
        <h2 v-else><bdi>{{ current?.Name }}</bdi></h2>
        <div class="buttons">
          <button v-if="canCreate" type="button" class="new-kit kit-secondary" :disabled="busy" @click="edit(null)">
            <i class="mdi mdi-plus" aria-hidden="true"></i>{{ $gettext("New Brand") }}
          </button>
          <button v-if="canEdit" type="button" class="edit-kit kit-primary" :disabled="busy" @click="edit(current)">{{ $gettext("Edit Kit") }}</button>
        </div>
      </header>
      <p v-if="error" class="feedback" role="alert">{{ error }}</p>
      <div v-else-if="notice" class="feedback row">
        <span role="status">{{ notice }}</span>
        <router-link v-if="canEdit && $route?.query?.setup === 'first'" class="kit-secondary" :to="{ name: 'browse' }">
          {{ $gettext("Continue Setup") }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i>
        </router-link>
      </div>
      <section v-if="!current && !draft" class="start-kit">
        <img :src="mark" width="44" height="44" alt="" />
        <h2>{{ $gettext("Your brand identity") }}</h2>
        <p>{{ $gettext("Keep logos, colors, typography and guidelines together for your team and connected agents.") }}</p>
        <button v-if="canCreate" type="button" class="new-kit kit-primary" @click="edit(null)">
          <i aria-hidden="true" class="mdi mdi-plus"></i>{{ $gettext("Create Brand Kit") }}
        </button>
      </section>
      <form v-else-if="draft" class="editor" @submit.prevent="save">
        <div class="row">
          <h2>{{ draft.UID ? $gettext("Edit Brand Kit") : $gettext("New Brand Kit") }}</h2>
          <div class="buttons">
            <button type="button" class="kit-secondary" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
            <button type="submit" class="kit-primary" :disabled="busy || !draft.Name.trim()">
              {{ busy ? $gettext("Saving…") : $gettext("Save Kit") }}
            </button>
          </div>
        </div>
        <fieldset class="kit-grid" :disabled="busy">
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
              <select v-model="draft.LogoAssetID" name="LogoAssetID">
                <option value="">{{ $gettext("No logo selected") }}</option>
                <option v-if="draft.LogoAssetID && !options.some((o) => o.UID === draft.LogoAssetID)" :value="draft.LogoAssetID">{{ $gettext("Current logo") }}</option>
                <option v-for="asset in options" :key="asset.UID" :value="asset.UID">{{ asset.Title || asset.FileName }} · v{{ asset.Version }}</option>
              </select>
              <small>{{ $gettext("Choose an approved image or vector assigned to this brand in Managed Files.") }}</small>
            </label>
            <small v-else>{{ $gettext("Save the kit, then assign an approved image to this brand in Managed Files to choose it as your logo.") }}</small>
            <button v-if="draft.UID && more" type="button" class="kit-secondary" :disabled="finding" @click="loadLogos">{{ $gettext("Load More Logos") }}</button>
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
      </form>
      <template v-else-if="current">
        <div class="kit-grid summary">
          <div class="identity">
            <div class="art">
              <img v-if="preview" :src="preview" :alt="current.Name" @error="clearPreview" />
              <strong v-else><bdi>{{ current.Name }}</bdi></strong>
            </div>
            <div v-if="current.PrimaryColor || current.SecondaryColor" class="swatches">
              <button v-for="field in colors.filter((c) => current[c.id])" :key="field.id" type="button" :title="field.label" @click="$util.copyText(current[field.id])">
                <span :style="{ backgroundColor: color(current[field.id]) }"></span>{{ current[field.id] }}
              </button>
            </div>
          </div>
          <dl>
            <dt>{{ $gettext("Official Logo") }}</dt>
            <dd>
              <bdi>{{ logoName || (current.LogoAssetID ? $gettext("Approved logo") : $gettext("No approved logo selected")) }}</bdi>
            </dd>
            <dt>{{ $gettext("Typography") }}</dt>
            <dd>{{ current.Typography || "—" }}</dd>
            <dt>{{ $gettext("Guidelines") }}</dt>
            <dd>{{ current.Guidelines || "—" }}</dd>
            <router-link :to="filesRoute()">{{ $gettext("View Managed Files") }} <i class="mdi mdi-chevron-right" aria-hidden="true"></i></router-link>
          </dl>
        </div>
        <section class="campaigns">
          <div class="row">
            <h3>{{ $gettext("Campaigns") }}</h3>
            <button v-if="canEdit && !adding" type="button" class="kit-secondary new-campaign" @click="openCampaign">
              <i class="mdi mdi-plus" aria-hidden="true"></i>{{ $gettext("New Campaign") }}
            </button>
          </div>
          <form v-if="adding" class="campaign-form" @submit.prevent="createCampaign">
            <input ref="campaign" v-model="campaign" name="CampaignName" maxlength="160" :placeholder="$gettext('Campaign name')" :aria-label="$gettext('Campaign name')" required />
            <button type="button" class="kit-secondary" :disabled="busy" @click="adding = false">{{ $gettext("Cancel") }}</button>
            <button type="submit" class="kit-primary" :disabled="busy || !campaign.trim()">{{ $gettext("Create") }}</button>
          </form>
          <nav v-if="current.Campaigns.length" :aria-label="$gettext('Campaign files')">
            <router-link v-for="entry in current.Campaigns" :key="entry.UID" :to="filesRoute(entry.UID)">
              <bdi>{{ entry.Name }}</bdi><i class="mdi mdi-chevron-right" aria-hidden="true"></i>
            </router-link>
          </nav>
          <small v-else-if="!adding">{{ $gettext("No campaigns yet.") }}</small>
        </section>
      </template>
    </template>
  </section>
</template>

<script>
import api from "common/api";
import mark from "../../../../assets/static/icons/logo.svg?url";
import { assetBlob, expired, recordPath } from "common/managed-assets";
import { brandPath, savedBrands } from "common/saved-brands";

const fields = ["Name", "PrimaryColor", "SecondaryColor", "Typography", "Guidelines", "LogoAssetID"];

export default {
  name: "SavedBrandKits",
  data() {
    return {
      mark, brands: [], selected: "", draft: null, options: [], campaign: "", adding: false,
      loading: true, failed: false, busy: false, error: "", notice: "",
      preview: "", logoName: "", more: false, offset: 0, finding: false,
    };
  },
  computed: {
    current() {
      return this.brands.find((item) => item.UID === this.selected);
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
  },
  watch: {
    selected() {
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
    this.logoRequest?.abort();
    this.choicesRequest?.abort();
    this.clearPreview();
  },
  methods: {
    color(value) {
      return /^#[0-9a-fA-F]{6}$/.test(value) ? value : "#8C8C92";
    },
    filesRoute(campaign) {
      const query = { panel: "managed", brand: this.selected };
      if (campaign) {
        query.campaign = campaign;
      }
      return { name: "browse", query };
    },
    async load() {
      this.loading = true;
      this.failed = false;
      try {
        this.brands = await savedBrands(this.controller.signal);
        this.selected = this.brands[0]?.UID || "";
        if (!this.selected && this.canCreate && this.$route?.query?.setup === "first") {
          this.edit(null);
        }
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
    async loadPreview() {
      this.logoRequest?.abort();
      this.clearPreview();
      this.logoName = "";
      if (!this.current?.LogoAssetID) {
        return;
      }
      this.logoRequest = new AbortController();
      const { signal } = this.logoRequest;
      try {
        const { data } = await api.get(recordPath({ UID: this.current.LogoAssetID }), { signal });
        if (signal.aborted || data.BrandID !== this.selected || data.ApprovalState !== "approved" || expired(data)) {
          return;
        }
        this.logoName = data.Title || data.FileName;
        if (!data.CanDownload || data.FileSize > 8 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp", "image/gif", "image/svg+xml"].includes(data.MimeType)) {
          return;
        }
        const blob = await assetBlob(data, signal, null, true);
        if (!signal.aborted) {
          this.preview = URL.createObjectURL(blob.slice(0, blob.size, data.MimeType));
        }
      } catch {
        // Keep the brand name visible if downloads are disabled or the file changes.
      }
    },
    async loadLogos() {
      this.choicesRequest?.abort();
      this.choicesRequest = new AbortController();
      const { signal } = this.choicesRequest;
      this.finding = true;
      try {
        const params = { count: 100, offset: this.offset, approval_state: "approved", brand_id: this.selected };
        const { data } = await api.get("assets", { params, signal });
        if (signal.aborted) {
          return;
        }
        this.options.push(...data.filter((item) => item.BrandID === this.selected &&
          ["image", "vector"].includes(item.Type) && item.ApprovalState === "approved" && !expired(item)));
        this.offset += data.length;
        this.more = data.length === params.count;
      } catch {
        if (!signal.aborted) {
          this.error = this.$gettext("Could not load approved logos.");
        }
      } finally {
        if (!signal.aborted) {
          this.finding = false;
        }
      }
    },
    edit(brand) {
      this.draft = { ...brand, ...Object.fromEntries(fields.map((field) => [field, brand?.[field] || ""])) };
      this.error = "";
      this.notice = "";
      this.adding = false;
      this.options = [];
      this.offset = 0;
      this.more = false;
      if (brand) {
        this.loadLogos();
      }
      this.$nextTick(() => this.$refs.name?.focus());
    },
    cancel() {
      this.choicesRequest?.abort();
      this.error = "";
      this.draft = null;
    },
    async save() {
      if (!this.draft || !this.canEdit || this.busy || !this.draft.Name.trim() || (!this.draft.UID && !this.canCreate)) {
        return;
      }
      this.busy = true;
      this.error = "";
      const uid = this.draft.UID;
      const options = { signal: this.controller.signal };
      try {
        const body = Object.fromEntries(fields.filter((key) => this.draft[key] !== (uid ? this.current[key] : "")).map((key) => [key, this.draft[key].trim()]));
        const { data } = uid
          ? await api.put(brandPath(uid), { ...body, Revision: this.draft.Revision }, options)
          : await api.post("brands", body, options);
        this.cancel();
        if (uid) {
          this.brands = this.brands.map((item) => item.UID === uid ? data : item);
          this.loadPreview();
        } else {
          this.brands.push(data);
          this.selected = data.UID;
          await this.$nextTick();
        }
        this.notice = this.$gettext("Brand kit saved.");
      } catch (err) {
        this.error = err.response?.status === 409
          ? this.$gettext("This name is in use or someone updated the kit. Check the name or reload the page.")
          : this.$gettext("Could not save. Check the colors, text lengths and logo approval.");
      } finally {
        this.busy = false;
      }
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
        this.current.Campaigns.push(data);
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
.buttons, .row, .campaign-form, .colors, .color-control, nav, .swatches { display: flex; gap: 10px; align-items: center; }
.row { justify-content: space-between; flex-wrap: wrap; gap: 14px; }
.buttons, nav, .campaign-form { flex-wrap: wrap; }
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
.kit-secondary, nav a { background: var(--soft); }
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
.art img { width: 100%; max-height: 134px; object-fit: contain; }
.art strong { font-size: clamp(28px, 3vw, 54px); letter-spacing: -.055em; }
.swatches { flex-wrap: wrap; margin-top: 10px; }
.swatches button { font-size: 13px; padding-inline: 4px; gap: 8px; }
.swatches span { width: 26px; height: 26px; box-shadow: inset 0 0 0 1px var(--line); border-radius: 50%; }
dl, dd, dt { margin: 0; }
dt, small { font-size: 13px; color: var(--muted); font-weight: 460; }
dd { margin: 4px 0 18px; white-space: pre-wrap; max-height: 230px; overflow: auto; }
.saved-kits dl a { padding: 0; }
.campaigns { border-top: 1px solid var(--line); padding-top: 15px; }
.campaigns small, nav, .campaign-form { display: flex; margin-top: 10px; }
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
@container (max-width: 340px) {
  .colors { display: grid; }
}
</style>

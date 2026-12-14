<template>
  <section v-if="ready" class="library-setup" :class="{ compact }" aria-labelledby="setup-title">
    <header>
      <img :src="mark" width="36" height="36" alt="" />
      <h2 id="setup-title">{{ heading }}</h2>
      <button type="button" :aria-label="$gettext('Dismiss setup')" :title="$gettext('Dismiss setup')" @click="dismiss">
        <i aria-hidden="true" class="mdi mdi-close"></i>
      </button>
    </header>
    <p v-if="failed" role="alert">
      {{ $gettext("Could not load your brand setup.") }}
      <button type="button" class="retry" @click="load">{{ $gettext("Try Again") }}</button>
    </p>
    <template v-else>
      <label v-if="brands.length > 1 || (!current && brands.length)" class="choose">
        {{ $gettext("Brand") }}
        <select :value="current?.UID || ''" @change="choose($event.target.value)">
          <option disabled value="">{{ $gettext("Select a brand") }}</option>
          <option v-for="brand in brands" :key="brand.UID" :value="brand.UID">{{ brand.Name }}</option>
        </select>
      </label>
      <p v-if="!current && brands.length" role="status">
        {{ $gettext("Choose a saved brand to see its setup steps.") }}
      </p>
      <template v-else>
        <div v-if="!compact" class="progress" role="status">
          <bdi v-if="current && brands.length === 1">{{ current.Name }}</bdi>
          <span v-if="current">{{ $gettext("%{done} of %{total} complete", { done: completed, total: steps.length }) }}</span>
          <span v-else>{{ $gettext("Save a kit to get started.") }}</span>
        </div>
        <ol>
          <li v-for="step in visibleSteps" :key="step.id" :class="'step-' + step.id">
            <component :is="step.to ? 'router-link' : 'div'" :to="step.to" class="step"
              :class="{ done: step.done, pending: !step.to }" @click="step.to && remember('started')">
              <span class="glyph" aria-hidden="true"><i :class="['mdi', step.done ? 'mdi-check' : step.icon]"></i></span>
              <span>
                <strong>{{ step.title }}</strong>
                <small>{{ step.detail }}</small>
              </span>
              <i v-if="step.to" aria-hidden="true" class="mdi mdi-chevron-right"></i>
            </component>
          </li>
        </ol>
        <p v-if="agentsUnavailable || logoUnavailable" class="notice">
          {{ $gettext("Some progress could not be checked.") }}
          <button type="button" class="retry" @click="load">{{ $gettext("Try Again") }}</button>
        </p>
        <footer v-if="!compact">
          <router-link v-if="canImport && !hasMedia && !hasAssets" :to="{ name: 'library_import' }" @click="remember('started')">
            {{ $gettext("Import a folder") }}
          </router-link>
          <router-link v-if="canSecure" :to="{ name: 'settings_account' }" @click="remember('started')">
            <i aria-hidden="true" class="mdi mdi-shield-lock-outline"></i>
            {{ $gettext("Password and two-factor authentication") }}
          </router-link>
          <button v-if="complete" type="button" class="finish" @click="dismiss">{{ $gettext("Finish Setup") }}</button>
        </footer>
      </template>
    </template>
  </section>
</template>

<script>
import api from "common/api";
import { getAppStorage } from "common/storage";
import { savedBrands } from "common/saved-brands";
import { approvedLogo, canGuideSetup, logoReady } from "common/library-setup";
import { canManageAgents } from "page/settings/agents.vue";
import { secureOrigin } from "page/settings/backup.vue";
import mark from "../../../../assets/static/icons/logo.svg?url";

function setupKey(session) {
  return "library.setup." + session.user.UID;
}

function setupState(session) {
  try {
    return getAppStorage().getItem(setupKey(session));
  } catch {
    return null;
  }
}

// Loading a guide explicitly is independent of this browser's dismissal preference.
export function canOfferSetup(config, session, demo, hasMedia, guide = false) {
  if (!canGuideSetup(config, session, demo)) {
    return false;
  }
  const { count } = config.values;
  const state = setupState(session);
  return guide || state === "started" || (!state && !hasMedia && count?.all === 0 && count.files === 0 &&
    !count.archived && !count.private && !count.hidden && !count.review && !count.albums);
}

async function connectedAgent(brand, signal) {
  const count = 100;
  for (let offset = 0; !signal.aborted; offset += count) {
    const { data } = await api.get("agents", { params: { count, offset, brand_uid: brand }, signal });
    if (!Array.isArray(data)) {
      throw new Error("Unexpected agent response");
    }
    if (data.some(a => a.brandUID === brand && a.connected === true && !a.disabled)) {
      return true;
    }
    if (data.length < count) {
      return false;
    }
  }
  return false;
}

export default {
  name: "LibrarySetup",
  props: { hasMedia: Boolean },
  emits: ["hide"],
  data() {
    return {
      mark, ready: false, failed: false, brands: [], current: null, hasAssets: false,
      logo: null, hasChoice: false, connected: false, agentsUnavailable: false, logoUnavailable: false,
    };
  },
  computed: {
    guide() {
      return this.$route.query.setup === "guide";
    },
    compact() {
      return this.hasMedia && !this.guide;
    },
    canImport() {
      return this.$config.feature("library") && this.$config.feature("import") && this.$config.allow("files", "manage");
    },
    canSecure() {
      return this.$config.feature("account") && this.$config.feature("settings") && !this.$config.values.disable?.settings &&
        ["local", "default"].includes(this.$session.getProvider());
    },
    canConnect() {
      const values = this.$config.values;
      return canManageAgents(this.$config, this.$session, this.$staticDemo) && secureOrigin(window.location) &&
        !values.disable?.mcp && values.oauthApps !== false;
    },
    heading() {
      if (this.complete) {
        return this.$gettext("Your brand is ready");
      }
      if (this.compact) {
        return this.$gettext("Next step");
      }
      return this.current || this.guide ? this.$gettext("Brand setup") : this.$gettext("Welcome to BrandPrism");
    },
    completed() {
      return this.steps.filter(step => step.done).length;
    },
    complete() {
      return !!this.current && this.steps.every(step => step.done);
    },
    logoStep() {
      const brand = this.current?.UID;
      const query = { setup: "guide", brand };
      const files = { name: "browse", query: { ...query, panel: "managed" } };
      const kit = { name: "brand_kits", query };
      const step = { id: "logo", icon: "mdi-image-outline", done: false };
      if (this.logoUnavailable) {
        return { ...step, title: this.$gettext("Check your logo"), detail: this.$gettext("Open the kit to check the current file."), to: kit };
      }
      if (this.logo && logoReady(this.logo, brand, this.$config)) {
        return { ...step, done: true, title: this.$gettext("Official logo ready"), detail: this.$gettext("View the current mark in your kit."), to: kit };
      }
      if (this.logo) {
        return { ...step, title: this.$gettext("Record logo usage rights"),
          detail: this.$gettext("Add the usage terms, save, then approve the updated file."),
          to: { name: "browse", query: { ...files.query, asset: this.logo.UID } } };
      }
      if (this.hasChoice) {
        return { ...step, title: this.$gettext("Choose your official logo"),
          detail: this.$gettext("Select an approved file and save the kit."),
          to: { name: "brand_kits", query: { ...query, choose: "logo" } } };
      }
      return { ...step, title: this.$gettext("Add your logo"),
        detail: this.$gettext("Upload an image or vector, record its usage rights and approve it."),
        to: brand ? files : null };
    },
    steps() {
      const brand = this.current?.UID;
      const query = { setup: "guide", brand };
      const steps = [{
        id: "brand", icon: "mdi-palette-outline", done: !!brand,
        title: brand ? this.$gettext("Brand kit saved") : this.$gettext("Create your brand kit"),
        detail: this.$gettext("Set your colors, typography and guidelines."),
        to: { name: "brand_kits", query: brand ? query : { setup: "first" } },
      }, this.logoStep];
      if (this.canConnect) {
        steps.push({
          id: "agents", icon: "mdi-connection", done: this.connected,
          title: this.connected ? this.$gettext("Agent connected") : this.agentsUnavailable ? this.$gettext("Check agent access") : this.$gettext("Connect an AI agent"),
          detail: this.connected ? this.$gettext("Review permissions and recent activity.") :
            this.$gettext("Choose what an MCP client can read or submit for review."),
          to: brand ? { name: "settings_agents", query } : null,
        });
      }
      return steps;
    },
    visibleSteps() {
      return this.compact ? this.steps.filter(step => !step.done).slice(0, 1) : this.steps;
    },
  },
  mounted() {
    this.load();
  },
  beforeUnmount() {
    this.controller?.abort();
  },
  methods: {
    remember(state) {
      try {
        getAppStorage().setItem(setupKey(this.$session), state);
      } catch {
        // Blocked storage must not prevent closing the current view.
      }
    },
    dismiss() {
      this.remember("closed");
      this.$emit("hide");
    },
    choose(brand) {
      if (this.brands.some(item => item.UID === brand)) {
        this.$router.replace({ name: "browse", query: { setup: "guide", brand } });
      }
    },
    async loadLogo(brand, signal) {
      if (brand.LogoAssetID) {
        const { data } = await api.get("assets/" + encodeURIComponent(brand.LogoAssetID), { signal });
        if (data?.UID !== brand.LogoAssetID || !approvedLogo(data, brand.UID)) {
          throw new Error("Logo changed");
        }
        return { logo: data, hasChoice: false };
      }
      const { data } = await api.get("assets", { params: { count: 1, brand_id: brand.UID, kit_logo: true }, signal });
      if (!Array.isArray(data)) {
        throw new Error("Unexpected logo response");
      }
      return { logo: null, hasChoice: data.some(asset => approvedLogo(asset, brand.UID)) };
    },
    async load() {
      this.controller?.abort();
      this.controller = new AbortController();
      const { signal } = this.controller;
      this.ready = this.failed = this.logoUnavailable = this.agentsUnavailable = false;
      this.logo = this.current = null;
      this.connected = this.hasChoice = false;
      const active = this.guide || setupState(this.$session) === "started";
      try {
        // An automatic visit checks only for emptiness. Load the kit selector
        // and per-brand state only on an explicit visit or after setup starts.
        const options = { params: { count: 1 }, signal };
        const [brands, files] = await Promise.all([
          active ? savedBrands(signal) : api.get("brands", options).then(r => r.data),
          api.get("assets", options),
        ]);
        if (signal.aborted) {
          return;
        }
        if (!Array.isArray(brands) || !Array.isArray(files.data)) {
          throw new Error("Unexpected setup response");
        }
        this.hasAssets = files.data.length > 0;
        if (!active && (brands.length || this.hasMedia || this.hasAssets)) {
          this.dismiss();
          return;
        }
        this.brands = brands;
        const selected = this.$route.query.brand;
        this.current = selected === undefined && brands.length === 1 ? brands[0] :
          brands.find(b => b.UID && b.UID === selected) || null;
        if (this.current) {
          const [logo, agent] = await Promise.allSettled([
            this.loadLogo(this.current, signal),
            this.canConnect && connectedAgent(this.current.UID, signal),
          ]);
          if (signal.aborted) {
            return;
          }
          this.logoUnavailable = logo.status === "rejected";
          this.logo = logo.value?.logo || null;
          this.hasChoice = !!logo.value?.hasChoice;
          this.agentsUnavailable = agent.status === "rejected";
          this.connected = agent.value === true;
        }
        if (this.complete && !this.guide) {
          this.dismiss();
          return;
        }
        this.ready = true;
      } catch {
        if (signal.aborted) {
          return;
        }
        if (this.guide) {
          this.failed = this.ready = true;
        } else {
          this.$emit("hide");
        }
      }
    },
  },
};
</script>

<style scoped>
.library-setup {
  --ink: var(--v-theme-on-surface);
  --line: rgba(var(--ink), 0.1);
  margin: clamp(12px, 5vh, 64px) auto 48px;
  width: min(568px, calc(100% - 2 * var(--library-gutter)));
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--ink));
  border: 1px solid var(--line);
  border-radius: 24px;
  padding: clamp(16px, 3vw, 26px);
  box-shadow: 0 10px 34px rgba(0, 0, 0, 0.045);
}
header, .step, button, .glyph { display: flex; align-items: center; }
header { gap: 12px; padding-bottom: 14px; }
h2 { margin: 0; font: 630 clamp(20px, 2.3vw, 25px)/1.15 var(--library-font); letter-spacing: -0.045em; }
button, .glyph { flex: none; justify-content: center; width: 40px; height: 40px; border-radius: 13px; font-size: 21px; }
button { margin-inline-start: auto; color: rgba(var(--ink), .68); }
ol { list-style: none; padding: 0; }
li + li { border-top: 1px solid var(--line); }
.step { padding: 16px 8px; margin: 0 -8px; gap: 14px; border-radius: 14px; color: inherit; text-decoration: none; }
.pending { color: rgba(var(--ink), .7); }
.glyph, li a:hover, button:hover { background: rgba(var(--ink), .055); }
.done .glyph { color: rgb(var(--v-theme-success)); }
strong { font: 590 16px/1.3 var(--library-font); letter-spacing: -.02em; }
small, p { font-size: 14px; line-height: 1.4; color: rgba(var(--ink), .7); }
small { display: block; margin-top: 3px; }
.mdi-chevron-right { margin-inline-start: auto; font-size: 20px; opacity: .55; }
p { margin: 12px 0 0; }

@media (max-width: 520px) {
  .library-setup { margin-top: 8px; }
  header { padding-bottom: 4px; }
  .step { gap: 10px; padding-block: 13px; }
}
a:focus-visible, button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.compact { margin: 0 var(--library-gutter) 20px; padding-block: 12px; }
.compact img { width: 24px; height: 24px; }
.compact h2 { font-size: 16px; }
.compact header { padding-bottom: 0; }
.compact .step { padding-block: 8px; }
.choose, .progress, footer { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.choose { margin-block: 6px 12px; font-size: 14px; font-weight: 550; }
.choose select {
  flex: 1 1 130px;
  min-width: 0;
  width: 100%;
  max-width: 100%;
  min-height: 40px;
  border-radius: 11px;
  padding: 6px 10px;
  appearance: auto;
  background: rgba(var(--ink), .055);
  color: inherit;
}
.progress, footer { font-size: 13px; color: rgba(var(--ink), .72); }
.progress { justify-content: space-between; margin-bottom: 4px; }
.progress bdi { font-weight: 600; overflow-wrap: anywhere; }
footer { border-top: 1px solid var(--line); padding-top: 10px; justify-content: space-between; }
footer a, .retry, .finish { color: inherit; line-height: 1.4; font-size: 14px; font-weight: 550; padding-block: 6px; text-underline-offset: 3px; }
footer a { text-decoration: none; }
footer a:hover, .retry { text-decoration: underline; }
.retry, .finish { display: inline-flex; margin: 0; width: auto; height: auto; }
.finish { background: rgb(var(--ink)); color: rgb(var(--v-theme-surface)); padding: 10px 18px; border-radius: 20px; }
.finish:hover { background: rgba(var(--ink), .86); }
.choose select:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.compact .choose { margin-bottom: 2px; }
.compact .notice { font-size: 13px; }
</style>

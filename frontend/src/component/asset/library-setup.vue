<template>
  <section v-if="ready" class="library-setup" :class="{ compact: hasMedia }" aria-labelledby="setup-title">
    <header>
      <img :src="mark" width="36" height="36" alt="" />
      <h2 id="setup-title">{{ hasMedia ? $gettext("Next step") : $gettext("Welcome to BrandPrism") }}</h2>
      <button type="button" :aria-label="$gettext('Dismiss setup')" :title="$gettext('Dismiss setup')" @click="dismiss">
        <i aria-hidden="true" class="mdi mdi-close"></i>
      </button>
    </header>
    <ol>
      <li v-for="step in visibleSteps" :key="step.id">
        <router-link :to="step.to" :class="{ done: step.done }" @click="remember('started')">
          <span class="glyph" aria-hidden="true"><i :class="['mdi', step.done ? 'mdi-check' : step.icon]"></i></span>
          <span>
            <strong>{{ step.title }}</strong>
            <small>{{ step.detail }}</small>
          </span>
          <i aria-hidden="true" class="mdi mdi-chevron-right"></i>
        </router-link>
      </li>
    </ol>
    <p v-if="canImport && !filesAdded">
      {{ $gettext("Already have a folder on the server?") }}
      <router-link :to="{ name: 'library_import' }" @click="remember('started')">{{ $gettext("Import a folder") }}</router-link>
    </p>
  </section>
</template>

<script>
import api from "common/api";
import { getAppStorage } from "common/storage";
import { canReadBrands } from "common/saved-brands";
import { canManageAgents } from "page/settings/agents.vue";
import { secureOrigin } from "page/settings/backup.vue";
import mark from "../../../../assets/static/icons/logo.svg?url";

// setupKey scopes dismissal to this operator and installation.
function setupKey(session) {
  return "library.setup." + session.user.UID;
}

// setupState tolerates browsers with blocked local storage.
function setupState(session) {
  try {
    return getAppStorage().getItem(setupKey(session));
  } catch {
    return null;
  }
}

// canOfferSetup avoids probing established libraries or restricted accounts.
export function canOfferSetup(config, session, demo, hasMedia) {
  const { count, readonly } = config.values;
  if (demo || readonly || config.isPublic() || config.isDemo() || config.isPortal() ||
    !session?.user?.UID || !session.isAdmin() || !session.isAuthenticated() || session.hasScope() || session.user.BasePath ||
    !canReadBrands(config, demo) || !config.feature("edit") || !config.feature("upload") || config.insufficientStorage() ||
    !config.allow("brands", "create") || !config.allow("brands", "update") || !config.allow("assets", "create")) {
    return false;
  }
  const state = setupState(session);
  return state === "started" || (!state && !hasMedia && count?.all === 0 && count.files === 0 &&
    !count.archived && !count.private && !count.hidden && !count.review && !count.albums);
}

export default {
  name: "LibrarySetup",
  props: { hasMedia: Boolean },
  emits: ["hide"],
  data() {
    return { mark, ready: false, hasKit: false, hasAssets: false, connected: false };
  },
  computed: {
    // canImport mirrors the Library tab and route permissions.
    canImport() {
      return this.$config.feature("library") && this.$config.feature("import") && this.$config.allow("files", "manage");
    },
    // canConnect uses the same registration requirements as Settings.
    canConnect() {
      const values = this.$config.values;
      return canManageAgents(this.$config, this.$session, this.$staticDemo) && secureOrigin(window.location) &&
        !values.disable?.mcp && values.oauthApps !== false;
    },
    filesAdded() {
      return this.hasMedia || this.hasAssets;
    },
    // steps tracks saved records and actual OAuth connections, never clicks.
    steps() {
      const steps = [
        {
          id: "brand", icon: "mdi-palette-outline", done: this.hasKit,
          title: this.hasKit ? this.$gettext("Brand kit saved") : this.$gettext("Create your brand kit"),
          detail: this.$gettext("Set your colors, typography and guidelines."),
          to: this.hasKit ? { name: "brand_kits" } : { name: "brand_kits", query: { setup: "first" } },
        },
        {
          id: "files", icon: "mdi-tray-arrow-up", done: this.filesAdded,
          title: this.filesAdded ? this.$gettext("Files added") : this.$gettext("Add your first file"),
          detail: this.$gettext("Upload a logo in Managed Files and assign it to your brand."),
          to: { name: "browse", query: { panel: "managed" } },
        },
      ];
      if (this.canConnect) {
        steps.push({
          id: "agents", icon: "mdi-connection", done: this.connected,
          title: this.connected ? this.$gettext("Agent connected") : this.$gettext("Connect an AI agent"),
          detail: this.$gettext("Choose what an MCP client can read or submit for review."),
          to: { name: "settings_agents" },
        });
      }
      return steps;
    },
    // visibleSteps keeps the first imported images in view.
    visibleSteps() {
      return this.hasMedia ? this.steps.filter(step => !step.done).slice(0, 1) : this.steps;
    },
  },
  mounted() {
    this.controller = new AbortController();
    this.load();
  },
  beforeUnmount() {
    this.controller.abort();
  },
  methods: {
    // remember records only a local preference, never library or agent data.
    remember(state) {
      try {
        getAppStorage().setItem(setupKey(this.$session), state);
      } catch {
        // The current view still dismisses without persistent storage.
      }
    },
    // dismiss hides this guide on the current device.
    dismiss() {
      this.remember("closed");
      this.$emit("hide");
    },
    // load verifies the empty state or resumes an explicitly started setup.
    async load() {
      const { signal } = this.controller;
      const options = { params: { count: 1 }, signal };
      try {
        const [kits, assets] = await Promise.all([api.get("brands", options), api.get("assets", options)]);
        if (signal.aborted) {
          return;
        }
        if (!Array.isArray(kits.data) || !Array.isArray(assets.data)) {
          this.$emit("hide");
          return;
        }
        this.hasKit = kits.data.length > 0;
        this.hasAssets = assets.data.length > 0;
        if ((this.hasKit || this.filesAdded) && setupState(this.$session) !== "started") {
          this.dismiss();
          return;
        }
        if (this.hasKit && this.canConnect) {
          const { data } = await api.get("agents", { params: { count: 10 }, signal });
          if (signal.aborted) {
            return;
          }
          this.connected = data.some(agent => agent.connected && !agent.disabled);
        }
        if (this.steps.every(step => step.done)) {
          this.dismiss();
          return;
        }
        this.ready = true;
      } catch {
        if (!signal.aborted) {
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
header, li a, button, .glyph { display: flex; align-items: center; }
header { gap: 12px; padding-bottom: 14px; }
h2 { margin: 0; font: 630 clamp(20px, 2.3vw, 25px)/1.15 var(--library-font); letter-spacing: -0.045em; }
button, .glyph { flex: none; justify-content: center; width: 40px; height: 40px; border-radius: 13px; font-size: 21px; }
button { margin-inline-start: auto; color: rgba(var(--ink), .68); }
ol { list-style: none; padding: 0; }
li + li { border-top: 1px solid var(--line); }
li a { padding: 16px 8px; margin: 0 -8px; gap: 14px; border-radius: 14px; color: inherit; text-decoration: none; }
.glyph, li a:hover, button:hover { background: rgba(var(--ink), .055); }
.done .glyph { color: rgb(var(--v-theme-success)); }
strong { font: 590 16px/1.3 var(--library-font); letter-spacing: -.02em; }
small, p { font-size: 14px; line-height: 1.4; color: rgba(var(--ink), .7); }
small { display: block; margin-top: 3px; }
.mdi-chevron-right { margin-inline-start: auto; font-size: 20px; opacity: .55; }
p { margin: 12px 0 0; }
p a { display: inline-block; color: inherit; font-weight: 550; text-underline-offset: 3px; }
@media (max-width: 520px) {
  .library-setup { margin-top: 8px; }
  header { padding-bottom: 4px; }
  li a { gap: 10px; padding-block: 13px; }
  p a { display: block; width: fit-content; padding-top: 4px; }
}
a:focus-visible, button:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
.compact { margin: 0 var(--library-gutter) 20px; padding-block: 12px; }
.compact img { width: 24px; height: 24px; }
.compact h2 { font-size: 16px; }
.compact header { padding-bottom: 0; }
.compact li a { padding-block: 8px; }
</style>

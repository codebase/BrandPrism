<template>
  <div ref="page" class="p-page p-page-admin" tabindex="-1">
    <template v-if="allowed">
      <header>
        <router-link v-if="section" to="/admin" class="back">
          <i class="mdi mdi-chevron-left" aria-hidden="true"></i>{{ $gettext("Administration") }}
        </router-link>
        <h1 ref="heading" tabindex="-1">{{ section ? section.label : $gettext("Administration") }}</h1>
      </header>
      <sign-in v-if="section?.to === '/admin/sign-in'" />
      <admin-members v-else-if="section?.to === '/admin/members'" />
      <admin-activity v-else-if="section?.to === '/admin/activity'" />
      <nav v-else :aria-label="$gettext('Administration')">
        <section v-for="group in groups" :key="group.title">
          <h2>{{ group.title }}</h2>
          <div class="group">
            <router-link v-for="row in group.rows" :key="row.to" :to="row.to" class="entry">
              <span class="symbol"><i :class="['mdi', row.icon]" aria-hidden="true"></i></span>
              <span class="label"><strong>{{ row.label }}</strong><small>{{ row.hint }}</small></span>
              <i class="mdi mdi-chevron-right arrow" aria-hidden="true"></i>
            </router-link>
          </div>
        </section>
      </nav>
    </template>
  </div>
</template>

<script>
import { canManageSignIn } from "component/admin/access";
import SignIn from "component/admin/sign-in.vue";
import AdminMembers from "component/admin/members.vue";
import AdminActivity from "component/admin/activity.vue";
import { canBackup } from "page/settings/backup.vue";

export default {
  name: "PPageAdmin",
  components: { SignIn, AdminMembers, AdminActivity },
  computed: {
    allowed() {
      return canManageSignIn(this.$config, this.$session, this.$staticDemo);
    },
    // access lists only sections that belong to the administrator route.
    access() {
      return [
        { to: "/admin/sign-in", label: this.$gettext("Sign-In Methods"), hint: this.$gettext("Google, Microsoft and GitHub"), icon: "mdi-key-outline" },
        { to: "/admin/members", label: this.$gettext("Members"), hint: this.$gettext("Manage who can access this library"), icon: "mdi-account-multiple-outline" },
        { to: "/admin/activity", label: this.$gettext("Activity Log"), hint: this.$gettext("Review security events"), icon: "mdi-history" },
      ];
    },
    // section resolves direct links and the old users shortcut.
    section() {
      const path = this.$route.path.replace(/\/+$/, "");
      return this.access.find((row) => row.to === (path === "/admin/users" ? "/admin/members" : path));
    },
    // groups links to existing tools only where the destination is available.
    groups() {
      const config = this.$config;
      const tools = [];
      if (config.allow("photos", "search")) {
        tools.push({ to: "/brand/kits", label: this.$gettext("Brand Kits"), hint: this.$gettext("Logos, colors and typography"), icon: "mdi-package-variant-closed" });
      }
      tools.push({ to: "/settings/agents", label: this.$gettext("Agents"), hint: this.$gettext("Connections and permissions"), icon: "mdi-connection" });
      if (canBackup(config, this.$session, this.$staticDemo)) {
        tools.push({ to: "/settings/backup", label: this.$gettext("Backup"), hint: this.$gettext("Export an encrypted backup"), icon: "mdi-archive-arrow-down-outline" });
      }
      tools.push({ to: "/settings", label: this.$gettext("Settings"), hint: this.$gettext("Appearance and library preferences"), icon: "mdi-tune-variant" });
      return [{ title: this.$gettext("Access"), rows: this.access }, { title: this.$gettext("Library"), rows: tools }];
    },
  },
  watch: {
    // Changing sections reuses the page instance. Move focus to the new title.
    "$route.path"() {
      this.$nextTick(() => this.$refs.heading?.focus());
    },
  },
  created() {
    if (!this.allowed) {
      this.$router.replace({ name: this.$session.getDefaultRoute() });
    }
  },
  mounted() {
    this.$view.enter(this);
  },
  unmounted() {
    this.$view.leave(this);
  },
};
</script>

<style scoped>
.p-page-admin {
  --ink: rgb(var(--v-theme-on-background));
  --paper: rgb(var(--v-theme-background));
  --faint: color-mix(in srgb, var(--ink) 67%, var(--paper));
  --muted: var(--faint);
  --rule: color-mix(in srgb, var(--ink) 12%, transparent);
  --fill: color-mix(in srgb, var(--ink) 5%, transparent);
  --accent: color-mix(in srgb, #0074ec 78%, var(--ink));
  --danger: color-mix(in srgb, #de2d22 78%, var(--ink));
  --success: color-mix(in srgb, #008249 76%, var(--ink));
  color: var(--ink);
  font: 400 15px/1.5 -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
  letter-spacing: -.015em;
  max-width: 792px;
  margin: 0 auto;
  padding: clamp(24px, 5vw, 58px) clamp(16px, 4vw, 42px) 96px;
  overflow-wrap: anywhere;
}
header { margin-bottom: 20px; }
h1 { margin: 0; font-size: clamp(30px, 4vw, 38px); font-weight: 650; letter-spacing: -.045em; line-height: 1.15; outline: none; }
nav h2 { margin: 27px 0 9px 3px; font-size: 15px; font-weight: 590; color: var(--faint); letter-spacing: -.015em; }
.back { display: inline-flex; align-items: center; min-height: 42px; margin: -8px 0 7px -5px; color: var(--accent); font-weight: 500; }
.back i { font-size: 19px; }
.group { border: 1px solid var(--rule); border-radius: 18px; overflow: hidden; }
.entry { display: flex; align-items: center; gap: 14px; padding: 13px 17px; color: var(--ink); text-decoration: none; }
.entry + .entry { border-top: 1px solid var(--rule); }
.entry:hover { background: var(--fill); }
.entry:focus-visible { outline: 2px solid var(--accent); outline-offset: -3px; border-radius: 9px; }
.label { flex: 1; min-width: 0; }
.label strong { display: block; font-size: 16px; font-weight: 590; }
.label small { display: block; font-size: 13px; color: var(--faint); }
.symbol { display: grid; place-items: center; width: 36px; height: 36px; border-radius: 11px; background: var(--fill); font-size: 21px; }
.arrow { font-size: 20px; color: var(--faint); }
:dir(rtl) :is(.arrow, .back i) { transform: scaleX(-1); }
@media (max-width: 480px) {
  .entry { gap: 12px; padding: 12px; }
}
</style>

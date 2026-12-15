<template>
  <section class="security-log">
    <header>
      <p>{{ $gettext("Up to 100 recent sign-ins and access changes since the last server restart.") }}</p>
      <button :disabled="busy" type="button" @click="refresh">
        <i class="mdi mdi-refresh" aria-hidden="true"></i> {{ $gettext("Refresh") }}
      </button>
    </header>
    <p v-if="failed" role="alert">{{ $gettext("Could not load activity. Try again.") }}</p>
    <p v-else-if="!busy && !rows.length" role="status">{{ $gettext("No recent activity.") }}</p>
    <ul :aria-busy="busy">
      <li v-for="(item, i) in rows" :key="i">
        <i class="mdi" :class="item.action === 'denied' ? 'mdi-shield-alert-outline denied' : 'mdi-shield-check-outline'" aria-hidden="true"></i>
        <div>
          <b>{{ labels[item.action] }}</b>
          <p v-if="item.account || item.method"><bdi>{{ [item.account, item.method].filter(Boolean).join(' · ') }}</bdi></p>
        </div>
        <time :datetime="item.when">{{ new Date(item.when).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) }}</time>
      </li>
    </ul>
  </section>
</template>
<script>
import api from "common/api";

export default {
  name: "AdminActivity",
  data() {
    return {
      rows: [], busy: false, failed: false,
      labels: {
        "signed-in": this.$gettext("Signed in"),
        denied: this.$gettext("Sign-in declined"),
        linked: this.$gettext("Sign-in method connected"),
        unlinked: this.$gettext("Sign-in method removed"),
        invited: this.$gettext("Member invited"),
        revoked: this.$gettext("Access revoked"),
        "provider-added": this.$gettext("Provider credentials saved"),
        "provider-tested": this.$gettext("Provider connection tested"),
        "provider-enabled": this.$gettext("Provider enabled"),
        "provider-disabled": this.$gettext("Provider disabled"),
        "provider-removed": this.$gettext("Provider removed"),
      },
      methods: {
        google: "Google", microsoft: "Microsoft", github: "GitHub", oidc: "OpenID Connect", ldap: "LDAP",
        local: this.$gettext("Password"), passkey: this.$gettext("Passkey"),
      },
    };
  },
  mounted() {
    this.refresh();
  },
  methods: {
    // refresh replaces the list instead of mixing observations from different polling windows.
    async refresh() {
      if (this.busy) {
        return;
      }
      this.busy = true;
      this.failed = false;
      try {
        const { data } = await api.get("admin/activity");
        if (!Array.isArray(data)) {
          throw new Error("Invalid event list");
        }
        this.rows = data.filter((row) => Object.hasOwn(this.labels, row?.action) && Number.isFinite(Date.parse(row.when)))
          .map(({ action, when, method, account }) => ({
            action, when,
            method: Object.hasOwn(this.methods, method) ? this.methods[method] : "",
            account: action !== "denied" && typeof account === "string" ? account : "",
          }));
      } catch {
        this.failed = true;
        this.rows = [];
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>
<style scoped>
.security-log header, .security-log li { display: flex; align-items: center; gap: 14px; }
.security-log header { margin-bottom: 18px; }
.security-log button { display: inline-flex; align-items: center; gap: 5px; padding: 8px 13px; margin-inline-start: auto; background: var(--fill); border-radius: 10px; font-weight: 550; }
.security-log button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.security-log ul { padding: 0; }
.security-log li { padding: 15px 2px; margin: 0; border-bottom: 1px solid var(--rule); overflow-wrap: anywhere; }
.security-log li > i { color: var(--accent); font-size: 20px; }
.security-log li i.denied, .security-log [role=alert] { color: var(--danger); }
.security-log b { font-size: 15px; font-weight: 550; }
.security-log p, .security-log time { margin: 0; color: var(--faint); font-size: 14px; line-height: 1.5; }
.security-log time { max-width: 37%; text-align: end; margin-inline-start: auto; font-variant-numeric: tabular-nums; }
@media (max-width: 480px) {
  .security-log li { display: grid; grid-template-columns: 22px 1fr; gap: 4px 10px; }
  .security-log time { grid-column: 2; margin: 0; max-width: 100%; text-align: start; font-size: 13px; }
  .security-log button { min-height: 44px; }
}
</style>

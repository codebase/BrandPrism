<template>
  <section class="p-tab p-settings-agents" aria-labelledby="agents-title">
    <router-link v-if="setupQuery" :to="backToSetup" class="back-to-setup">
      <i class="mdi mdi-chevron-left" aria-hidden="true"></i>{{ $gettext("Back to setup") }}
    </router-link>
    <header class="bar">
      <h1 id="agents-title">{{ $gettext("Agents") }}</h1>
      <div v-if="eligible && secure && !form" class="controls">
        <button type="button" class="refresh" :aria-label="$gettext('Refresh')" :disabled="busy" @click="load">
          <i class="mdi mdi-refresh" aria-hidden="true"></i>
        </button>
        <button v-if="canRegister && agents.length" type="button" class="agent-primary new-agent" :disabled="busy" @click="edit()">
          <i class="mdi mdi-plus" aria-hidden="true"></i> {{ $gettext("Add Agent") }}
        </button>
      </div>
    </header>
    <p v-if="!eligible">{{ $gettext("Only an unrestricted owner can manage agents.") }}</p>
    <p v-else-if="!secure">{{ $gettext("Open BrandPrism over HTTPS or on localhost to manage agents.") }}</p>
    <template v-else>
      <p>{{ $gettext("Connect an MCP client to one brand. You choose what it can read, download or submit for review.") }}</p>
      <p v-if="error" class="agent-warning" role="alert">{{ error }}</p>
      <p v-if="notice" role="status" class="notice">{{ notice }}</p>
      <p v-if="!loaded && busy" role="status">{{ $gettext("Loading agents…") }}</p>
      <template v-if="loaded">
        <div v-if="!enabled" class="panel">
          <h2>{{ $gettext("Registration Unavailable") }}</h2>
          <p>{{ $gettext("New agents require an editable library with MCP and OAuth apps enabled.") }}</p>
        </div>
        <div v-else-if="!brands.length" class="panel">
          <h2>{{ $gettext("Start With a Brand Kit") }}</h2>
          <p>{{ $gettext("Save a brand and choose its official logo and colors before connecting an agent.") }}</p>
          <router-link to="/brand/kits" class="agent-primary new-kit">{{ $gettext("Open Brand Kits") }}</router-link>
        </div>
        <form v-if="form && canRegister" class="panel" autocomplete="off" @submit.prevent="save">
          <h2>{{ editing ? $gettext("Edit Permissions") : $gettext("Add Agent") }}</h2>
          <p v-if="editing" class="agent-warning">
            {{ $gettext("Saving changes revokes the current connection. Use the new client ID to authorize this agent again.") }}
          </p>
          <fieldset :disabled="busy">
            <div class="fields">
              <label>{{ $gettext("Agent Name") }}
                <input ref="name" v-model.trim="form.name" name="name" maxlength="80" placeholder="Codex" required :disabled="!!editing" />
              </label>
              <label>{{ $gettext("Brand Kit") }}
                <select v-model="form.brandUID" name="brandUID" required :disabled="!!editing">
                  <option value="" disabled>{{ $gettext("Select a Brand") }}</option>
                  <option v-for="brand in brands" :key="brand.UID" :value="brand.UID">{{ brand.Name }} · {{ brand.Slug }}</option>
                </select>
                <span v-if="setupQuery && !editing && !form.brandUID" class="agent-caption kit-prompt">
                  {{ $gettext("Choose a saved brand kit to continue setup.") }}
                </span>
              </label>
            </div>
            <label>{{ $gettext("OAuth Callback URL") }}
              <input v-model.trim="form.callback" name="callback" inputmode="url" required :disabled="!!editing"
                placeholder="http://127.0.0.1:…/callback" spellcheck="false" aria-describedby="callback-help" />
            </label>
            <button v-if="!editing" type="button" class="local-callback" @click="form.callback = localCallback">
              {{ $gettext("Use local callback for OpenCode or BrandPrism CLI") }}
            </button>
            <p id="callback-help" class="agent-caption">{{ $gettext("Paste the redirect URI from your MCP client. Use the exact address without query parameters, fragments or credentials.") }}</p>
            <h3>{{ $gettext("Permissions") }}</h3>
            <p>{{ $gettext("Brand kit access includes the name, colors, typography and guidelines.") }}</p>
            <label v-for="permission in permissions" :key="permission.key" class="permission">
              <input type="checkbox" :name="permission.key" :checked="form[permission.key]" :disabled="permission.locked"
                @change="toggle(permission.key, $event.target.checked)" />
              <span>{{ permission.label }}</span>
            </label>
            <p class="agent-caption">{{ $gettext("An agent cannot approve, publish or delete files.") }}</p>
            <footer class="controls">
              <button v-if="agents.length" type="button" @click="cancel">{{ $gettext("Cancel") }}</button>
              <button type="submit" class="agent-primary save" :disabled="!valid">{{ editing ? $gettext("Save and Reconnect") : $gettext("Register Agent") }}</button>
            </footer>
          </fieldset>
        </form>
        <template v-if="!form">
          <article v-for="item in agents" :key="item.clientUID" class="agent" :class="{ disabled: item.disabled }">
            <button type="button" class="summary" :aria-expanded="current === item.clientUID" :disabled="busy" @click="open(item)">
              <span class="agent-icon"><i class="mdi mdi-connection" aria-hidden="true"></i></span>
              <span class="identity">
                <strong>{{ item.name || item.clientUID }}</strong>
                <span>{{ brandName(item) }}</span>
              </span>
              <span class="state" :class="{ connected: item.connected }">{{ status(item) }}</span>
              <i class="mdi" :class="current === item.clientUID ? 'mdi-chevron-up' : 'mdi-chevron-down'" aria-hidden="true"></i>
            </button>
            <div v-if="current === item.clientUID" class="details">
              <template v-if="!item.disabled">
                <h3>{{ item.connected ? $gettext("Connection Details") : $gettext("Connect Your Client") }}</h3>
                <div v-if="profile" class="profile">
                  <p v-if="profile.mcp">{{ $gettext("Merge this server into your OpenCode v2 config or open the JSON file with the BrandPrism connection checker.") }}</p>
                  <p v-else>{{ $gettext("Use this connection profile to configure a client that supports OAuth with PKCE. Match its callback exactly.") }}</p>
                  <div class="controls">
                    <button type="button" class="copy-profile agent-primary" @click="copy(profileText)">
                      <i class="mdi mdi-content-copy" aria-hidden="true"></i>
                      {{ profile.mcp ? $gettext("Copy OpenCode config") : $gettext("Copy connection JSON") }}
                    </button>
                    <a class="profile-download" download="brandprism.json" :href="'data:application/json;charset=utf-8,' + encodeURIComponent(profileText)">{{ $gettext("Download JSON") }}</a>
                  </div>
                  <p class="agent-caption">{{ $gettext("The file includes the server address and public client ID. You still approve access in your browser.") }}</p>
                </div>
                <p>{{ $gettext("For manual setup, choose Streamable HTTP and OAuth with PKCE. Leave the client secret empty.") }}</p>
                <dl>
                  <div v-for="field in connection(item)" :key="field.label" class="setting">
                    <dt>{{ field.label }}</dt>
                    <dd>{{ field.value }}</dd>
                    <button type="button" :title="field.copy" :aria-label="field.copy" @click="copy(field.value)">
                      <i class="mdi mdi-content-copy" aria-hidden="true"></i>
                    </button>
                  </div>
                </dl>
                <p v-if="local" class="agent-caption">{{ $gettext("This loopback address is reachable only from a client on this computer.") }}</p>
                <div v-if="!item.connected && enabled" class="authorization">
                  <p>{{ $gettext("Start the connection in your client. When BrandPrism opens, review the brand and permissions. Choose Allow only if you started the request and agree to that access.") }}</p>
                  <button type="button" class="check-connection" :disabled="busy" @click="checkConnection(item)">
                    {{ $gettext("Check connection") }}
                  </button>
                </div>
                <div class="bar">
                  <h3>{{ $gettext("Permissions") }}</h3>
                  <button v-if="canRegister" type="button" class="edit" :disabled="busy" @click="edit(item)">{{ $gettext("Edit Access") }}</button>
                </div>
                <p>{{ grants(item) }}</p>
                <p class="agent-caption">{{ $gettext("Files submitted by an agent always need human review.") }}</p>
              </template>
              <div class="bar">
                <h3>{{ $gettext("Recent Activity") }}</h3>
                <button type="button" class="refresh refresh-activity" :aria-label="$gettext('Refresh Activity')" :disabled="busy" @click="activity(item)">
                  <i class="mdi mdi-refresh" aria-hidden="true"></i>
                </button>
              </div>
              <div v-if="item.submit" class="activity-switch" role="group" :aria-label="$gettext('Filter activity')">
                <button type="button" :aria-pressed="!submissionsOnly" :disabled="busy" @click="submissionsOnly && activity(item, false, false)">{{ $gettext("All activity") }}</button>
                <button type="button" class="only-submissions" :aria-pressed="submissionsOnly" :disabled="busy" @click="!submissionsOnly && activity(item, false, true)">{{ $gettext("Submissions") }}</button>
              </div>
              <p v-if="!events.length && !busy && !error" role="status">{{ submissionsOnly ? $gettext("No submissions yet.") : $gettext("No activity yet.") }}</p>
              <ol class="activity" :aria-busy="busy">
                <li v-for="row in activityRows" :key="row.key" :class="{ submission: row.submission }">
                  <div class="activity-body">
                    <div v-if="row.submission" class="activity-heading">
                      <strong class="submission-title"><bdi>{{ row.submission.title }}</bdi></strong>
                      <small class="submission-version">v{{ row.submission.version }}</small>
                      <span class="submission-status" :class="{ pending: row.submission.review }">{{ row.submission.status || $gettext("Superseded") }}</span>
                    </div>
                    <div v-else class="activity-heading">
                      <span>{{ row.action }}</span>
                      <small>{{ row.outcome }}</small>
                    </div>
                    <div class="activity-meta">
                      <span v-if="row.submission">{{ row.action }}</span>
                      <time v-if="row.createdAt" :datetime="row.createdAt">{{ date(row.createdAt) }}</time>
                      <details v-if="row.assetUID || row.versionUID" class="activity-ids">
                        <summary>{{ $gettext("File IDs") }}</summary>
                        <dl>
                          <template v-if="row.assetUID"><dt>{{ $gettext("Asset ID") }}</dt><dd><bdi>{{ row.assetUID }}</bdi></dd></template>
                          <template v-if="row.versionUID"><dt>{{ $gettext("Version ID") }}</dt><dd><bdi>{{ row.versionUID }}</bdi></dd></template>
                        </dl>
                      </details>
                    </div>
                  </div>
                  <router-link v-if="row.submission?.to" class="submission-open" :to="row.submission.to" :aria-label="row.submission.label">
                    {{ row.submission.review ? $gettext("Review") : $gettext("Open file") }}
                    <i class="mdi mdi-chevron-right" aria-hidden="true"></i>
                  </router-link>
                </li>
              </ol>
              <button v-if="more" type="button" class="older" :disabled="busy" @click="activity(item, true)">
                {{ submissionsOnly ? $gettext("Show Older Submissions") : $gettext("Show Older Activity") }}
              </button>
              <footer v-if="!item.disabled">
                <div v-if="confirm" class="revoke">
                  <p>{{ $gettext("This permanently disables the client ID and revokes access for everyone using it.") }}</p>
                  <div class="controls">
                    <button type="button" :disabled="busy" @click="confirm = false">{{ $gettext("Cancel") }}</button>
                    <button type="button" class="danger confirm" :disabled="busy" @click="revoke(item)">{{ $gettext("Revoke Access") }}</button>
                  </div>
                </div>
                <button v-else type="button" class="danger disable" :disabled="busy" @click="confirm = true">{{ $gettext("Disable Agent") }}</button>
              </footer>
            </div>
          </article>
        </template>
      </template>
    </template>
  </section>
</template>

<script>
import api from "common/api";
import { agentProfile, localCallback } from "common/agent-profile.mjs";
import util from "common/util";
import { secureOrigin } from "page/settings/backup.vue";

export function canManageAgents(config, session, staticDemo) {
  return Boolean(
    !staticDemo && !config.isPublic() && !config.isDemo() && !config.isPortal() &&
    session.isSuperAdmin() && !session.hasScope() && session.isAuthenticated() && !session.user?.BasePath &&
    ["local", "default", "ldap", "oidc", "social"].includes(session.getProvider()) &&
    config.values.disable?.settings === false && config.feature("settings") && config.allow("config", "manage")
  );
}

const pageSize = 100;
const eventsPerPage = 8;

// Only an exact, confirmed revision may lead from the audit log into Managed Files.
function submissionInfo(record, states, canOpen) {
  const { submission, action, outcome, assetUID, versionUID } = record;
  if (outcome !== "allowed" || !["upload_asset", "create_asset_version"].includes(action) ||
    typeof assetUID !== "string" || !/^a[a-zA-Z0-9]{15}$/.test(assetUID) ||
    typeof versionUID !== "string" || !/^v[a-zA-Z0-9]{15}$/.test(versionUID) ||
    typeof submission?.title !== "string" || !Number.isSafeInteger(submission.version) || submission.version < 1 ||
    typeof submission.current !== "boolean") {
    return null;
  }
  const title = util.stripBidiControls(submission.title).trim();
  const { current, version, approvalState } = submission;
  if (!title || (current && (typeof approvalState !== "string" || !Object.hasOwn(states, approvalState)))) {
    return null;
  }
  return {
    title, version, status: current ? states[approvalState] : "",
    review: current && approvalState === "in_review",
    to: current && canOpen ? { name: "browse", query: { panel: "managed", submission: assetUID, revision: versionUID } } : null,
  };
}

async function list(path, signal, filters = {}) {
  const rows = [];
  for (;;) {
    const { data } = await api.get(path, { params: { ...filters, count: pageSize, offset: rows.length }, signal });
    if (!Array.isArray(data)) {
      throw new Error("Invalid response");
    }
    rows.push(...data);
    if (data.length < pageSize) {
      return rows;
    }
  }
}

export default {
  name: "PSettingsAgents",
  data() {
    return {
      localCallback, agents: [], brands: [], events: [], more: false, loaded: false, form: null, editing: "", setupChoice: "",
      submissionsOnly: false,
      current: "", confirm: false, error: "", notice: "", request: null, secure: secureOrigin(window.location),
    };
  },
  computed: {
    eligible() {
      return canManageAgents(this.$config, this.$session, this.$staticDemo);
    },
    activityRows() {
      const states = {
        draft: this.$gettext("Draft"), in_review: this.$gettext("In Review"), approved: this.$gettext("Approved"),
        rejected: this.$gettext("Rejected"), published: this.$gettext("Published"),
      };
      const canOpen = this.$config.allow("assets", "search") && this.$config.allow("assets", "view");
      return this.events.map((record, index) => {
        if (!record || typeof record !== "object" || (record.clientUID && record.clientUID !== this.current)) {
          record = {};
        }
        const submission = submissionInfo(record, states, canOpen);
        if (submission?.to) {
          const fields = { title: submission.title, n: submission.version };
          submission.label = submission.review ? this.$gettext("Review %{title}, version %{n}", fields) : this.$gettext("Open file %{title}, version %{n}", fields);
        }
        const assetUID = typeof record.assetUID === "string" ? record.assetUID : "";
        const versionUID = typeof record.versionUID === "string" ? record.versionUID : "";
        const createdAt = typeof record.createdAt === "string" && Number.isFinite(Date.parse(record.createdAt)) ? record.createdAt : "";
        return {
          key: [index, createdAt, assetUID, versionUID].join("/"), submission, assetUID, versionUID, createdAt,
          action: this.action(record.action), outcome: this.outcome(record.outcome),
        };
      });
    },
    setupQuery() {
      const route = this.$route;
      return route?.name === "settings_agents" && route.query?.setup === "guide" ? route.query : null;
    },
    profile() {
      return agentProfile(this.agents.find(item => item.clientUID === this.current));
    },
    profileText() {
      return JSON.stringify(this.profile, null, 2);
    },
    initialBrandUID() {
      if (!this.setupQuery) {
        return this.brands.length === 1 ? this.brands[0].UID : "";
      }
      // A stale guide link must never silently grant access to a different kit.
      const uid = this.setupChoice || this.setupQuery.brand;
      return typeof uid === "string" && this.brands.some((b) => b.UID === uid) ? uid : "";
    },
    backToSetup() {
      const query = { setup: "guide" };
      const uid = this.form && !this.editing ? this.form.brandUID : this.initialBrandUID;
      if (uid && this.brands.some((b) => b.UID === uid)) {
        query.brand = uid;
      }
      return { name: "browse", query };
    },
    local() {
      return secureOrigin({ hostname: window.location.hostname, protocol: "http:" });
    },
    busy() {
      return !!this.request;
    },
    enabled() {
      const config = this.$config.values;
      return this.eligible && this.secure && !config.readonly && !config.disable?.mcp && config.oauthApps !== false;
    },
    canRegister() {
      return this.enabled && this.brands.length > 0;
    },
    valid() {
      const f = this.form;
      return this.canRegister && !!f?.name && !!f.callback && this.brands.some((b) => b.UID === f.brandUID);
    },
    permissions() {
      return [
        { key: "assets", label: this.$gettext("Read approved asset details and version history") },
        { key: "briefs", label: this.$gettext("Read campaign briefs and due dates shared with agents"), locked: !this.form?.assets },
        { key: "download", label: this.$gettext("Download approved files"), locked: !this.form?.assets },
        { key: "submit", label: this.$gettext("Submit assets and read decisions and shared notes on its own submissions"), locked: !this.form?.assets },
        { key: "version", label: this.$gettext("Add versions to this agent’s own unapproved submissions"), locked: !this.form?.submit },
      ];
    },
  },
  watch: {
    setupQuery(next, previous) {
      if (next && previous && next.brand === previous.brand) {
        return;
      }
      this.setupChoice = "";
      if (this.form && !this.editing) {
        // Never carry the previous kit’s draft permissions into a new setup.
        this.edit();
      }
    },
  },
  mounted() {
    this.load();
  },
  beforeUnmount() {
    this.request?.abort();
  },
  methods: {
    async run(fn) {
      if (!this.eligible || !this.secure || this.request) {
        return;
      }
      const request = new AbortController();
      this.request = request;
      this.error = "";
      this.notice = "";
      try {
        await fn(request.signal);
      } catch (e) {
        if (!request.signal.aborted) {
          this.error = e.response?.status === 400
            ? this.$gettext("Check your agent name, callback URL and permissions.")
            : this.$gettext("Could not update agent settings. Refresh and try again.");
        }
      } finally {
        this.request = null;
      }
    },
    load() {
      return this.run(async (signal) => {
        const [agents, brands] = await Promise.all([list("agents", signal), list("brands", signal)]);
        this.agents = agents;
        this.brands = brands;
        this.loaded = true;
        this.cancel();
        if (!agents.length && this.canRegister) {
          this.edit();
        }
      });
    },
    cancel() {
      this.form = null;
      this.editing = "";
      this.current = "";
      this.confirm = false;
      this.notice = "";
      this.error = "";
    },
    edit(item) {
      this.cancel();
      this.editing = item?.clientUID || "";
      this.form = {
        name: item?.name || "", callback: item?.callback || "",
        brandUID: item ? item.brandUID : this.initialBrandUID,
        assets: !!item?.assets, briefs: !!item?.assets && item.briefs === true,
        download: !!item?.download, submit: !!item?.submit, version: !!item?.version,
      };
      this.$nextTick(() => this.$refs.name?.focus());
    },
    toggle(key, value) {
      this.form[key] = value;
      if (!this.form.assets) {
        this.form.briefs = false;
        this.form.download = false;
        this.form.submit = false;
      }
      if (!this.form.submit) {
        this.form.version = false;
      }
    },
    save() {
      if (!this.valid) {
        return;
      }
      return this.run(async (signal) => {
        const { name, callback, brandUID, ...access } = this.form;
        const path = "agents/" + encodeURIComponent(this.editing);
        const { data } = this.editing
          ? await api.patch(path, access, { signal })
          : await api.post("agents", { name, callback, brandUID, ...access }, { signal });
        if (!data?.clientUID || data.brandUID !== brandUID) {
          throw new Error("Unexpected agent registration");
        }
        if (this.editing) {
          this.disable(this.editing);
        } else if (this.setupQuery) {
          this.setupChoice = brandUID;
        }
        this.agents.unshift(data);
        this.cancel();
        this.current = data.clientUID;
        this.submissionsOnly = false;
        this.notice = this.$gettext("Agent registered. Complete authorization in your client.");
        this.events = [{ action: "register", outcome: "allowed", createdAt: data.createdAt }];
        this.more = false;
      });
    },
    // Consent happens in the browser. Only the server can confirm an active grant.
    checkConnection(item) {
      return this.run(async (signal) => {
        const agents = await list("agents", signal, { brand_uid: item.brandUID });
        const latest = agents.find((row) => row.clientUID === item.clientUID && row.brandUID === item.brandUID);
        if (!latest || typeof latest.connected !== "boolean") {
          throw new Error("Unknown agent");
        }
        item.disabled = !!latest.disabled;
        item.connected = !item.disabled && latest.connected;
        if (!item.disabled) {
          this.notice = item.connected ? this.$gettext("Connection confirmed.") : this.$gettext("Still waiting for approval in BrandPrism.");
        }
      });
    },
    disable(uid) {
      const item = this.agents.find((row) => row.clientUID === uid);
      if (item) {
        item.disabled = true;
        item.connected = false;
      }
    },
    revoke(item) {
      if (!this.confirm || this.current !== item.clientUID || item.disabled) {
        return;
      }
      return this.run(async (signal) => {
        await api.delete("agents/" + encodeURIComponent(item.clientUID), { signal });
        this.disable(item.clientUID);
        this.cancel();
        this.notice = this.$gettext("Access revoked.");
      });
    },
    open(item) {
      this.confirm = false;
      this.current = this.current === item.clientUID ? "" : item.clientUID;
      this.events = [];
      this.submissionsOnly = false;
      this.more = false;
      if (this.current) {
        this.activity(item);
      }
    },
    activity(item, append = false, submissionsOnly = this.submissionsOnly) {
      return this.run(async (signal) => {
        const params = { count: eventsPerPage + 1, offset: append ? this.events.length : 0 };
        if (submissionsOnly) {
          params.filter = "submissions";
        }
        const { data } = await api.get("agents/" + encodeURIComponent(item.clientUID) + "/activity", { params, signal });
        if (signal.aborted || item.clientUID !== this.current) {
          return;
        }
        this.submissionsOnly = submissionsOnly;
        this.more = data.length > eventsPerPage;
        this.events = [...(append ? this.events : []), ...data.slice(0, eventsPerPage)];
      });
    },
    brandName(item) {
      return this.brands.find((brand) => brand.UID === item.brandUID)?.Name || item.brandUID;
    },
    status(item) {
      if (item.disabled) {
        return this.$gettext("Disabled");
      }
      return item.connected ? this.$gettext("Connected") : this.$gettext("Awaiting Consent");
    },
    grants(item) {
      return [this.$gettext("Read brand kit"), ...this.permissions.filter((p) => item[p.key]).map((p) => p.label)].join(" · ");
    },
    connection(item) {
      return [
        { label: this.$gettext("Server URL"), value: item.endpoint, copy: this.$gettext("Copy Server URL") },
        { label: this.$gettext("Client ID"), value: item.clientUID, copy: this.$gettext("Copy Client ID") },
        { label: this.$gettext("Scopes"), value: item.scopes, copy: this.$gettext("Copy Scopes") },
        { label: this.$gettext("Callback URL"), value: item.callback, copy: this.$gettext("Copy Callback URL") },
      ];
    },
    async copy(value) {
      try {
        await navigator.clipboard.writeText(value);
        this.notice = this.$gettext("Copied to clipboard.");
      } catch {
        this.notice = this.$gettext("Select the value and copy it manually.");
      }
    },
    action(key) {
      const labels = {
        register: this.$gettext("Agent registered"), disable: this.$gettext("Agent disabled"),
        list_brands: this.$gettext("Listed brands"), get_brand_kit: this.$gettext("Read brand kit"),
        list_campaigns: this.$gettext("Listed campaigns"), get_campaign_brief: this.$gettext("Read campaign brief"),
        search_assets: this.$gettext("Searched assets"), get_asset: this.$gettext("Read asset"),
        list_asset_versions: this.$gettext("Read versions"), download_asset: this.$gettext("Downloaded asset"),
        upload_asset: this.$gettext("Submitted asset"), create_asset_version: this.$gettext("Submitted version"),
        get_submission_status: this.$gettext("Checked review status"),
        preview_asset: this.$gettext("Previewed asset"), watch_events: this.$gettext("Checked for changes"),
      };
      return typeof key === "string" && Object.hasOwn(labels, key) ? labels[key] : this.$gettext("Other activity");
    },
    outcome(value) {
      if (value === "allowed") {
        return this.$gettext("Allowed");
      }
      if (value === "denied") {
        return this.$gettext("Denied");
      }
      return this.$gettext("Failed");
    },
    date(value) {
      return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    },
  },
};
</script>

<style scoped>
.p-settings-agents {
  --ink: rgb(var(--v-theme-on-background));
  --faint: color-mix(in srgb, var(--ink) 64%, transparent);
  --rule: color-mix(in srgb, var(--ink) 11%, transparent);
  --fill: color-mix(in srgb, var(--ink) 6%, transparent);
  --paper: rgb(var(--v-theme-background));
  max-width: 784px;
  margin: 0 auto;
  padding: clamp(24px, 5vw, 58px) clamp(16px, 4vw, 42px) 96px;
  color: var(--ink);
  font: 400 15px/1.47 -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
  letter-spacing: -0.015em;
  overflow-wrap: anywhere;
}
h1, h2, h3, p, dl, dd, ol { margin: 0; }
h1, h2, h3, strong { color: var(--ink); font-weight: 630; letter-spacing: -0.035em; line-height: 1.2; }
h1 { font-size: clamp(30px, 4vw, 38px); }
h2 { font-size: 22px; }
h3 { font-size: 17px; }
p { margin-top: 7px; color: var(--faint); }
.agent-caption, time, small, .state { font-size: 13px; color: var(--faint); }
.back-to-setup { display: inline-flex; align-items: center; min-height: 36px; margin-bottom: 8px; color: var(--faint); font-size: 14px; text-decoration: none; }
.back-to-setup:hover, .back-to-setup:focus-visible { color: var(--ink); }
.back-to-setup i { font-size: 18px; }
.local-callback { margin-top: 8px; }
.profile { padding: 14px; margin: 12px 0 16px; background: var(--fill); border-radius: 14px; }
.profile p:first-child { margin-top: 0; color: var(--ink); }
.profile .controls { margin: 12px 0; justify-content: flex-start; flex-wrap: wrap; gap: 8px 16px; }
.profile-download { font-size: 14px; color: var(--ink); text-underline-offset: 3px; }
.authorization { margin-top: 16px; }
.check-connection { margin-top: 10px; }
.notice { color: rgb(var(--v-theme-primary)); }
.agent-warning { padding: 12px 14px; border-radius: 12px; background: rgb(228 144 8 / 0.12); color: var(--ink); }
.bar, .controls, .summary, .permission { display: flex; gap: 10px; align-items: center; }
.bar { justify-content: space-between; flex-wrap: wrap; }
.controls { justify-content: flex-end; }
.panel, .agent { margin-top: 20px; border: 1px solid var(--rule); border-radius: 19px; }
.panel { padding: clamp(18px, 3vw, 26px); }
.agent + .agent { margin-top: 10px; }
fieldset { margin-top: 18px; border: 0; min-width: 0; }
.fields { display: grid; align-items: start; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 14px; margin-bottom: 16px; }
label { display: grid; min-width: 0; font-size: 14px; font-weight: 560; gap: 6px; }
button, input, select, .agent-primary { color: inherit; font: inherit; }
input:not([type=checkbox]), select { width: 100%; border-radius: 10px; font-size: 15px; font-weight: 400; background: var(--fill); padding: 11px 13px; color: inherit; min-width: 0; }
select { appearance: auto; }
option { background: var(--paper); color: var(--ink); }
input[type=checkbox] { width: 18px; height: 18px; accent-color: var(--ink); }
button, a.agent-primary { display: inline-flex; align-items: center; justify-content: center; gap: 4px; min-height: 38px; background: var(--fill); font-size: 14px; font-weight: 550; border-radius: 11px; padding: 6px 14px; text-decoration: none; }
button:not(:disabled), select:not(:disabled), .permission:has(input:enabled) { cursor: pointer; }
button:disabled, .permission:has(input:disabled) { opacity: 0.53; }
.agent-primary { color: var(--paper) !important; background: var(--ink) !important; }
.new-kit, form h3, footer, .details .bar { margin-top: 22px; }
.permission { min-height: 32px; font-weight: 450; }
.permission:first-of-type, p + .permission { margin-top: 10px; }
.permission span { flex: 1; }
.refresh, .setting button { font-size: 19px; width: 38px; padding: 0; }
.summary { width: 100%; justify-content: flex-start; background: transparent; text-align: start; padding: 18px; gap: 12px; border-radius: 18px; }
.agent-icon { flex-shrink: 0; display: grid; place-items: center; border-radius: 13px; width: 42px; height: 42px; font-size: 23px; background: var(--fill); }
.identity { display: grid; flex: 1; min-width: 0; font-weight: 400; color: var(--faint); }
.identity strong { font-size: 17px; }
.state { font-weight: 500; }
.state.connected { color: color-mix(in srgb, #199455 82%, var(--ink)); }
.disabled .identity { opacity: 0.65; }
.details { border-top: 1px solid var(--rule); padding: 20px; }
dl { margin: 16px 0 8px; }
.setting, .activity li { display: grid; align-items: center; gap: 12px; border-bottom: 1px solid var(--rule); padding: 9px 0; }
.setting { grid-template-columns: 95px minmax(0, 1fr) auto; }
dt { color: var(--faint); font-size: 14px; }
dd { font: 13px/1.45 ui-monospace, monospace; user-select: all; }
.setting button { background: transparent; font-size: 16px; }
.activity-switch { display: flex; width: fit-content; max-width: 100%; padding: 3px; background: var(--fill); border-radius: 12px; margin-top: 8px; }
.activity-switch button { flex: 1 1 auto; min-width: 0; padding: 6px 14px; min-height: 32px; border-radius: 9px; font-size: 13px; color: var(--faint); background: transparent; }
.activity-switch [aria-pressed=true] { background: var(--paper); color: var(--ink); box-shadow: 0 1px 4px rgb(0 0 0 / 10%); }
.activity { padding: 0; list-style: none; margin-top: 6px; font-size: 14px; }
.activity li { grid-template-columns: minmax(0, 1fr) auto; padding-block: 11px; }
.activity li:last-child { border-bottom: 0; }
.older { margin-top: 6px; }
.activity-heading, .activity-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 10px; }
.activity-heading { font-weight: 540; }
.activity-heading strong { font-size: 15px; letter-spacing: -.02em; }
.activity-meta { margin-top: 3px; font-size: 13px; color: var(--faint); }
.submission-version { font-variant-numeric: tabular-nums; }
.submission-status { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; color: var(--faint); }
.submission-status.pending { color: var(--ink); }
.submission-status.pending::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: #e79b14; }
.submission-open {
  display: inline-flex; align-items: center; gap: 3px; min-height: 38px; padding: 6px 9px 6px 13px; border-radius: 12px;
  color: var(--ink); background: var(--fill); font-weight: 550; text-decoration: none;
}
.submission-open i { font-size: 17px; }
.submission-open:hover { background: var(--rule); }
.activity-ids summary { cursor: pointer; padding-block: 3px; }
.activity-ids summary:hover, .activity-ids[open] summary { color: var(--ink); }
.activity-ids[open] { flex-basis: 100%; }
.activity-ids dl { display: grid; grid-template-columns: auto minmax(0,1fr); gap: 3px 10px; margin: 4px 0; }
.activity-ids dt { font-size: inherit; }
.activity-ids dd { color: var(--ink); }
.danger { color: #cc4032; background: rgb(230 77 56 / 0.09); }
.revoke .controls { margin-top: 12px; }
:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
@media (max-width: 600px) {
  .fields { grid-template-columns: minmax(0,1fr); }
  .agent-icon { display: none; }
  .summary, .details { padding: 14px; }
  input:not([type=checkbox]), select { font-size: 16px; }
  .setting { grid-template-columns: minmax(0,1fr) auto; gap: 3px 10px; }
  .setting button { grid-column: 2; grid-row: 1/3; }
  .activity-switch { width: 100%; }
  .activity-switch button { min-height: 38px; padding-inline: 6px; }
  .activity li { grid-template-columns: minmax(0,1fr); gap: 7px; }
  .submission-open { justify-self: start; min-height: 42px; }
}
</style>

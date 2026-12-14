<template>
  <details class="review-sources" :open="!history && rows.length <= 3" @toggle="onToggle">
    <summary ref="summary">
      <span>{{ $gettext("Agent-reported sources") }} ({{ rows.length }})</span>
      <span v-if="needsReview" class="warning-label">
        <i role="img" class="mdi mdi-alert-outline" :aria-label="$gettext('Changed or unavailable sources')"></i>
      </span>
      <i class="mdi mdi-chevron-down" aria-hidden="true"></i>
    </summary>
    <p>{{ $gettext("Verify use before approving.") }}</p>
    <ul>
      <li v-for="(source, i) in rows" :key="i">
        <template v-if="source.Status === 'approved'">
          <button type="button" :aria-expanded="active === i" @click="inspect(source, i)">
            <span>
              <bdi>{{ source.Title }}</bdi> · v{{ source.Version }}
              <small v-if="source.Attribution && active !== i">{{ $gettext("Credit") }} · <bdi>{{ source.Attribution }}</bdi></small>
            </span>
            <span class="approved">{{ $gettext("Approved") }}</span>
            <i class="mdi mdi-chevron-down" aria-hidden="true"></i>
          </button>
          <template v-if="active === i">
            <managed-rights v-if="detail" :asset="detail">
              <strong><bdi>{{ detail.FileName }}</bdi></strong>
            </managed-rights>
            <small v-else role="status">{{ $gettext("Checking source…") }}</small>
          </template>
        </template>
        <div v-else-if="source.Status === 'changed'" class="changed">
          <bdi>{{ source.Title }}</bdi> · v{{ source.Version }}
          <small>{{ $gettext("Version, approval or usage terms changed.") }}</small>
        </div>
        <div v-else class="unavailable" role="status">
          <i class="mdi mdi-alert-circle-outline" aria-hidden="true"></i>{{ $gettext("Source unavailable") }}
        </div>
      </li>
    </ul>
  </details>
</template>

<script>
import api from "common/api";
import util from "common/util";
import { recordPath, rightsStatus } from "common/managed-assets";
import ManagedRights, { rightsFields } from "./managed-rights.vue";

// text strips directional overrides from user-controlled source names and credits.
function text(value) {
  return typeof value === "string" ? util.stripBidiControls(value).trim() : "";
}

export default {
  name: "ReviewSources",
  components: { ManagedRights },
  props: {
    sources: { type: Array, required: true },
    brand: { type: String, default: "" },
    today: { type: String, required: true },
    history: Boolean,
  },
  data() {
    return { active: -1, detail: null, unavailable: [] };
  },
  computed: {
    // rows hides every field of unavailable or malformed records, including their IDs.
    rows() {
      return this.sources.map((source, index) => {
        if (!this.brand || this.unavailable.includes(index) || !["approved", "changed"].includes(source?.Status) ||
          !Number.isSafeInteger(source.Version) || source.Version < 1 ||
          typeof source.UID !== "string" || !/^a[a-zA-Z0-9]{15}$/.test(source.UID) ||
          typeof source.VersionUID !== "string" || !/^v[a-zA-Z0-9]{15}$/.test(source.VersionUID)) {
          return { Status: "unavailable" };
        }
        return { ...source, Title: text(source.Title) || this.$gettext("Untitled"), Attribution: text(source.Attribution) };
      });
    },
    needsReview() {
      return this.rows.some(row => row.Status !== "approved");
    },
  },
  watch: {
    sources: { deep: true, handler: "reset" },
    brand: "reset",
    // Re-check rights when the UTC day changes while the inspector is open.
    today() {
      if (this.detail && rightsStatus(this.detail, this.today)) {
        this.hideSource();
      }
    },
  },
  beforeUnmount() {
    this.close();
  },
  methods: {
    // reset drops cached decisions when the authorized list changes.
    reset() {
      this.close();
      this.unavailable = [];
    },
    // close cancels a pending read and releases its metadata.
    close() {
      this.request?.abort();
      this.active = -1;
      this.detail = null;
    },
    // onToggle dismisses the open file when the entire list collapses.
    onToggle(event) {
      if (!event.currentTarget.open) {
        this.close();
      }
    },
    // hideSource removes even the original label after a failed access check.
    hideSource() {
      this.unavailable.push(this.active);
      this.close();
      if (this.$el.contains(document.activeElement)) {
        this.$refs.summary.focus({ preventScroll: true });
      }
    },
    // inspect revalidates only the selected source without fetching its bytes or replacing the review form.
    async inspect(source, index) {
      const collapse = this.active === index;
      this.close();
      if (collapse || source.Status !== "approved" || !this.brand) {
        return;
      }
      this.active = index;
      this.request = new AbortController();
      const { signal } = this.request;
      try {
        const { data } = await api.get(recordPath(source), { signal });
        if (signal.aborted) {
          return;
        }
        if (data?.UID !== source.UID || data.VersionUID !== source.VersionUID || data.Version !== source.Version ||
          data.BrandID !== this.brand || data.DeletedAt || !["approved", "published"].includes(data.ApprovalState) ||
          (data.Delivery && data.Delivery !== "no_links") || text(data.CreditLine) !== source.Attribution || rightsStatus(data)) {
          this.hideSource();
          return;
        }
        const rights = Object.fromEntries(rightsFields.map(key => [key, text(data[key])]));
        this.detail = { ...rights, FileName: text(data.FileName) };
      } catch {
        if (!signal.aborted) {
          this.hideSource();
        }
      }
    },
  },
};
</script>

<style scoped>
.review-sources {
  margin: 10px 0 14px;
  border: 1px solid var(--divider);
  border-radius: 12px;
  padding: 0 12px;
  font-size: 13px;
  overflow-wrap: anywhere;
}
summary, button, .unavailable { display: flex; align-items: center; gap: 6px; min-height: 44px; }
summary, button { font-weight: 560; cursor: pointer; color: inherit; }
summary::-webkit-details-marker { display: none; }
summary span:first-child, button span:first-child { flex: 1; min-width: 0; }
summary:focus-visible, button:focus-visible { outline: 2px solid currentColor; border-radius: 6px; }
.mdi { font-size: 16px; }
[open] > summary > .mdi, button[aria-expanded=true] .mdi { transform: rotate(180deg); }
p, small, .approved { font-size: 12px; font-weight: 400; opacity: .78; }
p { margin: 0 0 10px; }
small { display: block; margin-top: 2px; }
ul { list-style: none; margin: 0; padding: 0; }
li { border-top: 1px solid var(--divider); }
button { width: 100%; padding: 7px 0; text-align: start; background: transparent; border: 0; box-sizing: border-box; }
button:hover span > bdi { text-decoration: underline; }
.option-rights, li > small { margin-bottom: 10px; }
.warning-label { line-height: 1; }
.changed { padding-block: 8px; }
.changed small, .unavailable { opacity: 1; font-weight: 470; }
</style>

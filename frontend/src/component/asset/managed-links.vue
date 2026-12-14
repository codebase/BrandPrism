<template>
  <section class="share-links" aria-labelledby="managed-share-heading">
    <h3 id="managed-share-heading">{{ $gettext("Share Links") }}</h3>
    <template v-if="canShare">
      <p>{{ $gettext("Anyone with the link can download this approved version until the link or usage rights expire.") }}</p>
      <div class="controls">
        <span class="asset-picker">
          <select v-model.number="days" :aria-label="$gettext('Link Lifetime')" :disabled="busy">
            <option :value="1">{{ $gettext("1 day") }}</option>
            <option :value="7">{{ $gettext("7 days") }}</option>
            <option :value="30">{{ $gettext("30 days") }}</option>
          </select>
        </span>
        <button type="button" :disabled="busy" class="create-link" @click="create">{{ $gettext("Create Link") }}</button>
      </div>
    </template>
    <p v-else>{{ $gettext("Only approved files with current usage rights can be shared.") }}</p>
    <div v-if="created" class="link-output">
      <label for="new-share-url">{{ $gettext("Copy this link before closing. It will only be shown once.") }}</label>
      <div class="controls">
        <input id="new-share-url" ref="url" type="url" readonly :value="created.url" @focus="$event.target.select()" />
        <button type="button" class="copy-link" @click="copy">{{ copied ? $gettext("Copied") : $gettext("Copy") }}</button>
      </div>
    </div>
    <p v-if="error" role="alert">{{ error }}</p>
    <div v-for="link in links" :key="link.UID" class="active-link">
      <span>{{ $gettext("Version %{n}", { n: link.Version }) }} · {{ $gettext("Expires %{date}", { date: date(link.ExpiresAt) }) }}</span>
      <button type="button" :disabled="busy" :aria-label="$gettext('Revoke link created %{date}', { date: date(link.CreatedAt) })" @click="revoke(link)">
        {{ $gettext("Revoke") }}
      </button>
    </div>
    <button v-if="more" type="button" class="load-links" :disabled="busy" @click="getLinks">{{ $gettext("Show more links") }}</button>
  </section>
</template>

<script>
import api from "common/api";
import { rightsStatus, recordPath } from "common/managed-assets";

export default {
  name: "ManagedLinks",
  props: { asset: { type: Object, required: true } },
  data() {
    return { days: 7, links: [], more: false, created: null, copied: false, busy: false, error: "", load: null, timer: null };
  },
  computed: {
    path() {
      return recordPath(this.asset) + "/links";
    },
    canShare() {
      return this.asset.ApprovalState === "approved" && !this.asset.Delivery && !rightsStatus(this.asset);
    },
    revision() {
      return [this.asset.UID, this.asset.Version, this.asset.ApprovalState, this.asset.Delivery, this.asset.StartsAt, this.asset.ExpiresAt].join("/");
    },
  },
  watch: {
    revision: {
      immediate: true,
      handler() {
        this.created = null;
        this.links = [];
        this.more = false;
        this.getLinks();
      },
    },
  },
  mounted() {
    this.timer = setInterval(() => {
      this.links = this.links.filter((item) => Date.parse(item.ExpiresAt) > Date.now());
      if (this.created && !this.links.some((item) => item.UID === this.created.uid)) {
        this.created = null;
      }
    }, 30000);
  },
  beforeUnmount() {
    clearInterval(this.timer);
    this.load?.abort();
  },
  methods: {
    getLinks() {
      this.run(async (signal) => {
        const { data } = await api.get(this.path, { params: { count: 100, offset: this.links.length }, signal });
        if (!signal.aborted) {
          this.more = data?.length === 100;
          const seen = new Set(this.links.map((link) => link.UID));
          this.links.push(...(data || []).filter((link) => !seen.has(link.UID)));
        }
      });
    },
    date(value) {
      return new Date(value).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    },
    async run(action) {
      this.load?.abort();
      const request = new AbortController();
      this.load = request;
      this.busy = true;
      this.error = "";
      try {
        await action(request.signal);
      } catch {
        if (!request.signal.aborted) {
          this.error = this.$gettext("Could not update share links. Refresh the file and try again.");
        }
      } finally {
        if (!request.signal.aborted) {
          this.busy = false;
        }
      }
    },
    create() {
      if (!this.canShare || rightsStatus(this.asset)) {
        return;
      }
      this.run(async (signal) => {
        const { data } = await api.post(this.path, { Version: this.asset.Version, Days: this.days }, { signal });
        if (signal.aborted) {
          return;
        }
        const { Path, ...link } = data;
        const url = new URL(Path, window.location.origin);
        if (!Path || url.origin !== window.location.origin) {
          throw new Error("Invalid link");
        }
        this.created = { uid: link.UID, url: url.href };
        this.copied = false;
        this.links.unshift(link);
      });
    },
    async copy() {
      try {
        await navigator.clipboard.writeText(this.created.url);
        this.copied = true;
      } catch {
        this.$refs.url?.focus();
      }
    },
    revoke(link) {
      this.run(async (signal) => {
        await api.delete(this.path + "/" + encodeURIComponent(link.UID), { signal });
        if (!signal.aborted) {
          this.links = this.links.filter((item) => item.UID !== link.UID);
          if (link.UID === this.created?.uid) {
            this.created = null;
          }
        }
      });
    },
  },
};
</script>

<style scoped>
.share-links { display: grid; gap: 10px; margin-block: 18px; font-size: 14px; }
.share-links h3 { font-size: 16px; letter-spacing: -.025em; }
.share-links p, .share-links label, .active-link { font-size: 13px; line-height: 1.45; }
.share-links p, .share-links label { opacity: .76; }
.controls, .active-link { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.link-output { display: grid; gap: 7px; }
.controls :is(select, input, button) {
  min-width: 0;
  border-radius: 10px;
  min-height: 38px;
  padding-inline: 12px;
  background: rgba(var(--v-theme-on-surface), .06);
}
.controls :is(.asset-picker, input) { flex: 1; }
.controls select { color: inherit; padding-inline-end: 36px; }
.share-links button { font-weight: 550; }
.share-links button:disabled { opacity: .48; }
.active-link button { color: rgb(var(--v-theme-error)); min-height: 34px; }
</style>

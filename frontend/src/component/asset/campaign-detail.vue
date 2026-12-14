<template>
  <section class="campaign-detail" :aria-label="$gettext('Campaign Details')" :aria-busy="busy">
    <template v-if="!detail">
      <p v-if="busy" role="status">{{ $gettext("Loading campaign…") }}</p>
      <div v-else class="actions">
        <p role="alert">{{ error }}</p>
        <button type="button" @click="request()">{{ $gettext("Try Again") }}</button>
      </div>
    </template>
    <form v-else-if="draft && editable" class="campaign-editor" autocomplete="off" @submit.prevent="save" @keydown.esc.stop.prevent="cancel">
      <fieldset :disabled="busy">
        <label>{{ $gettext("Campaign Name") }}
          <input ref="name" v-model="draft.Name" name="CampaignName" required maxlength="160" autocomplete="off" @input="draft.ShareBrief = false" />
        </label>
        <label>{{ $gettext("Due Date") }}
          <input v-model="draft.DueDate" name="DueDate" type="date" max="9999-12-31" @input="draft.ShareBrief = false" />
        </label>
        <label class="wide">
          <span>{{ $gettext("Team Brief") }} <small id="campaign-length" :class="{ invalid: length > 4096 }">{{ length }} / 4096</small></span>
          <textarea
            v-model="draft.Brief" name="Brief" rows="5" :aria-label="$gettext('Team Brief')" aria-describedby="campaign-length" :aria-invalid="length > 4096"
            :placeholder="$gettext('Goals, audience and deliverables')" @input="draft.ShareBrief = false"
          ></textarea>
        </label>
        <div class="wide">
          <label v-if="draft.Brief.trim()" class="share-brief">
            <input v-model="draft.ShareBrief" type="checkbox" name="ShareBrief" autocomplete="off" />
            {{ $gettext("Share this brief and due date with authorized agents") }}
          </label>
          <small v-if="draft.Brief.trim()">{{ $gettext("Editing the name, brief or date turns sharing off until you select it again.") }}</small>
          <small v-else>{{ $gettext("The due date stays with your team. Add a brief to enable sharing with agents.") }}</small>
        </div>
      </fieldset>
      <p v-if="error" role="alert">{{ error }}</p>
      <div class="actions">
        <button type="button" class="cancel-campaign" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
        <button type="submit" class="save-campaign" :disabled="!valid">{{ busy ? $gettext("Saving…") : $gettext("Save Campaign") }}</button>
      </div>
    </form>
    <template v-else>
      <dl class="campaign-counts" :aria-label="$gettext('Files You Can Access')">
        <div v-for="item in counts" :key="item.key">
          <dt>{{ item.label }}</dt>
          <dd>{{ detail.Counts[item.key] }}</dd>
        </div>
      </dl>
      <h4>{{ $gettext("Team Brief") }}</h4>
      <p class="campaign-brief" dir="auto">{{ detail.Brief || $gettext("No brief yet.") }}</p>
      <div class="meta">
        <span>
          <i class="mdi mdi-calendar-blank-outline" aria-hidden="true"></i>
          <time v-if="detail.DueDate" :datetime="detail.DueDate">{{ $gettext("Due %{date}", { date: dueDate }) }}</time>
          <template v-else>{{ $gettext("No due date") }}</template>
        </span>
        <span>
          <i class="mdi" :class="detail.ShareBrief ? 'mdi-share-variant-outline' : 'mdi-lock-outline'" aria-hidden="true"></i>
          {{ detail.ShareBrief ? $gettext("Brief and date shared with authorized agents") : $gettext("Brief and date visible to your team only") }}
        </span>
      </div>
      <div class="actions">
        <span v-if="saved" role="status">{{ $gettext("Campaign saved.") }}</span>
        <router-link :to="filesRoute">{{ $gettext("View Files") }} <i class="mdi mdi-arrow-right" aria-hidden="true"></i></router-link>
        <button v-if="editable" ref="edit" type="button" class="edit-campaign" @click="edit">{{ $gettext("Edit Campaign") }}</button>
      </div>
    </template>
  </section>
</template>

<script>
import api from "common/api";
import { brandPath } from "common/saved-brands";

export default {
  name: "CampaignDetail",
  props: {
    brand: { type: String, required: true },
    campaign: { type: String, required: true },
    editable: Boolean,
    filesRoute: { type: Object, required: true },
  },
  emits: ["summary", "editing"],
  data() {
    return { detail: null, draft: null, busy: false, saved: false, error: "" };
  },
  computed: {
    counts() {
      return [
        { key: "Total", label: this.$gettext("Files") },
        { key: "Draft", label: this.$gettext("Draft") },
        { key: "InReview", label: this.$gettext("In Review") },
        { key: "Approved", label: this.$gettext("Approved") },
        { key: "Rejected", label: this.$gettext("Rejected") },
      ];
    },
    // A date-only deadline must not shift by a day in local time.
    dueDate() {
      return new Date(this.detail.DueDate).toLocaleDateString(undefined, { timeZone: "UTC", dateStyle: "medium" });
    },
    length() {
      return [...this.draft.Brief].length;
    },
    valid() {
      return this.editable && !this.busy && !!this.draft?.Name.trim() && this.draft.Name.trim() !== "-" && this.length <= 4096;
    },
  },
  watch: {
    editable(value) {
      if (!value && this.draft) {
        this.cancel();
      }
    },
  },
  mounted() {
    this.controller = new AbortController();
    this.request();
  },
  beforeUnmount() {
    this.controller.abort();
    if (this.draft) {
      this.$emit("editing", false);
    }
  },
  methods: {
    // Read on expansion and keep the private response inside this panel.
    async request(body) {
      if (this.busy) {
        return;
      }
      this.busy = true;
      this.error = "";
      const { signal } = this.controller;
      const path = brandPath(this.brand) + "/campaigns/" + encodeURIComponent(this.campaign);
      try {
        const { data } = body ? await api.put(path, body, { signal }) : await api.get(path, { signal });
        if (signal.aborted) {
          return;
        }
        if (data.UID !== this.campaign || data.BrandID !== this.brand || !data.Counts) {
          throw new Error("Unexpected campaign response");
        }
        this.detail = data;
        this.$emit("summary", { Name: data.Name, Revision: data.Revision });
        if (body) {
          this.saved = true;
          this.closeEditor();
        }
      } catch (err) {
        if (!signal.aborted) {
          this.error = !body ? this.$gettext("Could not load the campaign.") : err.response?.status === 409
            ? this.$gettext("This name is in use or the campaign changed. Try a different name or copy your edits and cancel to reload.")
            : this.$gettext("Could not save the campaign. Check the name, brief and due date.");
        }
      } finally {
        this.busy = false;
      }
    },
    // Existing sharing is preserved until the first edit to any field.
    edit() {
      if (!this.editable || this.busy) {
        return;
      }
      const { Name, Brief, DueDate, ShareBrief } = this.detail;
      this.draft = { Name, Brief: Brief || "", DueDate: DueDate || "", ShareBrief: !!(Brief?.trim() && ShareBrief) };
      this.saved = false;
      this.$emit("editing", true);
      this.$nextTick(() => this.$refs.name?.focus());
    },
    closeEditor() {
      this.draft = null;
      this.$emit("editing", false);
      this.$nextTick(() => this.$refs.edit?.focus());
    },
    cancel() {
      if (!this.busy) {
        this.closeEditor();
        if (this.error) {
          this.detail = null;
          this.request();
        }
      }
    },
    save() {
      if (!this.valid) {
        return;
      }
      const { Name, Brief, DueDate, ShareBrief } = this.draft;
      this.request({
        Revision: this.detail.Revision, Name: Name.trim(), Brief: Brief.trim(), DueDate,
        ShareBrief: !!(ShareBrief && Brief.trim()),
      });
    },
  },
};
</script>

<style scoped>
.campaign-detail {
  margin-bottom: 16px;
  padding: clamp(16px, 3vw, 28px);
  border: 1px solid var(--line);
  border-radius: 18px;
  font-size: 15px;
  overflow-wrap: anywhere;
}
p, dl, dd, h4 { margin: 0; }
.campaign-counts { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 14px; margin-bottom: 20px; }
.campaign-counts div { display: flex; flex-direction: column-reverse; justify-content: end; }
dd { font-size: 24px; font-weight: 590; line-height: 1.3; letter-spacing: -.045em; font-variant-numeric: tabular-nums; }
dt, .meta, small, [role=status] { font: 430 13px/1.5 var(--library-font); color: var(--muted); }
h4 { font-weight: 600; font-size: 16px; letter-spacing: -.02em; }
.campaign-brief { white-space: pre-wrap; line-height: 1.55; max-width: 78ch; margin-block: 6px 16px; }
.meta, .meta span, .actions, .share-brief { display: flex; align-items: center; gap: 8px; }
.meta { align-items: start; flex-wrap: wrap; column-gap: 18px; }
.meta span { align-items: start; }
.meta i { font-size: 16px; }
.actions { justify-content: end; flex-wrap: wrap; margin-top: 18px; }
.actions:first-child { margin-top: 0; justify-content: space-between; }
.actions span { margin-inline-end: auto; }
button, a {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  gap: 6px;
  padding: 8px 15px;
  border-radius: 22px;
  font: 550 14px/1.3 var(--library-font);
  text-decoration: none;
  color: inherit;
}
button { background: var(--soft); }
button:disabled { opacity: .5; }
button:enabled:hover, a:hover { opacity: .8; }
.save-campaign { background: rgb(var(--v-theme-on-background)); color: rgb(var(--v-theme-background)); }
:is(button, a, input, textarea):focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
fieldset { min-width: 0; padding: 0; border: 0; display: grid; grid-template-columns: minmax(0, 1fr) minmax(180px, 28%); gap: 15px; }
label { display: grid; gap: 6px; min-width: 0; font-size: 13px; font-weight: 560; }
label span { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.wide { grid-column: 1/-1; }
input:not([type=checkbox]), textarea {
  min-width: 0;
  width: 100%;
  border-radius: 12px;
  color: inherit;
  padding: 10px 12px;
  font: 400 16px/1.45 var(--library-font);
  background: var(--soft);
}
textarea { resize: vertical; }
.share-brief { align-items: start; margin-bottom: 4px; font-size: 14px; }
input[type=checkbox] { appearance: auto; flex: none; width: 18px; height: 18px; accent-color: rgb(var(--v-theme-on-background)); }
.invalid, [role=alert] { color: rgb(var(--v-theme-error)); }
.campaign-editor [role=alert] { margin-top: 12px; }
@container (max-width: 550px) {
  fieldset { grid-template-columns: minmax(0, 1fr); }
  .campaign-counts { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .campaign-counts div:first-child { grid-column: 1/-1; }
  .actions { justify-content: start; }
  .actions a { padding-inline: 0; margin-inline-end: auto; }
  .actions span { flex-basis: 100%; }
}
</style>

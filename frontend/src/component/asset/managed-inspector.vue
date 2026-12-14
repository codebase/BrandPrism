<template>
  <dialog ref="dialog" class="managed-inspector" :class="{ 'with-preview': preview }" aria-labelledby="managed-title" @keydown.stop @cancel.prevent="dismiss" @click.self="dismiss">
    <div ref="panel" class="panel">
      <header>
        <div class="heading">
          <div class="eyebrow">v{{ asset.Version }} · {{ states[asset.ApprovalState] }}</div>
          <h2 id="managed-title"><bdi>{{ asset.Title || asset.FileName }}</bdi></h2>
        </div>
        <button type="button" class="icon" :aria-label="$gettext('Close')" @click="dismiss"><i class="mdi mdi-close" aria-hidden="true"></i></button>
      </header>
      <div class="file-summary">
        <span>
          <bdi>{{ asset.FileName }}</bdi>
          <small>{{ size(asset.FileSize) }} · {{ asset.MimeType || asset.Type }}</small>
        </span>
        <button v-if="canPreview || preview" type="button" class="preview-toggle" :disabled="busy" :aria-expanded="!!preview" @click="preview ? clearPreview() : showPreview()">
          <i class="mdi" :class="preview ? 'mdi-eye-off-outline' : 'mdi-eye-outline'" aria-hidden="true"></i>
          {{ preview ? $gettext("Hide Preview") : $gettext("Preview File") }}
        </button>
        <button v-if="canDownload" type="button" class="action-filled download" :disabled="busy" @click="download()">
          <i class="mdi mdi-tray-arrow-down" aria-hidden="true"></i>{{ $gettext("Download") }}
        </button>
      </div>
      <section v-if="preview" class="preview-stage" :aria-label="$gettext('File preview')">
        <div v-if="asset.MimeType.startsWith('image/')" class="preview-scale" role="group" :aria-label="$gettext('Preview size')">
          <button type="button" :aria-pressed="!actualSize" @click="actualSize = false">{{ $gettext("Fit") }}</button>
          <button type="button" :aria-pressed="actualSize" @click="actualSize = true">{{ $gettext("Actual Size") }}</button>
        </div>
        <div :key="actualSize" class="preview-media" :class="{ actual: actualSize }" :tabindex="actualSize ? 0 : -1">
          <img v-if="asset.MimeType.startsWith('image/')" :src="preview" :alt="asset.Title || asset.FileName" @error="previewFailed" />
          <video v-else :src="preview" controls playsinline @error="previewFailed"></video>
        </div>
      </section>
      <dl v-if="submission && (section !== 'history' || !currentVersion)" class="submission">
        <dt>{{ $gettext("Submitted by agent") }}</dt>
        <dd class="submission-agent"><bdi>{{ submission.agent }}</bdi></dd>
        <template v-if="submission.model">
          <dt>{{ $gettext("Reported AI model") }}</dt>
          <dd class="submission-model"><bdi>{{ submission.model }}</bdi></dd>
        </template>
        <template v-if="asset.Submission.Revisions">
          <dt>{{ $gettext("References") }}</dt>
          <dd class="submission-references">{{ referenceSummary(asset.Submission.Revisions) }}</dd>
        </template>
      </dl>
      <p v-if="submission && asset.ReferencesChanged && (section !== 'history' || !currentVersion)" class="notice reference-warning" role="status">
        {{ $gettext("Review this design against the latest references before using it.") }}
      </p>
      <review-sources
        v-if="currentSources && (section !== 'history' || !currentVersion)" :key="asset.VersionUID"
        :sources="currentSources" :brand="asset.BrandID" :today="today"
      />
      <p v-if="rightsWarning" class="notice rights-warning" role="status">{{ rightsWarning }} {{ $gettext("Downloads are disabled.") }}</p>
      <managed-links v-if="asset.CanShare && !asset.Delivery && !rightsWarning" :key="asset.VersionUID" :asset="asset" />
      <div class="tabs" role="group" :aria-label="$gettext('File information')">
        <button v-for="item in tabs" :key="item.id" type="button" :data-tab="item.id" :aria-pressed="section === item.id" @click="section = item.id">{{ item.label }}</button>
      </div>
      <p v-if="error" role="alert" class="notice">{{ error }}</p>
      <p v-else-if="busy || notice" role="status" class="notice">{{ busy ? $gettext("Working…") : notice }}</p>
      <div v-if="discard" class="notice actions">
        <span>{{ $gettext("Discard unsaved changes?") }}</span>
        <button type="button" class="action-muted" @click="discard = false">{{ $gettext("Keep Editing") }}</button>
        <button type="button" class="action-filled" @click="$emit('close')">{{ $gettext("Discard") }}</button>
      </div>
      <form v-if="section === 'details'" @submit.prevent="save">
        <fieldset :disabled="busy || !editable">
          <label>{{ $gettext("Title") }}<input v-model="form.Title" name="Title" maxlength="255" /></label>
          <label>{{ $gettext("Description") }}<textarea v-model="form.Caption" name="Caption" rows="2" maxlength="8192"></textarea></label>
          <label>{{ $gettext("Tags") }}<input v-model="form.Keywords" name="Keywords" maxlength="4096" :placeholder="$gettext('Separate tags with commas')" /></label>
          <div class="group">
            <label>{{ $gettext("Brand") }}
              <brand-field :model-value="form.BrandID" :items="brands" :label="$gettext('Brand')" :placeholder="$gettext('No brand')" name="BrandID" @update:model-value="changeBrand" />
            </label>
            <label>{{ $gettext("Campaign") }}
              <brand-field v-model="form.CampaignID" :items="campaignsFor(brands, form.BrandID)" :label="$gettext('Campaign')" :placeholder="$gettext('No campaign')" name="CampaignID" />
            </label>
          </div>
          <managed-rights v-if="canEditRights" :asset="form" edit :issue="rightsError" @change="changeRights" />
          <managed-rights v-else-if="hasRights" :asset="asset" />
          <template v-if="editable">
            <p v-if="asset.ApprovalState !== 'draft' && dirty">{{ $gettext("Saving these edits returns the file to Draft.") }}</p>
            <button class="action-filled save" type="submit" :disabled="!dirty || !!rightsError">{{ $gettext("Save Changes") }}</button>
          </template>
        </fieldset>
        <dl>
          <template v-if="!submission && currentVersion?.AIGenerated">
            <dt>{{ $gettext("Origin") }}</dt>
            <dd><bdi>{{ generationLabel(currentVersion) }}</bdi></dd>
          </template>
          <dt>{{ $gettext("Owner") }}</dt><dd>{{ asset.CreatedBy }}</dd>
          <dt>{{ $gettext("Updated") }}</dt><dd>{{ date(asset.UpdatedAt) }}</dd>
          <dt>{{ $gettext("Asset ID") }}</dt><dd>{{ asset.UID }}</dd>
          <template v-if="asset.PhotoUID"><dt>{{ $gettext("Source Photo") }}</dt><dd>{{ asset.PhotoUID }}</dd></template>
        </dl>
      </form>
      <template v-else-if="section === 'review'">
        <managed-rights :asset="asset">
          <p v-if="!submission && currentVersion?.AIGenerated"><bdi>{{ generationLabel(currentVersion) }}</bdi></p>
        </managed-rights>
        <p v-if="dirty">{{ $gettext("Save your edits in Details before changing the review status.") }}</p>
        <fieldset :disabled="busy || dirty">
          <label>{{ $gettext("Review Note") }}
            <textarea v-model="reviewNote" name="ReviewNote" rows="4" maxlength="4096" :placeholder="$gettext('Add feedback for this version')"></textarea>
          </label>
          <label v-if="reviewAgent" class="share-note">
            <input v-model="shareWithAgent" name="ShareWithAgent" type="checkbox" autocomplete="off" aria-labelledby="share-note-title" aria-describedby="share-note-help" />
            <span>
              <bdi id="share-note-title">{{ $gettext("Share this note with %{agent}", { agent: reviewAgent }) }}</bdi>
              <small id="share-note-help">{{ $gettext("Private by default. Check to share only this note when you approve or reject this version.") }}</small>
            </span>
          </label>
          <div class="actions">
            <button v-if="editable && ['draft','rejected'].includes(asset.ApprovalState)" type="button" class="action-muted submit-review" :disabled="!!rightsWarning" @click="decide('in_review')">
              {{ $gettext("Submit for Review") }}
            </button>
            <button v-if="editable && asset.ApprovalState !== 'draft'" type="button" class="action-muted" @click="decide('draft')">{{ $gettext("Return to Draft") }}</button>
            <template v-if="canApprove">
              <button type="button" class="action-muted reject" @click="decide('rejected')">{{ $gettext("Reject") }}</button>
              <button type="button" class="action-filled approve" @click="decide('approved')">{{ $gettext("Approve") }}</button>
            </template>
          </div>
        </fieldset>
      </template>
      <template v-else>
        <form v-if="asset.CanRestore && $config.feature?.('upload') !== false" class="new-version" @submit.prevent="replace">
          <fieldset :disabled="busy || dirty">
            <label>{{ versioningOff ? $gettext("Replacement File") : $gettext("New Version") }}<input type="file" name="NewVersion" required @change="selectReplacement" /></label>
            <label>{{ $gettext("Change Note") }}<input v-model="changeNote" name="ChangeNote" maxlength="4096" /></label>
            <p v-if="dirty">{{ $gettext("Save your edits in Details first.") }}</p>
            <template v-else-if="versioningOff">
              <p class="overwrite-warning">{{ overwriteWarning }}</p>
              <label v-if="replacement" class="confirm-overwrite">
                <input v-model="confirmed" type="checkbox" name="ConfirmOverwrite" required />
                {{ $gettext("Permanently replace v%{n} with the selected file.", { n: asset.Version }) }}
              </label>
            </template>
            <p v-else>{{ $gettext("New versions start as drafts. Previous versions stay in history.") }}</p>
            <button type="submit" class="action-filled" :disabled="!replacement || (versioningOff && !confirmed)">
              {{ versioningOff ? $gettext("Replace File") : $gettext("Upload Version") }}
            </button>
          </fieldset>
        </form>
        <h3>{{ $gettext("Versions") }}</h3>
        <article v-for="{ version, origin, note } in versionRows" :key="version.UID">
          <strong>v{{ version.VersionNumber }} · <bdi>{{ version.FileName }}</bdi></strong>
          <small>{{ size(version.FileSize) }} · {{ date(version.CreatedAt) }}</small>
          <template v-if="origin">
            <small class="submission-agent">{{ $gettext("Submitted by agent") }} · <bdi>{{ origin.agent }}</bdi></small>
            <small v-if="origin.model" class="submission-model">{{ $gettext("Reported AI model") }} · <bdi>{{ origin.model }}</bdi></small>
            <small v-if="version.Revisions" class="submission-references">{{ referenceSummary(version.Revisions) }}</small>
          </template>
          <small v-else-if="version.AIGenerated"><bdi>{{ generationLabel(version) }}</bdi></small>
          <review-sources v-if="version.Sources?.length" :sources="version.Sources" :brand="asset.BrandID" :today="today" history />
          <p v-if="note">{{ note }}</p>
          <div v-if="version.UID !== asset.VersionUID && (canDownloadHistory || asset.CanRestore)" class="actions">
            <button v-if="canDownloadHistory" type="button" class="action-muted download-history" :disabled="busy" @click="download(version)">{{ $gettext("Download") }}</button>
            <button v-if="asset.CanRestore" type="button" class="action-muted restore" :disabled="busy || dirty" @click="restore = version">{{ $gettext("Restore") }}</button>
          </div>
          <div v-if="restore === version" class="actions">
            <p v-if="versioningOff" class="overwrite-warning" role="alert">{{ overwriteWarning }}</p>
            <p v-else>{{ $gettext("Restore this version as a new draft?") }}</p>
            <button type="button" class="action-muted" @click="restore = null">{{ $gettext("Cancel") }}</button>
            <button type="button" class="action-filled confirm-restore" :disabled="busy || dirty" @click="restoreVersion">
              {{ versioningOff ? $gettext("Replace with v%{n}", { n: version.VersionNumber }) : $gettext("Restore as Draft") }}
            </button>
          </div>
        </article>
        <h3 v-if="asset.History?.length">{{ $gettext("Activity") }}</h3>
        <article v-for="(event, index) of asset.History" :key="index">
          <strong>{{ actions[event.Action] || event.Action }} · v{{ event.Version }}</strong>
          <small>{{ date(event.CreatedAt) }} · {{ event.CreatedBy }}</small>
          <p v-if="event.Note">{{ event.Note }}</p>
          <small v-if="event.SharedWithAgent" class="shared-note">{{ $gettext("Note shared with agent") }}</small>
        </article>
      </template>
    </div>
  </dialog>
</template>

<script>
import saveAs from "file-saver";
import ManagedLinks from "./managed-links.vue";
import ReviewSources from "./review-sources.vue";
import ManagedRights, { rightsFields, rightsIssue } from "./managed-rights.vue";
import BrandField from "./brand-field.vue";
import { campaignsFor } from "common/saved-brands";
import $util from "common/util";
import { assetBlob, assetError, assetStates, fileName, restoreAsset, rightsNotice, rightsStatus, updateAsset, uploadAsset, useRightsDay, versioningDisabled } from "common/managed-assets";

function displayName(value) {
  return typeof value === "string" ? $util.stripBidiControls(value).trim() : "";
}

function attribution(name, model) {
  const agent = displayName(name);
  return agent ? { agent, model: displayName(model) } : null;
}

function metadata(asset) {
  const fields = ["Title", "Caption", "BrandID", "CampaignID", "Keywords", ...rightsFields];
  return Object.fromEntries(fields.map((name) => [name, asset[name] || ""]));
}

export default {
  name: "ManagedInspector",
  components: { ManagedLinks, ManagedRights, ReviewSources, BrandField },
  props: {
    asset: { type: Object, required: true },
    brands: { type: Array, default: () => [] },
  },
  emits: ["change", "close"],
  setup() {
    return { today: useRightsDay() };
  },
  data() {
    return {
      form: metadata(this.asset), section: "details", states: assetStates(),
      restore: null, replacement: null, confirmed: false, changeNote: "", reviewNote: "", shareWithAgent: false,
      preview: "", actualSize: false, error: "", notice: "", busy: false, discard: false,
    };
  },
  computed: {
    // currentVersion matches the active revision even when history is reordered or partial.
    currentVersion() {
      return this.asset.VersionUID && this.asset.Versions?.find((version) => version.UID === this.asset.VersionUID);
    },
    // The current submission is visible to reviewers even without version history.
    submission() {
      const source = this.asset.Submission;
      return this.asset.VersionUID ? attribution(source?.Agent, source?.AIModel) : null;
    },
    // currentSources falls back to the submission receipt only for reviewers without the current history row.
    currentSources() {
      const sources = this.currentVersion ? this.currentVersion.Sources : this.asset.Submission?.Sources;
      return this.asset.VersionUID && Array.isArray(sources) && sources.length ? sources : null;
    },
    versionRows() {
      return (this.asset.Versions || []).map((version) => {
        const origin = version.UID === this.asset.VersionUID && this.submission
          ? this.submission : attribution(version.SubmittedByAgent, version.AIModel);
        // Suppress only the server's redundant upload note, never infer an agent from a note.
        const automatic = origin && displayName(version.ChangeNote) === "Submitted for human review by " + origin.agent;
        return { version, origin, note: automatic ? "" : version.ChangeNote };
      });
    },
    versioningOff() {
      return versioningDisabled(this.$config);
    },
    overwriteWarning() {
      return this.$gettext("Versioning is off. You cannot recover v%{n} after replacing it. The file returns to Draft and existing share links stop working.", { n: this.asset.Version });
    },
    editable() {
      return !!this.asset.CanEdit && !this.$config.values.readonly;
    },
    hasRights() {
      return rightsFields.some(key => this.asset[key]);
    },
    canEditRights() {
      return this.editable && !this.$session?.hasScope?.() && this.$config.allow("assets", "access_all");
    },
    rightsError() {
      return this.canEditRights ? rightsIssue(this.form) : "";
    },
    rightsWarning() {
      return rightsNotice(this.asset, this.today);
    },
    canApprove() {
      return this.asset.CanApprove === true && !this.rightsWarning && !this.$config.values.readonly;
    },
    // reviewAgent names only the recipient authorized for this version.
    reviewAgent() {
      const name = this.asset.ReviewAgent;
      if (!this.canApprove || this.asset.Delivery === "team_only" || !this.asset.VersionUID || this.dirty || !this.reviewNote.trim() || typeof name !== "string") {
        return "";
      }
      return $util.stripBidiControls(name).trim();
    },
    canDownload() {
      return this.asset.CanDownload && !this.rightsWarning;
    },
    canDownloadHistory() {
      return this.canDownload && this.asset.CanDownloadHistory;
    },
    canPreview() {
      return this.canDownload && this.asset.FileSize <= 32 * 1024 * 1024 && ["image/jpeg", "image/png", "image/webp", "image/gif", "video/mp4", "video/webm"].includes(this.asset.MimeType);
    },
    tabs() {
      const items = [{ id: "details", label: this.$gettext("Details") }];
      if (this.editable || this.canApprove) {
        items.push({ id: "review", label: this.$gettext("Review") });
      }
      if (this.asset.Versions?.length || this.asset.History?.length) {
        items.push({ id: "history", label: this.$gettext("History") });
      }
      return items;
    },
    dirty() {
      return Object.keys(this.changes).length > 0;
    },
    changes() {
      const initial = metadata(this.asset);
      return Object.fromEntries(Object.entries(this.form).filter(([key, value]) =>
        value !== initial[key] && (this.canEditRights || !rightsFields.includes(key))));
    },
    actions() {
      return {
        ...this.states,
        updated: this.$gettext("Edited"),
        uploaded: this.$gettext("Uploaded"),
        linked: this.$gettext("Linked"),
        restored: this.$gettext("Restored"),
        replaced: this.$gettext("Replaced"),
        downloaded: this.$gettext("Downloaded"),
        upload_asset: this.$gettext("Submitted by agent"),
        create_asset_version: this.$gettext("New version from agent"),
      };
    },
  },
  watch: {
    canDownload(allowed) {
      if (!allowed) {
        this.clearPreview();
      }
    },
    // A new recipient, revised note or different version needs a fresh choice.
    reviewAgent() {
      this.shareWithAgent = false;
    },
    reviewNote() {
      this.shareWithAgent = false;
    },
    "asset.VersionUID"() {
      this.clearPreview();
      this.reviewNote = "";
      this.shareWithAgent = false;
    },
    asset(value) {
      this.form = metadata(value);
      this.clearPreview();
      this.discard = false;
      this.changeNote = "";
      this.reviewNote = "";
      this.replacement = null;
      this.confirmed = false;
      this.restore = null;
      this.section = "details";
      this.$refs.dialog.scrollTop = 0;
      this.$refs.panel.scrollTop = 0;
    },
    section() {
      this.shareWithAgent = false;
      this.restore = null;
      this.replacement = null;
      this.confirmed = false;
    },
    versioningOff() {
      this.confirmed = false;
      this.restore = null;
    },
  },
  mounted() {
    this.controller = new AbortController();
    this.$refs.dialog.showModal();
  },
  beforeUnmount() {
    this.controller.abort();
    this.$refs.dialog.close();
    this.clearPreview();
  },
  methods: {
    // referenceSummary distinguishes agent pins from the server's snapshot at submission.
    referenceSummary(refs) {
      const kit = refs.KitPinned
        ? this.$gettext("Pinned kit v%{n}", { n: refs.KitRevision })
        : this.$gettext("Kit at submission v%{n}", { n: refs.KitRevision });
      const parts = [refs.KitChanged ? this.$gettext("%{kit} (changed)", { kit }) : kit];
      if (refs.BriefRevision) {
        parts.push(refs.BriefChanged
          ? this.$gettext("Pinned brief v%{n} (changed)", { n: refs.BriefRevision })
          : this.$gettext("Pinned brief v%{n}", { n: refs.BriefRevision }));
      }
      return parts.join(" · ");
    },
    // Deep links select a tab only. Preview and review decisions require user action.
    openSubmission() {
      this.section = this.tabs.some((tab) => tab.id === "review") ? "review" : "details";
    },
    // generationLabel includes only the public model name for generated versions.
    generationLabel(version) {
      const model = displayName(version.AIModel);
      return model ? this.$gettext("AI-generated with %{model}", { model }) : this.$gettext("AI-generated");
    },
    campaignsFor,
    changeRights(key, value) {
      if (this.canEditRights && !this.busy && rightsFields.includes(key)) {
        this.form[key] = value;
      }
    },
    changeBrand(uid) {
      if (uid !== this.form.BrandID && campaignsFor(this.brands, this.form.BrandID).some((item) => item.UID === this.form.CampaignID)) {
        this.form.CampaignID = "";
      }
      this.form.BrandID = uid;
    },
    size: $util.formatBytes,
    date(value) {
      return value ? new Date(value).toLocaleString() : "—";
    },
    dismiss() {
      if (this.busy) {
        return;
      }
      if (this.dirty || this.changeNote || this.reviewNote || this.replacement) {
        this.discard = true;
        this.$nextTick(() => this.$refs.dialog?.querySelector(".notice.actions")?.scrollIntoView?.({ block: "nearest" }));
      } else {
        this.$emit("close");
      }
    },
    async run(action) {
      if (this.busy) {
        return;
      }
      this.busy = true;
      this.error = "";
      this.notice = "";
      try {
        const result = await action(this.controller.signal);
        if (result && !this.controller.signal.aborted) {
          this.$emit("change", result.status === 204 ? null : result);
          this.notice = this.$gettext("Changes saved.");
        }
      } catch (error) {
        this.error = assetError(error);
      } finally {
        this.busy = false;
      }
    },
    save() {
      if (this.editable && this.dirty && !this.rightsError) {
        this.run((signal) => updateAsset(this.asset, this.changes, signal));
      }
    },
    // decide consumes the opt-in once and pins it to the reviewed revision.
    decide(state) {
      const decision = state === "approved" || state === "rejected";
      if (this.busy || this.dirty || this.section !== "review" || (state !== "draft" && rightsStatus(this.asset)) ||
        (decision ? !this.canApprove : !this.editable)) {
        return;
      }
      const changes = { ApprovalState: state, ChangeNote: this.reviewNote };
      if (decision && this.shareWithAgent && this.reviewAgent) {
        changes.ShareWithAgent = true;
        changes.ReviewVersionUID = this.asset.VersionUID;
      }
      this.shareWithAgent = false;
      this.run((signal) => updateAsset(this.asset, changes, signal));
    },
    selectReplacement(event) {
      this.replacement = event.target.files[0];
      this.confirmed = false;
      this.restore = null;
    },
    replace() {
      if (this.asset.CanRestore && !this.dirty && this.replacement && (!this.versioningOff || this.confirmed)) {
        this.run((signal) => uploadAsset(this.replacement, { signal, asset: this.asset, note: this.changeNote, replaceCurrent: this.versioningOff }));
      }
    },
    restoreVersion() {
      if (this.asset.CanRestore && !this.dirty && this.restore) {
        this.run((signal) => restoreAsset(this.asset, this.restore, signal, this.versioningOff));
      }
    },
    download(version = null) {
      this.run(async (signal) => {
        const blob = await assetBlob(this.asset, signal, version);
        if (!signal.aborted) {
          saveAs(blob, fileName((version || this.asset).FileName));
        }
      });
    },
    // Reuse the authorized preview for the selected revision. No original
    // file or update request is needed to move from comparison to review.
    openCompared(asset, preview, review) {
      if (!this.canDownload || !this.asset.CanCompare || asset.UID !== this.asset.UID ||
        asset.VersionUID !== this.asset.VersionUID || preview?.type !== "image/png") {
        return;
      }
      this.clearPreview();
      this.preview = URL.createObjectURL(preview);
      this.section = review && this.canApprove ? "review" : "details";
    },
    showPreview() {
      if (!this.canPreview || this.preview) {
        return;
      }
      const { UID, VersionUID, MimeType } = this.asset;
      this.run(async (signal) => {
        const blob = await assetBlob(this.asset, signal);
        if (!signal.aborted && this.canPreview && UID === this.asset.UID && VersionUID === this.asset.VersionUID && MimeType === this.asset.MimeType) {
          this.preview = URL.createObjectURL(blob.slice(0, blob.size, MimeType));
        }
      });
    },
    previewFailed(event) {
      if (event.target.getAttribute("src") === this.preview) {
        this.clearPreview();
        this.error = this.$gettext("Preview unavailable");
      }
    },
    clearPreview() {
      this.actualSize = false;
      if (this.preview) {
        URL.revokeObjectURL(this.preview);
      }
      this.preview = "";
    },
  },
};
</script>
<style scoped>
:global(html:has(.managed-inspector[open])) { overflow: hidden; }
.managed-inspector {
  --fill: rgba(var(--v-theme-on-surface), 0.065);
  --divider: rgba(var(--v-theme-on-surface), 0.1);
  margin: 0;
  inset-inline-start: auto;
  inset-inline-end: 0;
  width: min(460px,100vw);
  height: 100dvh;
  max-width: none;
  max-height: none;
  padding: 0;
  border: 0;
  background: rgb(var(--v-theme-surface));
  color: rgb(var(--v-theme-on-surface));
  font: 400 15px/1.45 var(--library-font);
  letter-spacing: -0.012em;
  box-shadow: 0 0 54px #0002;
  overflow-y: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  user-select: text;
}
.managed-inspector::backdrop { background: rgba(12, 15, 18, .24); }
.panel { padding: 26px clamp(18px,3vw,28px) max(40px,env(safe-area-inset-bottom)); }
header, .file-summary, .tabs, .actions, button { display: flex; gap: 10px; align-items: center; }
header, .file-summary { justify-content: space-between; margin-block-end: 20px; }
.heading { min-width: 0; }
h2 { margin: 4px 0; font: 630 24px/1.15 var(--library-font); letter-spacing: -0.04em; }
h3 { margin-top: 24px; font-size: 17px; font-weight: 600; letter-spacing: -0.03em; }
.eyebrow, p, small, dt, .notice { font-size: 13px; opacity: 0.73; }
.file-summary { font-size: 14px; flex-wrap: wrap; }
.file-summary span { flex: 1; min-width: 0; }
.file-summary:has(.preview-toggle) span { flex-basis: 100%; }
.file-summary:has(.preview-toggle) button { flex: 1; padding-inline: 8px; min-height: 42px; }
small { display: block; margin-top: 2px; }
.preview-stage {
  display: flex;
  flex-direction: column;
  min-height: 0;
  gap: 10px;
  padding: 10px;
  background: var(--fill);
  border-radius: 14px;
  height: clamp(230px, 42dvh, 440px);
  margin-block-end: 16px;
}
.preview-scale { display: flex; align-self: center; padding: 3px; background: var(--fill); border-radius: 12px; }
.preview-scale button { background: transparent; min-height: 34px; font-size: 13px; padding: 0 12px; }
.preview-scale button[aria-pressed="true"] { background: rgb(var(--v-theme-surface)); box-shadow: 0 1px 4px #0002; }
.preview-media { flex: 1; min-height: 0; display: flex; overflow: auto; border-radius: 7px; }
.preview-media:focus-visible { outline: 2px solid currentColor; }
.preview-media img, .preview-media video { flex: none; display: block; margin: auto; max-width: 100%; max-height: 100%; }
.preview-media video { width: 100%; }
.preview-media.actual img { max-width: none; max-height: none; }
@media (min-width: 920px) {
  .managed-inspector.with-preview { width: 100%; overflow: hidden; }
  .with-preview .panel { width: 460px; margin-inline-start: auto; box-sizing: border-box; height: 100%; overflow-y: auto; overscroll-behavior: contain; }
  .preview-stage {
    position: absolute;
    inset: 0;
    inset-inline-end: 460px;
    height: auto;
    margin: 0;
    padding: 24px;
    gap: 18px;
    border-radius: 0;
  }
}
button {
  min-height: 39px;
  padding: 0 14px;
  font: 560 14px/1.25 var(--library-font);
  gap: 6px;
  justify-content: center;
  border-radius: 11px;
  background: var(--fill);
}
.icon { border-radius: 50%; padding: 0; width: 39px; flex: none; }
.mdi { font-size: 18px; }
button.action-filled { color: rgb(var(--v-theme-surface)); background: rgb(var(--v-theme-on-surface)); }
button:disabled { opacity: 0.54; cursor: default; }
button:enabled:hover { opacity: 0.82; }
:is(input, textarea, button):focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
.tabs { padding: 4px; background: var(--fill); border-radius: 13px; margin-block: 20px; gap: 2px; }
.tabs button { background: transparent; min-height: 35px; flex: 1; font-size: 13px; padding: 0 5px; }
.tabs button[aria-pressed="true"] { background: rgb(var(--v-theme-surface)); box-shadow: 0 1px 4px #0002; }
.actions { flex-wrap: wrap; gap: 8px; }
fieldset { display: grid; border: none; gap: 14px; min-width: 0; }
label { display: grid; gap: 4px; font-size: 13px; font-weight: 550; min-width: 0; }
input, textarea {
  font-size: 15px;
  font-weight: 400;
  width: 100%;
  min-width: 0;
  min-height: 40px;
  padding: 8px 10px;
  color: inherit;
  background-color: var(--fill);
  border-radius: 10px;
}
textarea { resize: vertical; }
.group { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 9px 14px; font-size: 13px; margin-top: 22px; }
dd { text-align: end; }
dl.submission { grid-template-columns: minmax(0, 42%) minmax(0, 1fr); gap: 3px 12px; margin: -6px 0 16px; }
.submission dd { min-width: 0; font-weight: 550; }
.notice { margin-bottom: 14px; padding: 12px; border-radius: 12px; background: var(--fill); }
.reference-warning { border-inline-start: 3px solid #e79b14; opacity: 1; }
.overwrite-warning {
  padding: 12px;
  border-radius: 12px;
  border-inline-start: 3px solid rgb(var(--v-theme-error));
  background: rgba(var(--v-theme-error), 0.08);
  opacity: 1;
}
.confirm-overwrite { display: flex; align-items: center; gap: 9px; cursor: pointer; }
.confirm-overwrite input { appearance: auto; width: 17px; height: 17px; min-height: 0; flex: none; }
.share-note {
  grid-template-columns: 20px minmax(0, 1fr);
  gap: 10px;
  min-height: 44px;
  padding: 12px;
  border-radius: 12px;
  background: var(--fill);
  cursor: pointer;
  font-size: 14px;
}
.share-note input { appearance: auto; width: 18px; height: 18px; min-height: 0; margin-top: 2px; padding: 0; }
.share-note small { font-weight: 400; }
.option-rights + fieldset { margin-top: 14px; }
article { padding: 13px 0; border-bottom: 1px solid var(--divider); }
article .actions, article p { margin-top: 8px; }
@media (pointer: coarse) {
  input, textarea { font-size: 16px; }
}
@media (prefers-reduced-motion: no-preference) {
  .managed-inspector[open] { animation: show-panel 180ms ease-out; }
  @keyframes show-panel {
    from { opacity: 0.6; transform: translateX(20px); }
  }
}
</style>

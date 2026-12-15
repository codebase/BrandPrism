<template>
  <section class="workspace-members" :aria-label="$gettext('Members')">
    <header>
      <h2 v-if="!embedded" id="members-title">{{ $gettext("Members") }}</h2>
      <span v-if="loaded && plan.writable && plan.seats" class="member-count">{{ $gettext("%{used} of %{total} seats", { used: members.length, total: plan.seats }) }}</span>
      <button v-if="canAdd && !editing && !invitation" type="button" class="add-member" :disabled="busy" @click="start">
        <i class="mdi mdi-plus" aria-hidden="true"></i>{{ $gettext("Invite Member") }}
      </button>
    </header>
    <p v-if="!secure">{{ $gettext("Use HTTPS or localhost to manage members.") }}</p>
    <section v-else-if="invitation" class="invitation" aria-labelledby="invitation-title" @keydown.esc="dismiss">
      <h3 id="invitation-title" ref="invitationTitle" tabindex="-1">{{ $gettext("One-Time Activation Code") }}</h3>
      <p>{{ $gettext("Share this code and username privately with the recipient. No email was sent.") }}</p>
      <code class="activation-url">{{ activationURL }}</code>
      <strong><bdi>{{ invitation.username }}</bdi></strong> · {{ roleLabel(invitation.role) }}
      <code dir="ltr" class="text-selectable" translate="no">{{ invitation.activationCode }}</code>
      <p>{{ $gettext("Open the invitation address and set a personal password. This code can only be used once.") }}</p>
      <footer>
        <time :datetime="invitation.expiresAt">{{ $gettext("Expires %{time}", { time: expiry }) }}</time>
        <button type="button" class="submit dismiss" @click="dismiss">{{ $gettext("Done") }}</button>
      </footer>
      <small>{{ $gettext("Once closed, this code cannot be shown again. Use New Code to replace it.") }}</small>
    </section>
    <p v-else-if="plan.writable && full">{{ $gettext("All seats are in use. Remove a member or choose a larger plan to add someone.") }}</p>
    <form v-if="editing && canAdd" @submit.prevent="add">
      <div class="fields">
        <label>{{ $gettext("Username") }}
          <input ref="username" v-model="username" name="username" autocomplete="off" autocapitalize="none" spellcheck="false" required maxlength="30" :disabled="busy" />
        </label>
        <label v-if="plan.advanced">{{ $gettext("Role") }}
          <span class="asset-picker">
            <select v-model="role" name="role" :disabled="busy">
              <option value="contributor">{{ $gettext("Contributor") }}</option>
              <option value="reviewer">{{ $gettext("Reviewer") }}</option>
            </select>
          </span>
        </label>
      </div>
      <p>{{ $gettext("Use 3–30 lowercase letters, digits, hyphens or underscores. Start with a letter and end with a letter or digit.") }}</p>
      <p>{{ $gettext("You’ll receive a one-time code to share privately.") }}</p>
      <footer>
        <button type="button" :disabled="busy" @click="cancel">{{ $gettext("Cancel") }}</button>
        <button class="submit" type="submit" :disabled="busy || !valid">{{ $gettext("Create Invitation") }}</button>
      </footer>
    </form>
    <p v-if="error" class="member-error" role="alert">{{ error }}</p>
    <p v-else-if="!invitation && (notice || busy)" role="status">{{ busy ? $gettext("Updating members…") : notice }}</p>
    <ul v-if="loaded">
      <li v-for="item in members" :key="item.uid">
        <div class="identity">
          <strong><bdi>{{ item.username }}</bdi></strong>
          <small>{{ roleLabel(item.role) }}</small>
          <small v-if="item.pending" class="pending">{{ $gettext("Awaiting Activation") }}</small>
        </div>
        <template v-if="secure && !invitation">
          <footer v-if="item.canRemove && removing === item.uid">
            <span>{{ $gettext("Revoke this member’s access?") }}</span>
            <button type="button" :disabled="busy" @click="removing = ''">{{ $gettext("Cancel") }}</button>
            <button type="button" class="revoke" :disabled="busy" @click="remove(item)">{{ $gettext("Revoke Access") }}</button>
          </footer>
          <footer v-else-if="canReissue(item) && reissuing === item.uid">
            <span>{{ $gettext("Replace the current code? It will stop working immediately.") }}</span>
            <button type="button" :disabled="busy" @click="reissuing = ''">{{ $gettext("Cancel") }}</button>
            <button class="replace" type="button" :disabled="busy" @click="reissue(item)">{{ $gettext("Replace Code") }}</button>
          </footer>
          <footer v-else-if="item.canRemove || canReissue(item)">
            <button v-if="canReissue(item)" type="button" class="new-code" :disabled="busy || editing" :aria-label="$gettext('New Code for %{user}', { user: item.username })" @click="confirm(item.uid, true)">{{ $gettext("New Code") }}</button>
            <button v-if="item.canRemove" type="button" class="remove" :disabled="busy || editing" :aria-label="$gettext('Remove %{user}', { user: item.username })" @click="confirm(item.uid, false)">{{ $gettext("Remove") }}</button>
          </footer>
        </template>
      </li>
    </ul>
  </section>
</template>

<script>
import api from "common/api";
import { secureOrigin } from "page/settings/backup.vue";

// Handle non-success bodies locally, outside the shared debug error logger.
async function invite(url, member, signal) {
  const { status, data } = await api.post(url, member, { signal, validateStatus: () => true });
  if (status !== 201) {
    throw Object.assign(new Error("Invitation failed"), { status });
  }
  return data;
}

export default {
  name: "WorkspaceMembers",
  props: {
    embedded: { type: Boolean, default: false },
    plan: { type: Object, required: true },
  },
  emits: ["count"],
  data() {
    return {
      secure: secureOrigin(window.location),
      members: [], loaded: false, editing: false, removing: "",
      username: "", role: "contributor", reissuing: "",
      invitation: null, expiryTimer: null,
      request: null, notice: "", error: "",
    };
  },
  computed: {
    // The shareable URL never contains the username or the secret code.
    activationURL() {
      return new URL(this.$router.resolve({ name: "login", query: { invite: "1" } }).href, window.location.origin).href;
    },
    busy() {
      return !!this.request;
    },
    full() {
      return this.plan.seats > 0 && this.members.length >= this.plan.seats;
    },
    canAdd() {
      return this.loaded && this.plan.writable && this.secure && !this.full;
    },
    valid() {
      return /^[a-z][a-z0-9_-]{1,28}[a-z0-9]$/.test(this.username);
    },
    expiry() {
      return this.invitation ? new Date(this.invitation.expiresAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "";
    },
  },
  mounted() {
    window.addEventListener("pagehide", this.hide);
    this.update();
  },
  beforeUnmount() {
    window.removeEventListener("pagehide", this.hide);
    this.hide();
  },
  methods: {
    roleLabel(role) {
      return {
        admin: this.$gettext("Admin"),
        asset_admin: this.$gettext("Asset Admin"),
        contributor: this.$gettext("Contributor"),
        reviewer: this.$gettext("Reviewer"),
      }[role] || role;
    },
    start() {
      this.editing = true;
      this.removing = "";
      this.reissuing = "";
      this.notice = "";
      this.error = "";
      this.$nextTick(() => this.$refs.username?.focus());
    },
    cancel() {
      this.editing = false;
      this.removing = "";
      this.reissuing = "";
      this.username = "";
      this.role = "contributor";
    },
    confirm(uid, replace) {
      this.reissuing = replace ? uid : "";
      this.removing = replace ? "" : uid;
    },
    hide() {
      this.request?.abort();
      this.dismiss();
    },
    dismiss() {
      clearTimeout(this.expiryTimer);
      this.invitation = null;
      this.notice = "";
    },
    showInvitation(data, member) {
      const remaining = Date.parse(data?.expiresAt) - Date.now();
      if (data?.username !== member.username || data.role !== member.role ||
          typeof data.activationCode !== "string" || !/^[a-f0-9]{48}$/.test(data.activationCode) || !(remaining > 0)) {
        this.error = this.$gettext("The code is unavailable. Check the member list and choose New Code if activation is pending.");
        return;
      }
      this.invitation = { username: data.username, role: data.role, activationCode: data.activationCode, expiresAt: data.expiresAt };
      this.expiryTimer = setTimeout(() => {
        this.dismiss();
        this.notice = this.$gettext("The invitation expired. Choose New Code to send a replacement.");
      }, Math.min(remaining, 2147483647));
      this.$nextTick(() => this.$refs.invitationTitle?.focus());
    },
    async update(change, member) {
      if (this.busy) {
        return;
      }
      const request = new AbortController();
      this.request = request;
      this.notice = "";
      this.error = "";
      let listing = !change;
      try {
        if (change) {
          const response = await change(request.signal);
          if (request.signal.aborted) {
            return;
          }
          this.cancel();
          listing = true;
          if (member) {
            this.showInvitation(response, member);
          } else {
            this.notice = this.$gettext("Workspace access updated.");
          }
        }
        const { data } = await api.get("workspace/members", { signal: request.signal });
        if (!request.signal.aborted) {
          if (!Array.isArray(data)) {
            throw new Error("Invalid member list");
          }
          this.members = data;
          this.loaded = true;
          this.$emit("count", data.length, data.filter((item) => item.role === "reviewer").length, !!change);
        }
      } catch (error) {
        if (!request.signal.aborted) {
          if (listing) {
            this.loaded = false;
            this.error = this.$gettext("Could not load the member list. Refresh this page to check access.");
          } else if (this.reissuing) {
            this.error = this.$gettext("Could not issue a new code. Refresh the list to see if this account is already active.");
          } else if (error.status === 409 || error.response?.status === 409) {
            this.error = this.$gettext("Check that the username and a seat are still available.");
          } else {
            this.error = this.$gettext("Could not update this member. Check the account details and try again.");
          }
        }
      } finally {
        this.request = null;
      }
    },
    add() {
      if (!this.canAdd || !this.editing || !this.valid || this.busy) {
        return;
      }
      const role = this.plan.advanced && this.role === "reviewer" ? "reviewer" : "contributor";
      const member = { username: this.username, role };
      return this.update((signal) => invite("workspace/members", member, signal), member);
    },
    canReissue(item) {
      return this.secure && this.plan.writable && item.pending === true && item.canRemove && !!item.uid;
    },
    reissue(item) {
      if (this.canReissue(item) && this.reissuing === item.uid && !this.invitation) {
        const url = "workspace/members/" + encodeURIComponent(item.uid) + "/invite";
        return this.update((signal) => invite(url, {}, signal), item);
      }
    },
    remove(item) {
      if (this.secure && item.canRemove && item.uid && this.removing === item.uid) {
        return this.update((signal) => api.delete("workspace/members/" + encodeURIComponent(item.uid), { signal }));
      }
    },
  },
};
</script>

<style scoped>
.workspace-members { margin: 30px 0 0; }
header, footer, li { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
header { padding-bottom: 12px; }
h2 { font-size: 24px; font-weight: 640; line-height: 1.2; letter-spacing: -0.04em; }
.identity { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; overflow-wrap: anywhere; }
.member-count, small, p { color: var(--muted); font-size: 14px; }
p { margin: 8px 0; }
.member-error { color: rgb(var(--v-theme-error)); }
ul { padding: 0; }
li { padding: 12px 0; border-bottom: 1px solid var(--rule); }
button, input, select { font: inherit; font-size: 14px; color: inherit; background-color: var(--fill); border-radius: 10px; padding-inline: 13px; min-height: 37px; }
button { font-weight: 550; }
button:disabled { opacity: 0.5; }
.add-member, footer, .remove { margin-inline-start: auto; }
.remove { background: transparent; }
.submit { background: var(--ink); color: rgb(var(--v-theme-background)); }
.revoke { background: #bd3829; color: white; }
form, .invitation { border: 1px solid var(--rule); padding: 16px; border-radius: 16px; margin-bottom: 12px; }
.invitation { overflow-wrap: anywhere; }
.invitation h3 { font-size: 17px; font-weight: 620; letter-spacing: -0.02em; }
.invitation code { display: block; padding: 12px; border-radius: 10px; background: var(--fill); margin: 12px 0; font-size: 16px; user-select: all; }
.invitation time { margin-inline-end: auto; font-size: 14px; }
.invitation small { display: block; margin-top: 12px; }
.pending { background: var(--fill); border-radius: 12px; padding: 2px 9px; }
.fields { display: flex; flex-wrap: wrap; gap: 12px; margin-bottom: 14px; }
label { display: grid; gap: 5px; font-size: 14px; font-weight: 560; min-width: 0; flex: 1 0 160px; }
input, select { min-width: 0; width: 100%; font-weight: 400; }
select { padding-inline-end: 36px; }
option { background: rgb(var(--v-theme-background)); }
footer { justify-content: flex-end; }
@container (max-width: 550px) {
  input, select { font-size: 16px; }
}
</style>

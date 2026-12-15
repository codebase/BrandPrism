<template>
  <div class="admin-members">
    <p>{{ $gettext("Invite people to your library. Each member gets a personal account and can connect their own sign-in methods.") }}</p>
    <workspace-members :plan="plan" embedded />
  </div>
</template>
<script>
import WorkspaceMembers from "component/workspace/members.vue";

export default {
  name: "AdminMembers",
  components: { WorkspaceMembers },
  computed: {
    // The server enforces the current plan and validates every role and invitation.
    plan() {
      const workspace = this.$config.values?.workspace;
      return workspace?.hosted ? workspace : { advanced: true, writable: !this.$config.values?.readonly, seats: 0 };
    },
  },
};
</script>
<style scoped>
.admin-members { --muted: var(--faint); }
.admin-members > p { color: var(--muted); line-height: 1.5; }
.admin-members :deep(.workspace-members) { margin-top: 16px; }
.admin-members :deep(.workspace-members ul) { margin: 0; }
.admin-members :deep(.workspace-members .add-member) { color: white; background: var(--accent); }
.admin-members :deep(button:focus-visible) { outline: 3px solid var(--accent); outline-offset: 3px; }
</style>

// canManageSignIn gates administration links and deep links before loading any private data.
// The server rechecks the same access on every request.
export function canManageSignIn(config, session, staticDemo) {
  return Boolean(
    !staticDemo && !config.values?.staticDemo &&
    ["local", "default", "ldap", "oidc", "social"].includes(session.getProvider?.()) &&
    session.isSuperAdmin() && !session.hasScope() && session.isAuthenticated() && !session.user?.BasePath &&
    !config.isPublic() && !config.isDemo() && !config.isPortal() &&
    config.values.disable?.settings === false && config.feature("settings") && config.allow("config", "manage")
  );
}

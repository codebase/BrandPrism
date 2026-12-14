import { canReadBrands } from "common/saved-brands";
import { rightsStatus } from "common/managed-assets";

// The guide opens editing tools. A route parameter must never bypass their gates.
export function canGuideSetup(config, session, demo) {
  return Boolean(session?.user?.UID && !session.user.BasePath && session.isAdmin() && session.isAuthenticated() && !session.hasScope() &&
    !demo && !config.values.readonly && !config.isPublic() && !config.isDemo() && !config.isPortal() &&
    canReadBrands(config, demo) && config.feature("edit") && config.feature("upload") && !config.insufficientStorage() &&
    config.allow("brands", "create") && config.allow("brands", "update") && config.allow("assets", "create"));
}

// This is a progress indicator. The server controls eligibility and approval.
export function approvedLogo(asset, brandUID) {
  return Boolean(brandUID && asset?.UID && asset.BrandID === brandUID && asset.VersionUID &&
    ["image", "vector"].includes(asset.Type) && ["approved", "published"].includes(asset.ApprovalState) &&
    !asset.DeletedAt && !rightsStatus(asset));
}

export function logoReady(asset, brandUID) {
  return approvedLogo(asset, brandUID) && Boolean(asset.License?.trim());
}

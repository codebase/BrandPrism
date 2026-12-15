import $api from "common/api";
import $util from "common/util";
import { $gettext } from "common/gettext";
import { zipArchive } from "common/brand-kit";
import { onBeforeUnmount, ref } from "vue";

export function assetStates() {
  return {
    draft: $gettext("Draft"),
    in_review: $gettext("In Review"),
    approved: $gettext("Approved"),
    rejected: $gettext("Rejected"),
  };
}

export function assetFilters(query = {}) {
  const string = (value) => (typeof value === "string" ? value.trim() : "");
  const status = string(query.status);
  return {
    q: string(query.q),
    brand: string(query.brand),
    campaign: string(query.campaign),
    ...(string(query.collectionID) ? { collectionID: string(query.collectionID) } : {}),
    ...(string(query.folder) ? { folder: string(query.folder) } : {}),
    status: Object.hasOwn(assetStates(), status) ? status : "",
  };
}

export const pageSize = 50;

export async function findAssets(filter, signal, offset = 0) {
  const params = { count: pageSize, offset };
  if (filter.q) {
    params.q = filter.q;
  }
  if (filter.brand) {
    params.brand_id = filter.brand;
  }
  if (filter.campaign) {
    params.campaign_id = filter.campaign;
  }
  if (filter.status) {
    params.approval_state = filter.status;
  }
  if (filter.collectionID) {
    params.collection_id = filter.collectionID;
  }
  if (filter.folder) {
    params.folder = filter.folder;
  }
  if (filter.photo) {
    params.photo_uid = filter.photo;
  }
  const { data } = await $api.get("assets", { params, signal });
  return data || [];
}

export function recordPath(asset) {
  return "assets/" + encodeURIComponent(asset.UID);
}

export function versioningDisabled(config) {
  return config.getSettings?.()?.features?.disableAssetVersioning === true;
}

export async function uploadAsset(file, options = {}) {
  const { asset, brandID, campaignID, note, signal, onUploadProgress, replaceCurrent } = options;
  const form = new FormData();
  form.append("file", file);
  if (asset) {
    form.append("Version", String(asset.Version));
    if (replaceCurrent === true) {
      form.append("ReplaceCurrent", "true");
    }
    if (note) {
      form.append("ChangeNote", note);
    }
  } else if (brandID) {
    form.append("BrandID", brandID);
    if (campaignID) {
      form.append("CampaignID", campaignID);
    }
  }
  const url = asset ? recordPath(asset) + "/versions" : "assets";
  const { data } = await $api.post(url, form, { signal, onUploadProgress });
  return data;
}

export async function updateAsset(asset, changes, signal) {
  const { data, status } = await $api.put(recordPath(asset), { ...changes, Version: asset.Version }, { signal });
  return status === 204 ? { status } : data;
}

export async function restoreAsset(asset, version, signal, replaceCurrent = false) {
  const url = recordPath(asset) + "/versions/" + encodeURIComponent(version.UID) + "/restore";
  const body = { Version: asset.Version };
  if (replaceCurrent === true) {
    body.ReplaceCurrent = true;
  }
  const { data } = await $api.post(url, body, { signal });
  return data;
}

// Both limits include the entire stated UTC day. A missing limit is open-ended.
export function rightsStatus(asset, day = new Date().toISOString().slice(0, 10)) {
  if (asset.ExpiresAt && asset.ExpiresAt.slice(0, 10) < day) {
    return "expired";
  }
  return asset.StartsAt && asset.StartsAt.slice(0, 10) > day ? "upcoming" : "";
}

export function expired(asset) {
  return rightsStatus(asset) === "expired";
}

export function rightsNotice(asset, day) {
  switch (rightsStatus(asset, day)) {
    case "expired":
      return $gettext("Usage rights expired on %{date} (UTC).", { date: asset.ExpiresAt });
    case "upcoming":
      return $gettext("Usage rights start on %{date} (UTC).", { date: asset.StartsAt });
    default:
      return "";
  }
}

// Keep open lists and inspectors in sync with the UTC day without polling the API.
export function useRightsDay() {
  const day = ref("");
  let timer;
  function refresh() {
    const now = new Date();
    day.value = now.toISOString().slice(0, 10);
    timer = setTimeout(refresh, Date.parse(day.value) + 86400000 - now.getTime());
  }
  refresh();
  onBeforeUnmount(() => clearTimeout(timer));
  return day;
}

export function fileName(value) {
  const safe = $util.stripBidiControls(value || "").replace(/[\\/:*?"<>|]/g, "_").trim().replace(/^\.+|[. ]+$/g, "");
  return /^(?:aux|prn|con|nul|com\d|lpt\d)(?:\.|$)/i.test(safe) ? "_" + safe : safe || "file";
}

export async function assetBlob(asset, signal, version = null, approved = false) {
  const historical = version && version.UID !== asset.VersionUID;
  if (!asset.CanDownload || rightsStatus(asset) || (historical && !asset.CanDownloadHistory) ||
    (approved && (historical || !["approved", "published"].includes(asset.ApprovalState)))) {
    throw new Error("Asset unavailable for download");
  }
  const params = { version: version?.UID || asset.VersionUID };
  if (approved) {
    params.approved = true;
    if (asset.ApprovalState === "published") {
      params.allow_published = true;
    }
  }
  const { data } = await $api.get(recordPath(asset) + "/download", { params, signal, responseType: "blob" });
  if (rightsStatus(asset)) {
    throw new Error("Usage rights changed during download");
  }
  return data;
}

// This ZIP is assembled in the browser, with the server revalidating approval and
// the selected version for each member. Never silently export a partial kit.
export const archiveLimit = 100 * 1024 * 1024;

export function eligibleForKit(assets, day) {
  return assets.length > 0 && assets.every((a) => a.ApprovalState === "approved" && a.VersionUID && a.CanDownload && !rightsStatus(a, day));
}

export async function approvedKit(assets, signal) {
  if (!eligibleForKit(assets) || assets.reduce((sum, a) => sum + a.FileSize, 0) > archiveLimit) {
    throw new Error("Invalid selection");
  }
  let bytes = 0;
  const files = Object.create(null);
  const names = new Set();
  for (const asset of assets) {
    const blob = await assetBlob(asset, signal, null, true);
    bytes += blob.size;
    if (bytes > archiveLimit || asset.FileSize !== blob.size) {
      throw new Error("Unexpected file size");
    }
    const name = fileName(asset.FileName);
    let candidate = name;
    let n = 1;
    while (names.has(candidate.toLowerCase())) {
      candidate = ++n + "-" + name;
    }
    names.add(candidate.toLowerCase());
    files[candidate] = new Uint8Array(await blob.arrayBuffer());
  }
  if (!eligibleForKit(assets)) {
    throw new Error("Usage rights changed during export");
  }
  return zipArchive(files);
}

export function assetError(error) {
  switch (error.response?.status) {
    case 403:
      return $gettext("You don't have permission for this action.");
    case 404:
      return $gettext("The file is no longer available.");
    case 409:
      return $gettext("This action conflicts with the current file or its version settings. Refresh the page before trying again.");
    case 413:
      return $gettext("This file exceeds the server upload limit.");
    default:
      return $gettext("The action could not be completed. Please try again.");
  }
}

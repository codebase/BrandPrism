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

// An empty header means end of list. Only older servers omit it entirely.
export async function findAssetPage(filter, signal, offset = 0, cursor = "") {
  const params = cursor ? { count: pageSize, cursor } : { count: pageSize, offset };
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
  const { data, headers } = await $api.get("assets", { params, signal });
  if (!Array.isArray(data) || data.length > pageSize) {
    throw new Error("Invalid asset page");
  }
  const next = headers?.["x-next-cursor"] ?? headers?.["X-Next-Cursor"] ?? headers?.get?.("X-Next-Cursor");
  if (cursor && next === cursor) {
    throw new Error("Unchanged asset cursor");
  }
  return { rows: data, cursor: next || "", more: next == null ? data.length === pageSize : Boolean(next) };
}

export async function findAssets(filter, signal, offset = 0) {
  return (await findAssetPage(filter, signal, offset)).rows;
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

// Validate ordered receipts before attributing successes. A lost response is
// ambiguous: retrying as individual PUTs could apply the same edit twice.
export async function updateAssetBatch(items, signal) {
  const { data } = await $api.put("assets/batch", { Items: items }, { signal });
  const results = data?.Results;
  if (!Array.isArray(results) || results.length !== items.length ||
    results.some((row, i) => row?.UID !== items[i].UID || !Number.isInteger(row.Status))) {
    throw new Error("Invalid batch receipt");
  }
  return results;
}

// Admit the first file alone before starting a second worker. Large bodies
// have the staging budget to themselves. Never queue a request per file.
// Returning false stops new uploads while allowing in-flight files to finish.
export async function uploadFiles(files, signal, upload, report) {
  let index = 0;
  let complete = 0;
  let stopped = false;
  const small = (file) => file.size <= 16 * 1024 * 1024;
  const active = new Map();
  async function send() {
    const position = index++;
    const update = (fraction = 0) => {
      if (!signal.aborted && active.has(position)) {
        active.set(position, fraction);
        report(complete + 1, (complete + [...active.values()].reduce((sum, n) => sum + n, 0)) / files.length);
      }
    };
    active.set(position, 0);
    update();
    try {
      if ((await upload(files[position], update)) === false) {
        stopped = true;
      }
    } finally {
      active.delete(position);
      complete++;
    }
  }
  async function worker() {
    while (!stopped && !signal.aborted && index < files.length && small(files[index])) {
      await send();
    }
  }
  while (!stopped && !signal.aborted && index < files.length) {
    if (!index || !small(files[index])) {
      await send();
    } else {
      await Promise.all([worker(), worker()]);
    }
  }
  return complete;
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

export function storageFull(error) {
  return error?.response?.status === 507 && error.response.data?.details === "storage_full";
}

export function assetError(error) {
  if (storageFull(error)) {
    return $gettext("Server storage is full. Ask an administrator to free up space, then try again.");
  }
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

import api from "common/api";

export function canReadBrands(config, demo) {
  return !demo && !config.values?.demo && !config.values?.public && config.allow("brands", "view") && config.allow("assets", "search");
}

// Load complete pages so names and campaign choices remain stable across library filters.
export async function savedBrands(signal) {
  const rows = [];
  const count = 100;
  while (!signal.aborted) {
    const { data } = await api.get("brands", { params: { count, offset: rows.length }, signal });
    if (!Array.isArray(data)) {
      throw new Error("Unexpected brand response");
    }
    rows.push(...data);
    if (data.length < count) {
      break;
    }
  }
  return rows;
}

export function brandPath(uid) {
  return "brands/" + encodeURIComponent(uid);
}

// A stale or ambiguous URL must not open another client's identity.
export function selectedBrand(items, requested) {
  if (requested === undefined) {
    return items.length === 1 ? items[0] : null;
  }
  return typeof requested === "string" && requested ? items.find(item => item.UID === requested) || null : null;
}

// Keep brand context between category pages. Never forward setup actions or search terms.
export function brandRoute(section, uid) {
  const name = "brand_" + section;
  return typeof uid === "string" && uid ? { name, query: { brand: uid } } : { name };
}

export function canDownloadIdentity(config) {
  const download = config.getSettings?.()?.download || config.values?.settings?.download;
  return !config.values?.demo && !config.values?.public && config.feature("download") && config.allow("assets", "download") &&
    !download?.disabled && download?.originals !== false;
}

export function savedName(items, uid) {
  return items.find((item) => item.UID === uid)?.Name || uid;
}

export function campaignsFor(brands, uid) {
  return brands.find((brand) => brand.UID === uid)?.Campaigns || [];
}

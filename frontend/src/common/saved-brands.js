import api from "common/api";

export function canReadBrands(config, demo) {
  return !demo && !config.values?.public && config.allow("brands", "view") && config.allow("assets", "search");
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

export function savedName(items, uid) {
  return items.find((item) => item.UID === uid)?.Name || uid;
}

export function campaignsFor(brands, uid) {
  return brands.find((brand) => brand.UID === uid)?.Campaigns || [];
}

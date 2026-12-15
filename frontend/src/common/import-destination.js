import $api from "common/api";

const digest = /^[a-f0-9]{64}$/;

// Omit brandID to browse all visible collections. An empty ID means unassigned.
export async function collections({ brandID, signal } = {}) {
  const result = [], seen = new Set(), count = 500;
  for (;;) {
    const { data } = await $api.get("assets/import/collections", {
      params: { brand_id: brandID, count, offset: result.length }, signal,
    });
    if (!Array.isArray(data) || data.length > count) {
      throw new Error("Invalid collection list");
    }
    for (const item of data) {
      if (typeof item?.UID !== "string" || !item.UID || seen.has(item.UID) || typeof item.Name !== "string" ||
          !item.Name || (brandID !== undefined && (item.BrandID || "") !== brandID)) {
        throw new Error("Invalid collection list");
      }
      seen.add(item.UID);
      result.push(item);
    }
    if (data.length < count) {
      return result;
    }
  }
}

// A missing filter browses all visible folders. A blank ID selects unassigned records.
export async function destinations({ brandID, campaignID, signal } = {}) {
  const { data } = await $api.get("assets/import/folders", {
    params: { brand_id: brandID, campaign_id: campaignID }, signal,
  });
  if (!Array.isArray(data) || data.some(path => typeof path !== "string" || !path)) {
    throw new Error("Invalid destination list");
  }
  const paths = new Set();
  for (const name of data) {
    let parent = "";
    for (const part of name.split("/")) {
      parent = parent ? parent + "/" + part : part;
      paths.add(parent);
    }
  }
  return [...paths].sort((a, b) => a.localeCompare(b));
}

// Bound both the query size and concurrent requests. Never infer a match from a filename.
export async function findDuplicates(entries, { brandID = "", campaignID = "", signal } = {}) {
  const hashes = [...new Set(entries.filter(item => !item.reason).map(item => item.sha256))];
  if (!hashes.every(hash => digest.test(hash))) {
    throw new Error("Missing file fingerprint");
  }
  const matches = new Set();
  for (let start = 0; start < hashes.length; start += 250) {
    const batch = hashes.slice(start, start + 250);
    const { data } = await $api.post("assets/import/check", { BrandID: brandID, CampaignID: campaignID, Hashes: batch }, { signal });
    if (!Array.isArray(data) || !data.every(hash => batch.includes(hash))) {
      throw new Error("Invalid duplicate check");
    }
    data.forEach(hash => matches.add(hash));
  }
  return matches;
}

// Submit the exact inspected bytes. The library checks the digest and repeats
// its duplicate lookup inside the transaction before creating a managed draft.
export async function importFile(file, { brandID = "", campaignID = "", collectionID = "", newCollection = "", folder = "", sha256, signal, onUploadProgress }) {
  if (!digest.test(sha256) || (campaignID && !brandID) || (collectionID && newCollection)) {
    throw new Error("Invalid file or destination");
  }
  const form = new FormData();
  form.append("ImportSHA256", sha256);
  form.append("Folder", folder);
  form.append("BrandID", brandID);
  form.append("CampaignID", campaignID);
  if (collectionID) {
    form.append("CollectionID", collectionID);
  } else if (newCollection) {
    form.append("NewCollection", newCollection);
  }
  form.append("file", file, file.name);
  const { data, headers } = await $api.post("assets", form, { signal, onUploadProgress });
  const duplicate = (headers?.get?.("X-Import-Duplicate") ?? headers?.["x-import-duplicate"]) === "true";
  if (!data?.UID || data.FileHash !== sha256 || (!duplicate && (data.Folder || "") !== folder)) {
    throw new Error("Verify the imported file before retrying");
  }
  const assigned = headers?.get?.("X-Import-Collection") ?? headers?.["x-import-collection"];
  if (!duplicate && (collectionID || newCollection) && (!assigned || (collectionID && collectionID !== assigned))) {
    throw new Error("Verify the imported collection before retrying");
  }
  return { duplicate, uid: data.UID, ...(assigned && { collectionID: assigned }) };
}

// Snapshot drop entries while the browser still grants access. Drain all
// directory pages, including Chromium's 100-item batches, without recursion by path.
export async function droppedFiles(entries) {
  const files = [];
  const queue = entries.map(entry => ({ entry, path: "", depth: 0 }));
  for (let i = 0; i < queue.length; i++) {
    const { entry, path, depth } = queue[i];
    if (!entry || depth > 32 || !entry.name || /[/\\]/.test(entry.name) || queue.length > 10000) {
      throw new Error("Invalid dropped folder");
    }
    const name = path + entry.name;
    if (entry.isDirectory) {
      if (entry.name.startsWith(".") || entry.name === "__MACOSX") {
        continue;
      }
      const reader = entry.createReader();
      for (;;) {
        const page = await new Promise((resolve, reject) => reader.readEntries(resolve, reject));
        if (!page.length) {
          break;
        }
        if (queue.length + page.length > 10000) {
          throw new Error("Too many files");
        }
        queue.push(...page.map(child => ({ entry: child, path: name + "/", depth: depth + 1 })));
      }
    } else if (entry.isFile) {
      const file = await new Promise((resolve, reject) => entry.file(resolve, reject));
      files.push({ file, path: name });
    }
  }
  return files;
}

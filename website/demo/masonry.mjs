import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

// Derive narrow, uncropped previews only from the sanitized, public JPEGs.
// The standalone archive has the same inputs, so it needn't ship another image set.
export function addMasonryPreviews(output, { config, photos, sizes }) {
  const size = "width_400";
  try {
    execFileSync("cwebp", ["-version"]);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    delete config.masonryPreview;
    const index = sizes.indexOf(size);
    if (index !== -1) sizes.splice(index, 1);
    console.log("cwebp unavailable. Masonry will use fit_720 JPEG previews.");
    return;
  }

  for (const { Hash } of photos) {
    assert(/^[a-f0-9]{40}$/.test(Hash));
    const folder = resolve(output, "thumbs", Hash);
    execFileSync("cwebp", [
      "-quiet", "-q", "82", "-resize", "400", "0", "-metadata", "none",
      resolve(folder, "fit_1280.jpg"), "-o", resolve(folder, size + ".webp")
    ]);
  }
  config.masonryPreview = size;
  if (!sizes.includes(size)) sizes.push(size);
}

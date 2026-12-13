// Restore the standalone demo using only the downloaded source and public sample data.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { addMasonryPreviews } from "./masonry.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "build/brandprism-public");
const sample = resolve(root, "sample");
const bundle = resolve(root, "assets/static/build");
assert(existsSync(resolve(sample, "demo.json")), "Run this script from the standalone source download");
assert(!existsSync(output), "Use a fresh output directory");
mkdirSync(output, { recursive: true });
cpSync(sample, output, { recursive: true, filter: path => !path.endsWith("fit_1280.webp") });
cpSync(bundle, resolve(output, "static/build"), { recursive: true });
const hashes = JSON.parse(readFileSync(resolve(bundle, "assets.json")));
const file = resolve(output, "demo.json");
const data = JSON.parse(readFileSync(file));
const html = resolve(output, "demo.html");
let shell = readFileSync(html, "utf8");
const embedded = JSON.stringify(data.config).replaceAll("<", "\\u003c");
assert(shell.includes(embedded), "The demo shell and sample configuration must match");
// Reuse two drawing surfaces so larger galleries don't retain one canvas per photo.
const tiles = [224, 500].map(size => createCanvas(size, size));
for (const photo of data.photos) {
  assert(/^[0-9a-f]{40}$/.test(photo.Hash));
  const folder = resolve(output, "thumbs", photo.Hash);
  const preview = resolve(folder, "fit_1280.jpg");
  const compact = resolve(sample, "thumbs", photo.Hash, "fit_1280.webp");
  const image = await loadImage(readFileSync(existsSync(preview) ? preview : compact));
  if (!existsSync(preview)) {
    const canvas = createCanvas(image.width, image.height);
    canvas.getContext("2d").drawImage(image, 0, 0);
    writeFileSync(preview, canvas.toBuffer("image/jpeg", 92));
  }
  const side = Math.min(image.width, image.height);
  for (const tile of tiles) {
    const ctx = tile.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, tile.width, tile.height);
    writeFileSync(resolve(folder, "tile_" + tile.width + ".jpg"), tile.toBuffer("image/jpeg", 86));
  }
  for (const size of ["fit_720", "fit_1920"]) {
    copyFileSync(preview, resolve(folder, size + ".jpg"));
  }
}
addMasonryPreviews(output, data);
shell = shell.replace(embedded, () => JSON.stringify(data.config).replaceAll("<", "\\u003c"));
for (const type of ["css", "js"]) {
  const key = type + "Uri";
  const uri = "/static/build/" + hashes["app." + type];
  shell = shell.replaceAll(data.config[key], uri);
  data.config[key] = uri;
}
writeFileSync(html, shell);
writeFileSync(file, JSON.stringify(data));

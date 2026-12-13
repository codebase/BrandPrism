// Restore the standalone demo using only the downloaded source and public sample data.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = resolve(root, "build/brandprism-public");
const sample = resolve(root, "sample");
const bundle = resolve(root, "assets/static/build");
assert(existsSync(resolve(sample, "demo.json")), "Run this script from the standalone source download");
assert(!existsSync(output), "Use a fresh output directory");
mkdirSync(output, { recursive: true });
cpSync(sample, output, { recursive: true });
cpSync(bundle, resolve(output, "static/build"), { recursive: true });
const hashes = JSON.parse(readFileSync(resolve(bundle, "assets.json")));
const file = resolve(output, "demo.json");
const data = JSON.parse(readFileSync(file));
const html = resolve(output, "demo.html");
let shell = readFileSync(html, "utf8");
for (const type of ["css", "js"]) {
  const key = type + "Uri";
  const uri = "/static/build/" + hashes["app." + type];
  shell = shell.replaceAll(data.config[key], uri);
  data.config[key] = uri;
}
writeFileSync(html, shell);
writeFileSync(file, JSON.stringify(data));
for (const photo of data.photos) {
  assert(/^[0-9a-f]{40}$/.test(photo.Hash));
  const folder = resolve(output, "thumbs", photo.Hash);
  for (const size of ["tile_224", "fit_720", "fit_1920"]) {
    copyFileSync(resolve(folder, size === "tile_224" ? "tile_500.jpg" : "fit_1280.jpg"), resolve(folder, size + ".jpg"));
  }
}

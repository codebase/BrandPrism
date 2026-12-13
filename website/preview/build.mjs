// Run from the repository root, using only the public demo export.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  constants,
  copyFileSync,
  existsSync,
  rmSync,
  readdirSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { catalog, spots } from "./catalog.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(root);
const hash = (b) => createHash("sha256").update(b).digest("hex").slice(0, 20);
const code = (name) => readFileSync("website/preview/" + name, "utf8");
const pub = "build/brandprism-public/";
const production = process.argv.includes("--production");
if (production) {
  assert(existsSync(pub + "index.html") && existsSync(pub + "demo.html"), "Build the public gallery first");
  assert(!existsSync(pub + "library.html"), "Use a fresh public build for production");
}
const { config, photos } = JSON.parse(readFileSync(pub + "demo.json", "utf8"));
assert(
  config.staticDemo &&
    config.readonly &&
    config.authMode === "public" &&
    config.previewToken === "public" &&
    config.downloadToken === "public" &&
    photos.length > 0,
);
const art = [],
  thumbs = [];
for (const photo of photos) {
  assert(photo.Private === false && /^[\da-f]{40}$/.test(photo.Hash) && /^[\w-]+\.webp$/.test(photo.FileName));
  art.push("website/demo/art/" + photo.FileName);
  thumbs.push(
    pub + "thumbs/" + photo.Hash + (config.masonryPreview === "width_400" ? "/width_400.webp" : "/fit_720.jpg"),
  );
}

const target = resolve("build/brandprism-preview");
const stage = mkdtempSync(target + "-");
const out = stage + "/public";
mkdirSync(out + "/media", { recursive: true });
const maxBytes = 25 * 1024 * 1024;
function safe(bytes) {
  assert(
    !/\/Users\/j\/|(?:comfyui-|grid_|gh[pousr]_)[a-zA-Z0-9_-]{25,}|-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY/.test(
      bytes.toString("latin1"),
    ),
    "Review build inputs",
  );
}
function write(name, b) {
  assert(Buffer.byteLength(b) < maxBytes, name + " exceeds the preview file limit");
  safe(b);
  writeFileSync(out + "/" + name, b);
}
function put(data, ext) {
  assert(/^(jpg|jpeg|svg|mp4|webp|css|txt|zip)$/.test(ext));
  if (ext === "svg") assert(!/script\b|foreignObject|onload=|href="(?!#)/i.test(data.toString()));
  const path = "media/" + hash(data) + "." + ext;
  write(path, data);
  return "/" + path;
}
const { assets, palette, logo, guidelines, fonts, zipSource, managedSource } = await catalog(put);
assert(assets.every((a) => /^[a-z0-9_-]+$/i.test(a.id)));
assert.equal(new Set(assets.map((a) => a.id)).size, assets.length);
assert.equal(assets.filter((a) => a.files.length > 1).flatMap((a) => a.files).length, photos.length);
assert(managedSource.includes("eligibleForKit") && zipSource.includes("zipArchive"));
for (const a of assets)
  for (const f of a.files) {
    assert(f.src.startsWith("/media/") && statSync(out + f.src).size === f.bytes);
    if (f.thumb) assert(f.thumb.startsWith("/media/") && existsSync(out + f.thumb));
    if (a.type === "Video") assert(f.src.endsWith(".mp4") && f.thumb.endsWith(".jpg") && f.duration > 0);
  }

const data = JSON.stringify({ assets, palette, guidelines, fonts });
const js = [
  '"use strict";',
  "const {assets,palette,guidelines,fonts}=" + data + ";",
  zipSource,
  managedSource,
  code("zip-preview.js"),
  code("file-preview.js"),
  code("lifecycle.js"),
  code("exports.js"),
  code("ui.js"),
].join("\n");
const css = [code("style.css"), code("lifecycle.css"), code("file-preview.css")].join("\n");
const script = "library-" + hash(js) + ".js",
  style = "library-" + hash(css) + ".css";
write(script, js);
write(style, css);
// Render the two entry points from the same template and fingerprinted bundles.
function shell(url) {
  return code("shell.html")
    .replace("%%LOGO%%", () => logo)
    .replace("%%STYLE%%", style)
    .replace("%%SCRIPT%%", script)
    .replace("%%URL%%", url.href)
    .replace("%%IMAGE%%", new URL("/preview.jpg", url).href);
}
write("index.html", shell(new URL("https://preview.brandprism.app/")));
write("rails.svg", logo);
write("preview.jpg", readFileSync("design/spectrum-og.jpg"));
write("_headers", code("_headers"));
write("LICENSE.txt", readFileSync("LICENSE"));
write("robots.txt", "User-agent: *\nDisallow: /\n");
write(
  "404.html",
  '<!doctype html><html lang="en"><meta charset="utf-8"><title>Not found</title><a href="/">Return to BrandPrism preview</a></html>',
);

// Package explicit inputs. Two artwork downloads keep each file under the Worker size limit.
const source = [
  "LICENSE",
  "NOTICE",
  "frontend/NOTICE",
  "assets/static/icons/logo.svg",
  ...[
    "common/brand-art",
    "common/brand-kit",
    "common/library-files",
    "common/managed-assets",
    "options/brand",
    "options/brand-palette",
  ].map((n) => "frontend/src/" + n + ".js"),
  ...[
    "shell.html",
    "style.css",
    "lifecycle.css",
    "file-preview.css",
    "file-preview.js",
    "zip-preview.js",
    "ui.js",
    "exports.js",
    "lifecycle.js",
    "build.mjs",
    "catalog.mjs",
    "wrangler.jsonc",
    "_headers",
    "README.md",
    "test-browser.mjs",
  ].map((n) => "website/preview/" + n),
  "website/preview/spots/metadata.json",
  "website/preview/spots/rails.jpg",
  ...Object.keys(spots).flatMap((slug) => ["jpg", "mp4"].map((ext) => `website/preview/spots/${slug}.${ext}`)),
  "website/demo/art.json",
  "website/media/browse.jpg",
  "website/media/rails-motion.mp4",
  "design/spectrum-og.jpg",
  pub + "demo.json",
  ...thumbs,
];
function pack(name, paths) {
  for (const file of paths) {
    assert(lstatSync(file).isFile() && realpathSync(file) === realpathSync(root) + "/" + file);
    safe(readFileSync(file));
  }
  execFileSync("zip", ["-q", "-X", out + "/" + name, ...new Set(paths)], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  assert(statSync(out + "/" + name).size < maxBytes, name + " exceeds the preview file limit");
}
pack("brandprism-preview.zip", source);
for (let i = 0; i < 2; i++)
  pack(
    "art-" + (i + 1) + ".zip",
    art.filter((_, j) => j % 2 === i),
  );
// Retire only known, generated preview outputs after the replacement is in place.
if (existsSync(target)) {
  assert(
    lstatSync(target).isDirectory() &&
      readFileSync(target + "/_headers", "utf8").includes("noindex, nofollow, noarchive"),
  );
  for (const name of readdirSync(target, { recursive: true })) {
    assert(
      /^(?:media(?:\/[0-9a-f]{20}\.(?:jpg|jpeg|svg|mp4|webp|css|txt|zip))?|library-[0-9a-f]{20}\.(?:css|js)|(?:brandprism-preview|art-[12])\.zip|(?:404|index)\.html|preview\.jpg|rails\.svg|(?:LICENSE|robots)\.txt|_headers)$/.test(
        name,
      ),
      "Unexpected file in preview build " + name,
    );
  }
  renameSync(target, stage + "/previous");
}
renameSync(out, target);
rmSync(stage, { recursive: true });

// Copy only the workspace assets. The public site owns /, the license and crawler rules.
if (production) {
  assert.deepEqual(readFileSync(pub + "LICENSE.txt"), readFileSync(target + "/LICENSE.txt"));
  const files = [script, style, "rails.svg", "preview.jpg", "brandprism-preview.zip", "art-1.zip", "art-2.zip"];
  for (const name of readdirSync(target + "/media")) {
    assert(/^[0-9a-f]{20}\.(jpg|jpeg|svg|mp4|webp|css|txt|zip)$/.test(name));
    files.push("media/" + name);
  }
  for (const file of files) copyFileSync(target + "/" + file, pub + file, constants.COPYFILE_EXCL);
  writeFileSync(pub + "library.html", shell(new URL("https://brandprism.app/library")), { flag: "wx" });
}
console.log("Built", assets.length, "assets,", assets.flatMap((a) => a.files).length, "files.", script, style);

// Build a source distribution for the deployed Vue application and its read-only Worker.
// Explicitly select code and public assets. Never archive the checkout, history or local state.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = "build/brandprism-public/";
const read = file => readFileSync(resolve(root, file), "utf8");
const code = execFileSync("git", ["ls-files", "-z", "--", "frontend/src"], { cwd: root, encoding: "utf8" })
  .split("\0").filter(name => /\.(?:vue|js|mjs|json|css|scss|po)$/.test(name));
for (const path of ["component/asset/variant-picker.vue", "component/asset/library-files.vue", "page/brand-resources.vue", "common/brand-art.js", "common/brand-kit.js", "common/library-files.js", "common/masonry.js"]) {
  assert(code.includes("frontend/src/" + path), "Stage " + path + " before packaging");
}
const files = [
  "LICENSE", "NOTICE", "package.json", "package-lock.json", "frontend/package.json", "frontend/NOTICE",
  "frontend/vite.config.mjs", "frontend/vite.plugins.mjs", "frontend/scripts/precompress.js",
  "assets/templates/app.gohtml", "assets/templates/logo.gohtml", "assets/static/icons/logo.svg",
  "website/demo/worker.mjs", "website/demo/worker.test.mjs", "website/demo/test-browser.mjs",
  "website/demo/export.mjs", "website/demo/build.mjs", "website/demo/art.json", "website/demo/source.mjs",
  "website/demo/rebuild.mjs", "website/demo/masonry.mjs", "website/wrangler.jsonc", ...code
];
const publicFiles = [
  "install.html", "llms.txt", "SKILL.md", "brandprism-skill.zip", "compose.yaml", "install.sh", "install.ps1", "SHA256SUMS",
  "demo.html", "demo.json", "index.html", "nav.js", "styles.css", "robots.txt", "sitemap.xml", "LICENSE.txt",
  "media/logo.svg", "media/library.jpg", "media/spectrum-og.jpg", "media/spectrum.webp", "media/rails-motion.mp4",
  "media/library-mobile.jpg", "media/citrus-1.webp", "media/citrus-2.webp", "media/citrus-3.webp",
  "static/js/browser-check.js", "static/icons/logo.svg", "static/img/404.jpg", "static/img/avatar/tile_50.jpg"
];
const data = JSON.parse(read(output + "demo.json"));
assert(data.config.staticDemo && data.config.readonly);
for (const photo of data.photos) {
  assert(/^[0-9a-f]{40}$/.test(photo.Hash) && photo.Private === false);
  publicFiles.push("thumbs/" + photo.Hash + "/fit_1280.jpg");
}

const stage = mkdtempSync(resolve(tmpdir(), "brandprism-release-"));
const folder = "BrandPrism-demo";
const archive = resolve(stage, "source.tar.gz");
function include(file, dest = file) {
  const input = resolve(root, file);
  assert(lstatSync(input).isFile() && realpathSync(input) === realpathSync(root) + "/" + file, "Unexpected source path " + file);
  if (!/\.(?:jpg|webp|mp4)$/.test(file)) {
    assert(!/-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----|(?:grid_|comfyui-|gh[pousr]_)[A-Za-z0-9_-]{28,}|\/Users\/j\//i.test(read(file)), "Review " + file);
  }
  const target = resolve(stage, folder, dest);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(input, target);
}

function pack() {
  execFileSync("tar", ["-czf", archive, "-C", stage, folder], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return statSync(archive).size;
}

// Only shrink the staged download. Every pass starts from the public JPEG,
// retaining the best-sized file from earlier passes if a WebP is larger.
async function compactPreview({ Hash }, maxSide) {
  const name = "thumbs/" + Hash + "/fit_1280.jpg";
  const jpg = resolve(stage, folder, "sample", name);
  const webp = resolve(dirname(jpg), "fit_1280.webp");
  const image = await loadImage(readFileSync(resolve(root, output, name)));
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const canvas = createCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const encoded = await canvas.encode("webp", 85);
  const existing = existsSync(jpg) ? jpg : webp;
  if (encoded.length >= statSync(existing).size) return;
  writeFileSync(webp, encoded);
  if (existing === jpg) rmSync(jpg);
}

try {
  for (const file of files) include(file);
  for (const name of publicFiles) include(output + name, "sample/" + name);
  include("website/demo/SOURCE.md", "README.md");
  let size = pack();
  for (const maxSide of [1280, 1024, 800]) {
    if (size < 23 * 1024 * 1024) break;
    for (let i = 0; i < data.photos.length; i += 4) {
      await Promise.all(data.photos.slice(i, i + 4).map(photo => compactPreview(photo, maxSide)));
    }
    size = pack();
  }
  assert(size < 25 * 1024 * 1024, "Source download exceeds the Worker asset size limit");
  copyFileSync(archive, resolve(root, output, "source.tar.gz"));
  console.log(files.length + " source files, " + publicFiles.length + " public sample files, " + size + " bytes");
} finally {
  rmSync(stage, { recursive: true, force: true });
}

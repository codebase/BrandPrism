// Build a source distribution for the deployed Vue application and its read-only Worker.
// Explicitly select code and public assets. Never archive the checkout, history or local state.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const output = "build/brandprism-public/";
const read = file => readFileSync(resolve(root, file), "utf8");
const code = execFileSync("git", ["ls-files", "-z", "--", "frontend/src"], { cwd: root, encoding: "utf8" })
  .split("\0").filter(name => /\.(?:vue|js|mjs|json|css|scss|po)$/.test(name));
for (const path of ["component/asset/variant-picker.vue", "page/brand-resources.vue", "common/brand-art.js", "common/brand-kit.js"]) {
  assert(code.includes("frontend/src/" + path), "Stage " + path + " before packaging");
}
const files = [
  "LICENSE", "NOTICE", "package.json", "package-lock.json", "frontend/package.json", "frontend/NOTICE",
  "frontend/vite.config.mjs", "frontend/vite.plugins.mjs", "frontend/scripts/precompress.js",
  "assets/templates/app.gohtml", "assets/templates/logo.gohtml", "assets/static/icons/logo.svg",
  "website/demo/worker.mjs", "website/demo/worker.test.mjs", "website/demo/test-browser.mjs",
  "website/demo/export.mjs", "website/demo/build.mjs", "website/demo/art.json", "website/demo/source.mjs",
  "website/demo/rebuild.mjs", "website/wrangler.jsonc", ...code
];
const publicFiles = [
  "demo.html", "demo.json", "index.html", "nav.js", "styles.css", "robots.txt", "sitemap.xml", "LICENSE.txt",
  "media/logo.svg", "media/library.jpg", "media/spectrum-og.jpg", "media/spectrum.webp",
  "media/library-mobile.jpg", "media/citrus-1.webp", "media/citrus-2.webp", "media/citrus-3.webp",
  "static/js/browser-check.js", "static/icons/logo.svg", "static/img/404.jpg", "static/img/avatar/tile_50.jpg"
];
const data = JSON.parse(read(output + "demo.json"));
assert(data.config.staticDemo && data.config.readonly);
for (const photo of data.photos) {
  assert(/^[0-9a-f]{40}$/.test(photo.Hash) && photo.Private === false);
  for (const size of ["tile_500", "fit_1280"]) publicFiles.push("thumbs/" + photo.Hash + "/" + size + ".jpg");
}

const stage = mkdtempSync(resolve(tmpdir(), "brandprism-release-"));
const folder = "BrandPrism-demo";
const archive = resolve(root, output, "source.tar.gz");
function include(file, dest = file) {
  const input = resolve(root, file);
  assert(lstatSync(input).isFile() && realpathSync(input) === realpathSync(root) + "/" + file, "Unexpected source path " + file);
  if (!/\.(?:jpg|webp)$/.test(file)) {
    assert(!/-----BEGIN (?:OPENSSH |RSA |EC )?PRIVATE KEY-----|(?:grid_|comfyui-|gh[pousr]_)[A-Za-z0-9_-]{28,}|\/Users\/j\/|codebase\/BrandPrism/i.test(read(file)), "Review " + file);
  }
  const target = resolve(stage, folder, dest);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(input, target);
}
try {
  for (const file of files) include(file);
  for (const name of publicFiles) include(output + name, "sample/" + name);
  include("website/demo/SOURCE.md", "README.md");
  execFileSync("tar", ["-czf", archive, "-C", stage, folder], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  const size = statSync(archive).size;
  assert(size < 25 * 1024 * 1024, "Source download exceeds the Worker asset size limit");
  console.log(files.length + " source files, " + publicFiles.length + " public sample files, " + size + " bytes");
} finally {
  rmSync(stage, { recursive: true, force: true });
}

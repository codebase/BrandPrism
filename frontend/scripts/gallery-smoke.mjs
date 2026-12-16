// Exercise browser layout at catalog scale. No server, credentials, media or
// network are required. Run node frontend/scripts/gallery-smoke.mjs from root.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compileStyle, parse } from "@vue/compiler-sfc";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const read = (file) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const size = 100000;
const errors = [];

try {
  const page = await browser.newPage({ offline: true });
  await page.route("**/*", (route) => route.abort());
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });

  await page.setContent('<main class="v-main"><div class="p-page asset-library"><section class="p-page__content"><div id="app"></div></section></div></main>');
  await page.addScriptTag({ path: require.resolve("vue/dist/vue.global.prod.js") });
  await page.addStyleTag({ path: require.resolve("vuetify/dist/vuetify.min.css") });
  for (const name of ["vuetify-v3", "text", "views", "layout", "vuetify", "vuetify-overrides", "asset-library"]) {
    await page.addStyleTag({ content: read("src/css/" + name + ".css").replace(/^@import .*$/gm, "") });
  }

  // Reuse the Vitest photo/config fixtures and the real positioning code.
  // Vue compiles the actual templates. Stub only surrounding app services,
  // secondary components and API loading so a run needs no live library.
  const helpers = [
    read("src/common/masonry.js"),
    read("src/common/result-window.js"),
    read("tests/vitest/helpers/photo-views.js").split("// mountPhotoView")[0],
  ].join("\n").replace(/^import .*$/gm, "").replaceAll("export function ", "function ");
  await page.addScriptTag({ content: helpers });
  await page.addScriptTag({ content: `
    const components = {}, contexts = {}, orderKey = s => s, PhotoClipboard = { has: () => false };
    const Util = { balanceBidi: s => s, formatCodec: s => s, formatBytes: String }, $util = Util, Input = class {};
    const stub = { template: "<span></span>" }, PVariantBadge = stub, AssetInspectButton = stub, IconLivePhoto = stub;
    const ManagedThumbnail = stub, ManagedInspector = stub, ReviewOptions = stub, BrandField = stub, ImportDialog = stub;
    const assetStates = () => ({ draft: "draft" }), assetFilters = () => ({ brand: "", campaign: "", q: "", status: "", folder: "" });
    const versioningDisabled = () => false, useRightsDay = () => "", rightsStatus = () => "", savedName = () => "";
    const campaignsFor = () => [], rightsNotice = () => "", canCompare = () => false, canReadBrands = () => false;
    const base = createPhotoStub({ Width: 200, thumbnailUrl: () => "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" });
    const photos = Array.from({ length: ${size} }, (_, i) => ({
      ...base, ID: i + 1, UID: "asset" + i, Height: 120 + i % 4 * 60, FileName: "press-" + i + ".webp",
      Title: "Title " + i, Caption: i % 4 ? "" : "Subtitle",
    }));
    window.renderView = (mode) => {
      window.testApp?.unmount();
      window.scrollTo(0, 0);
      const component = components[mode === "masonry" ? "mosaic" : mode === "demo" ? "list" : mode];
      const managed = mode === "managed";
      if (managed) {
        component.mounted = function () {
          this.files = photos;
          this.rowIndex = new Map(photos.map((p, i) => [p.UID, i]));
        };
      }
      const app = Vue.createApp(component, managed ? {} : { photos, masonry: mode === "masonry", filter: { order: "newest" } });
      const config = createViewConfig();
      config.allow = () => true;
      Object.assign(app.config.globalProperties, {
        $config: config, $util, $staticDemo: mode === "demo", $gettext: s => s,
        $route: { name: "browse" }, $vuetify: { display: { smAndDown: false } },
      });
      app.config.errorHandler = error => console.error(error.stack);
      window.testApp = app;
      app.mount("#app");
    };
    window.settle = () => new Promise(resolve => {
      let pending = 5;
      function frame() {
        if (--pending) requestAnimationFrame(frame);
        else resolve();
      }
      requestAnimationFrame(frame);
    });
  ` });

  for (const name of ["mosaic", "cards", "list", "managed"]) {
    const filename = name === "managed" ? "asset/managed-library" : "photo/view/" + name;
    const { descriptor } = parse(read("src/component/" + filename + ".vue"));
    const id = "data-v-smoke-" + name;
    const script = descriptor.script.content.split("export default ")[1];
    await page.addScriptTag({ content: `
      components.${name} = ${script}
      components.${name}.template = ${JSON.stringify(descriptor.template.content)};
      components.${name}.__scopeId = "${id}";
    ` });
    for (const { content, scoped } of descriptor.styles) {
      const style = compileStyle({ filename, id, source: content, scoped });
      assert.deepEqual(style.errors, []);
      await page.addStyleTag({ content: style.code });
    }
  }

  console.log("Chromium", browser.version(), "synthetic results", size);
  for (const name of ["mosaic", "masonry", "list", "cards", "demo", "managed"]) {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.evaluate(async (mode) => {
      window.renderView(mode);
      await window.settle();
    }, name);
    for (const width of [1280, 388]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => window.settle());
      const counts = [];
      for (const fraction of [0, 0.5, 0.993, 1, 0]) {
        const { mounted, visible } = await page.evaluate(async (fraction) => {
          window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * fraction);
          await window.settle();
          const elements = [...document.querySelectorAll("[data-index]")];
          const visible = elements.filter((el) => {
            const { bottom, top } = el.getBoundingClientRect();
            return bottom > 0 && top < innerHeight;
          }).map((el) => Number(el.dataset.index));
          return { mounted: elements.length, visible };
        }, fraction);
        const where = `${name} ${width}px at ${fraction}`;
        assert.deepEqual(errors, [], where + " browser errors: " + errors.join("\n"));
        assert.ok(mounted < 250 && visible.length, where + " blank view or unbounded DOM");
        const target = Math.round(fraction * (size - 1));
        const tolerance = fraction === 0 || fraction === 1 ? 0 : 100;
        assert.ok(visible.some((i) => Math.abs(i - target) <= tolerance), where + " wrong visible indices: " + visible);
        counts.push(mounted);
      }
      console.log(name, width, "mounted (top, middle, near end, end, top)", counts.join(", "));
    }
  }
} finally {
  await browser.close();
}

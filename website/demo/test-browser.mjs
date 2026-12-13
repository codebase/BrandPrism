// Run against a running Worker. Set BASE_URL for a deployed site, EXPECTED_COUNT to pin a release.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.BASE_URL || "http://127.0.0.1:8787");
const local = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
const cards = ".cards-view .result[data-uid]";
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });

async function checkLayout(page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(extra <= 0, "Horizontal overflow of " + extra + "px at " + page.viewportSize().width + "px");
}

// Each view virtualizes offscreen previews. Decode the actual CSS images without treating
// an offscreen placeholder as a failed load. On a deployed site sample just the visible rows.
async function checkThumbnails(page, mode, total, full) {
  const preview = mode === "cards" ? ".cards-view .result:not(.placeholder) .preview" : ".mosaic-view .preview:not(.placeholder)";
  const checked = new Set();
  const rows = page.locator("." + mode + "-view [data-index]");
  for (let index = 0; index < (full ? total : 1); index++) {
    if (index) await rows.nth(index).scrollIntoViewIfNeeded();
    await rows.nth(index).locator(".preview:not(.placeholder)[style]").waitFor({ state: "attached" });
    const ids = await page.locator(preview).evaluateAll(async (tiles, seen) => {
      const visible = tiles.filter(tile => {
        const rect = tile.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && rect.top < innerHeight && rect.bottom > 0;
      });
      return Promise.all(visible.map(async tile => {
        const uid = tile.closest("[data-uid]").dataset.uid;
        if (seen.includes(uid)) return uid;
        const url = getComputedStyle(tile).backgroundImage.match(/^url\("(.+)"\)$/)?.[1];
        if (!url || !new URL(url).pathname.includes("/t/")) throw Error("Missing thumbnail for " + uid);
        const image = new Image();
        image.src = url;
        await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) throw Error("Empty thumbnail for " + uid);
        return uid;
      }));
    }, [...checked]);
    for (const id of ids) checked.add(id);
  }
  assert.ok(checked.size, "No visible " + mode + " previews");
  if (full) {
    const finalIds = await page.locator(".mosaic-view .result").evaluateAll(results => results.map(el => el.dataset.uid));
    assert.equal(finalIds.length, total, "Unexpected number of results in the desktop mosaic");
    assert.deepEqual([...checked].sort(), finalIds.sort(), "Mismatch between the rendered previews and mosaic results");
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function checkPicker(page, asset) {
  const picker = page.locator("dialog.variant-picker:modal");
  await picker.waitFor();
  const options = picker.locator("button.variant-option");
  assert.equal(await options.count(), asset.Variants.length);
  const hashes = await options.locator("img").evaluateAll(images => Promise.all(images.map(async image => {
    await image.decode();
    if (!image.naturalWidth) throw Error("Empty variation thumbnail");
    return image.src.split("/t/")[1].split("/")[0];
  })));
  assert.deepEqual(hashes, asset.Variants.map(variant => variant.Hash), "Show each group in cover-first API order");
  return picker;
}

async function checkViewer(page, asset, mobile) {
  const card = page.locator('.cards-view .result[data-uid="' + asset.UID + '"]');
  await card.scrollIntoViewIfNeeded();
  const preview = card.locator(".preview[style]");
  const cover = await preview.evaluate(tile => getComputedStyle(tile).backgroundImage.split("/t/")[1].split("/")[0]);
  assert.equal(cover, asset.Variants[0].Hash, "First variation should be the cover");
  const badge = card.locator(".variant-badge");
  assert.equal(await badge.innerText(), String(asset.Variants.length));
  if (page.viewportSize().width === 768) await preview.tap();
  else if (mobile) await badge.tap();
  else await preview.click();

  const picker = await checkPicker(page, asset);
  await picker.locator("button.variant-option").nth(2).click();
  const viewer = page.locator(".p-lightbox");
  await viewer.waitFor();
  assert.equal(await viewer.locator(".pswp__button--edit-button, .pswp__button--favorite-toggle, .pswp__button--select-toggle").count(), 0);
  // PhotoSwipe preloads both neighbours. Only the active slide proves we opened the chosen image.
  for (const index of [2, 3]) {
    if (index === 3 && mobile) await viewer.locator(".pswp__button--arrow--next").tap();
    else if (index === 3) await page.keyboard.press("ArrowRight");
    const hash = asset.Variants[index].Hash;
    const image = viewer.locator('.pswp__item[aria-hidden="false"] img.pswp__img[src*="/' + hash + '/"][src*="/fit_"]').first();
    await image.waitFor();
    await image.evaluate(img => img.decode());
  }
  await page.keyboard.press("Escape");
  await viewer.waitFor({ state: "hidden" });
  await picker.waitFor();
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
  await card.waitFor();
}

async function switchView(page, mobile, mode) {
  if (mobile) await page.locator(".action-view").click();
  await page.locator(".action-view-" + mode + ":visible").click();
  await page.waitForURL(url => url.searchParams.get("view") === mode);
}

async function checkList(page, assets, mobile) {
  await switchView(page, mobile, "list");
  const rows = page.locator(".demo-list .demo-row.result");
  await rows.nth(assets.length - 1).waitFor({ state: "attached" });
  assert.equal(await rows.count(), assets.length);
  const row = rows.filter({ has: page.locator(".demo-count") }).first();
  await row.scrollIntoViewIfNeeded();
  const uid = await row.getAttribute("data-uid");
  const asset = assets.find(photo => photo.UID === uid);
  assert.ok(asset && asset.Variants?.length > 1, "The list count should represent a group");
  await row.locator("img.demo-thumb").evaluate(img => img.decode());
  assert.equal((await row.locator(".meta-title").innerText()).trim(), asset.Title);
  const gutters = await row.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return [rect.left, document.documentElement.clientWidth - rect.right];
  });
  assert.ok(gutters.every(px => px >= (mobile ? 16 : 32)), "List needs gutters on both sides, got " + gutters.join(", "));
  await checkLayout(page);
  if (mobile) await row.tap();
  else await row.press("Enter");
  const picker = await checkPicker(page, asset);
  await picker.locator(".variant-close").click();
  await picker.waitFor({ state: "hidden" });
  await row.waitFor();
}

async function waitForSubset(page, uid, count) {
  await page.waitForFunction(({ selector, uid, count }) => {
    const results = document.querySelectorAll(selector);
    return results.length < count && [...results].some(card => card.dataset.uid === uid);
  }, { selector: cards, uid, count });
}

async function checkFilters(page, count, assets) {
  const search = page.locator(".input-search input");
  const first = page.locator(cards).first();
  const uid = await first.getAttribute("data-uid");
  const title = (await first.locator(".meta-title").innerText()).trim();
  assert.ok(title, "First asset needs a searchable title");
  await search.fill(title);
  await page.waitForURL(url => url.searchParams.get("q") === title);
  await waitForSubset(page, uid, count);
  await search.fill("zz-no-brandprism-results-7429");
  await page.locator(".no-results").waitFor();
  assert.equal(await page.locator(cards).count(), 0);
  await page.locator(".asset-reset").click();
  await page.locator(cards).first().waitFor();
  assert.equal(await search.inputValue(), "");

  // Pick a swatch that actually occurs in this export, including campaign-only releases.
  const palette = await page.locator(".asset-colors button").evaluateAll(buttons => buttons.map(b => b.title.toLowerCase()));
  const swatch = assets.map(photo => photo.Files[0].MainColor).find(color => palette.includes(color));
  assert.ok(swatch, "No campaign color is available in the filter bar");
  const sample = assets.find(photo => photo.Files[0].MainColor === swatch);
  const button = page.locator(".asset-colors button").nth(palette.indexOf(swatch));
  await button.click();
  await page.waitForURL(url => url.searchParams.get("color") === swatch);
  await waitForSubset(page, sample.UID, count);
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  assert.ok(await page.locator(cards).count() < count, "Color should narrow the results");
  await page.locator(".demo-nav a[href*='/browse']").click();
  await page.waitForURL(url => !url.searchParams.has("color"));
  await page.locator(cards).nth(count - 1).waitFor({ state: "attached" });
  assert.equal(await button.getAttribute("aria-pressed"), "false");
}

async function run(width) {
  const mobile = width < 960;
  const page = await browser.newPage({
    baseURL: base.href,
    viewport: { width, height: mobile ? 812 : 900 },
    isMobile: mobile,
    hasTouch: mobile,
    locale: "en-US",
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("websocket", socket => {
    if (new URL(socket.url()).pathname === "/api/v1/ws") errors.push("Demo opened an app WebSocket");
  });
  page.on("response", response => {
    const url = new URL(response.url());
    if (url.origin === base.origin && response.status() >= 400) errors.push(response.status() + " " + url.pathname);
  });
  try {
    await page.goto("/");
    assert.equal(await page.locator('a[download]').getAttribute("href"), "/source.tar.gz");
    await checkLayout(page);
    await page.locator(".hero .button").click();
    await page.waitForURL(url => url.pathname === "/library/browse");
    await page.locator(".demo-nav").waitFor();
    await page.locator(".splash-loading").waitFor({ state: "hidden" });
    await page.locator(".demo-attribution a[download]").waitFor({ state: "attached" });
    assert.match(await page.locator(".demo-nav").innerText(), /read.only demo/i);
    const total = await page.evaluate(() => window.__CONFIG__.count.all);
    assert.ok(Number.isInteger(total) && total > 0);
    if (process.env.EXPECTED_COUNT) assert.equal(total, Number(process.env.EXPECTED_COUNT));
    await page.locator(cards).nth(total - 1).waitFor({ state: "attached" });
    assert.equal(await page.locator(cards).count(), total);
    await checkLayout(page);
    await checkThumbnails(page, "cards", total, false);
    assert.equal(await page.locator(".input-select, .input-favorite, .action-search-filters").count(), 0);
    const response = await page.request.get("/api/v1/photos?count=" + total + "&merged=true");
    assert.ok(response.ok());
    const assets = await response.json();
    assert.equal(assets.length, total);
    const batch = assets.find(photo => photo.Variants?.length >= 4);
    assert.ok(batch, "The demo needs a group with four variations");
    await checkViewer(page, batch, mobile);
    await checkFilters(page, total, assets);
    if (!mobile) {
      await page.locator(".action-sort").click();
      await page.locator('[data-sort="name"][data-direction="default"]').click();
      await page.waitForURL(url => url.searchParams.get("order") === "name");
      await page.locator(cards).first().waitFor();
    }
    await checkList(page, assets, mobile);
    await switchView(page, mobile, "mosaic");
    await page.locator(".mosaic-view .result").nth(total - 1).waitFor({ state: "attached" });
    await checkThumbnails(page, "mosaic", total, local && !mobile);
    await checkLayout(page);
    await page.locator(".demo-home").click();
    await page.waitForURL(url => url.pathname === "/");
    await page.locator(".hero").waitFor();
    assert.deepEqual(errors, []);
    console.log("Passed " + width + "px, " + total + " assets on " + base.origin);
  } finally {
    await page.close();
  }
}

try {
  await run(1440);
  await run(768);
  await run(375);
} finally {
  await browser.close();
}

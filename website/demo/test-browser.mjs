// Run against a running Worker. Set BASE_URL for a deployed site, EXPECTED_COUNT to pin a release.
import assert from "node:assert/strict";
import { chromium } from "playwright";

const base = new URL(process.env.BASE_URL || "http://127.0.0.1:8787");
const local = ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname);
const cards = ".cards-view .result[data-uid]";
const brandPages = {
  logos: "Logos",
  colors: "Colors",
  fonts: "Fonts",
  templates: "Templates",
  guidelines: "Guidelines",
  kits: "Brand Kits",
  press: "Press Kits",
};
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });

async function checkLayout(page) {
  const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(extra <= 0, "Horizontal overflow of " + extra + "px at " + page.viewportSize().width + "px");
}

async function navigateLibrary(page, mobile, section = "browse") {
  const origin = new URL(page.url());
  const drawer = page.locator(".nav-sidebar");
  const trigger = page.locator(".nav-small .nav-logo");
  if (mobile) {
    assert.equal(await page.locator(".nav-small img").count(), 1);
    assert.equal(await trigger.locator("img").getAttribute("src"), "/static/icons/logo.svg");
    assert.equal(await trigger.getAttribute("aria-label"), "Menu");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    const chevron = trigger.locator(".nav-menu-face svg");
    assert.ok(await chevron.isVisible(), "Show a menu affordance beside Rails");
    const mark = await trigger.locator("img").boundingBox();
    const arrow = await chevron.boundingBox();
    const gap = arrow.x - mark.x - mark.width;
    assert.ok(gap >= 0 && gap <= 4, "Keep the chevron close to the mark");
    const target = await trigger.boundingBox();
    assert.ok(target.width >= 44 && target.height >= 44, "The Rails menu needs a full tap target");
    await (section === "logos" ? chevron : trigger).tap();
    await page.locator(".nav-sidebar.v-navigation-drawer--active").waitFor();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    assert.match(await drawer.locator(".nav-demo-label").innerText(), /read.only demo/i);
  }
  const browse = section === "browse";
  const link = drawer.locator(browse ? "a.nav-browse" : "a.nav-brand-" + section);
  const pathname = browse ? "/library/browse" : "/library/brand/" + section;
  assert.equal(await link.getAttribute("aria-label"), browse ? "All Assets" : brandPages[section]);
  assert.equal(new URL(await link.getAttribute("href"), base).pathname, pathname);
  if (mobile) await link.tap();
  else await link.click();
  try {
    await page.waitForURL(url => url.pathname === pathname && !url.searchParams.has("color") && !url.searchParams.has("q"));
  } catch (cause) {
    const current = new URL(page.url());
    throw new Error(
      `Sidebar navigation failed at ${page.viewportSize().width}px: ${origin.pathname}${origin.search} → ${pathname}, landed on ${current.pathname}${current.search}`,
      { cause }
    );
  }
  if (mobile) {
    await page.locator(".nav-sidebar.v-navigation-drawer--active").waitFor({ state: "detached" });
    await page.locator(".v-navigation-drawer__scrim").waitFor({ state: "hidden" });
  }
  const active = drawer.locator("a.v-list-item--active");
  await active.waitFor({ state: "attached" });
  assert.equal(new URL(await active.getAttribute("href"), base).pathname, pathname);
}

async function checkBrandPages(page, mobile, total) {
  for (const [id, title] of Object.entries(brandPages)) {
    await navigateLibrary(page, mobile, id);
    const heading = page.locator(".brand-page h1");
    await heading.waitFor();
    assert.equal((await heading.innerText()).trim(), title);
    // Check every deep link on desktop and a direct page refresh on each touch viewport.
    if (!mobile || id === "logos") {
      const response = await page.reload();
      assert.ok(response.ok(), "Could not reload " + id);
      await heading.waitFor();
      assert.equal(new URL(page.url()).pathname, "/library/brand/" + id);
      assert.equal((await heading.innerText()).trim(), title);
      assert.equal(await page.locator(".nav-brand-" + id + ".v-list-item--active").count(), 1);
    }
    assert.equal(await page.locator("a.demo-home:visible").count(), 1);
    if (id === "logos" || id === "templates") {
      const items = page.locator(".brand-art-item");
      await items.first().waitFor();
      assert.equal(await items.count(), id === "logos" ? 4 : 3);
      const previews = items.locator(".art-preview img");
      assert.equal(await previews.count(), await items.count());
      await previews.evaluateAll(images => Promise.all(images.map(image => image.decode())));
      await items.first().locator("button.art-preview").click();
      const dialog = page.locator("dialog.art-dialog:modal");
      await dialog.waitFor();
      await dialog.locator("img").evaluate(image => image.decode());
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
    } else if (id === "colors") {
      const swatches = page.locator(".swatches .swatch");
      assert.equal(await swatches.count(), 12);
      const codes = await swatches.locator("code").allTextContents();
      assert.equal(new Set(codes).size, 12);
      assert.ok(codes.every(code => /^#[0-9a-f]{6}$/i.test(code)));
    } else if (id === "fonts") {
      const text = "MOSS Studio";
      await page.locator(".preview-text input").fill(text);
      await page.locator(".weight select").selectOption("700");
      const samples = await page.locator(".brand-fonts .sample").evaluateAll(nodes => nodes.map(node => ({
        text: node.querySelector("bdi").textContent,
        weight: getComputedStyle(node).fontWeight,
      })));
      assert.ok(samples.length > 0 && samples.every(sample => sample.text === text && sample.weight === "700"));
    } else if (id === "kits" || id === "press") {
      const download = page.locator("button.download-kit");
      await download.waitFor();
      assert.ok(await download.isEnabled(), title + " download should be available");
    }
    await checkLayout(page);
  }
  await navigateLibrary(page, mobile);
  await page.locator(cards).nth(total - 1).waitFor({ state: "attached" });
  assert.equal(await page.locator(".brand-page").count(), 0);
  assert.equal(await page.locator(".input-search input").inputValue(), "");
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
  if (asset.Height && asset.Width >= 2 * asset.Height) {
    assert.equal(await preview.evaluate(tile => getComputedStyle(tile).backgroundSize), "contain");
  }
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

async function checkRail(page) {
  const toggle = page.locator(".navigation-home .nav-rail-toggle");
  assert.equal(await page.locator(".nav-sidebar .v-list-subheader").count(), 0);
  const settle = () => page.locator(".nav-sidebar").evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  const positions = () => page.locator(".navigation-home img, .nav-menu a .v-icon").evaluateAll(items =>
    items.map(item => {
      const box = item.getBoundingClientRect();
      return [box.x + box.width / 2, box.y + box.height / 2];
    })
  );
  await settle();
  const expanded = await positions();
  await toggle.click();
  await page.locator(".nav-sidebar.v-navigation-drawer--rail").waitFor();
  await settle();
  assert.equal(await toggle.getAttribute("aria-label"), "Expand");
  const arrow = await toggle.boundingBox();
  const collapsed = await positions();
  assert.equal(collapsed.length, expanded.length);
  assert.ok(arrow.x > collapsed[0][0] && Math.abs(arrow.y + arrow.height / 2 - collapsed[0][1]) < 1);
  collapsed.forEach(([x, y], i) => {
    assert.ok(Math.abs(x - expanded[i][0]) < 1 && Math.abs(y - expanded[i][1]) < 1, `Icon ${i} moved from ${expanded[i]} to ${x},${y}`);
  });
  await toggle.press("Enter");
  await page.locator(".nav-sidebar.v-navigation-drawer--rail").waitFor({ state: "detached" });
  await settle();
  assert.equal(await toggle.getAttribute("aria-expanded"), "true");
}

async function checkFilters(page, count, assets, mobile) {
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
  const swatches = await page.locator(".asset-colors button").evaluateAll(buttons => buttons.map(button => {
    const { x, width } = button.getBoundingClientRect();
    return { name: button.title.toLowerCase(), x, width, diameter: parseFloat(getComputedStyle(button, "::before").width) };
  }));
  assert.equal(swatches.length, 16);
  swatches.forEach(({ x, width, diameter }, i) => {
    assert.ok(Math.abs(x - swatches[0].x - swatches[0].width * i) < 1, "Even color spacing, including neutrals");
    assert.ok(diameter > width && diameter < width * 1.5, "Only the painted circles should overlap");
  });
  const palette = swatches.map(swatch => swatch.name);
  const swatch = assets.map(photo => photo.Files[0].MainColor).find(color => palette.includes(color));
  assert.ok(swatch, "No campaign color is available in the filter bar");
  const sample = assets.find(photo => photo.Files[0].MainColor === swatch);
  const button = page.locator(".asset-colors button").nth(palette.indexOf(swatch));
  await button.click();
  await page.waitForURL(url => url.searchParams.get("color") === swatch);
  await waitForSubset(page, sample.UID, count);
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  assert.ok(await page.locator(cards).count() < count, "Color should narrow the results");
  await navigateLibrary(page, mobile);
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
    await page.locator(".nav-sidebar .nav-menu").waitFor({ state: "attached" });
    await page.locator(".splash-loading").waitFor({ state: "hidden" });
    await page.locator(".demo-attribution a[download]").waitFor({ state: "attached" });
    const exit = page.locator("a.demo-home:visible");
    assert.equal(await exit.getAttribute("href"), "/");
    if (!mobile) assert.match(await page.locator(".demo-nav").innerText(), /read.only demo/i);
    assert.equal(await page.locator("#mobile-menu, .nav-library, .nav-settings, .nav-info").count(), 0);
    const labels = await page.locator(".nav-sidebar .nav-menu a").evaluateAll(links => links.map(link => link.getAttribute("aria-label")));
    assert.deepEqual(labels, ["All Assets", ...Object.values(brandPages)]);
    const total = await page.evaluate(() => window.__CONFIG__.count.all);
    assert.ok(Number.isInteger(total) && total > 0);
    if (process.env.EXPECTED_COUNT) assert.equal(total, Number(process.env.EXPECTED_COUNT));
    await page.locator(cards).nth(total - 1).waitFor({ state: "attached" });
    assert.equal(await page.locator(cards).count(), total);
    if (!mobile) await checkRail(page);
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
    for (const artwork of assets.filter(photo => ["spectrumwave", "railswave"].includes(photo.Group) && photo !== batch)) {
      assert.equal(artwork.Variants.length, 4);
      assert.ok(artwork.Variants.every(item => item.Width >= item.Height * 2 && item.Height > 0));
      await checkViewer(page, artwork, mobile);
    }
    await checkFilters(page, total, assets, mobile);
    await checkBrandPages(page, mobile, total);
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
    await exit.click();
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

// Run after the static site build with node website/test-browser.mjs.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const index = pathToFileURL(resolve(fileURLToPath(new URL('.', import.meta.url)), '../build/brandprism-site/index.html'));

async function checkMenu(page) {
  const menu = page.locator('#menu');
  const nav = page.locator('header nav');
  await nav.waitFor({ state: 'attached' });
  assert.equal(await nav.isVisible(), false, 'Mobile navigation starts collapsed');
  await menu.click();
  await nav.waitFor({ state: 'visible' });
  await menu.click();
  await nav.waitFor({ state: 'hidden' });
}

async function checkLibrary(page) {
  const results = page.locator('#cards button:visible');
  const search = page.locator('#search');
  const yellow = page.locator('#swatches [data-color="yellow"]');
  const empty = page.locator('#empty');
  const viewer = page.locator('#viewer');
  assert.equal(await results.count(), 8);
  await yellow.click();
  assert.equal(await yellow.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await results.allTextContents(), ['In motion', 'Velocity', 'Spectrum', 'Material study']);
  await search.fill('runner');
  assert.deepEqual(await results.allTextContents(), ['In motion']);

  await results.click();
  await viewer.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#photo-title').textContent(), 'In motion');
  await page.locator('#photo').evaluate(image => image.decode());
  assert.equal(await page.locator('#download').getAttribute('download'), 'brandprism-pace.webp');
  await page.locator('#close').click();
  await viewer.waitFor({ state: 'hidden' });
  assert.equal(await results.count(), 1, 'Closing a preview preserves filters');

  await search.fill('alpine');
  assert.equal(await results.count(), 0, 'The alpine shot does not have a yellow tag');
  assert.ok(await empty.isVisible());
  await page.locator('#reset').click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await yellow.getAttribute('aria-pressed'), 'false');
  assert.equal(await empty.isVisible(), false);
  assert.equal(await results.count(), 8);
}

async function checkRoadmap(page) {
  const features = page.locator('details.feature');
  const visible = page.locator('details.feature:visible');
  const search = page.locator('#feature-search');
  const status = page.locator('#status');
  const clear = page.locator('#clear');
  const initial = await status.inputValue();
  assert.equal(await features.count(), 38);
  assert.equal(await visible.count(), 38);

  await search.fill('MCP');
  const matches = await visible.count();
  assert.ok(matches > 0 && matches < 38, 'MCP narrows the roadmap');
  await clear.click();
  assert.equal(await visible.count(), 38);
  await status.selectOption('verified');
  const verified = await visible.count();
  assert.ok(verified > 0 && verified < 38, 'Verified shows a subset of features');
  await search.fill('no-such-brandprism-feature-789');
  assert.equal(await visible.count(), 0);
  await clear.click();
  assert.equal(await search.inputValue(), '');
  assert.equal(await status.inputValue(), initial);
  assert.equal(await visible.count(), 38);
}

const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
try {
  for (const width of [375, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } });
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => errors.push(error.message));
    for (const file of ['index.html', 'roadmap.html', 'start.html']) {
      const label = file + ' at ' + width + 'px';
      await page.goto(new URL(file, index).href);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.locator('h1').first().isVisible(), label + ' needs a visible heading');
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, label + ' overflows by ' + overflow + 'px');
      if (width === 375) await checkMenu(page);
      if (file === 'index.html') await checkLibrary(page);
      if (file === 'roadmap.html') await checkRoadmap(page);
      assert.deepEqual(errors, [], label + ' raised browser errors');
      console.log('Passed ' + label);
    }
    await page.close();
  }
} finally {
  await browser.close();
}

// Run after the static site build with node website/test-browser.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { chromium } from "playwright";

const site = new URL("../build/brandprism-site/", import.meta.url);
const landing = new URL("../build/brandprism-public/", import.meta.url);
const canonical = "https://brandprism.app/";
const demo = "/library/browse?view=cards";

function checkCrawlers() {
  const robots = readFileSync(new URL("robots.txt", landing),"utf8");
  const sitemap = readFileSync(new URL("sitemap.xml", landing),"utf8");
  assert.ok(robots.includes("Sitemap: "+canonical+"sitemap.xml"));
  assert.deepEqual([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]),[canonical]);
  assert.deepEqual(readFileSync(new URL("media/library.jpg", landing)),readFileSync(new URL("./media/browse.jpg", import.meta.url)));
  const mark = readFileSync(new URL("../assets/static/icons/logo.svg", import.meta.url));
  assert.deepEqual(readFileSync(new URL("media/logo.svg", landing)),mark);
  assert.deepEqual(readFileSync(new URL("static/icons/logo.svg", landing)),mark);
  assert.deepEqual(readFileSync(new URL("media/spectrum-og.jpg", landing)),readFileSync(new URL("../design/spectrum-og.jpg", import.meta.url)));
}

async function checkMenu(page) {
  const menu = page.locator("#menu");
  const nav = page.locator("header nav");
  await nav.waitFor({ state: "attached" });
  assert.equal(await nav.isVisible(), false, "Mobile navigation starts collapsed");
  await menu.click();
  await nav.waitFor({ state: "visible" });
  await menu.click();
  await nav.waitFor({ state: "hidden" });
}

async function checkLibrary(page, isPublic) {
  const route = isPublic ? demo : "http://127.0.0.1:8787"+demo;
  assert.equal(await page.locator(".hero .button").getAttribute("href"),route);
  assert.equal(await page.locator(".screenshot").getAttribute("href"),route);
  assert.equal(await page.locator("#cards, #viewer, #swatches").count(),0);
  assert.equal(await page.locator("h1").textContent(),"Find it in color.");
  await page.locator('.hero a[href="#library"]').click();
  await page.locator(".screenshot img").evaluate(img => img.decode());
  const faq = page.locator(".answers details");
  assert.equal(await faq.count(),5);
  await faq.last().locator("summary").click();
  assert.ok(await faq.last().locator("p").isVisible());
  if (!isPublic) {
    return;
  }
  assert.equal(await page.locator("header .button").getAttribute("href"),demo);
  assert.equal(await page.getByRole("link", { name: "Brand assets", includeHidden: true }).getAttribute("href"),"/library/brand/logos");
  assert.doesNotMatch(await page.content(), /private repository|codebase\/BrandPrism|roadmap\.|start\.html|localhost/i);
  const meta = selector => page.locator("meta["+selector+"]").getAttribute("content");
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"),canonical);
  assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"),"media/logo.svg?v=rails");
  assert.equal(await meta('property="og:url"'),canonical);
  assert.equal(await meta('name="twitter:card"'),"summary_large_image");
  assert.equal(await meta('property="og:image:width"'),"1200");
  assert.equal(await meta('property="og:image:height"'),"630");
  for (const [attribute,tag] of [["name","twitter"],["property","og"]]) {
    assert.equal(await meta(attribute+'="'+tag+':image"'),canonical+"media/spectrum-og.jpg?v=rails");
    assert.ok(await meta(attribute+'="'+tag+':image:alt"'));
    assert.equal(await meta(attribute+'="'+tag+':title"'),await page.title());
    assert.equal(await meta(attribute+'="'+tag+':description"'),await meta('name="description"'));
  }
  const graph=JSON.parse(await page.locator('script[type="application/ld+json"]').textContent())["@graph"];
  const byType=type=>graph.find(item=>item["@type"]===type);
  assert.equal(byType("WebSite").url,canonical);
  assert.equal(byType("SoftwareApplication").description,await faq.first().locator("p").textContent());
  assert.equal(byType("SoftwareApplication").screenshot,canonical+"media/library.jpg?v=rails");
  const visibleQuestions=await faq.evaluateAll(rows=>rows.map(row=>[row.querySelector("summary").textContent,row.querySelector("p").textContent]));
  assert.deepEqual(byType("FAQPage").mainEntity.map(item=>[item.name,item.acceptedAnswer.text]),visibleQuestions);
}

async function checkRoadmap(page) {
  const features = page.locator("details.feature");
  const visible = page.locator("details.feature:visible");
  const search = page.locator("#feature-search");
  const status = page.locator("#status");
  const clear = page.locator("#clear");
  const initial = await status.inputValue();
  assert.equal(await features.count(), 38);
  assert.equal(await visible.count(), 38);

  await search.fill("MCP");
  const matches = await visible.count();
  assert.ok(matches > 0 && matches < 38, "MCP narrows the roadmap");
  await clear.click();
  assert.equal(await visible.count(), 38);
  await status.selectOption("verified");
  const verified = await visible.count();
  assert.ok(verified > 0 && verified < 38, "Verified shows a subset of features");
  await search.fill("no-such-brandprism-feature-789");
  assert.equal(await visible.count(), 0);
  await clear.click();
  assert.equal(await search.inputValue(), "");
  assert.equal(await status.inputValue(), initial);
  assert.equal(await visible.count(), 38);
}

checkCrawlers();
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || "chrome" });
try {
  for (const width of [375, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } });
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    for (const [root, file] of [[landing, "index.html"],[site, "index.html"],[site, "roadmap.html"],[site, "start.html"]]) {
      const label = (root === landing ? "public " : "internal ") + file + " at " + width + "px";
      await page.goto(new URL(file, root).href);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.locator("h1").first().isVisible(), label + " needs a visible heading");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, label + " overflows by " + overflow + "px");
      if (width === 375) {
        await checkMenu(page);
      }
      if (file === "index.html") {
        await checkLibrary(page, root === landing);
      }
      if (file === "roadmap.html") {
        await checkRoadmap(page);
      }
      assert.deepEqual(errors, [], label + " raised browser errors");
      console.log("Passed " + label);
    }
    await page.close();
  }
} finally {
  await browser.close();
}

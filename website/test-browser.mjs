// Run after the static site build with node website/test-browser.mjs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { chromium } from "playwright";

const site = new URL("../build/brandprism-site/", import.meta.url);
const landing = new URL("../build/brandprism-public/", import.meta.url);
const canonical = "https://brandprism.app/";
const demo = "/library";

function checkCrawlers() {
  const robots = readFileSync(new URL("robots.txt", landing),"utf8");
  const sitemap = readFileSync(new URL("sitemap.xml", landing),"utf8");
  assert.ok(robots.includes("Sitemap: "+canonical+"sitemap.xml"));
  assert.deepEqual([...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(match => match[1]),[canonical, canonical+"install"]);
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
  assert.deepEqual(await page.locator(".examples a").evaluateAll(links => links.map(a => a.getAttribute("href"))),
    [route+"#videos",route+"#files",route+"/browse?view=cards&q=wave",route+"/brand/kits"]);
  const hero = await page.locator(".hero").evaluate(async root => {
    const img = root.querySelector(".spectrum");
    await img.decode();
    const rect = img.getBoundingClientRect();
    const title = root.querySelector("h1").getBoundingClientRect();
    const button = root.querySelector(".button").getBoundingClientRect();
    return {
      original: [img.naturalWidth, img.naturalHeight],
      width: rect.width, left: rect.left, right: rect.right,
      center: (title.left + title.width / 2 - rect.left) / rect.width,
      buttonOffset: button.left + button.width / 2 - title.left - title.width / 2
    };
  });
  const width = page.viewportSize().width;
  assert.deepEqual(hero.original, [1881, 836]);
  assert.ok(hero.width <= 920 && hero.left > 0 && hero.right < width, "The complete wave needs visible margins");
  if (width <= 720) assert.ok(hero.width <= width * 0.8 + 1, "Keep at least 10% on each side of the mobile wave");
  assert.ok(Math.abs(hero.center - (width <= 720 ? 0.5 : 0.357)) < 0.005, "Align desktop copy above the green valley and center phone copy");
  assert.ok(Math.abs(hero.buttonOffset) < 1, "Center the demo button under the headline");
  assert.equal(await page.locator(".hero a").count(), 1);
  assert.equal(await page.locator(".hero .button").getAttribute("href"),route);
  assert.equal(await page.locator(".screenshot").getAttribute("href"),route+"/browse?view=masonry");
  assert.equal(await page.locator("#cards, #viewer, #swatches").count(),0);
  assert.equal(await page.locator("h1").textContent(),"Your brand, in one place.");
  assert.equal(await page.locator('header nav a[href$="#library"]').count(), 1);
  await page.locator("#library").scrollIntoViewIfNeeded();
  const preview = await page.locator(".screenshot img").evaluate(async img => {
    await img.decode();
    return new URL(img.currentSrc).pathname.split("/").pop();
  });
  assert.equal(preview, width <= 720 ? "library-mobile.jpg" : "library.jpg");
  assert.equal(await page.locator('header nav a[href$="#next"]').count(), 1);
  await page.locator("#next").scrollIntoViewIfNeeded();
  assert.equal(await page.locator("#next .plans p").count(), 5);
  const images = page.locator(".proofs img");
  assert.equal(await images.count(),3);
  await images.evaluateAll(items => Promise.all(items.map(img => img.decode())));
  const {x, width: size} = await page.locator(".campaign").boundingBox();
  assert.ok(size > 250 && x > 0 && x + size < width, "Keep the full campaign illustration in view");
  const faq = page.locator(".answers details");
  assert.equal(await faq.count(),6);
  await faq.last().locator("summary").click();
  assert.ok(await faq.last().locator("p").isVisible());
  if (!isPublic) {
    return;
  }
  assert.equal(await page.locator("header .button").getAttribute("href"),demo);
  assert.deepEqual(await page.locator("footer a[download]").evaluateAll(links => links.map(a => a.getAttribute("href"))),
    ["/brandprism-preview.zip", "/source.tar.gz"]);
  assert.equal(await page.getByRole("link", { name: "Brand assets", includeHidden: true }).getAttribute("href"),"/library/brand/logos");
  assert.doesNotMatch(await page.content(), /private repository|roadmap\.html|start\.html|localhost/i);
  assert.equal(await page.locator('header nav a[href="/install"]').count(), 1);
  assert.equal(await page.locator('footer a[href="https://github.com/codebase/BrandPrism"]').count(), 1);
  assert.equal(await page.locator('link[rel="help"]').getAttribute("href"), "/llms.txt");
  const meta = selector => page.locator("meta["+selector+"]").getAttribute("content");
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"),canonical);
  assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"),"media/logo.svg?v=rails");
  assert.equal(await meta('property="og:url"'),canonical);
  assert.equal(await meta('name="twitter:card"'),"summary_large_image");
  assert.equal(await meta('property="og:image:width"'),"1200");
  assert.equal(await meta('property="og:image:height"'),"630");
  for (const [attribute,tag] of [["name","twitter"],["property","og"]]) {
    assert.equal(await meta(attribute+'="'+tag+':image"'),canonical+"media/spectrum-og.jpg?v=wave");
    assert.ok(await meta(attribute+'="'+tag+':image:alt"'));
    assert.equal(await meta(attribute+'="'+tag+':title"'),await page.title());
    assert.equal(await meta(attribute+'="'+tag+':description"'),await meta('name="description"'));
  }
  const graph=JSON.parse(await page.locator('script[type="application/ld+json"]').textContent())["@graph"];
  const byType=type=>graph.find(item=>item["@type"]===type);
  assert.equal(byType("WebSite").url,canonical);
  assert.equal(byType("SoftwareApplication").description,await faq.first().locator("p").textContent());
  assert.equal(byType("SoftwareApplication").screenshot,canonical+"media/library.jpg?v=collections");
  assert.equal(byType("SoftwareApplication").installUrl, canonical+"install");
  assert.doesNotMatch(byType("SoftwareApplication").featureList.join(", "), /approvals|version history|AI search|AI image generation|brand workspaces/i);
  const visibleQuestions=await faq.evaluateAll(rows=>rows.map(row=>[row.querySelector("summary").textContent,row.querySelector("p").textContent]));
  assert.deepEqual(byType("FAQPage").mainEntity.map(item=>[item.name,item.acceptedAnswer.text]),visibleQuestions);
}

async function checkInstall(page) {
  const url = canonical + "install";
  assert.equal(await page.locator("header .button").getAttribute("href"),demo);
  assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), url);
  assert.equal(await page.locator('meta[property="og:url"]').getAttribute("content"), url);
  assert.equal(await page.locator('header [aria-current="page"]').getAttribute("href"), "/install");
  const graph = JSON.parse(await page.locator('script[type="application/ld+json"]').textContent())["@graph"];
  assert.equal(graph.find(item => item["@type"] === "TechArticle").url, url);
  assert.ok(!graph.some(item => item["@type"] === "FAQPage"));
  for (const path of ["/SKILL.md", "/brandprism-skill.zip", "/compose.yaml", "/llms.txt", "/install.sh", "/install.ps1"]) {
    assert.ok(await page.locator('main a[href="' + path + '"]').count(), "Missing install resource " + path);
  }
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async value => { window.copiedText = value; }
    }});
  });
  for (const [method, expected] of [
    ["shell", "curl -fsSL https://brandprism.app/install.sh | sh"],
    ["windows", "irm https://brandprism.app/install.ps1 | iex"],
    ["prompt", "https://brandprism.app/SKILL.md"]
  ]) {
    await page.locator('input[value="' + method + '"]').check();
    const panel = page.locator('[data-method="' + method + '"]');
    assert.equal(await page.locator("[data-method]:visible").count(), 1);
    const text = await panel.locator("code").textContent();
    assert.ok(text.includes(expected));
    await panel.locator("button").click();
    assert.equal(await page.evaluate(() => window.copiedText), text);
  }
  for (const summary of await page.locator("summary").all()) await summary.click();
  assert.equal(await page.locator("#agent pre code").textContent(), "http://127.0.0.1:2342/api/v1/mcp");
  assert.ok(await page.locator("main").evaluate(el => el.scrollWidth <= el.clientWidth), "Install steps fit the viewport");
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
  for (const width of [320, 375, 721, 810, 1440, 2560]) {
    const page = await browser.newPage({ viewport: { width, height: width === 375 ? 812 : 900 } });
    const errors = [];
    page.setDefaultTimeout(5000);
    page.on("pageerror", error => errors.push(error.message));
    for (const [root, file] of [[landing, "index.html"],[landing, "install.html"],[site, "index.html"],[site, "roadmap.html"],[site, "start.html"]]) {
      const label = (root === landing ? "public " : "internal ") + file + " at " + width + "px";
      await page.goto(new URL(file, root).href);
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.locator("h1").first().isVisible(), label + " needs a visible heading");
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 0, label + " overflows by " + overflow + "px");
      if (width <= 720) {
        await checkMenu(page);
      } else {
        const gaps = await page.locator("header").evaluate(header => {
          const bounds = selector => header.querySelector(selector).getBoundingClientRect();
          return [bounds("nav").left - bounds(".brand").right, bounds(".button").left - bounds("nav").right];
        });
        assert.ok(gaps[0] > 0 && Math.abs(gaps[0] - gaps[1]) < 1, label + " needs equal gaps around the navigation, got " + gaps);
      }
      if (file === "index.html") {
        await checkLibrary(page, root === landing);
      }
      if (file === "install.html") {
        await checkInstall(page);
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

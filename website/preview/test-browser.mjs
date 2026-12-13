// Serve the preview build first, then run this file with BASE_URL set to its URL.
import assert from "node:assert/strict";
import { isIP } from "node:net";
import { chromium } from "playwright";

const base = new URL(process.env.BASE_URL || "http://127.0.0.1:8787/");
const args = [];
if (process.env.PREVIEW_IP) {
  assert.equal(base.hostname, "preview.brandprism.app");
  assert.ok(isIP(process.env.PREVIEW_IP));
  args.push("--host-resolver-rules=MAP preview.brandprism.app " + process.env.PREVIEW_IP);
}
const browser = await chromium.launch({ channel: "chrome", args });
const click = (page, action) => page.locator(`[data-action="${action}"]:visible`).first().click();
const cards = "#results article[data-asset]";

async function layout(page) {
  const overflow = await page.evaluate(() => {
    const containers = [document.documentElement, ...document.querySelectorAll("#board, #inspector, dialog[open]")];
    return containers.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => el.id || el.tagName);
  });
  assert.deepEqual(overflow, [], "Horizontal overflow at " + page.viewportSize().width + "px in " + overflow);
}

async function enter(page) {
  const response = await page.goto(base.href);
  assert.ok(response.ok());
  await page.locator(cards).first().waitFor();
  assert.equal(await page.locator(cards).count(), 52);
  await layout(page);
}

async function managedFiles(page) {
  const upload = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("Local document " + name) });
  const state = (value) => page.locator("#inspector .pill").filter({ hasText: value }).waitFor();
  await page.locator("#upload").setInputFiles(upload("brief.txt"));
  await state("Draft");
  assert.equal(await page.locator(cards).count(), 53);
  await click(page, "life-edit");
  await page.fill("#life-title", "Retail brief");
  await page.fill("#life-tags", "retail, campaign");
  await page.fill("#life-rights", "Approved channels only");
  await page.fill("#life-expires", "2099-12-31");
  await click(page, "life-save");
  await click(page, "life-review");
  await click(page, "life-decide:submit");
  await state("In review");
  await click(page, "page:Pending Review");
  const brief = page.locator(cards).filter({ hasText: "Retail brief" });
  await brief.click();
  await click(page, "life-review");
  await page.fill("#life-note", "Cleared for retail");
  await click(page, "life-decide:approve");
  await brief.waitFor({ state: "detached" });
  await click(page, "page:All Assets");
  await brief.click();
  await state("Approved");
  await click(page, "life-edit");
  assert.equal(await page.inputValue("#life-rights"), "Approved channels only");
  assert.equal(await page.inputValue("#life-tags"), "retail, campaign");
  assert.equal(await page.inputValue("#life-expires"), "2099-12-31");
  await click(page, "dismiss");
  await click(page, "life-replace");
  await page.locator("#life-file").setInputFiles(upload("revision.txt"));
  await click(page, "life-upload");
  await state("Draft");
  await click(page, "tab:History");
  const latest = page.locator(".life-history .life-row").first();
  assert.match(await latest.textContent(), /Version 2.*revision\.txt/s);
  assert.match(await page.locator("#inspector").textContent(), /Cleared for retail/);
  await click(page, "life-restore:0");
  await click(page, "life-confirm:0");
  await state("Draft");
  await click(page, "tab:History");
  assert.match(await latest.textContent(), /Version 3.*brief\.txt/s);
  await enter(page);
  assert.equal(await brief.count(), 0);
  console.log("Local upload, metadata, approval and restoration passed");
}

async function imageDownload(page, logo = false) {
  await click(page, "download");
  const ready = page.locator("#export-now:enabled");
  await ready.waitFor();
  if (!logo) {
    for (const [index, edge] of [
      [1, 480],
      [2, 960],
      [3, 1024],
    ]) {
      await click(page, "preset:" + index);
      await ready.waitFor();
      const actual = await page.locator("#out-summary img").evaluate(async (img) => {
        await img.decode();
        return Math.max(img.naturalWidth, img.naturalHeight);
      });
      assert.equal(actual, edge, "Use the chosen longest edge without upscaling");
    }
    await click(page, "preset:0");
  }
  await page.selectOption("#format-type", logo ? "png" : "jpeg");
  await page.locator("#limit-toggle").check();
  await click(page, "cap:50KB");
  await ready.waitFor();
  await layout(page);
  const [download] = await Promise.all([page.waitForEvent("download"), ready.click()]);
  const chunks = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk);
  const bytes = Buffer.concat(chunks);
  assert.ok(bytes.length > 0 && bytes.length < 50_000);
  assert.equal(bytes.toString("hex", 0, 3), logo ? "89504e" : "ffd8ff");
  console.log(page.viewportSize().width, download.suggestedFilename(), bytes.length, "bytes");
}

try {
  for (const viewport of [
    { width: 1440, height: 938 },
    { width: 390, height: 844 },
  ]) {
    const mobile = viewport.width < 600;
    const page = await browser.newPage({ viewport, isMobile: mobile, hasTouch: mobile });
    page.setDefaultTimeout(15_000);
    const failures = [];
    page.on("pageerror", (error) => failures.push(error.message));
    page.on("request", (request) => {
      if (request.url().startsWith(base.origin + "/") && !["GET", "HEAD"].includes(request.method())) {
        failures.push("Unexpected write request to preview");
      }
    });
    await enter(page);
    if (!mobile) await managedFiles(page);
    await page.locator('[data-asset="citrus"]').first().click();
    await layout(page);
    await imageDownload(page);
    if (!mobile) {
      await click(page, "page:Logos");
      assert.equal(await page.locator(cards).count(), 4);
      await page.locator('[data-asset="wordmark"]').first().click();
      await imageDownload(page, true);
    }
    assert.deepEqual(failures, []);
    await page.close();
  }
} finally {
  await browser.close();
}

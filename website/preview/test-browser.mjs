// Serve the preview build first, then run this file with BASE_URL set to its URL.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const sampleCount = 57;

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
  assert.equal(await page.locator(cards).count(), sampleCount);
  const spot = await page.locator('[data-asset="tangerine-spot"] .play').boundingBox();
  assert.ok(spot.y >= 0 && spot.y < page.viewportSize().height, "Featured video on the first screen");
  await layout(page);
}

// navigation checks that resizing or dismissing the sidebar preserves a selection.
async function navigation(page) {
  const sidebar = page.locator("#sidebar");
  const toggle = sidebar.locator(".glass");
  const mobile = page.viewportSize().width < 960;
  const opener = mobile ? page.locator(".mobile-logo") : toggle;
  // settled waits for the drawer or rail to reach its final position, including with reduced motion.
  async function settled(expanded) {
    await page.waitForFunction(() => !document.querySelector("#sidebar").getAnimations().length);
    assert.equal(await opener.getAttribute("aria-expanded"), String(expanded));
    assert.equal(await sidebar.evaluate((node) => node.inert), mobile && !expanded);
    if (mobile) {
      const right = await sidebar.evaluate((node) => node.getBoundingClientRect().right);
      assert.equal(right > 0, expanded);
    } else {
      assert.equal((await sidebar.boundingBox()).width, expanded ? 216 : 70);
    }
  }

  await settled(!mobile);
  if (mobile) {
    for (const dismiss of ["Escape", "shade"]) {
      await opener.click();
      await settled(true);
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      if (dismiss === "Escape") {
        await page.keyboard.press("Escape");
      } else {
        const shade = page.locator("#shade");
        await shade.click({ position: { x: (await shade.boundingBox()).width - 12, y: 100 } });
      }
      await settled(false);
      if (dismiss === "Escape") assert.ok(await opener.evaluate((el) => el === document.activeElement));
    }
  } else {
    const positions = () =>
      page.locator('#nav [data-action^="page:"] > .ic').evaluateAll((icons) =>
        icons.map((icon) => {
          const { x, y } = icon.getBoundingClientRect();
          return [Math.round(x), Math.round(y)];
        }),
      );
    const docked = await positions();
    assert.ok(docked.length > 0);
    await toggle.click();
    await settled(false);
    assert.deepEqual(await positions(), docked, "Icons stay aligned on the collapsed rail");
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 390, height: desktop.height });
    await page.locator(".mobile-logo").click();
    await page.waitForSelector("#app.open");
    await page.setViewportSize(desktop);
    await page.waitForSelector("main:not([inert])");
    await settled(false);
    await toggle.click();
    await settled(true);
  }
  assert.equal(await page.locator(cards + ".picked").count(), 2);
  await layout(page);
}

async function checkSelects(page, ...ids) {
  for (const id of ids) {
    const field = page.locator("dialog[open] select#" + id);
    await field.waitFor();
    const { appearance, inset, fits } = await field.evaluate((select) => {
      const style = getComputedStyle(select);
      const box = select.getBoundingClientRect();
      const fits = [select.parentElement, select.closest("dialog")].every((container) => {
        const bounds = container.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      });
      return { appearance: style.appearance, inset: parseFloat(style.paddingInlineEnd), fits };
    });
    assert.ok(["none", "base-select"].includes(appearance), id + " uses the shared chevron");
    assert.ok(inset >= 30, id + " reserves space for the chevron");
    assert.ok(fits, id + " fits its row and dialog");
  }
  await layout(page);
}

async function dropdowns(page) {
  await page.locator("#filter").click();
  await page.selectOption("#kind", "Document");
  await page.selectOption("#density", "Small");
  await checkSelects(page, "kind", "collection-filter", "density");
  await click(page, "apply");
  const results = await page.locator(cards).evaluateAll((rows) => rows.map((row) => row.dataset.asset));
  assert.deepEqual(results.sort(), ["about", "brief", "css", "guidelines"]);
  await page.locator("#filter").click();
  assert.equal(await page.inputValue("#density"), "Small");
  await click(page, "reset");
  assert.equal(await page.locator(cards).count(), sampleCount);

  for (const id of ["citrus", "listening"]) {
    if (page.viewportSize().width > 600) await page.locator(`[data-asset="${id}"]`).hover();
    await click(page, "pick:" + id);
  }
  await navigation(page);
  await page.locator('#tray [data-action="add"]').click();
  await checkSelects(page, "destination");
  const longName = "W".repeat(36);
  await click(page, "new-collection");
  await page.fill("#newCol", longName);
  await page.press("#newCol", "Enter");
  await page.locator('#tray [data-action="add"]').click();
  await page.selectOption("#destination", longName);
  const clear = await page.locator("#destination").evaluate((select) => {
    if (getComputedStyle(select).appearance !== "base-select") return true; // System picker.
    const label = select.querySelector("selectedcontent");
    const arrow = select.parentElement.querySelector("svg");
    return (
      label.getBoundingClientRect().right <= arrow.getBoundingClientRect().left - 4 &&
      getComputedStyle(label).overflow === "hidden" &&
      getComputedStyle(label).textOverflow === "ellipsis"
    );
  });
  assert.ok(clear, "Long collection names stop before the chevron");
  await click(page, "dismiss");
  await click(page, "send");
  await checkSelects(page, "permission", "expiration");
  await click(page, "dismiss");
  await click(page, "cleartray");
  await page.locator("#filter").click();
  await page.selectOption("#collection-filter", longName);
  await click(page, "apply");
  assert.equal(await page.locator(cards).count(), 2);
  await layout(page);
  await click(page, "clear:collection");
  assert.equal(await page.locator(cards).count(), sampleCount);
}

// videoPreviews checks poster-only browsing, playback and the original MP4 download.
async function videoPreviews(page, mobile) {
  const metadata = JSON.parse(readFileSync(new URL("spots/metadata.json", import.meta.url), "utf8"));
  const videos = [
    ["tangerine-spot", "Turn It Up", metadata.tangerine],
    ["facets-spot", "Light, Bottled", metadata.facets],
    ["poolside-spot", "Cool Down", metadata.poolside],
    ["video", "Rails in motion", { width: 1280, height: 720, duration: 7.6, audio: false }],
  ];
  const requests = [];
  // track records any early MP4 requests, including metadata preloads.
  function track(request) {
    if (new URL(request.url()).pathname.endsWith(".mp4")) requests.push(request.url());
  }
  page.on("request", track);
  await page.goto(new URL("#videos", base).href);
  assert.equal(await page.locator('#chips [data-action="clear:type"] span').textContent(), "Video");
  assert.equal(await page.locator(cards).count(), videos.length);
  for (const [id, title, info] of videos) {
    const card = page.locator(`[data-asset="${id}"]`);
    await card.locator("img").scrollIntoViewIfNeeded();
    await card.locator("img").evaluate((img) => img.decode());
    const duration = info.duration < 6 ? "0:05" : "0:08";
    assert.equal(await card.locator(".timecode").textContent(), duration);
    assert.equal(await card.locator(".play").getAttribute("aria-label"), `Play ${title} ${duration}`);
  }
  assert.equal(await page.locator("video").count(), 0);
  assert.deepEqual(requests, [], "Videos load only after opening a preview");
  page.off("request", track);
  await layout(page);

  for (const [id, title, info] of mobile ? videos.slice(0, 1) : videos) {
    const play = page.locator(`[data-asset="${id}"] .play`);
    if (mobile) await play.tap();
    else await play.press("Enter");
    const player = page.locator("dialog[open] video");
    await page.waitForFunction(() => document.querySelector("dialog[open] video")?.currentTime > 0);
    const clip = await player.evaluate((el) => ({
      title: el.getAttribute("aria-label"),
      width: el.videoWidth,
      height: el.videoHeight,
      duration: el.duration,
      controls: el.controls && el.playsInline && el.muted,
    }));
    assert.equal(clip.title, title);
    assert.equal(clip.width, info.width);
    assert.equal(clip.height, info.height);
    assert.ok(Math.abs(clip.duration - info.duration) < 0.05);
    assert.ok(clip.controls);
    await layout(page);
    const sound = page.getByRole("button", { name: "Sound", exact: true });
    assert.equal(await sound.count(), info.audio ? 1 : 0);
    if (id !== "tangerine-spot") {
      await click(page, "dismiss");
      continue;
    }
    await player.evaluate((el) => el.pause());
    await sound.click();
    await page.locator('[data-action="sound"][aria-pressed="true"]').waitFor();
    await click(page, "take");
    assert.ok(await player.evaluate((el) => !el.muted && el.paused && el.currentTime > 0));
    await click(page, "take");
    await player.evaluate((el) => (el.muted = true));
    await page.locator('[data-action="sound"][aria-pressed="false"]').waitFor();
    await page.locator('dialog [data-action="download"]').click();
    const [download] = await Promise.all([page.waitForEvent("download"), click(page, "save:source")]);
    assert.equal(download.suggestedFilename(), "tangerine.mp4");
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    assert.ok(Buffer.concat(chunks).equals(readFileSync(new URL("spots/tangerine.mp4", import.meta.url))));
  }
  await click(page, "clear:type");
  assert.equal(await page.locator(cards).count(), sampleCount);
  await page.goto("about:blank");
  console.log(page.viewportSize().width, "Video posters, player, sound and original download passed");
}

// filePreviews checks document tiles and readers with local files that never leave the tab.
async function filePreviews(page, mobile) {
  const selects = page.locator('[data-asset="selects"] .file-inlay img');
  assert.equal(await selects.count(), 3);
  const archive = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.getContext("2d").fillRect(0, 0, canvas.width, canvas.height);
    const png = await new Promise((resolve) => canvas.toBlob(resolve));
    const zip = window.zipArchive({
      "Campaign/cover.png": new Uint8Array(await png.arrayBuffer()),
      ["Campaign/" + "W".repeat(120) + ".txt"]: "Notes",
    });
    return Array.from(new Uint8Array(await zip.arrayBuffer()));
  });
  const literal = "<em data-probe>Literal text</em>";
  const uploads = [
    ["Portfolio", "zip", "application/zip", archive],
    ["Outline", "md", "text/markdown", "# Launch notes\n\n" + literal],
    ["Memo", "txt", "text/plain", "Project copy\n" + literal],
    ["Broken", "zip", "application/zip", "incomplete"],
  ];
  await page.locator("#upload").setInputFiles(
    uploads.map(([title, ext, mimeType, data]) => ({
      name: title + "." + ext,
      mimeType,
      buffer: Buffer.from(data),
    })),
  );
  const reader = page.locator("dialog[open] .file-reader");
  for (const [title, ext] of uploads) {
    const card = page.locator(cards).filter({ has: page.getByText(title, { exact: true }) });
    assert.ok((await card.locator(".file-badge").textContent()).includes(ext.toUpperCase()));
    const inlay = card.locator(".file-inlay");
    if (title === "Broken") {
      assert.equal(await inlay.locator("img").count(), 0);
      continue;
    }
    await inlay.waitFor();
    if (ext === "zip") {
      const image = inlay.locator("img").first();
      await image.scrollIntoViewIfNeeded();
      await image.evaluate((img) => img.decode());
    } else {
      assert.match(await inlay.textContent(), ext === "md" ? /Launch notes/ : /Project copy/);
      assert.equal(await inlay.locator("[data-probe]").count(), 0);
      if (mobile) continue;
    }
    await card.locator(".caption").click();
    await page.locator('#inspector .ins-head [data-action^="full:"]').click();
    if (ext === "zip") {
      assert.match(await reader.textContent(), /cover\.png/);
    } else {
      if (ext === "md") await reader.locator("h1,h2,h3").filter({ hasText: "Launch notes" }).first().waitFor();
      assert.equal(await reader.locator("[data-probe]").count(), 0);
      assert.ok((await reader.textContent()).includes(literal));
    }
    await layout(page);
    await click(page, "dismiss");
    if (mobile) await click(page, "close");
  }
  assert.equal(await page.locator(cards).count(), sampleCount + uploads.length);
  await enter(page);
}

async function managedFiles(page) {
  const upload = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("Local document " + name) });
  const state = (value) => page.locator("#inspector .pill").filter({ hasText: value }).waitFor();
  await page.locator("#upload").setInputFiles(upload("brief.txt"));
  await state("Draft");
  assert.equal(await page.locator(cards).count(), sampleCount + 1);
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
  assert.match(await brief.locator(".file-inlay").textContent(), /revision\.txt/);
  assert.match(await latest.textContent(), /Version 2.*revision\.txt/s);
  assert.match(await page.locator("#inspector").textContent(), /Cleared for retail/);
  await click(page, "life-restore:0");
  await click(page, "life-confirm:0");
  await state("Draft");
  await click(page, "tab:History");
  assert.match(await brief.locator(".file-inlay").textContent(), /brief\.txt/);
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
  await checkSelects(page, "format-type", "limit-unit");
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
      if (!["GET", "HEAD"].includes(request.method())) {
        failures.push("Unexpected write request to preview");
      }
    });
    await videoPreviews(page, mobile);
    await enter(page);
    await dropdowns(page);
    await filePreviews(page, mobile);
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

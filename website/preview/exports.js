function isImage(a) {
  return ["Image", "Logo", "Template"].includes(a.type);
}
async function readOriginal(f) {
  const r = await fetch(f.src);
  const mime = r.headers.get("content-type")?.split(";")[0];
  if (!r.ok || (!f.src.startsWith("blob:") && mime !== f.mime))
    throw Error("This file is unavailable. Please try again.");
  const blob = await r.blob();
  if (blob.size !== f.bytes) throw Error("The full file did not download. Please try again.");
  return blob;
}
async function selectionZip(rows) {
  const entries = Object.create(null),
    names = new Set();
  for (const row of rows) {
    const clean = row.name.replace(/[\\/\u202a-\u202e\u2066-\u2069]/g, "_").replace(/^\.+/, "") || "file";
    let n = 1,
      name = clean;
    while (names.has(name.toLowerCase())) name = ++n + "-" + clean;
    names.add(name.toLowerCase());
    entries[name] = new Uint8Array(await row.blob.arrayBuffer());
  }
  return zipArchive(entries);
}
function save(blob, name) {
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
async function exported(a, f, format = "source") {
  if (format === "source") return { blob: await readOriginal(f), name: f.name };
  const img = new Image();
  img.src = f.src;
  await img.decode();
  const can = document.createElement("canvas");
  can.width = format === "small" ? Math.min(640, f.w) : f.w;
  can.height = Math.round((can.width * f.h) / f.w);
  can.getContext("2d").drawImage(img, 0, 0, can.width, can.height);
  const blob = await new Promise((r) => can.toBlob(r, "image/png"));
  if (!blob) throw Error("PNG");
  return { blob, name: f.name.replace(/\.\w+$/, "") + "-" + can.width + ".png" };
}
async function download(keys, format = "source") {
  const list = keys.map(pair);
  if (!list.length || list.some(({ a, n }) => !permitted(a, n))) return;
  if (list.length > 1 && list.reduce((sum, { f }) => sum + f.bytes, 0) > archiveLimit) {
    show("limit", "Selection too large", "<p>Choose up to 100 MB of files per ZIP.</p>");
    return;
  }
  const rows = await Promise.all(list.map(async ({ a, f }) => exported(a, f, format)));
  if (rows.length === 1) save(rows[0].blob, rows[0].name);
  else {
    save(await selectionZip(rows), "BrandPrism-selection.zip");
  }
  hide();
  toast(`Prepared ${rows.length === 1 ? rows[0].name : rows.length + " files"}`);
}
let exportState = null;
const byteLabel = (n) =>
  n >= 1000000
    ? (n / 1000000).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " MB"
    : n >= 1000
      ? (n / 1000).toLocaleString("en-US", { maximumFractionDigits: 2 }) + " KB"
      : n + " bytes";
const dimensions = (w, h) => w.toLocaleString("en-US") + " × " + h.toLocaleString("en-US");
const exportSizes = [
  ["Original", 0],
  ["Small", 480],
  ["Medium", 960],
  ["Large", 1920],
];
function cancelExports() {
  const s = exportState;
  if (!s) return;
  clearTimeout(s.timer);
  s.abort = true;
  for (const url of s.links) URL.revokeObjectURL(url);
  exportState = null;
}
async function optimize(entry, opts, valid) {
  const { a, f } = entry;
  const original = await readOriginal(f);
  const type =
    opts.type === "auto"
      ? a.type === "Logo" || a.type === "Template"
        ? "png"
        : (f.mime || original.type).split("/")[1]
      : opts.type;
  const mime = "image/" + type;
  const max = Math.max(f.w, f.h);
  const target = Math.min(max, opts.px || max);
  if (
    target === max &&
    (!opts.px || extension(f) !== "SVG") &&
    (opts.type === "auto" || mime === original.type) &&
    original.size < opts.cap
  ) {
    return { blob: original, name: f.name, w: f.w, h: f.h, format: extension(f), original: true };
  }
  if (!valid()) throw Error("Canceled");
  if (!["png", "jpeg", "webp"].includes(type)) throw Error("Choose an image format to resize this file.");
  const img = new Image();
  img.src = f.src;
  await img.decode();
  const canvas = document.createElement("canvas");
  const measure = async (q) => {
    if (!valid()) throw Error("Canceled");
    const blob = await new Promise((r) => canvas.toBlob(r, mime, q));
    if (!blob || blob.type !== mime)
      throw Error(`This browser cannot export ${type.toUpperCase()}. Choose a different format.`);
    return blob;
  };
  const min = Math.min(64, target);
  let edge = target;
  while (valid()) {
    const w = Math.max(1, Math.round((f.w * edge) / max)),
      h = Math.max(1, Math.round((f.h * edge) / max));
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, w, h);
    let blob = await measure(0.94);
    if (blob.size >= opts.cap && type !== "png") {
      let lo = 0.72,
        hi = 0.94;
      blob = await measure(lo);
      if (blob.size < opts.cap) {
        for (let i = 0; i < 5; i++) {
          const q = (lo + hi) / 2,
            next = await measure(q);
          if (next.size < opts.cap) {
            lo = q;
            blob = next;
          } else hi = q;
        }
      }
    }
    if (blob.size < opts.cap) {
      const suffix = type === "jpeg" ? "jpg" : type;
      return {
        blob,
        w,
        h,
        name: f.name.replace(/\.\w+$/, "") + "-" + w + "x" + h + "." + suffix,
        format: suffix.toUpperCase(),
        reduced: edge < target,
      };
    }
    if (edge === min)
      throw Error("This limit would make the image too small. Raise the limit or choose a different format.");
    edge = Math.max(min, Math.floor(edge * Math.min(0.93, Math.sqrt(opts.cap / blob.size) * 0.98)));
  }
  throw Error("Canceled");
}
function printOutputs(s, rows, opts) {
  const all = rows.reduce((total, r) => total + r.blob.size, 0);
  const hasCap = Number.isFinite(opts.cap);
  $("#out-summary").innerHTML = rows
    .map((r, i) => {
      const url = URL.createObjectURL(r.blob);
      s.links.push(url);
      const a = s.entries[i].a;
      const info = `${r.format} &nbsp;·&nbsp; ${dimensions(r.w, r.h)} px`;
      return `<div class="export-row">
  <a class="ex-thumb" href="${url}" target="_blank" rel="noopener" title="Open full preview" style="background:${a.bg || "#ebedf0"}"><img alt="${esc(a.title)}" src="${url}"></a>
  <div class="ex-name"><strong>${esc(a.title)}</strong><span>${info}</span></div>
  <span class="ex-bytes" title="${r.blob.size.toLocaleString("en-US")} bytes">${hasCap && r.blob.size + 10 >= opts.cap ? r.blob.size.toLocaleString("en-US") + " B" : byteLabel(r.blob.size)}${hasCap ? icon("checkcircle") : ""}</span></div>`;
    })
    .join("");
  const limited = rows.some((r) => r.reduced);
  $("#export-note").textContent =
    rows.length > 1
      ? `ZIP contains ${rows.length} images · ${byteLabel(all)} before packaging.${limited ? " Some images were resized to fit." : ""}`
      : limited
        ? "Dimensions were reduced to meet your limit."
        : rows[0].original
          ? "The original file fits. No conversion needed."
          : s.entries[0].a.type === "Logo"
            ? "Transparency is preserved."
            : "Ready to download.";
  if (rows[0].original && !hasCap && rows.length === 1) $("#export-note").textContent = "Original file, unchanged.";
}
function planExports(immediate = false) {
  const s = exportState;
  if (!s) return;
  const rev = ++s.rev;
  clearTimeout(s.timer);
  const valid = () => s === exportState && !s.abort && s.rev === rev;
  const custom = $("#limit-toggle").checked;
  const cap = custom ? Math.floor(Number($("#limit-val").value) * Number($("#limit-unit").value)) : Infinity;
  const type = $("#format-type").value;
  const px = exportSizes[s.idx][1];
  const opts = { type, px, cap };
  const submit = $("#export-now");
  submit.disabled = true;
  s.ready = null;
  $("#constraints").hidden = !custom;
  $("#preset-0 strong").textContent = custom ? "Best fit" : type !== "auto" ? "Full size" : "Original";
  $("#preset-0 small").textContent = custom ? "Auto" : "Native";
  document.querySelectorAll(".preset").forEach((el, i) => {
    el.ariaPressed = String(i === s.idx);
  });
  const note = $("#export-note");
  note.classList.remove("problem");
  $("#out-summary").classList.add("working");
  if (custom && (!Number.isSafeInteger(cap) || cap <= 0)) {
    note.textContent = "Enter a positive size in KB or MB.";
    note.classList.add("problem");
    return;
  }
  note.textContent = "Calculating actual file size…";
  s.timer = setTimeout(
    async () => {
      try {
        const rows = [];
        for (const entry of s.entries) {
          if (!valid()) return;
          const r = await optimize(entry, opts, valid);
          if (r.blob.size >= cap) throw Error("File is too large for this limit.");
          rows.push(r);
        }
        if (!valid()) return;
        s.links.forEach((u) => URL.revokeObjectURL(u));
        s.links = [];
        printOutputs(s, rows, opts);
        s.ready = rows;
        submit.disabled = false;
        $("#out-summary").classList.remove("working");
      } catch (err) {
        if (!valid()) return;
        note.classList.add("problem");
        note.textContent = err.message;
        $("#out-summary").innerHTML = "";
      }
    },
    immediate ? 0 : 185,
  );
}
async function saveReady() {
  const s = exportState;
  if (!s?.ready || s.entries.some(({ a, n }) => !permitted(a, n))) return;
  const rows = s.ready;
  S.lastExport = {
    idx: s.idx,
    type: $("#format-type").value,
    limit: $("#limit-toggle").checked,
    val: $("#limit-val").value,
    unit: $("#limit-unit").value,
  };
  $("#export-now").disabled = true;
  if (rows.length === 1) {
    save(rows[0].blob, rows[0].name);
  } else {
    const zip = await selectionZip(rows);
    if (exportState !== s || s.ready !== rows) return;
    save(zip, "BrandPrism-images.zip");
  }
  hide();
  toast(rows.length > 1 ? `Downloaded ${rows.length} images` : "Downloaded " + rows[0].name);
}
function exportDialog(keys) {
  const entries = keys.map(pair);
  if (!entries.length || entries.some(({ a, n }) => !permitted(a, n) || !isImage(a))) return;
  const alpha = entries.some(({ a }) => a.type === "Logo" || a.type === "Template");
  const batch = entries.length > 1;
  if (batch && entries.reduce((sum, { f }) => sum + f.bytes, 0) > archiveLimit) {
    show("limit", "Selection too large", "<p>Choose up to 100 MB of files per ZIP.</p>");
    return;
  }
  const sizeBtns = exportSizes
    .map(
      ([label, px], i) =>
        `<button id="preset-${i}" class="preset" aria-pressed="${i === 0}" data-action="preset:${i}"><strong>${label}</strong><small>${px ? px.toLocaleString("en-US") + " px" : "Native"}</small></button>`,
    )
    .join("");
  const markup = `<div id="out-summary" aria-live="polite"></div>
 <div class="ex-size"><strong>Image size</strong><span>Longest edge · No upscaling</span></div>
 <div class="presets" role="group" aria-label="Image size">${sizeBtns}</div>
 <label class="ex-format"><strong>Format</strong><select id="format-type"><option value="auto">Automatic</option>${alpha ? "" : '<option value="jpeg">JPEG</option>'}<option value="webp">WebP</option><option value="png">PNG</option></select></label>
 <label class="ex-toggle"><strong>${batch ? "Limit each image to" : "Limit file size"}</strong><input type="checkbox" role="switch" id="limit-toggle"></label>
 <div id="constraints" hidden><div class="cap-edit"><span>Under</span><input aria-label="Maximum file size" inputmode="decimal" id="limit-val" type="number" min="0.001" step="any" value="500"><select id="limit-unit" aria-label="File size unit"><option value="1000">KB</option><option value="1000000">MB</option></select></div>
 <div class="shortcuts">${[
   [50, "KB"],
   [100, "KB"],
   [500, "KB"],
   [1, "MB"],
 ]
   .map(([n, u]) => `<button data-action="cap:${n}${u}">${n} ${u}</button>`)
   .join("")}</div></div>
 ${S.lastExport ? '<button class="textlink repeat-export" data-action="repeat">Use last settings</button>' : ""}
 <div id="export-note" role="status"></div>`;
  show(
    "download",
    batch ? `Download ${entries.length} images` : "Download image",
    markup,
    `${action("dismiss", "Cancel", "outline")}<button type="button" class="action primary" data-action="export-now" id="export-now" disabled>${icon("download")}${batch ? "Download ZIP" : "Download"}</button>`,
    "export-dialog",
  );
  exportState = { idx: 0, entries, rev: 0, links: [], ready: null };
  for (const q of ["#limit-val", "#limit-unit", "#limit-toggle", "#format-type"])
    $(q).oninput = () => planExports(false);
  planExports(true);
}
function repeatExport() {
  const last = S.lastExport;
  if (!last || !exportState) return;
  exportState.idx = last.idx;
  $("#format-type").value = last.type;
  if (!$("#format-type").value) $("#format-type").value = "auto";
  $("#limit-toggle").checked = last.limit;
  $("#limit-val").value = last.val;
  $("#limit-unit").value = last.unit;
  planExports(true);
}
function formats(a) {
  if (!isImage(a)) {
    const f = file(a);
    show("download", a.title, choice("save:source", "Original " + extension(f), `${f.name} · ${size(f)}`, "download"));
    return;
  }
  exportDialog([key(a)]);
}

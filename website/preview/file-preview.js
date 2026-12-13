// readFilePreview reads a capped excerpt, leaving the source untouched.
async function readFilePreview(source, ext) {
  if (ext === "zip") return zipPreview(source);
  if (!["md", "markdown", "txt"].includes(ext)) return null;
  const limit = 64 * 1024;
  try {
    const bytes = await source.slice(0, limit).arrayBuffer();
    const truncated = source.size > limit;
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: truncated });
    return text.includes("\0") ? null : { text, truncated };
  } catch {
    return null;
  }
}

// fileGlyph identifies both top-level files and items inside a ZIP.
function fileGlyph(ext) {
  if (["SVG", "JPG", "JPEG", "WEBP", "PNG", "GIF"].includes(ext)) return "picture";
  return { ZIP: "archive", MD: "markdown", MARKDOWN: "markdown", CSS: "code" }[ext] || "document";
}

// fileBadge pairs the extension with a shape that remains legible on small tiles.
function fileBadge(f) {
  const ext = extension(f);
  const glyph = fileGlyph(ext);
  return `<span class="file-badge">${icon(glyph)}${ext === "MARKDOWN" ? "MD" : ext}</span>`;
}

// markdownPreview renders only inert text, headings, lists and simple emphasis.
// Never interpolate raw HTML or create external links and image requests.
function markdownPreview(raw) {
  let html = "",
    list = "",
    inCode = false;
  for (const line of raw.replace(/\r\n?/g, "\n").split("\n")) {
    const fence = line.startsWith("```");
    const bullet = !inCode && line.match(/^\s*(?:([-+*])|\d+\.)\s+(.+)$/);
    const next = bullet ? (bullet[1] ? "ul" : "ol") : "";
    if (list !== next) {
      if (list) html += "</" + list + ">";
      if (next) html += "<" + next + ">";
      list = next;
    }
    if (fence) {
      html += inCode ? "</code></pre>" : "<pre><code>";
      inCode = !inCode;
    } else if (inCode) {
      html += esc(line) + "\n";
    } else if (line.trim()) {
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      const tag = heading ? "h" + Math.min(3, heading[1].length) : bullet ? "li" : "p";
      const text = esc(heading?.[2] || bullet?.[2] || line).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
      html += "<" + tag + ">" + text + "</" + tag + ">";
    }
  }
  if (list) html += "</" + list + ">";
  if (inCode) html += "</code></pre>";
  return html;
}

// archivePictures uses only prevalidated catalog artwork or reencoded local thumbnails.
function archivePictures(images) {
  return images
    .map(
      ({ name, src, bg, vector }) =>
        `<span class="file-print${vector ? " vector" : ""}"${bg ? ` style="background:${esc(bg)}"` : ""}><img src="${esc(src)}" alt="${esc(name)}" loading="lazy" decoding="async" draggable="false"></span>`,
    )
    .join("");
}

// archiveNames displays directory entries as labels, never as paths or links.
function archiveNames(names) {
  return names
    .map((name) => `<span class="file-member">${icon(fileGlyph(extension({ name })))}<bdi>${esc(name)}</bdi></span>`)
    .join("");
}

// fileCount formats the file count independently of the number of shown names.
function fileCount(count) {
  return count.toLocaleString("en-US") + (count === 1 ? " file" : " files");
}

// fileInlay composes a miniature page or a stack of archive photos inside an asset tile.
function fileInlay(f) {
  const ext = extension(f);
  const { contents, images, count, text } = f.preview || {};
  const md = ext === "MD" || ext === "MARKDOWN";
  let body, kind;
  if (contents) {
    kind = "archive";
    body = images?.length
      ? `<span class="file-fan">${archivePictures(images)}</span>`
      : `<span class="file-sheet file-index">${contents.length ? archiveNames(contents.slice(0, 5)) : icon("archive")}</span>`;
    body += `<span class="file-count">${fileCount(count)}</span>`;
  } else if (text?.trim()) {
    kind = md ? "markdown" : ext === "CSS" ? "code" : "text";
    const excerpt = text.trim().slice(0, 460);
    body = `<span class="file-sheet">${md ? markdownPreview(excerpt) : esc(excerpt)}</span>`;
  } else {
    kind = "opaque";
    body = icon(ext === "ZIP" ? "archive" : "document");
  }
  return `<span class="file-inlay ${kind}" aria-hidden="true">${body}${fileBadge(f)}</span>`;
}

// fileReader provides a scrollable reading view without executing document markup.
function fileReader(f) {
  const { contents, images, count, text, truncated } = f.preview || {};
  let content;
  if (contents) {
    const gallery = images?.length ? `<div class="file-gallery">${archivePictures(images)}</div>` : "";
    content = gallery + `<h3>${fileCount(count)}</h3>${archiveNames(contents)}`;
    if (truncated) content += `<p>Showing the first ${contents.length} entries.</p>`;
  } else if (text != null) {
    content = !text.trim()
      ? "<p>Empty file</p>"
      : ["MD", "MARKDOWN"].includes(extension(f))
        ? markdownPreview(text)
        : "<pre>" + esc(text) + "</pre>";
    if (truncated) content += "<p>Showing the first 64 KB.</p>";
  } else {
    content = "<p>Preview unavailable for this file.</p>";
  }
  return `<div class="file-reader" tabindex="0"><div class="file-meta">${fileBadge(f)}<bdi>${esc(f.name)}</bdi><small>${size(f)}</small></div>${content}</div>`;
}

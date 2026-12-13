// The public gallery serves a fixed, sanitized export. It never contacts a private library.
const previews = /^\/api\/v1\/t\/([a-f0-9]{40})\/public\/(tile_224|tile_500|fit_720|fit_1280|fit_1920|width_400)$/;
const details = /^\/api\/v1\/photos\/(p[a-z0-9]{15})$/;
const brandPage = /^\/library\/brand\/(logos|colors|fonts|templates|guidelines|kits|press)\/?$/;
const noIndex = { "X-Robots-Tag": "noindex", "X-Content-Type-Options": "nosniff" };
const installFiles = new Map([
  ["/llms.txt", "text/plain; charset=utf-8"],
  ["/SKILL.md", "text/markdown; charset=utf-8"],
  ["/brandprism-skill.zip", "application/zip"],
  ["/install.sh", "text/plain; charset=utf-8"],
  ["/install.ps1", "text/plain; charset=utf-8"],
  ["/compose.yaml", "text/plain; charset=utf-8"],
  ["/SHA256SUMS", "text/plain; charset=utf-8"]
]);

function notFound() {
  return new Response("Not found", { status: 404, headers: noIndex });
}

function number(params, key, fallback) {
  const value = params.get(key);
  return /^\d{1,6}$/.test(value) ? Number(value) : fallback;
}

// Match any member of a group. Put the matching image first while retaining its siblings.
export function search({ photos, details }, params) {
  const words = (params.get("q") || "").slice(0, 256).trim().toLowerCase().split(/\s+/);
  const color = params.get("color");
  const type = params.get("type");
  const collection = params.get("collection");
  const groups = new Map();
  for (const photo of photos) {
    if (collection && photo.Collection !== collection) continue;
    const key = photo.Group || photo.UID;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(photo);
  }
  const matches = [];
  for (const variants of groups.values()) {
    const cover = variants.find(p => {
      const mainColor = p.Files[0].MainColor;
      if ((type && type !== p.Type) || (color && color !== mainColor)) return false;
      const text = [p.Title, p.Caption, p.FileName, p.Collection, mainColor, details[p.UID]?.Details?.Keywords].join(" ").toLowerCase();
      return words.every(word => text.includes(word));
    });
    if (!cover) continue;
    matches.push(variants.length === 1 ? cover : {
      ...cover, Variants: [cover, ...variants.filter(p => p !== cover)]
    });
  }

  const [order, direction] = (params.get("order") || "newest").split("-");
  if (order === "name") {
    matches.sort((a, b) => a.FileName.localeCompare(b.FileName));
  } else if (order === "size") {
    matches.sort((a, b) => b.Files[0].Size - a.Files[0].Size);
  }
  const reverse = direction ? direction === (order === "name" ? "desc" : "asc") : params.get("reverse") === "true";
  if (reverse) matches.reverse();

  const offset = number(params, "offset", 0);
  const limit = Math.min(1000, number(params, "count", 100));
  const page = matches.slice(offset, offset + limit);
  return Response.json(page, { headers: {
    ...noIndex, "X-Count": String(page.length), "X-Limit": String(limit), "X-Offset": String(offset)
  } });
}

async function serve(url, assets) {
  const path = url.pathname;
  const asset = file => assets.fetch(new URL(file, url));
  if (path === "/") return asset("/index.html");
  if (path === "/install/" || path === "/install.html") return Response.redirect(new URL("/install", url), 308);
  if (path === "/install") return asset("/install.html");
  if (installFiles.has(path)) {
    const response = await asset(path);
    if (!response.ok) return notFound();
    const headers = new Headers({
      "Content-Type": installFiles.get(path),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache, no-transform"
    });
    if (path === "/brandprism-skill.zip") headers.set("Content-Disposition", 'attachment; filename="brandprism-skill.zip"');
    return new Response(response.body, { headers });
  }
  if (path === "/source.tar.gz") {
    const response = await asset(path);
    if (!response.ok) return notFound();
    return new Response(response.body, { headers: {
      ...noIndex, "Content-Type": "application/gzip", "Content-Disposition": 'attachment; filename="BrandPrism-demo-source.tar.gz"'
    } });
  }
  if (path === "/library" || path === "/library/") return Response.redirect(new URL("/library/browse?view=cards", url), 302);
  if (path === "/library/browse" || brandPage.test(path)) {
    const response = await asset("/demo.html");
    return new Response(response.body, { status: response.status, headers: {
      ...noIndex, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache"
    } });
  }
  if (path === "/api/v1/session") return Response.json({}, { headers: noIndex });
  const thumb = previews.exec(path);
  if (thumb) {
    const webp = thumb[2] === "width_400";
    const response = await asset("/thumbs/" + thumb[1] + "/" + thumb[2] + (webp ? ".webp" : ".jpg"));
    if (!response.ok) return notFound();
    return new Response(response.body, { headers: {
      ...noIndex, "Content-Type": webp ? "image/webp" : "image/jpeg", "Cache-Control": "public, max-age=86400"
    } });
  }
  const photo = details.exec(path);
  if (path === "/api/v1/config" || path === "/api/v1/photos" || photo) {
    const response = await asset("/demo.json");
    if (!response.ok) return notFound();
    const library = await response.json();
    if (photo) {
      const record = library.details[photo[1]];
      return record ? Response.json(record, { headers: noIndex }) : notFound();
    }
    if (path === "/api/v1/config") return Response.json(library.config, { headers: noIndex });
    return search(library, url.searchParams);
  }
  if (path.startsWith("/media/") || path.startsWith("/static/") ||
      ["/styles.css", "/nav.js", "/robots.txt", "/sitemap.xml", "/LICENSE.txt"].includes(path)) {
    return assets.fetch(url);
  }
  return notFound();
}

export default {
  async fetch(request, env) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);
    // Preserve byte ranges for native video playback and seeking.
    if (url.pathname === "/media/rails-motion.mp4") return env.ASSETS.fetch(request);
    const response = await serve(url, env.ASSETS);
    return request.method === "HEAD" ? new Response(null, response) : response;
  }
};

import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { search } from "./worker.mjs";

function photo(UID, Group, MainColor, Size) {
  return { UID, Group, Title: Group, Type: "image", FileName: UID + ".webp", Files: [{ MainColor, Size }] };
}
const library = {
  photos: [photo("b1", "Pool", "blue", 12), photo("b2", "Pool", "cyan", 23), photo("a1", "Track", "red", 5)],
  details: { b2: { Details: { Keywords: "water, sport" } } }
};

test("one cover represents the entire group and pagination counts covers", async () => {
  const response = search(library, new URLSearchParams("count=1&offset=0"));
  const [cover] = await response.json();
  assert.equal(response.headers.get("X-Count"), "1");
  assert.equal(cover.UID, "b1");
  assert.deepEqual(cover.Variants.map(p => p.UID), ["b1", "b2"]);
  const [single] = await search(library, new URLSearchParams("count=1&offset=1")).json();
  assert.equal(single.UID, "a1");
  assert.equal(single.Variants, undefined);
});

test("search can reveal a matching variation without changing the original cover", async () => {
  const [hit] = await search(library, new URLSearchParams("color=cyan&q=SPORT+water")).json();
  assert.equal(hit.UID, "b2");
  assert.deepEqual(hit.Variants.map(p => p.UID), ["b2", "b1"]);
  assert.equal((await search(library, new URLSearchParams()).json())[0].UID, "b1");
  assert.deepEqual(await search(library, new URLSearchParams("color=red&q=water")).json(), []);
});

test("collection, query and swatch return only matching sets with every variation", async () => {
  const sample = { ...library, photos: library.photos.map(p => ({ ...p, Collection: p.Group === "Pool" ? "Studio campaign" : "Outdoors" })) };
  const hits = async query => search(sample, new URLSearchParams(query)).json();
  assert.deepEqual((await hits("q=studio+water"))[0].Variants.map(v => v.UID), ["b2", "b1"]);
  assert.deepEqual((await hits("collection=Studio+campaign&color=blue"))[0].Variants.map(v => v.UID), ["b1", "b2"]);
  assert.deepEqual(await hits("collection=Outdoors&q=water"), []);
  assert.deepEqual(await hits("collection=unknown"), []);
});

test("sorts keep the variations with the cover", async () => {
  for (const [query, order] of [["name", ["a1", "b1"]], ["name-desc", ["b1", "a1"]], ["size", ["b1", "a1"]], ["size-asc", ["a1", "b1"]]]) {
    const hits = await search(library, new URLSearchParams({ order: query })).json();
    assert.deepEqual(hits.map(p => p.UID), order);
    assert.equal(hits.find(p => p.UID === "b1").Variants.length, 2);
  }
});

test("only the seven public brand sections open the demo shell, including direct visits", async () => {
  const env = { ASSETS: { fetch(url) {
    assert.equal(url.pathname, "/demo.html");
    return new Response("BrandPrism");
  } } };
  const base = "https://example.com/library/brand/";
  for (const id of ["logos", "colors", "fonts", "templates", "guidelines", "kits", "press"]) {
    const response = await worker.fetch(new Request(base + id), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("X-Robots-Tag"), "noindex");
    assert.equal(await response.text(), "BrandPrism");
    const head = await worker.fetch(new Request(base + id + "/", { method: "HEAD" }), env);
    assert.equal(head.status, 200);
    assert.equal(head.body, null);
  }
  for (const id of ["", "settings", "kits/private", "logos.json", "admin"]) {
    assert.equal((await worker.fetch(new Request(base + id), env)).status, 404);
  }
});

test("the workspace and original gallery are separate, read-only routes", async () => {
  const env = { ASSETS: { fetch: url => new Response(url.pathname) } };
  const get = (path, method = "GET") => worker.fetch(new Request("https://example.com" + path, { method }), env);
  for (const path of ["/library", "/library/", "/library?demo=1"]) {
    const response = await get(path);
    assert.equal(await response.text(), "/library.html");
    assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.match(response.headers.get("x-robots-tag"), /noindex/);
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.equal((await get(path, "HEAD")).body, null);
    assert.equal((await get(path, "POST")).status, 405);
  }
  assert.equal(await (await get("/")).text(), "/index.html");
  assert.equal(await (await get("/library/browse?view=cards")).text(), "/demo.html");
  for (const path of ["/art-1.zip", "/art-2.zip", "/brandprism-preview.zip"]) {
    const response = await get(path);
    assert.equal(await response.text(), path);
    assert.match(response.headers.get("content-disposition"), /attachment/);
    assert.equal(response.headers.get("content-type"), "application/zip");
  }
  for (const path of ["/library.html", "/library.js", "/library-abcdef.js", "/art-3.zip", "/_headers"]) {
    assert.equal((await get(path)).status, 404);
  }
});

test("only fingerprinted assets receive an immutable cache policy", async () => {
  const env = { ASSETS: { fetch: () => new Response("ok") } };
  for (const path of ["/library-0123456789abcdef0123.css", "/library-0123456789abcdef0123.js", "/media/0123456789abcdef0123.webp"]) {
    const response = await worker.fetch(new Request("https://example.com" + path), env);
    assert.match(response.headers.get("cache-control"), /immutable/);
    assert.equal(await response.text(), "ok");
  }
  const missing = { ASSETS: { fetch: () => new Response(null, { status: 404 }) } };
  const response = await worker.fetch(new Request("https://example.com/library-0123456789abcdef0123.js"), missing);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), null);
});

test("preserves the browser's byte range when seeking through the motion logo and spots", async () => {
  const env = { ASSETS: { fetch(request) {
    assert.equal(request.headers.get("range"), "bytes=30-200");
    return new Response(null, { status: 206 });
  } } };
  for (const path of ["rails-motion.mp4", "0123456789abcdef0123.mp4"]) {
    const url = "https://example.com/media/" + path;
    assert.equal((await worker.fetch(new Request(url, { headers: { Range: "bytes=30-200" } }), env)).status, 206);
  }
});

test("video seeking works even when the static asset binding ignores the requested range", async () => {
  const url = "https://example.com/media/0123456789abcdef0123.mp4";
  const env = { ASSETS: { fetch: () => new Response("0123456789", { headers: {
    "Content-Length": "10", "Content-Type": "video/mp4", ETag: '"clip"'
  } }) } };
  for (const [value, expected, bounds] of [["0-1", "01", "0-1"], ["3-6", "3456", "3-6"],
    ["7-", "789", "7-9"], ["-2", "89", "8-9"], ["8-15", "89", "8-9"]]) {
    const res = await worker.fetch(new Request(url, { headers: { Range: "bytes=" + value } }), env);
    assert.equal(res.status, 206);
    assert.equal(res.headers.get("Content-Type"), "video/mp4");
    assert.equal(res.headers.get("Content-Range"), "bytes " + bounds + "/10");
    assert.equal(res.headers.get("Content-Length"), String(expected.length));
    assert.equal(await res.text(), expected);
  }
  const head = await worker.fetch(new Request(url, { method: "HEAD" }), { ASSETS: { fetch: () => new Response(null) } });
  assert.equal(head.headers.get("Accept-Ranges"), "bytes");
  assert.equal(head.body, null);
  const past = await worker.fetch(new Request(url, { headers: { Range: "bytes=10-" } }), env);
  assert.equal(past.status, 416);
  assert.equal(past.headers.get("Content-Range"), "bytes */10");
  const old = await worker.fetch(new Request(url, { headers: { Range: "bytes=4-5", "If-Range": '"other"' } }), env);
  assert.equal(old.status, 200);
  assert.equal(await old.text(), "0123456789");
});

test("Masonry serves cached WebP previews and keeps the JPEG routes intact", async () => {
  const hash = "a".repeat(40);
  const base = "https://example.com/api/v1/t/" + hash + "/public/";
  for (const size of ["width_400", "tile_224", "tile_500", "fit_720", "fit_1280", "fit_1920"]) {
    const webp = size === "width_400";
    const env = { ASSETS: { fetch(url) {
      assert.equal(url.pathname, "/thumbs/" + hash + "/" + size + (webp ? ".webp" : ".jpg"));
      return new Response("sample");
    } } };
    const response = await worker.fetch(new Request(base + size), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), webp ? "image/webp" : "image/jpeg");
    assert.equal(response.headers.get("Cache-Control"), "public, max-age=86400");
    assert.equal(await response.text(), "sample");
    const head = await worker.fetch(new Request(base + size, { method: "HEAD" }), env);
    assert.equal(head.body, null);
    assert.equal(head.headers.get("Content-Type"), response.headers.get("Content-Type"));
  }
  assert.equal((await worker.fetch(new Request(base + "width_800"), {})).status, 404);
  const missing = { ASSETS: { fetch: () => new Response(null, { status: 404 }) } };
  assert.equal((await worker.fetch(new Request(base + "width_400"), missing)).status, 404);
});

test("the install guide, agent instructions and release files are served only by name", async () => {
  const base = "https://brandprism.app";
  const env = { ASSETS: { fetch: url => new Response(url.pathname) } };
  const get = (path, method = "GET") => worker.fetch(new Request(base + path, { method }), env);
  assert.equal(await (await get("/install")).text(), "/install.html");
  for (const path of ["/install/", "/install.html"]) {
    assert.equal((await get(path)).headers.get("location"), base + "/install");
  }
  for (const path of ["/llms.txt", "/SKILL.md", "/brandprism-skill.zip", "/install.sh", "/install.ps1", "/compose.yaml", "/SHA256SUMS"]) {
    const response = await get(path);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), path);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(response.headers.get("cache-control"), /no-transform/);
    assert.equal((await get(path, "HEAD")).body, null);
    assert.equal((await get(path, "POST")).status, 405);
  }
  assert.match((await get("/install.ps1")).headers.get("content-type"), /^text\/plain/);
  assert.match((await get("/brandprism-skill.zip")).headers.get("content-disposition"), /attachment/);
  for (const path of ["/setup.md", "/install.env", "/compose.local.yaml", "/.env", "/api/v1/mcp"]) {
    assert.equal((await get(path)).status, 404);
  }
});

test("demo does not expose the export files, local settings, or write operations", async () => {
  for (const path of ["/demo.json", "/demo.html", "/api/v1/settings", "/api/v1/ws", "/api/v1/t/not-a-hash/public/tile_500", "/.env", "/roadmap.html"]) {
    const response = await worker.fetch(new Request("https://example.com" + path), {});
    assert.equal(response.status, 404);
  }
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const response = await worker.fetch(new Request("https://example.com/api/v1/photos", { method }), {});
    assert.equal(response.status, 405);
  }
});

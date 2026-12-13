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

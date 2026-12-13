import { describe, expect, it } from "vitest";
import { logos, templates } from "common/brand-art";
import { brandPalette } from "options/brand-palette";
import rails from "../../../../assets/static/icons/logo.svg?raw";

const art = [...logos, ...templates];

function parse(svg) {
  const document = new DOMParser().parseFromString(svg, "image/svg+xml");
  expect(document.querySelector("parsererror")).toBeNull();
  return document;
}

describe("BrandPrism artwork", () => {
  it("provides distinct filenames and preview colors for the logo and template collections", () => {
    expect(logos).toHaveLength(4);
    expect(templates).toHaveLength(3);
    expect(new Set(art.map(({ id }) => id)).size).toBe(art.length);
    for (const { id, title, description, background } of art) {
      expect(id).toMatch(/^[a-z]+(?:-[a-z]+)*$/);
      expect(title.trim()).not.toBe("");
      expect(description.trim()).not.toBe("");
      expect(background).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it.each(art)("exports $id as standalone vector artwork with a matching canvas", ({ svg, width, height }) => {
    const doc = parse(svg);
    const root = doc.documentElement;
    expect(root.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(root.getAttribute("viewBox")).toBe(`0 0 ${width} ${height}`);
    expect(root.getAttribute("width")).toBe(String(width));
    expect(root.getAttribute("height")).toBe(String(height));
    expect(doc.querySelector("script, foreignObject, image, style")).toBeNull();

    const ids = [...doc.querySelectorAll("[id]")].map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const element of doc.querySelectorAll("*")) {
      for (const { name, value } of element.attributes) {
        expect(name).not.toMatch(/^on/i);
        if (name.endsWith("href")) {
          expect(value.startsWith("#")).toBe(true);
          expect(ids).toContain(value.slice(1));
        }
        if (value.includes("url(")) {
          expect(value).toMatch(/^url\(#[\w-]+\)$/);
          expect(ids).toContain(value.slice(5, -1));
        }
      }
    }
  });

  it("embeds the Rails application mark intact in all full-color designs", () => {
    const original = parse(rails).documentElement;
    expect(logos.find(({ id }) => id === "rails").title).toBe("Rails mark");
    expect(original.querySelectorAll("use")).toHaveLength(6);
    for (const item of art.filter(({ id }) => id !== "monochrome")) {
      const embedded = parse(item.svg).querySelector("svg svg");
      expect(embedded.innerHTML).toBe(original.innerHTML);
      expect(embedded.getAttribute("viewBox")).toBe(original.getAttribute("viewBox"));
    }
  });

  it("keeps the inverse wordmark light and all six monochrome rails in their original positions", () => {
    const inverse = parse(logos.find(({ id }) => id === "wordmark-inverse").svg);
    expect(inverse.querySelector("text").getAttribute("fill")).toBe("#ffffff");
    const mono = parse(logos.find(({ id }) => id === "monochrome").svg);
    expect(mono.querySelector("linearGradient, mask")).toBeNull();
    const original = parse(rails);
    expect(mono.querySelector("defs rect").outerHTML).toBe(original.querySelector("defs rect").outerHTML);
    const positions = (doc) => [...doc.querySelectorAll("use")].map((rail) => [rail.getAttribute("x"), rail.getAttribute("y")]);
    expect(positions(mono)).toEqual(positions(original));
    const ink = mono.querySelector("text").getAttribute("fill");
    for (const rail of mono.querySelectorAll("use")) {
      expect(rail.getAttribute("fill")).toBe(ink);
    }
  });

  it("introduces Rails and keeps the social swatch in sync with the brand palette", () => {
    const launch = parse(templates.find(({ id }) => id === "launch").svg);
    expect(launch.querySelector("#headline").textContent).toContain("Meet Rails.");
    const social = parse(templates.find(({ id }) => id === "social").svg);
    expect(social.querySelector("#swatch").textContent).toContain(brandPalette.find(({ name }) => name === "Blue").hex);
  });

  it.each(templates)("keeps $id headlines editable separately from the brand", ({ svg }) => {
    const doc = parse(svg);
    expect(doc.querySelector("#wordmark text").textContent).toBe("BrandPrism");
    expect(doc.querySelectorAll("#headline text").length).toBeGreaterThan(0);
  });
});

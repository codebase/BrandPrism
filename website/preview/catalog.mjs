import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

const sample = "build/brandprism-public/";
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

// Load application modules as ESM with the same aliases and raw SVG as Vite.
// The static preview reuses pure eligibility checks without any API client.
async function resources(logo) {
  const frontend = new URL("../../frontend/src/", import.meta.url);
  const moduleURL = (code) => "data:text/javascript," + encodeURIComponent(code);
  const hooks = registerHooks({
    load(url, context, next) {
      if (url.startsWith(frontend.href) && url.endsWith(".js")) {
        return next(url, { ...context, format: "module" });
      }
      return next(url, context);
    },
    resolve(id, context, next) {
      if (context.parentURL?.startsWith(frontend.href)) {
        if (id === "common/api" || id === "common/util") {
          return { shortCircuit: true, url: moduleURL("export default null;") };
        }
        if (id === "common/gettext") {
          return { shortCircuit: true, url: moduleURL("export const $gettext = text => text;") };
        }
        if (id === "../../../assets/static/icons/logo.svg?raw") {
          return { shortCircuit: true, url: moduleURL("export default " + JSON.stringify(logo)) };
        }
        if (/^(?:common|options)\/[a-z-]+$/.test(id)) {
          return { shortCircuit: true, url: new URL(id + ".js", frontend).href };
        }
      }
      return next(id, context);
    },
  });
  try {
    const { libraryFiles } = await import("../../frontend/src/common/library-files.js");
    const { kitArchive, zipArchive, brandGuidelines } = await import("../../frontend/src/common/brand-kit.js");
    const { brandPalette, brandFonts } = await import("../../frontend/src/options/brand-palette.js");
    const { expired, eligibleForKit, archiveLimit, assetStates } =
      await import("../../frontend/src/common/managed-assets.js");
    const managedSource = [
      "const $gettext = value => value;",
      "const archiveLimit = " + archiveLimit + ";",
      expired.toString(),
      eligibleForKit.toString(),
      assetStates.toString(),
    ].join("\n");
    return {
      files: libraryFiles(true),
      kitArchive,
      zipArchive,
      brandGuidelines,
      brandPalette,
      brandFonts,
      managedSource,
    };
  } finally {
    hooks.deregister();
  }
}

// Keep the curated first screen, then include every other indexed campaign.
const featured = [
  "citrus",
  "listening",
  "stationery",
  "tangerine-spot",
  "unbox",
  "wordmark",
  "relay",
  "dew",
  "soundstage",
  "social",
  "facets-spot",
  "signage",
  "selects",
  "brief",
  "paperfold",
  "launch",
  "poolside-spot",
  "video",
  "field",
  "lanyard",
  "haze",
  "rails",
  "presentation",
  "switchback",
  "beam",
  "facets",
  "ember",
  "wordmark-inverse",
  "foil",
  "railswave",
  "monochrome",
];
const reviews = new Set(["relay", "paperfold", "lanyard", "facets"]);
// Keep source packaging and the public catalog on the same explicit allowlist.
export const spots = {
  tangerine: { group: "citrus", title: "Turn It Up" },
  facets: { group: "facets", title: "Light, Bottled" },
  poolside: { group: "tidal", title: "Cool Down" },
};
const media = new Map([
  ["/media/rails-motion.mp4", "website/media/rails-motion.mp4"],
  ["/media/library.jpg", "website/media/browse.jpg"],
  ["/media/spectrum-og.jpg", "design/spectrum-og.jpg"],
]);
const mimeTypes = {
  webp: "image/webp",
  jpg: "image/jpeg",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  zip: "application/zip",
  txt: "text/plain",
  md: "text/plain",
  css: "text/css",
};

// Retain indexed hues across a stack, adding nearby swatches from the shorter
// preview palette and secondary colors identified in the campaign caption.
function colors(photos, caption) {
  const related = {
    gold: "yellow",
    lime: "green",
    cyan: "teal",
    magenta: "pink",
    purple: "pink",
    lavender: "pink",
    turquoise: "teal",
  };
  const hues = new Set(photos.map((p) => p.Files[0].MainColor));
  for (const word of caption
    .toLowerCase()
    .match(/\b(?:red|orange|yellow|green|teal|blue|pink|brown|white|grey|black|purple|lavender|turquoise)\b/g) || []) {
    hues.add(word);
  }
  for (const hue of hues) if (related[hue]) hues.add(related[hue]);
  return [...hues].join(" ");
}

export async function catalog(put) {
  const logo = readFileSync("assets/static/icons/logo.svg", "utf8").trim();
  const { files, kitArchive, zipArchive, brandGuidelines, brandPalette, brandFonts, managedSource } =
    await resources(logo);
  const { config, photos } = readJson(sample + "demo.json");
  assert(config.staticDemo && config.readonly, "Only the public demo may be used for the preview");
  const art = readJson("website/demo/art.json");
  const records = new Map();

  function file(name, bytes, w = 0, h = 0, thumb) {
    const ext = name.split(".").pop().toLowerCase();
    assert(Object.hasOwn(mimeTypes, ext) && bytes.length > 0, "Unexpected resource " + name);
    // Serve Markdown as inert text and preserve the original filename on download.
    const src = put(bytes, ext === "md" ? "txt" : ext);
    return { name, bytes: bytes.length, src, w, h, mime: mimeTypes[ext], thumb: thumb || src };
  }

  const groups = Map.groupBy(photos, (photo) => photo.Group);
  for (const [id, stack] of groups) {
    const info = art[stack[0].Name];
    assert(/^[a-z0-9_-]+$/.test(id) && info.group === id);
    const variations = stack.map((p) => {
      assert(p.Private === false && /^[a-f0-9]{40}$/.test(p.Hash));
      assert(/^[a-z0-9_-]+\.webp$/.test(p.FileName) && p.FileName === p.Name + ".webp" && art[p.Name].group === id);
      const original = readFileSync("website/demo/art/" + p.FileName);
      assert.equal(
        createHash("sha1").update(original).digest("hex"),
        p.Hash,
        "Rebuild the public index for " + p.FileName,
      );
      const dir = sample + "thumbs/" + p.Hash + "/";
      const thumb =
        config.masonryPreview === "width_400"
          ? put(readFileSync(dir + "width_400.webp"), "webp")
          : put(readFileSync(dir + "fit_720.jpg"), "jpg");
      return file(p.FileName, original, p.Width, p.Height, thumb);
    });
    records.set(id, {
      id,
      type: "Image",
      title: info.title,
      desc: info.caption,
      collection: info.collection,
      tags: info.keywords,
      colors: colors(stack, info.caption),
      files: variations,
    });
  }
  assert.equal(photos.length, Object.keys(art).length, "The demo index and approved artwork are out of sync");

  // Link spots to their campaigns without inheriting the stills' review status.
  const metadata = readJson("website/preview/spots/metadata.json");
  for (const [slug, { group, title }] of Object.entries(spots)) {
    const id = slug + "-spot";
    const still = records.get(group);
    const { width, height, duration, audio = true } = metadata[slug];
    assert(still && !records.has(id), "Unexpected campaign for " + slug);
    assert([width, height].every((n) => Number.isInteger(n) && n > 0));
    assert(Number.isFinite(duration) && duration > 0 && typeof audio === "boolean");
    const path = "website/preview/spots/" + slug;
    const poster = put(readFileSync(path + ".jpg"), "jpg");
    const clip = file(slug + ".mp4", readFileSync(path + ".mp4"), width, height, poster);
    records.set(id, {
      id,
      title,
      type: "Video",
      collection: still.collection,
      desc: still.desc,
      tags: `${still.title}, motion, spot, campaign, ${still.tags}`,
      colors: still.colors,
      files: [{ ...clip, duration, audio }],
    });
  }

  for (const resource of files) {
    const {
      title,
      section,
      sectionTitle,
      filename,
      width,
      height,
      svg,
      text,
      contents,
      video,
      preview,
      background,
      keywords,
    } = resource;
    const id = resource.id === "motion" ? "video" : resource.id;
    assert(!records.has(id), "Duplicate public asset " + id);
    let data, type;
    if (svg) {
      data = Buffer.from(svg);
      type = section === "logos" ? "Logo" : "Template";
    } else if (contents) {
      data = Buffer.from(await kitArchive(section).arrayBuffer());
      type = "Archive";
    } else if (text) {
      data = Buffer.from(text);
      type = "Document";
    } else {
      assert(media.has(video || preview), "Unrecognized public media path");
      data = readFileSync(media.get(video || preview));
      type = video ? "Video" : "Image";
    }
    const accents = {
      social: "blue",
      launch: "blue white",
      presentation: "black",
      video: "white blue",
      spectrum: "blue white",
      library: "white grey",
    };
    const original = file(filename, data, width, height);
    if (video) {
      original.thumb = put(readFileSync("website/preview/spots/rails.jpg"), "jpg");
      original.duration = 7.6;
      original.audio = false;
    }
    records.set(id, {
      id,
      type,
      title,
      section,
      collection: "Brand kit",
      desc: keywords.replace(/^vector editable /, ""),
      tags: [sectionTitle, "BrandPrism", section === "logos" ? "identity logo transparent" : "", keywords]
        .filter(Boolean)
        .join(", "),
      colors: accents[id] || (svg ? "white black" : ""),
      bg: background,
      files: [
        {
          ...original,
          preview: text ? { text } : contents ? { contents, count: contents.length } : undefined,
        },
      ],
    });
  }

  // The kit and press archives contain our own vetted SVGs. Reuse the exact
  // published assets for thumbnails without parsing arbitrary uploaded SVG.
  for (const id of ["kits", "press"]) {
    const preview = records.get(id).files[0].preview;
    const covers = id === "kits" ? ["social", "launch", "presentation"] : ["rails", "wordmark", "wordmark-inverse"];
    preview.images = covers.map((key) => {
      const art = records.get(key);
      const { name, src } = art.files[0];
      assert(preview.contents.includes(name));
      return { name, src, bg: art.bg, vector: true };
    });
  }

  // Use the same original photographs for the campaign handoff and its covers.
  const text = `# Tangerine Audio

Launch brief · Studio collection

Lead with the orange headphones on a soft peach background. Let the color carry the campaign.

## Shot list

- Hero shot with both ear cups in view
- Listening room with natural light
- Retail packaging with the wordmark visible

## Delivery

Keep the originals in the press kit. Export a square crop for social and a smaller image under **500 KB** for email.
`;
  const brief = file("Tangerine-launch.md", Buffer.from(text));
  brief.preview = { text };
  const entries = {};
  const images = ["citrus", "listening", "unbox"].map((id) => {
    const photo = records.get(id).files[0];
    entries[photo.name] = readFileSync("website/demo/art/" + photo.name);
    return { name: photo.name, src: photo.thumb };
  });
  entries[brief.name] = text;
  const selects = file("Tangerine-selects.zip", Buffer.from(await zipArchive(entries).arrayBuffer()));
  selects.preview = { contents: Object.keys(entries), count: Object.keys(entries).length, images };
  const campaign = { collection: "Tangerine Audio", colors: "", tags: "Tangerine Audio, campaign, launch" };
  records.set("selects", {
    ...campaign,
    id: "selects",
    title: "Campaign selects",
    type: "Archive",
    desc: "Three product photos and the launch brief.",
    files: [selects],
  });
  records.set("brief", {
    ...campaign,
    id: "brief",
    title: "Launch brief",
    type: "Document",
    desc: "Creative direction, shot list and delivery notes.",
    files: [brief],
  });

  const ids = new Set([...featured.filter((id) => records.has(id)), ...records.keys()]);
  const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
  const assets = Array.from(ids, (id, i) => ({
    ...records.get(id),
    version: 1,
    status: reviews.has(id) ? "In review" : "Approved",
    expires: id === "beam" ? "2026-12-01" : "",
    date: date.format(Date.parse(photos[0].CreatedAt) - Math.floor(i / 3) * 86400000),
  }));
  return {
    assets,
    logo,
    palette: brandPalette,
    fonts: brandFonts,
    guidelines: brandGuidelines(),
    zipSource: zipArchive.toString(),
    managedSource,
  };
}

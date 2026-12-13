import { logos, templates } from "common/brand-art";
import { brandPalette, brandFonts } from "options/brand-palette";
import { $gettext } from "common/gettext";

export const brandSummary = "BrandPrism is a self-hosted digital asset library for creative teams. Find photos, videos and artwork by color, file type or keyword, compare variations and keep brand essentials together.";

export function brandGuidelines() {
  return [
    {
      title: $gettext("Choose the right logo"),
      text: $gettext("Use the full wordmark when introducing BrandPrism. Use the six rounded bars of the Rails symbol for an app icon, avatar or a compact header."),
      section: "logos",
    },
    {
      title: $gettext("Give the mark room"),
      text: $gettext("Leave at least one bar’s width of clear space around the logo. Keep the bars level and evenly spaced. Use the inverse wordmark on dark backgrounds."),
      section: "logos",
    },
    {
      title: $gettext("Use color with purpose"),
      text: $gettext("Keep the canvas light or charcoal. Reserve the spectrum for the mark, artwork and color choices. Pair color with text for status information."),
      section: "colors",
    },
    {
      title: $gettext("Make type easy to read"),
      text: $gettext("Use the system sans serif for titles and body copy. Use monospace for technical details such as file names, dimensions and color codes."),
      section: "fonts",
    },
  ];
}

// Bundle only the published design assets. User library files never enter a starter kit.
export function kitFiles(section) {
  const files = {};
  const artwork = section === "templates" ? templates : section === "kits" ? [...logos, ...templates] : logos;
  for (const item of artwork) {
    files["BrandPrism-" + item.id + ".svg"] = item.svg;
  }
  if (section === "kits" || section === "press") {
    files["Guidelines.txt"] = brandGuidelines().map((rule) => rule.title + "\n" + rule.text).join("\n\n");
  }
  if (section === "kits") {
    const colors = brandPalette.map(({ name, hex }) => "  --bp-" + name.toLowerCase().replace(/\s+/g, "-") + ": " + hex + ";");
    const fonts = brandFonts.map(({ stack }, index) => "  --bp-font-" + (index ? "mono" : "sans") + ": " + stack + ";");
    files["BrandPrism.css"] = [":root {", ...colors, ...fonts, "}", ""].join("\n");
  } else if (section === "press") {
    files["About BrandPrism.txt"] = [
      brandSummary, "", "https://brandprism.app/", "",
      "Product screenshot", "https://brandprism.app/media/library.jpg", "",
      "Social image", "https://brandprism.app/media/spectrum-og.jpg", "",
    ].join("\n");
  }
  return files;
}

export function kitArchive(section) {
  return zipArchive(kitFiles(section));
}

// Small, uncompressed ZIP for a set of UTF-8 strings or Uint8Array previews.
// Sizes and CRCs are known up front, so no extra data descriptors are necessary.
export function zipArchive(files) {
  const encoder = new TextEncoder();
  const entries = [];
  const directory = [];
  let offset = 0;
  let directorySize = 0;
  for (const [filename, content] of Object.entries(files)) {
    const name = encoder.encode(filename);
    const bytes = typeof content === "string" ? encoder.encode(content) : content;
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) {
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
    }
    const local = new DataView(new ArrayBuffer(30 + name.length));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true);
    local.setUint16(12, 33, true); // DOS epoch, January 1 1980.
    local.setUint32(14, ~crc, true);
    local.setUint32(18, bytes.length, true);
    local.setUint32(22, bytes.length, true);
    local.setUint16(26, name.length, true);
    new Uint8Array(local.buffer, 30).set(name);
    entries.push(local, bytes);
    const record = new DataView(new ArrayBuffer(46 + name.length));
    record.setUint32(0, 0x02014b50, true);
    record.setUint16(4, 20, true);
    new Uint8Array(record.buffer, 6).set(new Uint8Array(local.buffer, 4, 26));
    record.setUint32(42, offset, true);
    new Uint8Array(record.buffer, 46).set(name);
    directory.push(record);
    directorySize += record.byteLength;
    offset += local.byteLength + bytes.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, directory.length, true);
  end.setUint16(10, directory.length, true);
  end.setUint32(12, directorySize, true);
  end.setUint32(16, offset, true);
  return new Blob([...entries, ...directory, end], { type: "application/zip" });
}

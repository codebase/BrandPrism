// Vite embeds the actual application mark at build time. Each downloaded SVG
// contains all its own geometry and gradients, including when opened offline.
import rails from "../../../assets/static/icons/logo.svg?raw";
import { brandPalette } from "options/brand-palette";

const ink = "#1c1c1e";
const white = "#ffffff";
const paper = "#fafaf9";
const mark = rails.trim().replace("<svg ", '<svg width="64" height="64" ');

function escapeText(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function asset(id, title, description, background, width, height, body) {
  // The preview color is separate so logo exports stay transparent.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"
  role="img" aria-label="${escapeText(title)}" font-family="Helvetica Neue, Arial, system-ui, sans-serif" fill="${ink}">
${body}
</svg>`;
  return { id, title, description, background, width, height, svg };
}

function label(text, x, y, size, weight, spacing, color, anchor = "start") {
  return `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}" letter-spacing="${spacing}" text-anchor="${anchor}">${escapeText(text)}</text>`;
}

function wordmark(x, y, scale, color, symbol = mark) {
  return `<g id="wordmark" transform="translate(${x} ${y}) scale(${scale})">
    ${symbol}
    <text x="74" y="48" font-size="46" font-weight="700" letter-spacing="-1.75" fill="${color}" textLength="230" lengthAdjust="spacingAndGlyphs">BrandPrism</text>
  </g>`;
}

// Retain the original rail geometry and spacing, replacing the six gradients with one ink.
const monochrome = mark.replace(/<linearGradient\b[\s\S]*?<\/linearGradient>\s*/g, "").replace(/fill="url\(#[\w-]+\)"/g, 'fill="' + ink + '"');

export const logos = [
  asset("wordmark", "Primary wordmark", "Full-color symbol and ink lettering for light backgrounds.", white, 1600, 400, wordmark(40, 40, 5, ink)),
  asset("wordmark-inverse", "Inverse wordmark", "White lettering for photography and dark backgrounds.", ink, 1600, 400, wordmark(40, 40, 5, white)),
  asset("rails", "Rails mark", "Six rounded color rails for app icons, avatars and compact layouts.", paper, 1024, 1024, `<g transform="scale(16)">${mark}</g>`),
  asset("monochrome", "Monochrome wordmark", "The Rails mark and wordmark in one ink for print.", "#f3f3f1", 1600, 400, wordmark(40, 40, 5, ink, monochrome)),
];

// Keep the copy as editable <text> and place each illustration in its own group.
function launch() {
  const palette = [
    "#ff3155", "#ff3740", "#ff482d", "#ff5e16", "#ff7904", "#ff9a03", "#ffbc00", "#ffda03",
    "#f7ed0b", "#d8f310", "#b7ed09", "#92ed18", "#68e32a", "#41e344", "#14dc72", "#00df89",
    "#00df9d", "#00e5b7", "#00e5c8", "#00e2d7", "#00dce9", "#00d6f9", "#00c9ff", "#00bbff",
    "#00adff", "#009fff", "#008df8", "#0081f0", "#1072ff", "#1765fc", "#1b57f4", "#2048ed",
  ];

  const wave = palette.map((color, index) => {
    const height = Math.round(244 + 57 * Math.cos(index * 0.3));
    const y = Math.round(700 + 70 * Math.sin(index * 0.33 - 0.8) - height / 2);
    return `<rect x="${85 + index * 45}" y="${y}" width="34" height="${height}" rx="17" fill="${color}"/>`;
  });

  return `<rect width="1600" height="1000" fill="${paper}"/>
  ${wordmark(80, 65, 1.06, ink)}
  ${label("Brand update", 1518, 108, 30, 500, -0.6, ink, "end")}
  <g id="headline">
    ${label("Meet Rails.", 800, 329, 160, 700, -6.5, ink, "middle")}
    ${label("A new mark for BrandPrism.", 800, 421, 46, 500, -0.9, "#545458", "middle")}
  </g>
  <g id="rail-wave">
    ${wave.join("\n    ")}
  </g>`;
}

function presentation() {
  const panels = brandPalette.slice(0, 6).map(({ hex }, i) =>
    `<rect x="${i * 164}" width="123" height="1250" rx="61.5" fill="${hex}"/>`
  );

  return `<rect width="1920" height="1080" fill="#111214"/>
  <g id="rails" transform="translate(1002 332) rotate(-14)">
    ${panels.join("\n    ")}
  </g>
  ${wordmark(108, 90, 1.24, white)}
  <g id="headline">
    ${label("Brand", 100, 493, 186, 700, -7, white)}
    ${label("guidelines", 100, 680, 186, 700, -7, white)}
  </g>
  <g id="edition">
    <path d="M112 895H975" stroke="white" stroke-opacity=".3" stroke-width="2"/>
    ${label("Visual identity", 112, 964, 36, 500, -1, white)}
    ${label("Volume 01", 975, 964, 36, 500, -1, "#c6c6ca", "end")}
  </g>`;
}

function social() {
  const blue = brandPalette.find(({ name }) => name === "Blue");
  const arcs = Array.from({ length: 13 }, (_, i) => {
    const radius = 218 + i * 36;
    return `<circle cx="${1194 - i * 15}" cy="${975 + i * 2}" r="${radius}" fill="none" stroke="url(#rim)" stroke-width="46"/>`;
  });

  return `<defs>
    <linearGradient id="sky" x2="1" y2=".67">
      <stop stop-color="#0037ac"/><stop offset=".68" stop-color="#0081f0"/><stop offset="1" stop-color="#00bbff"/>
    </linearGradient>
    <linearGradient id="rim" x2=".8" y2=".2">
      <stop stop-color="#001c70" stop-opacity=".6"/><stop offset=".25" stop-color="#0037a1" stop-opacity=".4"/>
      <stop offset=".61" stop-color="#00dff5" stop-opacity=".66"/><stop offset="1" stop-color="#b8fff6"/>
    </linearGradient>
  </defs>
  <rect width="1080" height="1080" fill="url(#sky)"/>
  <g id="refraction">${arcs.reverse().join("\n    ")}</g>
  ${wordmark(68, 66, 1.04, white)}
  ${label("01 / 06", 1005, 109, 32, 500, -0.5, white, "end")}
  <g id="headline">
    ${label("Into the", 63, 392, 162, 700, -6, white)}
    ${label("blue.", 63, 549, 162, 700, -6, white)}
  </g>
  <g id="swatch">
    ${label("Rails Blue", 73, 952, 34, 600, -1, white)}
    ${label(blue.hex, 73, 1000, 31, 400, 1, white)}
  </g>`;
}

export const templates = [
  asset("launch", "Launch announcement", "A headline and subheading above a wave of colored rails.", paper, 1600, 1000, launch()),
  asset("presentation", "Presentation cover", "A widescreen title slide with an editable edition and volume.", "#111214", 1920, 1080, presentation()),
  asset("social", "Color study", "A square social post for a palette series, with a color name and hex value.", "#0081f0", 1080, 1080, social()),
];

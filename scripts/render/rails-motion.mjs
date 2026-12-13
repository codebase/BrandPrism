// Run with node scripts/render/rails-motion.mjs after npm ci. Requires FFmpeg
// with libx264. The reference render uses the system Helvetica Neue Bold.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, statSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createCanvas } from "@napi-rs/canvas";

const source = readFileSync(new URL("../../assets/static/icons/logo.svg", import.meta.url), "utf8");
const output = fileURLToPath(new URL("../../website/media/rails-motion.mp4", import.meta.url));
const width = 1280, height = 720, fps = 30, frames = 228;
const canvas = createCanvas(width * 2, height * 2);
const ctx = canvas.getContext("2d");
ctx.scale(2, 2);

// Keep the source mark's spacing and gradient directions as the rails grow.
const [, paneWidth, paneHeight] = source.match(/<rect id="pane" width="([.\d]+)" height="([.\d]+)"/);
const gradients = new Map();
for (const [, id, x, top, bottom] of source.matchAll(/<linearGradient id="(\w+)" x2="([.\d]+)" y2="1"><stop stop-color="(#[\da-f]+)"\/><stop offset="1" stop-color="(#[\da-f]+)"/gi)) {
  gradients.set(id, { x: Number(x), top, bottom });
}
const rails = [...source.matchAll(/<use href="#pane" x="([.\d]+)" y="10" fill="url\(#(\w+)\)"/g)];
assert.equal(rails.length, 6);

// Minimum-jerk interpolation keeps both velocity and acceleration continuous.
function ease(t, from, to) {
  const u = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return u ** 3 * (10 - 15 * u + 6 * u ** 2);
}

function drawRails(t, center, scale) {
  for (const [i, [, left, id]] of rails.entries()) {
    const local = t - i * 0.105;
    const rise = ease(local, 0.08, 1.04);
    const lower = ease(t - (5 - i) * 0.08, 6.25, 7.12);
    const lift = 62 * (ease(local, 0.08, 0.69) - ease(local, 0.69, 1.31));
    const w = paneWidth * scale;
    const h = w + (paneHeight - paneWidth) * scale * rise * (1 - lower);
    const color = gradients.get(id);
    ctx.save();
    ctx.translate(center + (Number(left) - 32) * scale, height / 2 - h / 2 - lift);
    ctx.beginPath();
    ctx.roundRect(0, 0, w, h, w / 2);
    ctx.clip();
    // SVG gradients are defined in the bounding box of each pane.
    ctx.scale(w, h);
    const gradient = ctx.createLinearGradient(0, 0, color.x, 1);
    gradient.addColorStop(0, color.top);
    gradient.addColorStop(1, color.bottom);
    ctx.fillStyle = gradient;
    ctx.fillRect(-0.1, -0.1, 1.2, 1.2);
    ctx.restore();
  }
}

// Match the 64-unit symbol and 230-unit lettering in common/brand-art.js.
const lockupScale = 3;
const label = "BrandPrism";
ctx.font = '700 138px "Helvetica Neue", Arial, sans-serif';
ctx.letterSpacing = "-5.25px";
const textWidth = ctx.measureText(label).width;
function drawWordmark(center, scale, reveal) {
  if (!reveal) return;
  ctx.save();
  ctx.translate(center + 42 * scale, height / 2 + 16 * lockupScale + 14 * (1 - reveal));
  ctx.scale(230 * lockupScale / textWidth, 1);
  const edge = reveal * (textWidth + 240);
  const ink = ctx.createLinearGradient(edge - 240, 0, edge, 0);
  ink.addColorStop(0, "#1c1c1e");
  ink.addColorStop(1, "#1c1c1e00");
  ctx.fillStyle = ink;
  ctx.fillText(label, 0, 0);
  ctx.restore();
}

async function* render() {
  for (let frame = 0; frame < frames; frame++) {
    const t = frame / fps;
    const align = ease(t, 1.94, 3.13) - ease(t, 5.37, 6.41);
    const reveal = ease(t, 2.55, 3.47) - ease(t, 5.04, 5.8);
    const center = width / 2 - 121.625 * lockupScale * align;
    const scale = 7.2 + (lockupScale - 7.2) * align;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    drawRails(t, center, scale);
    drawWordmark(center, scale, reveal);
    yield canvas.data();
  }
}

const encoder = spawn("ffmpeg", [
  "-v", "error", "-y", "-f", "rawvideo", "-pixel_format", "rgba",
  "-video_size", canvas.width + "x" + canvas.height, "-framerate", String(fps), "-i", "pipe:0",
  "-vf", "scale=1280:720:flags=lanczos:out_color_matrix=bt709", "-colorspace", "bt709",
  "-color_primaries", "bt709", "-color_trc", "bt709", "-an", "-c:v", "libx264",
  "-pix_fmt", "yuv420p", "-crf", "15", "-movflags", "+faststart", output,
], { stdio: ["pipe", "ignore", "inherit"] });
const [[code]] = await Promise.all([once(encoder, "close"), pipeline(render(), encoder.stdin)]);
assert.equal(code, 0, "FFmpeg failed");
console.log(output, frames / fps + "s", statSync(output).size + " bytes");

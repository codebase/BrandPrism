// zipPreview reads a bounded ZIP directory and creates up to three local cover images.
// Entries are never extracted to disk, used as paths, or loaded as active content.
async function zipPreview(source) {
  try {
    const tail = new DataView(await source.slice(-65557).arrayBuffer()); // End record + maximum comment.
    let end = tail.byteLength - 22;
    for (; end >= 0; end--) {
      if (tail.getUint32(end, true) === 0x06054b50 && end + 22 + tail.getUint16(end + 20, true) === tail.byteLength)
        break;
    }
    if (end < 0 || tail.getUint32(end + 4, true) !== 0) return null;
    const entries = tail.getUint16(end + 10, true);
    const size = tail.getUint32(end + 12, true);
    const offset = tail.getUint32(end + 16, true);
    if (
      entries !== tail.getUint16(end + 8, true) ||
      entries > 20000 ||
      size > 4 * 1024 * 1024 ||
      offset + size !== source.size - tail.byteLength + end
    )
      return null;

    const dir = new DataView(await source.slice(offset, offset + size).arrayBuffer());
    const decoder = new TextDecoder();
    const contents = [],
      candidates = [],
      images = [];
    let count = 0,
      pos = 0;
    for (let i = 0; i < entries; i++) {
      if (dir.getUint32(pos, true) !== 0x02014b50 || dir.getUint16(pos + 34, true) !== 0) return null;
      const length = dir.getUint16(pos + 28, true);
      const next = pos + 46 + length + dir.getUint16(pos + 30, true) + dir.getUint16(pos + 32, true);
      if (!length || next > size) return null;
      const raw = new Uint8Array(dir.buffer, pos + 46, length);
      const name = decoder
        .decode(raw)
        .replaceAll("\\", "/")
        .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "_");
      if (!name.endsWith("/") && !/(^|\/)(__MACOSX\/|\.DS_Store$|\._)/.test(name)) {
        count++;
        const label = name.length > 320 ? name.slice(0, 155) + "…" + name.slice(-160) : name;
        if (contents.length < 200) contents.push(label);
        const method = dir.getUint16(pos + 10, true);
        const packed = dir.getUint32(pos + 20, true);
        const bytes = dir.getUint32(pos + 24, true);
        if (
          candidates.length < 6 &&
          /\.(jpe?g|png|webp)$/i.test(name) &&
          !(dir.getUint16(pos + 8, true) & 1) &&
          (method === 0 || method === 8) &&
          packed &&
          bytes &&
          Math.max(packed, bytes) <= 8 * 1024 * 1024
        ) {
          candidates.push({ name: label, raw, method, packed, bytes, start: dir.getUint32(pos + 42, true) });
        }
      }
      pos = next;
    }
    if (pos !== size) return null;
    // Decode one at a time so large photos never compete for the same canvas memory.
    for (const entry of candidates) {
      try {
        const src = await zipThumbnail(source, entry, offset);
        if (src) images.push({ name: entry.name, src });
        if (images.length === 3) break;
      } catch {
        // A damaged image or unsupported codec should not hide the directory.
      }
    }
    return { contents, images, count, truncated: count > contents.length };
  } catch {
    return null;
  }
}

// zipInflate stops on excess output even when an entry lies about its original size.
async function zipInflate(input, size) {
  let start = 0;
  // Small input chunks also bound output buffered by the native inflater before each read.
  const stream = new ReadableStream({
    pull(controller) {
      if (start >= input.length) return controller.close();
      controller.enqueue(input.subarray(start, start + 2048));
      start += 2048;
    },
  });
  const reader = stream.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const data = new Uint8Array(size);
  let n = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) return n === size ? data : null;
    if (value.length > size - n) {
      await reader.cancel();
      return null;
    }
    data.set(value, n);
    n += value.length;
  }
}

// zipRaster checks actual raster signatures and dimensions before invoking the browser decoder.
function zipRaster(data) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const fits = (w, h) => w > 0 && h > 0 && Math.max(w, h) <= 8192 && w * h <= 16777216;
  if (view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a && view.getUint32(12) === 0x49484452) {
    return fits(view.getUint32(16), view.getUint32(20)) && "image/png";
  }
  if (view.getUint16(0) === 0xffd8) {
    for (let p = 2; p + 9 < Math.min(data.length, 1024 * 1024) && data[p] === 0xff;) {
      const marker = data[p + 1],
        size = view.getUint16(p + 2);
      if (size < 2 || marker === 0xda || marker === 0xd9) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker))
        return fits(view.getUint16(p + 5), view.getUint16(p + 7)) && "image/jpeg";
      p += marker === 0xff ? 1 : size + 2;
    }
  }
  if (view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57454250) {
    for (let p = 12; p + 8 < data.length;) {
      const tag = view.getUint32(p),
        size = view.getUint32(p + 4, true);
      if (p + 8 + size > data.length) return false;
      if (tag === 0x56503858) {
        // VP8X canvas, excluding animation.
        const side = (i) => 1 + (view.getUint32(i, true) & 0xffffff);
        if (data[p + 8] & 2 || !fits(side(p + 12), side(p + 15))) return false;
      } else if (tag === 0x56503820) {
        // VP8
        return fits(view.getUint16(p + 14, true) & 0x3fff, view.getUint16(p + 16, true) & 0x3fff) && "image/webp";
      } else if (tag === 0x5650384c) {
        // VP8L
        const bits = view.getUint32(p + 9, true);
        return fits(1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)) && "image/webp";
      }
      p += 8 + size + (size & 1);
    }
  }
  return false;
}

// zipThumbnail reencodes only a bounded raster member, never exposing its original bytes as a URL.
async function zipThumbnail(source, entry, limit) {
  const { start, raw, packed, bytes, method } = entry;
  if (start + 30 + raw.length > limit) return null;
  const header = new DataView(await source.slice(start, start + 30 + raw.length).arrayBuffer());
  if (
    header.getUint32(0, true) !== 0x04034b50 ||
    header.getUint16(6, true) & 1 ||
    header.getUint16(8, true) !== method ||
    header.getUint16(26, true) !== raw.length ||
    raw.some((byte, i) => byte !== header.getUint8(30 + i))
  )
    return null;
  const pos = start + 30 + raw.length + header.getUint16(28, true);
  if (pos + packed > limit || (method === 0 && bytes !== packed)) return null;
  const input = new Uint8Array(await source.slice(pos, pos + packed).arrayBuffer());
  const data = method === 8 ? await zipInflate(input, bytes) : input;
  const type = data && zipRaster(data);
  if (!type) return null;
  const image = await createImageBitmap(new Blob([data], { type }));
  const canvas = document.createElement("canvas");
  try {
    const scale = Math.min(1, 500 / Math.max(image.width, image.height));
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  } finally {
    image.close();
  }
  const result = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.86));
  return result && URL.createObjectURL(result);
}

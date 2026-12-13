import { describe, expect, it } from "vitest";
import { masonryLayout } from "common/masonry";

describe("masonryLayout", () => {
  const portrait = { Width: 200, Height: 400 };
  const landscape = { Width: 400, Height: 200 };

  it("packs the shortest column and leaves the earlier page in place", () => {
    const first = [portrait, landscape];
    const { tiles, height } = masonryLayout([...first, landscape, portrait], 406);
    expect(tiles.slice(0, 2)).toEqual(masonryLayout(first, 406).tiles);
    expect(tiles[0]).toEqual({ insetInlineStart: "0px", top: "0px", width: "200px", height: "400px" });
    expect(tiles[2]).toEqual({ insetInlineStart: "206px", top: "106px", width: "200px", height: "100px" });
    expect(height).toBe(612);
  });

  it("falls back to squares for unknown dimensions and handles hidden containers", () => {
    expect(masonryLayout([], 1200)).toEqual({ height: 0, tiles: [] });
    expect(masonryLayout([portrait], 0)).toEqual({ height: 0, tiles: [] });
    const { tiles } = masonryLayout([{}, { Width: 0, Height: 10 }, { Width: 20, Height: -1 }], 320);
    for (const tile of tiles) {
      expect(tile.width).toBe(tile.height);
    }
  });

  it("preserves full aspect ratios across thousands of mixed covers and resizes", () => {
    const photos = Array.from({ length: 2000 }, (_, i) => (i % 3 ? landscape : portrait));
    for (const width of [220, 350, 770, 1080, 1600]) {
      const { tiles, height } = masonryLayout(photos, width);
      const bottoms = new Map();
      for (const [i, tile] of tiles.entries()) {
        const x = parseFloat(tile.insetInlineStart);
        const y = parseFloat(tile.top);
        const w = parseFloat(tile.width);
        const h = parseFloat(tile.height);
        expect(x + w).toBeLessThanOrEqual(width + 0.001);
        expect(y).toBeGreaterThanOrEqual(bottoms.get(x) || 0);
        expect(h / w).toBeCloseTo(photos[i].Height / photos[i].Width);
        bottoms.set(x, y + h);
      }
      expect(Math.max(...bottoms.values())).toBeCloseTo(height);
    }
  });
});

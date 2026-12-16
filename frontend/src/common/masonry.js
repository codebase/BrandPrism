// Lay out in result order so loading another page never moves an existing tile.
// Coordinates come entirely from indexed dimensions, before any thumbnails load.
export function masonryLayout(photos, width) {
  if (!photos.length || width <= 0) {
    return { height: 0, tiles: [] };
  }

  const columns = width < 250 ? 1 : Math.min(6, Math.max(2, Math.round(width / 260)));
  const gap = width < 600 ? 6 : 10;
  const size = (width - gap * (columns - 1)) / columns;
  const bottoms = Array(columns).fill(0);
  const tracks = Array.from({ length: columns }, () => []);
  const tiles = photos.map((photo, index) => {
    const top = Math.min(...bottoms);
    const column = bottoms.indexOf(top);
    tracks[column].push(index);
    const ratio = photo.Height / photo.Width;
    const height = Number.isFinite(ratio) && ratio > 0 ? size * ratio : size;
    bottoms[column] = top + height + gap;

    return {
      insetInlineStart: column * (size + gap) + "px",
      top: top + "px",
      width: size + "px",
      height: height + "px",
    };
  });

  return { height: Math.max(...bottoms) - gap, tiles, tracks };
}

// Each column is sorted independently. A tall early tile may still be visible
// after many shorter tiles in neighboring columns have left the viewport.
export function masonryIndices({ tracks, tiles }, top, bottom, focus = -1) {
  const indices = [];
  for (const track of tracks || []) {
    let lo = 0;
    let hi = track.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      const tile = tiles[track[mid]];
      if (parseFloat(tile.top) + parseFloat(tile.height) < top) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    for (let i = lo; i < track.length && parseFloat(tiles[track[i]].top) <= bottom; i++) {
      indices.push(track[i]);
    }
  }
  if (focus >= 0 && focus < tiles.length && !indices.includes(focus)) {
    indices.push(focus);
  }
  return indices.sort((a, b) => a - b);
}

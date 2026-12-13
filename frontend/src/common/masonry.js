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
  const tiles = photos.map((photo) => {
    const top = Math.min(...bottoms);
    const column = bottoms.indexOf(top);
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

  return { height: Math.max(...bottoms) - gap, tiles };
}

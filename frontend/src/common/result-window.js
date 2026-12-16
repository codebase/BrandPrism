import { masonryIndices } from "common/masonry";

// Chromium clips pages at 33,554,432 CSS pixels. A long mobile card list
// can exceed that. Compress only the unmounted gaps, leaving controls at their
// real size and both ends unscaled for the first and last few screens.
const maxHeight = 16000000;

function scrollShift(excess, y) {
  const edge = 4 * window.innerHeight;
  const fraction = (y - edge) / (maxHeight - 2 * edge);
  return Math.round(excess * Math.max(0, Math.min(1, fraction)));
}

function compress(spaces, amount) {
  if (amount <= 0 || !spaces.length) {
    return;
  }
  // A focused row can divide a gap in two. Keep it between those spacers.
  const total = spaces.reduce((sum, entry) => sum + entry.space, 0);
  for (const entry of spaces) {
    entry.space = Math.max(1, entry.space * (total - amount) / total);
  }
}

// Index deviations from the estimated row height in a sparse Fenwick tree.
// A page append never invalidates previously measured rows. Both measuring a
// row and looking up a spacer cost logarithmic time, even after a long scroll.
class Rows {
  constructor(width, columns, estimate, gap) {
    Object.assign(this, { width, columns, estimate, gap });
    this.heights = new Map();
    this.sums = new Map();
  }

  measure(row, height) {
    const delta = height - (this.heights.get(row) ?? this.estimate);
    if (!delta) {
      return;
    }
    this.heights.set(row, height);
    for (let i = row + 1; i > 0; i = (i + (i & -i)) | 0) {
      this.sums.set(i, (this.sums.get(i) || 0) + delta);
    }
  }

  offset(row) {
    let px = row * this.estimate;
    for (let i = row; i > 0; i -= i & -i) {
      px += this.sums.get(i) || 0;
    }
    return px;
  }

  at(y, count) {
    let lo = 0;
    let hi = count;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.offset(mid) <= y) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return lo;
  }

  entries(length, top, bottom, focus, excess, shift) {
    const count = Math.ceil(length / this.columns);
    const start = this.at(top, count);
    const end = this.at(bottom, count) + 1;
    const pinned = Math.floor(focus / this.columns);
    const entries = [];
    let row = 0;
    const gap = (until) => {
      if (row < until) {
        entries.push({ index: row * this.columns, space: this.offset(until) - this.offset(row) - this.gap });
        row = until;
      }
    };
    const include = (from, until) => {
      gap(from);
      const stop = Math.min(length, until * this.columns);
      for (let index = from * this.columns; index < stop; index++) {
        entries.push({ index });
      }
      row = until;
    };
    // Preserve the focused control even if a pointer scrolls many screens away.
    if (pinned >= 0 && pinned < start) {
      include(pinned, pinned + 1);
    }
    include(start, end);
    if (pinned >= end && pinned < count) {
      include(pinned, pinned + 1);
    }
    gap(count);
    if (excess) {
      compress(entries.filter((entry) => entry.space && entry.index < start * this.columns), shift);
      compress(entries.filter((entry) => entry.space && entry.index >= end * this.columns), excess - shift);
    }
    return entries;
  }
}

function measureRows(root, width, previous) {
  const first = root.querySelector(":scope > [data-index]");
  const cell = first?.getBoundingClientRect();
  if (!cell?.height || !cell.width) {
    return null;
  }

  const style = getComputedStyle(root);
  const gap = parseFloat(style.rowGap) || 0;
  const gutter = parseFloat(style.columnGap) || 0;
  const inner = width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
  const columns = Math.max(1, Math.round((inner + gutter) / (cell.width + gutter)));
  const rows = previous?.width === width && previous.columns === columns && previous.gap === gap
    ? previous
    : new Rows(width, columns, cell.height + gap, gap);
  // Flex and grid stretch every cell in the row to the same height.
  for (const el of root.children) {
    const index = Number(el.dataset.index);
    if (index % columns === 0) {
      const height = el.getBoundingClientRect().height;
      if (height > 0) {
        rows.measure(index / columns, height + gap);
      }
    }
  }
  return rows;
}

// The page keeps its models for selection, range actions and the full-screen
// viewer. Only controls within one viewport either side are mounted.
export function resultWindow(source = "photos", supportsMasonry = false) {
  return {
    data: () => ({ windowEntries: null, gridWidth: 0, gridShift: 0 }),
    computed: {
      gridHeight() {
        return Math.min(this.layout.height, maxHeight);
      },
      windowItems() {
        const items = this[source];
        // Bootstrap enough cells to measure the active CSS breakpoint, including
        // after a new search has shortened the list behind the current window.
        const entries = (supportsMasonry && this.masonry && this.windowEntries) ||
          this.windowEntries?.some(({ index, space }) => !space && index < items.length)
          ? this.windowEntries
          : Array.from({ length: Math.min(items.length, 24) }, (_, index) => ({ index }));
        return entries.filter(({ index }) => index < items.length).map(({ index, space }) => {
          if (space) {
            return { index, key: "space-" + index, style: { height: space + "px", flex: "0 0 100%", gridColumn: "1 / -1" } };
          }
          const item = items[index];
          return { item, index, key: item.UID || item.ID };
        });
      },
    },
    mounted() {
      const schedule = (event) => {
        this.rangeDirty ||= event?.type !== "scroll";
        if (!this.rangeFrame) {
          this.rangeFrame = requestAnimationFrame(this.measureWindow);
        }
      };
      this.rangeListener = schedule;
      if (typeof ResizeObserver === "function") {
        this.rangeObserver = new ResizeObserver(schedule);
      }
      window.addEventListener("resize", schedule);
      window.addEventListener("scroll", schedule, { capture: true, passive: true });
      window.addEventListener("focusin", schedule);
      this.measureWindow();
    },
    updated() {
      this.rangeListener();
    },
    beforeUnmount() {
      if (this.rangeFrame) {
        cancelAnimationFrame(this.rangeFrame);
      }
      this.rangeObserver?.disconnect();
      window.removeEventListener("resize", this.rangeListener);
      window.removeEventListener("scroll", this.rangeListener, true);
      window.removeEventListener("focusin", this.rangeListener);
    },
    methods: {
      gridTile(index) {
        const tile = this.layout.tiles[index];
        if (!this.gridShift || !tile) {
          return tile;
        }
        const top = Math.max(0, Math.min(this.gridHeight - parseFloat(tile.height), parseFloat(tile.top) - this.gridShift));
        return { ...tile, top: top + "px" };
      },
      measureWindow() {
        this.rangeFrame = null;
        const root = this.$refs.windowRoot;
        const items = this[source];
        if (this.rangeRoot !== root || this.rangeFirst !== items[0]) {
          this.rangeObserver?.disconnect();
          if (root) {
            this.rangeObserver?.observe(root);
          }
          this.rangeRoot = root;
          this.rangeFirst = items[0];
          this.rangeRows = null;
          this.windowEntries = null;
        }
        if (!root || !items.length) {
          return;
        }
        const box = root.getBoundingClientRect();
        if (!box.width) {
          return;
        }
        const masonry = supportsMasonry && this.masonry;
        let height;
        if (masonry) {
          this.gridWidth = box.width;
          height = this.layout.height;
        } else {
          if (this.rangeDirty || !this.rangeRows || this.rangeRows.width !== box.width) {
            this.rangeRows = measureRows(root, box.width, this.rangeRows);
            this.rangeDirty = false;
          }
          if (!this.rangeRows) {
            return;
          }
          height = this.rangeRows.offset(Math.ceil(items.length / this.rangeRows.columns)) - this.rangeRows.gap;
        }
        const excess = Math.max(0, height - maxHeight);
        const shift = excess ? scrollShift(excess, -box.top) : 0;
        const anchor = excess ? "none" : "";
        if (root.style.overflowAnchor !== anchor) {
          root.style.overflowAnchor = anchor;
        }
        const top = shift - box.top - window.innerHeight;
        const bottom = shift - box.top + 2 * window.innerHeight;
        const active = document.activeElement;
        const focus = root.contains(active) ? Number(active.closest("[data-index]")?.dataset.index) : -1;
        let entries;
        if (masonry) {
          this.gridShift = shift;
          entries = masonryIndices(this.layout, top, bottom, focus).map((index) => ({ index }));
        } else {
          entries = this.rangeRows.entries(items.length, top, bottom, focus, excess, shift);
        }
        const old = this.windowEntries;
        if (!old || entries.length !== old.length || entries.some(({ index, space }, i) => index !== old[i].index || space !== old[i].space)) {
          this.windowEntries = entries;
        }
      },
    },
  };
}

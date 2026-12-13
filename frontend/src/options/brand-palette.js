// One solid stop per bar, in the order used in assets/static/icons/logo.svg.
export const brandPalette = [
  { name: "Red", hex: "#FF335E" },
  { name: "Amber", hex: "#FF8B05" },
  { name: "Green", hex: "#14DC72" },
  { name: "Aqua", hex: "#00E5C8" },
  { name: "Blue", hex: "#00BBFF" },
  { name: "Cobalt", hex: "#2048ED" },
  { name: "White", hex: "#FFFFFF" },
  { name: "Paper", hex: "#FAF9F6" },
  { name: "Mist", hex: "#E1E1E6" },
  { name: "Stone", hex: "#96969C" },
  { name: "Graphite", hex: "#58585E" },
  { name: "Ink", hex: "#101012" },
];

export const brandFonts = [
  { name: "System Sans", stack: '-apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif' },
  { name: "System Mono", stack: 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace' },
];

// Select the value for manual copying when the browser denies clipboard access.
export async function copyBrandValue(element) {
  const value = element.textContent;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    if (element.isConnected) {
      window.getSelection()?.selectAllChildren(element);
    }
    return false;
  }
}

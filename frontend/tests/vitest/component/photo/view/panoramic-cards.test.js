import { describe, expect, it } from "vitest";
import Cards from "component/photo/view/cards.vue";
import "../../../fixtures";

describe("Card previews", () => {
  it.each([
    [1536, 768],
    [2304, 1024],
  ])("preserves the entire width of a %i × %i banner", (Width, Height) => {
    const style = Cards.methods.previewStyle({ Width, Height, thumbnailUrl: (size) => "/" + size });
    expect(style.backgroundImage).toBe("url(/fit_720)");
    expect(style.backgroundRepeat).toBe("no-repeat");
    expect(style.backgroundSize).toBe("contain");
  });

  it.each([
    [0, 0],
    [1024, 0],
    [1024, 1024],
    [1920, 1080],
  ])("keeps the standard tile at %i × %i", (Width, Height) => {
    expect(Cards.methods.previewStyle({ Width, Height, thumbnailUrl: (size) => "/" + size })).toEqual({ backgroundImage: "url(/tile_500)" });
  });
});

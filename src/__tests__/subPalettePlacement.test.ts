import { describe, expect, it, vi } from "vitest";
import { placeSubPalette } from "../js/subPalettePlacement.ts";

describe("sub-palette fallback placement (INV-145)", () => {
  it.each([
    { side: "right", left: 0, expected: { left: 174, top: 50, right: 280, bottom: 156 } },
    { side: "below", left: 30, expected: { left: 0, top: 134, right: 280, bottom: 200 } },
  ])("should limit the panel to the room $side when no side fits", ({ left, expected }) => {
    const panel = document.createElement("div");
    const palette = { left, top: 50, right: left + 170, bottom: 130 };
    const view = { left: 0, top: 0, right: 280, bottom: 200 };
    vi.spyOn(panel, "getBoundingClientRect").mockImplementation(() => {
      // Why: The mock models nine 28 px buttons, 4 px gaps, and 14 px for padding and borders.
      const width = Math.min(298, parseFloat(panel.style.maxWidth));
      const columns = Math.floor((width - 14 + 4) / 32);
      const rows = Math.ceil(9 / columns);
      const height = Math.min(14 + rows * 32 - 4, parseFloat(panel.style.maxHeight));
      return new DOMRect(parseFloat(panel.style.left) || 0, parseFloat(panel.style.top) || 0, width, height);
    });

    placeSubPalette(panel, palette, view, 4);

    const { left: panelLeft, top, right, bottom } = panel.getBoundingClientRect();
    expect({ left: panelLeft, top, right, bottom }).toEqual(expected);

    placeSubPalette(panel, palette, { ...view, right: 600 }, 4);
    expect(panel.style.maxWidth).toBe("600px");
    expect(panel.style.maxHeight).toBe("200px");
    expect(panel.getBoundingClientRect().width).toBe(298);
    expect(panel.getBoundingClientRect().top).toBe(134);
  });
});

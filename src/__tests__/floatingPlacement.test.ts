import { describe, it, expect } from "vitest";
import { placementNearLine } from "../js/floatingPlacement.ts";

// Spec: INV-74 (2), AT-RNG-51.
// Why: The bar of a block range goes under the selection's last line, else above it, always inside the viewport (owner ruling D10, ruling U4).
// Why: placementNearLine is a pure function, so no layout is needed.

const VIEW = { width: 800, height: 600 };
const SIZE = { width: 100, height: 36 };
const GAP = 6;
const MARGIN = 8;

describe("AT-RNG-51 placementNearLine (pure)", () => {
  it("should go under the line when there is room, centred on where the line ends", () => {
    expect(placementNearLine({ x: 300, top: 100, bottom: 120 }, SIZE, VIEW, GAP, MARGIN)).toEqual({ left: 250, top: 126 });
  });

  it("should go above the line when there is no room under it", () => {
    expect(placementNearLine({ x: 300, top: 560, bottom: 580 }, SIZE, VIEW, GAP, MARGIN)).toEqual({ left: 250, top: 518 });
  });

  it("should keep the bar inside the viewport for a line out of view below or above", () => {
    expect(placementNearLine({ x: 300, top: 2000, bottom: 2020 }, SIZE, VIEW, GAP, MARGIN).top).toBe(600 - 36 - MARGIN);
    expect(placementNearLine({ x: 300, top: -500, bottom: -480 }, SIZE, VIEW, GAP, MARGIN).top).toBe(MARGIN);
  });

  it("should put the bar at the top margin with no room above or below (a short viewport)", () => {
    expect(placementNearLine({ x: 300, top: 10, bottom: 30 }, SIZE, { width: 800, height: 40 }, GAP, MARGIN).top).toBe(MARGIN);
  });

  it("should keep the bar inside by the margin near the left and the right edges", () => {
    expect(placementNearLine({ x: 5, top: 100, bottom: 120 }, SIZE, VIEW, GAP, MARGIN).left).toBe(MARGIN);
    expect(placementNearLine({ x: 795, top: 100, bottom: 120 }, SIZE, VIEW, GAP, MARGIN).left).toBe(800 - 100 - MARGIN);
  });
});

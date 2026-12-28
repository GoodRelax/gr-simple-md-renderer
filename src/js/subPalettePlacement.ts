// Spec: INV-145, 5.30.
// Summary: The module shall place a sub-palette beside the edit palette within the visible viewport.

import { subPaletteSide, subPalettePosition } from "./subPaletteSide.ts";
import type { Box } from "./subPaletteSide.ts";

/** Spec: INV-145. @purity semi-pure-mutable */
export function readPaletteViewport(): Box {
  const viewport = window.visualViewport;
  if (!viewport) return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const { offsetLeft: left, offsetTop: top, width, height } = viewport;
  return { left, top, right: left + width, bottom: top + height };
}

/** Spec: INV-145. @purity non-pure */
export function placeSubPalette(panel: HTMLElement, palette: Box, view: Box, gap: number): void {
  panel.style.maxWidth = `${view.right - view.left}px`;
  panel.style.maxHeight = `${view.bottom - view.top}px`;
  let size = panel.getBoundingClientRect();
  const side = subPaletteSide(palette, view, size, gap);
  if (side.room < side.need) {
    const limit = side.isHorizontal ? "maxWidth" : "maxHeight";
    panel.style[limit] = `${Math.max(0, side.room)}px`;
    size = panel.getBoundingClientRect();
  }

  const { left, top } = subPalettePosition(palette, view, size, side);
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
}

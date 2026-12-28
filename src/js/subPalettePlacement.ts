// Spec: INV-145, 5.30.
// Summary: The module shall place a sub-palette beside the edit palette within the visible viewport.

import { clamp } from "./clamp.ts";

type Box = { left: number; top: number; right: number; bottom: number };

/** Spec: INV-145. @purity semi-pure-mutable */
export function paletteViewport(): Box {
  const viewport = window.visualViewport;
  if (!viewport) return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const { offsetLeft: left, offsetTop: top, width, height } = viewport;
  return { left, top, right: left + width, bottom: top + height };
}

/** Spec: INV-145. @purity non-pure */
export function placeSubPalette(panel: HTMLElement, palette: Box, view: Box, gap: number): void {
  panel.style.maxWidth = `${view.right - view.left}px`;
  panel.style.maxHeight = `${view.bottom - view.top}px`;
  let { width, height } = panel.getBoundingClientRect();
  const below = palette.bottom + gap;
  const above = palette.top - gap;
  const right = palette.right + gap;
  const left = palette.left - gap;
  const sides = [
    { room: view.bottom - below, need: height, edge: below, horizontal: false, before: false },
    { room: above - view.top, need: height, edge: above, horizontal: false, before: true },
    { room: view.right - right, need: width, edge: right, horizontal: true, before: false },
    { room: left - view.left, need: width, edge: left, horizontal: true, before: true },
  ];
  const area = (side: typeof sides[number]) => Math.max(0, side.room)
    * (side.horizontal ? view.bottom - view.top : view.right - view.left);
  const side = sides.find(({ room, need }) => room >= need)
    ?? sides.reduce((widest, next) => area(next) > area(widest) ? next : widest);
  if (side.room < side.need) {
    const limit = side.horizontal ? "maxWidth" : "maxHeight";
    panel.style[limit] = `${Math.max(0, side.room)}px`;
    ({ width, height } = panel.getBoundingClientRect());
  }

  // Why: The chosen edge keeps the panel clear of the edit palette even when space is tight.
  const extent = side.horizontal ? width : height;
  const start = side.before ? side.edge - extent : side.edge;
  panel.style.left = `${side.horizontal ? start : clamp(palette.left, view.left, view.right - width)}px`;
  panel.style.top = `${side.horizontal ? clamp(palette.top, view.top, view.bottom - height) : start}px`;
}

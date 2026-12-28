import { clamp } from "./clamp.ts";

export type Box = { left: number; top: number; right: number; bottom: number };

type Size = { width: number; height: number };
type SubPaletteSide = { room: number; need: number; edge: number; isHorizontal: boolean; isBefore: boolean };

/** Spec: INV-145 (12)-(13). @purity pure */
export function subPaletteSide(palette: Box, view: Box, { width, height }: Size, gap: number): SubPaletteSide {
  const below = palette.bottom + gap;
  const above = palette.top - gap;
  const right = palette.right + gap;
  const left = palette.left - gap;
  const sides = [
    { room: view.bottom - below, need: height, edge: below, isHorizontal: false, isBefore: false },
    { room: above - view.top, need: height, edge: above, isHorizontal: false, isBefore: true },
    { room: view.right - right, need: width, edge: right, isHorizontal: true, isBefore: false },
    { room: left - view.left, need: width, edge: left, isHorizontal: true, isBefore: true },
  ];
  const area = (side: SubPaletteSide) => Math.max(0, side.room)
    * (side.isHorizontal ? view.bottom - view.top : view.right - view.left);
  return sides.find(({ room, need }) => room >= need)
    ?? sides.reduce((widest, next) => area(next) > area(widest) ? next : widest);
}

/** Spec: INV-145 (12)-(14). @purity pure */
export function subPalettePosition(palette: Box, view: Box, { width, height }: Size, side: SubPaletteSide): { left: number; top: number } {
  // Why: The chosen edge keeps the panel clear of the edit palette even when space is tight.
  const extent = side.isHorizontal ? width : height;
  const start = side.isBefore ? side.edge - extent : side.edge;
  return {
    left: side.isHorizontal ? start : clamp(palette.left, view.left, view.right - width),
    top: side.isHorizontal ? clamp(palette.top, view.top, view.bottom - height) : start,
  };
}

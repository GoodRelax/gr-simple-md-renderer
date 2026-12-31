import { clamp } from "./clamp.ts";

// Spec: INV-74 (2).
// Why: Owner ruling D10 and coordinator ruling U4 decided this place.

/**
 * @purity pure
 * @param line - the line's box (x: where it ends)
 * @param size - the element's size
 * @param view - the viewport's size
 * @param gap - room between the line and the element
 * @param margin - least room between the element and the viewport's edges
 */
export function placementNearLine(
  line: { x: number; top: number; bottom: number },
  size: { width: number; height: number },
  view: { width: number; height: number },
  gap: number,
  margin: number,
): { left: number; top: number } {
  let top = line.bottom + gap;
  if (top + size.height > view.height - margin) top = line.top - gap - size.height;
  top = clamp(top, margin, view.height - size.height - margin);
  const left = clamp(line.x - size.width / 2, margin, view.width - size.width - margin);
  return { left, top };
}

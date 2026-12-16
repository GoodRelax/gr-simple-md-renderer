// Spec: INV-74 (2).
// Why: Owner rulings D10 and U4 put a small floating element right under the line, or above it when there is
// no room under it, and always inside the viewport by a margin, also when the line itself is out of view.
// Why: It is a pure module that imports nothing and reads no global state.

/**
 * @purity pure
 * @param {{x: number, top: number, bottom: number}} line - the line's box (x: where it ends)
 * @param {{width: number, height: number}} size - the element's size
 * @param {{width: number, height: number}} view - the viewport's size
 * @param {number} gap - room between the line and the element
 * @param {number} margin - least room between the element and the viewport's edges
 * @returns {{left: number, top: number}}
 */
export function placementNearLine(line, size, view, gap, margin) {
  let top = line.bottom + gap;
  if (top + size.height > view.height - margin) top = line.top - gap - size.height;
  top = Math.min(Math.max(top, margin), Math.max(view.height - size.height - margin, margin));
  const left = Math.min(Math.max(line.x - size.width / 2, margin), Math.max(view.width - size.width - margin, margin));
  return { left, top };
}

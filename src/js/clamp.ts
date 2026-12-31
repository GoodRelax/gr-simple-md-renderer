/**
 * Why: When max is under min (an element larger than its room), min wins, so the element's start stays in view.
 * @purity pure
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

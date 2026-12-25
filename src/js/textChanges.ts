// Spec: SC-22.
// Summary: The module shall find what changed between two texts, and where a place or a mark is after the change.

import { sameTextStart, sameTextEnd } from "./ranges.ts";

/**
 * Why: A step stores only the part that changed, so the common prefix and suffix are left out.
 * @purity pure
 */
export function textChange(before: string, after: string): { at: number; removed: string; inserted: string } {
  const prefix = sameTextStart(before, after);
  const suffix = sameTextEnd(before, after, Math.min(before.length, after.length) - prefix);
  return {
    at: prefix,
    removed: before.slice(prefix, before.length - suffix),
    inserted: after.slice(prefix, after.length - suffix),
  };
}

/**
 * Summary: The function shall return where a place in a text is after a change of the text: moved with what stands behind the change, and at most at the end of the new text inside it.
 * @purity pure
 */
export function placeAfterChange(place: number, change: { start: number; end: number; text: string }): number {
  if (place >= change.end) return place + change.text.length - (change.end - change.start);
  return Math.min(place, change.start + change.text.length);
}

/**
 * Summary: The function shall return true when after is before with text inserted just before end (the caret after typing or a paste) and nothing taken away.
 * @purity pure
 */
export function isOnlyInsertion(before: string, after: string, end: number): boolean {
  const start = end - (after.length - before.length);
  return start >= 0 && start < end && after.slice(0, start) === before.slice(0, start) && after.slice(end) === before.slice(start);
}

/**
 * Summary: The function shall return the places of marks after the text changed, without those the change touched.
 * Spec: INV-114 (1)(2).
 * @purity pure
 * @param ranges - sorted
 */
export function shiftMarks(
  before: string,
  after: string,
  ranges: Array<{ start: number; length: number }>,
): Array<{ start: number; length: number }> {
  if (before === after || ranges.length === 0) return ranges;
  const head = sameTextStart(before, after);
  const tail = sameTextEnd(before, after, Math.min(before.length, after.length) - head);
  const changedEnd = before.length - tail;
  const delta = after.length - before.length;
  const out = [];
  for (const range of ranges) {
    if (range.start + range.length <= head) out.push(range);
    else if (range.start >= changedEnd) out.push({ start: range.start + delta, length: range.length });
  }
  return out;
}

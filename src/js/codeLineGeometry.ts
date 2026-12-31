// Spec: INV-80, INV-148.
// Summary: The module shall identify bidirectional code and estimate the ends of draft pieces at the editor's tab stops.

import { placesOf } from "./ranges.ts";

// Why: The ranges conservatively include strong right-to-left characters and explicit bidi controls.
const BIDI = /[\u0590-\u08ff\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const TAB_COLUMNS = 4; // Why: The code editor sets tab-size to four columns.

/** Spec: INV-80, INV-148. @purity pure */
export function hasBidirectionalText(value: string): boolean {
  return BIDI.test(value);
}

/** Spec: INV-148. @purity pure */
export function draftPieceEnd(text: string, xPx: number, widthPx: number): number {
  let from = 0;
  let endPx = xPx;
  for (const tab of placesOf(text, "\t")) {
    const column = Math.round(endPx / widthPx) + tab - from;
    endPx = (Math.floor(column / TAB_COLUMNS) + 1) * TAB_COLUMNS * widthPx;
    from = tab + 1;
  }
  return endPx + (text.length - from) * widthPx;
}

/** Spec: INV-148. @purity pure */
export function shiftLineEntries<T>(entries: Map<number, T>, first: number, last: number, shift: number): Map<number, T> {
  const next = new Map<number, T>();
  for (const [line, value] of entries) {
    if (line < first) next.set(line, value);
    if (line > last) next.set(line + shift, value);
  }
  return next;
}

// Spec: INV-144 (3)(4)(8).
// Summary: The module shall find the current heading and the destinations for paging.

import { firstInOrder } from "./ranges.ts";

export const HEADING_GAP_PX = 8;
export const DOCUMENT_TOP = -1;
const HEADING_TOLERANCE_PX = 1;

export type PageDirection = -1 | 1;

/**
 * Spec: INV-144 (3).
 * Summary: The function shall find the last heading at or above the line, with the title rule at scroll position zero.
 * @purity pure
 */
export function currentHeadingAt(
  count: number,
  line: number,
  topAt: (index: number) => number,
  isAtStart: boolean,
  isHeadingFirst: boolean,
): number {
  if (count === 0) return DOCUMENT_TOP;
  if (isAtStart) return isHeadingFirst ? 0 : DOCUMENT_TOP;
  return firstInOrder(0, count, (index) => topAt(index) > line + HEADING_TOLERANCE_PX) - 1;
}

/**
 * Spec: INV-144 (4).
 * @purity pure
 */
export function nextHeading(current: number, count: number): number | null {
  const next = current + 1;
  return next < count ? next : null;
}

/**
 * Spec: INV-144.
 * Summary: The function shall return the current heading when reading past its head, or the earlier destination when at its head.
 * @purity pure
 */
export function previousHeading(current: number, top: number, line: number, isAtTitleStart: boolean): number | null {
  const isAtDocumentStart = current === DOCUMENT_TOP || (current === 0 && isAtTitleStart);
  if (isAtDocumentStart) return null;
  return top < line - HEADING_TOLERANCE_PX ? current : current - 1;
}

/** Spec: INV-144 (3). @purity pure */
export function isStillAtJump(jump: { top: number; height: number }, position: { top: number; height: number }): boolean {
  return position.top === jump.top && position.height === jump.height;
}

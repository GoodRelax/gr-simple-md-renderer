// Spec: INV-80 (4), INV-113 (5).
// Why: Find and the spelling panel show a place of the text in the same way, so the places in the drawn text and the scroll to them are here once.

import { endOfRun } from "./ranges.ts";
import { findMatches, searchPattern } from "./textSearch.ts";

/** Summary: The constant shall hold the most marks put on the text of one block or line (more when the current match is further on). */
const MAX_MARKS = 100;
/** Summary: A scroll to a place shall put it a quarter of what is shown down, at least this far below its top. */
const REVEAL_RATIO = 0.25;
const REVEAL_MIN_PX = 8;

/**
 * Summary: The function shall return how far below the top of what is shown a scroll puts a place.
 * @purity semi-pure-mutable
 * @param shownTopEdge - where in the window what is shown starts, under the bars at the top
 */
export function measureRevealGapPx(shownTopEdge: number): number {
  return Math.max(REVEAL_MIN_PX, REVEAL_RATIO * (window.innerHeight - shownTopEdge));
}

/**
 * Summary: The function shall return no range when the rendered text differs from the source (markup).
 * Why: The search's own expression finds the places, because a text in lower case can be longer (U+0130), and then its places are others.
 * @purity semi-pure-mutable
 */
export function findTextRanges(element: HTMLElement, text: string, matchesCase: boolean, atLeast: number): Range[] {
  const pattern = searchPattern(text, { isRegex: false, matchesCase });
  if (!pattern) return [];
  const nodes: Array<{ node: Text; start: number }> = [];
  let joined = "";
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: joined.length });
    joined += (node as Text).data;
  }
  const ranges = [];
  let i = 0;
  /** @purity non-pure */
  const point = (offset: number, isEnd: boolean): [Text, number] => {
    i = endOfRun(nodes, i + 1, ({ start }) => (isEnd ? start < offset : start <= offset)) - 1; // Why: The last node of the run holds the offset.
    return [nodes[i].node, offset - nodes[i].start];
  };
  for (const { index: at, 0: found } of findMatches(joined, pattern, Math.max(MAX_MARKS, atLeast))) {
    const range = document.createRange();
    range.setStart(...point(at, false));
    range.setEnd(...point(at + found.length, true));
    ranges.push(range);
  }
  return ranges;
}

// Section: non-pure

/**
 * Spec: INV-80 (4).
 * Summary: The function shall scroll sideways, in each box that scrolls by itself and then in the window, so far that a range out of sight comes to the middle of what is shown, or its start to the left edge when it is wider than that.
 * Why: scrollIntoView takes elements only, and the element that holds a match can be far wider than the window (a chunk of a long line, a whole line without colors).
 * Why: The middle keeps the match clear of the panels at the right edge.
 * @purity non-pure
 */
export function revealSideways(range: Range) {
  /** @purity semi-pure-mutable */
  const distanceFrom = (left: number, right: number): number => {
    const { left: from, right: to } = range.getBoundingClientRect();
    if (from >= left && to <= right) return 0;
    return to - from > right - left ? from - left : (from + to) / 2 - (left + right) / 2;
  };
  for (let box = range.startContainer.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.scrollWidth <= box.clientWidth || !/auto|scroll/.test(getComputedStyle(box).overflowX)) continue;
    const left = box.getBoundingClientRect().left + box.clientLeft;
    box.scrollLeft += distanceFrom(left, left + box.clientWidth);
  }
  const distance = distanceFrom(0, document.documentElement.clientWidth);
  if (distance !== 0) window.scrollBy(distance, 0);
}

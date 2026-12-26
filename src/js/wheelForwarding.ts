// Spec: INV-73, INV-74.
// Why: A small element on the body (position: fixed) over the preview, such as the gap line or the block
// range bar, is not in the preview, so the browser would scroll what is under the body: nothing when the
// preview scrolls itself (the desktop layout; owner ruling AQ8), and the turn is passed to the preview then.
// Why: When the document scrolls (the touch layout), or with Ctrl (the browser's zoom, as over the preview),
// the turn is left to the browser.

import { wheelScrollDelta } from "./wheelTurns.ts";

/** @purity semi-pure-mutable */
function isScrollingElement(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  /** @purity pure */
  const isScrollable = (v: string) => v === "auto" || v === "scroll";
  return (
    (isScrollable(style.overflowY) && el.scrollHeight > el.clientHeight) ||
    (isScrollable(style.overflowX) && el.scrollWidth > el.clientWidth)
  );
}

// Section: non-pure

/**
 * Summary: When the scroller scrolls itself and Ctrl is not held, the function shall take the browser's default and scroll the scroller by the turn, otherwise leave the turn to the browser.
 * @purity non-pure
 * @param e - from a listener added with passive: false
 * @returns the turn was passed
 */
export function forwardWheel(e: WheelEvent, scroller: HTMLElement): boolean {
  if (e.ctrlKey || !isScrollingElement(scroller)) return false;
  e.preventDefault();
  scroller.scrollBy(wheelScrollDelta(e, { width: scroller.clientWidth, height: scroller.clientHeight }));
  return true;
}

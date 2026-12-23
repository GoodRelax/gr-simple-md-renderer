// Spec: INV-73, INV-74.
// Why: A small element on the body (position: fixed) over the preview, such as the gap line or the block
// range bar, is not in the preview, so the browser would scroll what is under the body: nothing when the
// preview scrolls itself (the desktop layout; owner ruling AQ8), and the turn is passed to the preview then.
// Why: When the document scrolls (the touch layout), or with Ctrl (the browser's zoom, as over the preview),
// the turn is left to the browser.

// Summary: When a wheel turn is given in lines (WheelEvent.DOM_DELTA_LINE), the view shall scroll this many pixels per line, as Chromium does.
export const WHEEL_LINE_PX = 40;

/**
 * Summary: The function shall return how far a wheel turn scrolls in pixels, with a page across as the scroller's width, a page down as its height, and Shift turning a vertical turn sideways.
 * @purity pure
 * @param page - the pixels of a page (the scroller's clientWidth and clientHeight)
 */
export function wheelScrollDelta(
  wheel: { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean },
  page: { width: number; height: number },
): { left: number; top: number } {
  let across = wheel.deltaX;
  let down = wheel.deltaY;
  if (wheel.shiftKey && across === 0) [across, down] = [down, 0];
  if (wheel.deltaMode === 1) return { left: across * WHEEL_LINE_PX, top: down * WHEEL_LINE_PX };
  if (wheel.deltaMode === 2) return { left: across * page.width, top: down * page.height };
  return { left: across, top: down };
}

/** @purity semi-pure-mutable */
export function isScrollingElement(el: HTMLElement): boolean {
  const style = getComputedStyle(el);
  /** @purity pure */
  const isScrollable = (v: string) => v === "auto" || v === "scroll";
  return (
    (isScrollable(style.overflowY) && el.scrollHeight > el.clientHeight) ||
    (isScrollable(style.overflowX) && el.scrollWidth > el.clientWidth)
  );
}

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

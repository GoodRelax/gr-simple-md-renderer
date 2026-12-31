// Spec: INV-73.
// Summary: The module shall turn a wheel event into pixels.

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

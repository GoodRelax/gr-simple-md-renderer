import { describe, it, expect, vi } from "vitest";
import { forwardWheel } from "../js/wheelForwarding.ts";
import { WHEEL_LINE_PX, wheelScrollDelta } from "../js/wheelTurns.ts";

// Spec: INV-73, INV-74 (2).
// Why: A wheel turn over an element on the body (the gap line, the block range bar) goes to the preview when it scrolls itself (owner ruling AQ8), and the gap line and the bar use this one helper (AT-RNG-54).

describe("AT-RNG-54 wheelForwarding (INV-73, INV-74 (2), AQ8)", () => {
  it("should give from wheelScrollDelta (pure) pixels as they are, lines x WHEEL_LINE_PX, pages x the page height, and turn Shift sideways", () => {
    const turn = (init: WheelEventInit) => ({ deltaX: 0, deltaY: 0, deltaMode: 0, shiftKey: false, ...init });
    const page = { width: 300, height: 400 };
    expect(wheelScrollDelta(turn({ deltaY: 120 }), page)).toEqual({ left: 0, top: 120 });
    expect(wheelScrollDelta(turn({ deltaY: 3, deltaMode: 1 }), page)).toEqual({ left: 0, top: 3 * WHEEL_LINE_PX });
    expect(wheelScrollDelta(turn({ deltaY: -1, deltaMode: 2 }), page)).toEqual({ left: 0, top: -400 });
    expect(wheelScrollDelta(turn({ deltaX: 20, deltaY: 5 }), page)).toEqual({ left: 20, top: 5 });
    expect(wheelScrollDelta(turn({ deltaY: 50, shiftKey: true }), page)).toEqual({ left: 50, top: 0 });
    // Why: Some systems turn a wheel with Shift sideways themselves, and swapping it again would bring it back upright.
    expect(wheelScrollDelta(turn({ deltaX: 30, shiftKey: true }), page)).toEqual({ left: 30, top: 0 });
  });

  it("AT-RNG-54a (INV-74 (2)) should give from wheelScrollDelta a page across as the page width and a page down as the page height (Shift too) (review L18)", () => {
    const turn = (init: { deltaX: number } | { deltaX: number; deltaY: number } | { deltaY: number; shiftKey: boolean }) => ({ deltaX: 0, deltaY: 0, deltaMode: 2, shiftKey: false, ...init });
    const page = { width: 300, height: 400 };
    expect(wheelScrollDelta(turn({ deltaX: 1 }), page)).toEqual({ left: 300, top: 0 });
    expect(wheelScrollDelta(turn({ deltaX: -2, deltaY: 1 }), page)).toEqual({ left: -600, top: 400 });
    expect(wheelScrollDelta(turn({ deltaY: 1, shiftKey: true }), page)).toEqual({ left: 300, top: 0 });
  });

  it("AT-RNG-54b (INV-74 (2)) should make forwardWheel give the turn to a scroller that only scrolls sideways (overflow-x, wider content) (review L19)", () => {
    const scroller = document.createElement("div");
    document.body.appendChild(scroller);
    for (const [name, value] of Object.entries({ clientWidth: 300, scrollWidth: 900, clientHeight: 400, scrollHeight: 400 })) {
      Object.defineProperty(scroller, name, { configurable: true, value });
    }
    scroller.scrollBy = vi.fn();
    scroller.style.overflowY = "hidden";
    scroller.style.overflowX = "visible";
    const send = (init: { deltaX: number } | { deltaX: number; deltaMode: number }) => new WheelEvent("wheel", { cancelable: true, ...init });
    expect(forwardWheel(send({ deltaX: 50 }), scroller)).toBe(false); // Why: This overflow-x does not scroll.
    scroller.style.overflowX = "auto";
    const e = send({ deltaX: 1, deltaMode: 2 });
    expect(forwardWheel(e, scroller)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(scroller.scrollBy).toHaveBeenCalledWith({ left: 300, top: 0 });
    Object.defineProperty(scroller, "scrollWidth", { configurable: true, value: 300 }); // Why: There is nothing more to show.
    expect(forwardWheel(send({ deltaX: 50 }), scroller)).toBe(false);
    scroller.remove();
  });

  it("should forward the wheel only to a scroller that scrolls itself and has more content, never with Ctrl", () => {
    const scroller = document.createElement("div");
    document.body.appendChild(scroller);
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 400 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
    scroller.scrollBy = vi.fn();
    const send = (init: { deltaY: number } | { deltaY: number; ctrlKey: boolean }) => new WheelEvent("wheel", { cancelable: true, ...init });
    scroller.style.overflowY = "visible";
    let e = send({ deltaY: 100 });
    expect(forwardWheel(e, scroller)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
    scroller.style.overflowY = "scroll";
    e = send({ deltaY: 100, ctrlKey: true });
    expect(forwardWheel(e, scroller)).toBe(false);
    expect(e.defaultPrevented).toBe(false);
    expect(scroller.scrollBy).not.toHaveBeenCalled();
    e = send({ deltaY: 100 });
    expect(forwardWheel(e, scroller)).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(scroller.scrollBy).toHaveBeenCalledWith({ left: 0, top: 100 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 400 }); // Why: There is nothing more to show.
    expect(forwardWheel(send({ deltaY: 100 }), scroller)).toBe(false);
    scroller.remove();
  });
});

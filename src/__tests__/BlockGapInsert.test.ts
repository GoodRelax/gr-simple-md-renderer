import { describe, it, expect, vi, afterEach } from "vitest";
import { trackListeners } from "./helpers/editDom.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import BlockGapInsert from "../js/classes/BlockGapInsert.ts";
import { CONFIG } from "../js/config.ts";
import type { GapShown } from "../js/classes/BlockGapInsert.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";

// Spec: INV-73.
// Why: jsdom has no layout, so the rectangles are given to each element.

const HIT = CONFIG.edit.gapHitPx;

function rect(el: HTMLElement, top: number, bottom: number, left = 0, right = 600) {
  el.getBoundingClientRect = () => ({ top, bottom, left, right, height: bottom - top, width: right - left, x: left, y: top }) as DOMRect;
}

/** Summary: The function shall set up a preview (0..600 x 0..400) with blocks at the given [top, bottom] spans, with ids 1, 2, ... */
function setup(spans: number[][]) {
  const preview = document.createElement("div");
  document.body.appendChild(preview);
  rect(preview, 0, 400);
  const ids = new Map();
  const wrappers = spans.map(([top, bottom], i) => {
    const el = document.createElement("div");
    el.className = "md-block";
    rect(el, top, bottom);
    preview.appendChild(el);
    ids.set(el, i + 1);
    return el;
  });
  const tabs = new Set();
  const locator = {
    getBlockElements: () => [...preview.children].filter((el) => ids.has(el)),
    findBlockIdAt: (el: Element) => ids.get(el) ?? null,
    isTableTab: (el: Element) => tabs.has(el),
  };
  const host = { turn: new EventTurn(), onGapChosen: vi.fn(), isSuppressed: () => false };
  const frames: (() => void)[] = [];
  const gaps = new BlockGapInsert(preview, locator as unknown as MarkdownRenderer, host, { requestFrame: (fn) => frames.push(fn) });
  gaps.enable();
  /** Summary: The function shall run the frames asked for so far (the mouse is followed once per frame). */
  const frame = () => frames.splice(0).forEach((fn) => fn());
  return { preview, wrappers, gaps, host, tabs, frame };
}

let t: ReturnType<typeof setup>;
afterEach(() => {
  t?.gaps.disable();
  t?.preview.remove();
  document.querySelectorAll(".grsmd-gap-insert").forEach((el) => el.remove());
  t = null as unknown as ReturnType<typeof setup>;
});

const ids = (gap: GapShown | null) => (gap ? [gap.afterBlockId, gap.beforeBlockId] : null);

describe("AT-GAP-01 where a gap is (INV-73)", () => {
  it("should find a gap in the space between two blocks and within the hit distance of its middle", () => {
    t = setup([[20, 60], [80, 120], [140, 180]]);
    expect(ids(t.gaps.gapAt(100, 70))).toEqual([1, 2]);
    expect((t.gaps.gapAt(100, 70) as GapShown).line).toBe(70);
    expect(ids(t.gaps.gapAt(100, 61))).toEqual([1, 2]);
    expect(ids(t.gaps.gapAt(100, 130))).toEqual([2, 3]);
  });

  it("should take a wide gap as the gap itself, and reach the hit distance from the middle of a narrow one, into a block half of it and a quarter of its height at most (L4)", () => {
    t = setup([[20, 60], [80, 120], [122, 160], [162, 170]]);
    // Why: The first gap is 20px, and the gap itself is the hit area.
    expect(ids(t.gaps.gapAt(100, 60))).toEqual([1, 2]);
    expect(ids(t.gaps.gapAt(100, 80))).toEqual([1, 2]);
    expect(t.gaps.gapAt(100, 59)).toBeNull(); // Why: The point is inside block 1, which opens there.
    expect(t.gaps.gapAt(100, 81)).toBeNull();
    // Why: The gap of 2px (line 121) reaches HIT up and down, but into a block HIT / 2 at most.
    expect(ids(t.gaps.gapAt(100, 120 - HIT / 2))).toEqual([2, 3]);
    expect(t.gaps.gapAt(100, 120 - HIT / 2 - 1)).toBeNull();
    expect(ids(t.gaps.gapAt(100, 122 + HIT / 2))).toEqual([2, 3]);
    expect(t.gaps.gapAt(100, 122 + HIT / 2 + 1)).toBeNull();
    // Why: Block 4 is 8px tall, so only 2px of it is a gap from each side.
    expect(ids(t.gaps.gapAt(100, 164))).toEqual([3, 4]);
    expect(t.gaps.gapAt(100, 166)).toBeNull();
  });

  it("should stop short of a table's tab in the gap above the table, so that the tab stays the tab's", () => {
    t = setup([[20, 60], [80, 120]]);
    const tab = document.createElement("span");
    t.wrappers[1].appendChild(tab);
    t.tabs.add(tab);
    rect(tab, 64, 80, 540, 600);
    const gap = t.gaps.gapAt(100, 70) as GapShown;
    expect(ids(gap)).toEqual([1, 2]);
    expect(gap.left + gap.width).toBe(540 - 8);
    expect(t.gaps.gapAt(560, 70)).toBeNull();
    expect(t.gaps.gapAt(535, 70)).toBeNull(); // Why: The point is within the margin before the tab.
  });

  it("should find no gap over a link, a button or another control of the preview, nor under something over the preview (M1: the top bar)", () => {
    t = setup([[20, 60], [80, 120]]);
    const link = document.createElement("a");
    t.wrappers[1].appendChild(link);
    const button = document.createElement("button");
    t.wrappers[1].appendChild(button);
    let under: Element[] = [t.wrappers[0]];
    document.elementsFromPoint = () => under;
    try {
      expect(ids(t.gaps.gapAt(100, 70))).toEqual([1, 2]);
      under = [link, t.wrappers[1], t.preview];
      expect(t.gaps.gapAt(100, 70)).toBeNull();
      t.gaps.show({ top: 60, bottom: 80, line: 70, left: 0, width: 600 } as GapShown);
      under = [document.querySelector(".grsmd-gap-insert") as HTMLElement, button, t.preview];
      expect(t.gaps.gapAt(100, 70)).toBeNull(); // Why: The line itself is looked through.
      under = [t.preview, document.body];
      expect(ids(t.gaps.gapAt(100, 70))).toEqual([1, 2]);
      const bar = document.createElement("div"); // Why: This is a sticky top bar over the preview.
      document.body.appendChild(bar);
      under = [bar, t.wrappers[0], t.preview];
      expect(t.gaps.gapAt(100, 70)).toBeNull();
      under = [document.querySelector(".grsmd-gap-insert") as HTMLElement, bar, t.preview];
      expect(t.gaps.gapAt(100, 70)).toBeNull();
      bar.remove();
    } finally {
      delete (document as Partial<Document>).elementsFromPoint;
    }
  });

  it("should find a gap before the first block and after the last one", () => {
    t = setup([[30, 60], [80, 120]]);
    expect(ids(t.gaps.gapAt(100, 25))).toEqual([null, 1]);
    expect(ids(t.gaps.gapAt(100, 125))).toEqual([2, null]);
    expect(t.gaps.gapAt(100, 200)).toBeNull(); // Why: The point is far below the last block.
  });

  it("should find nothing outside the preview's content box, without blocks or while disabled", () => {
    t = setup([[20, 60], [80, 120]]);
    expect(t.gaps.gapAt(700, 70)).toBeNull();
    expect(t.gaps.gapAt(100, 500)).toBeNull();
    t.gaps.disable();
    expect(t.gaps.gapAt(100, 70)).toBeNull();
    t.preview.remove();
    t = setup([]);
    expect(t.gaps.gapAt(100, 10)).toBeNull();
  });

  it("should not reach into an open editor", () => {
    t = setup([[20, 60], [80, 120]]);
    t.wrappers[1].classList.add("md-block-editing");
    expect(ids(t.gaps.gapAt(100, 79))).toEqual([1, 2]);
    expect(t.gaps.gapAt(100, 82)).toBeNull();
  });

  it("should not offer the gaps next to an open gap editor, but offer others", () => {
    t = setup([[20, 60], [140, 180], [200, 240]]);
    const editor = document.createElement("div");
    editor.className = "md-block md-block-gap";
    rect(editor, 70, 130);
    t.preview.insertBefore(editor, t.wrappers[1]);
    expect(t.gaps.gapAt(100, 65)).toBeNull();
    expect(t.gaps.gapAt(100, 135)).toBeNull();
    expect(ids(t.gaps.gapAt(100, 190))).toEqual([2, 3]);
  });
});

describe("AT-GAP-02 the line", () => {
  it("should show on the gap, ask for that gap on a click on it and then hide", () => {
    t = setup([[20, 60], [80, 120]]);
    const gap = t.gaps.gapAt(100, 70) as GapShown;
    t.gaps.show(gap);
    const line = document.querySelector(".grsmd-gap-insert") as HTMLElement;
    expect(line.hidden).toBe(false);
    expect(line.title).toBe(CONFIG.messages.edit.gapInsert);
    expect((line.querySelector(".grsmd-gap-insert-plus") as Element).textContent).toBe("+");
    expect(line.style.top).toBe(`${gap.top}px`);
    expect(t.gaps.isLineNode(line.firstChild)).toBe(true);
    line.click(); // Why: A click with no press on it (the click of the touch tap that showed the line) does nothing.
    expect(t.host.onGapChosen).not.toHaveBeenCalled();
    expect(line.hidden).toBe(false);
    line.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    line.click();
    expect(t.host.onGapChosen).toHaveBeenCalledWith({ kind: "gap", afterBlockId: 1, beforeBlockId: 2 });
    expect(line.hidden).toBe(true);
    expect(t.gaps.shownGap()).toBeNull();
  });

  const move = (target: HTMLElement, x: number, y: number, init = {}) =>
    target.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: x, clientY: y, pointerType: "mouse", ...init }));

  it("should show over a gap for the mouse and hide elsewhere, and change nothing on a touch move or a held button", () => {
    t = setup([[20, 60], [80, 120]]);
    move(t.wrappers[0], 100, 70);
    t.frame();
    expect(ids(t.gaps.shownGap())).toEqual([1, 2]);
    move(t.wrappers[0], 100, 40, { buttons: 1 }); // Why: A press being held keeps the line.
    t.frame();
    expect(ids(t.gaps.shownGap())).toEqual([1, 2]);
    move(t.wrappers[0], 100, 40);
    t.frame();
    expect(t.gaps.shownGap()).toBeNull();
    move(t.wrappers[0], 100, 70, { pointerType: "touch" });
    t.frame();
    expect(t.gaps.shownGap()).toBeNull();
    move(document.body, 100, 70); // Why: The pointer is not over the preview (e.g. the palette).
    t.frame();
    expect(t.gaps.shownGap()).toBeNull();
  });

  it("should work out the moves of one frame once, for the last one (M3)", () => {
    t = setup([[20, 60], [80, 120]]);
    const gapAt = vi.spyOn(t.gaps, "gapAt");
    move(t.wrappers[0], 100, 40);
    move(t.wrappers[0], 100, 50);
    move(t.wrappers[0], 100, 70);
    expect(gapAt).not.toHaveBeenCalled();
    t.frame();
    expect(gapAt).toHaveBeenCalledTimes(1);
    expect(gapAt).toHaveBeenCalledWith(100, 70);
    expect(ids(t.gaps.shownGap())).toEqual([1, 2]);
    move(t.wrappers[0], 100, 70);
    t.gaps.disable(); // Why: A frame after edit mode ended does nothing.
    t.frame();
    expect(gapAt).toHaveBeenCalledTimes(1);
  });

  it("should drop on a press on the line the move not followed yet, so that its click inserts (N2)", () => {
    t = setup([[20, 60], [80, 120]]);
    move(t.wrappers[0], 100, 70);
    t.frame();
    const line = document.querySelector(".grsmd-gap-insert") as HTMLElement;
    move(t.wrappers[0], 100, 40); // Why: The pointer is off the gap, and its frame is not run yet.
    line.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    t.frame();
    expect(line.hidden).toBe(false);
    expect(ids(t.gaps.shownGap())).toEqual([1, 2]);
    line.click();
    expect(t.host.onGapChosen).toHaveBeenCalledWith({ kind: "gap", afterBlockId: 1, beforeBlockId: 2 });
  });

  it("should follow the mouse again after a press on the line that is no click (right button, or moved off and let go) (N3)", () => {
    t = setup([[20, 60], [80, 120], [140, 180]]);
    move(t.wrappers[0], 100, 70);
    t.frame();
    const line = document.querySelector(".grsmd-gap-insert") as Element;
    line.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2, buttons: 2 }));
    move(t.wrappers[1], 100, 130);
    t.frame();
    expect(ids(t.gaps.shownGap())).toEqual([2, 3]);
    line.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, buttons: 1 }));
    move(t.wrappers[1], 100, 100, { buttons: 1 }); // Why: Dragged off with the button held, the line is kept.
    t.frame();
    expect(ids(t.gaps.shownGap())).toEqual([2, 3]);
    t.wrappers[1].dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
    move(t.wrappers[0], 100, 70);
    t.frame();
    expect(ids(t.gaps.shownGap())).toEqual([1, 2]);
  });

  it("should drop on hide() the move not followed yet, so that a scroll is not undone by its frame (N2)", () => {
    t = setup([[20, 60], [80, 120]]);
    move(t.wrappers[0], 100, 70);
    t.preview.dispatchEvent(new Event("scroll"));
    t.frame();
    expect(t.gaps.shownGap()).toBeNull();
  });

  it("should hide on a scroll and remove the listeners on disable()", () => {
    const listeners = trackListeners();
    t = setup([[20, 60], [80, 120]]);
    const active = () => listeners.active((target) => target === document || target === t.preview);
    expect(active()).toBe(2);
    const removedFromWindow = vi.spyOn(window, "removeEventListener"); // Why: The window of the test has a method of its own, which trackListeners does not see.
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    t.preview.dispatchEvent(new Event("scroll"));
    expect(t.gaps.shownGap()).toBeNull();
    t.gaps.disable();
    // Why: gapAt gives no gap after disable(), so a listener left behind would show nowhere else.
    expect(active()).toBe(0);
    expect(removedFromWindow.mock.calls.map(([type]) => type)).toEqual(["scroll"]);
    removedFromWindow.mockRestore();
    listeners.restore();
  });
});

describe("AT-GAP-03 a wheel turn over the line scrolls the preview (INV-73, AQ8)", () => {
  /** Why: In the desktop layout the preview scrolls itself, with overflow auto and taller content. */
  function scrollable(preview: HTMLDivElement, { overflow = "auto", scrollHeight = 2000 } = {}) {
    preview.style.overflowY = overflow;
    Object.defineProperty(preview, "clientHeight", { configurable: true, value: 400 });
    Object.defineProperty(preview, "scrollHeight", { configurable: true, value: scrollHeight });
    preview.scrollBy = vi.fn();
  }
  function wheel(init: WheelEventInit) {
    const e = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
    (document.querySelector(".grsmd-gap-insert") as Element).dispatchEvent(e);
    return e;
  }

  it("(a) should scroll the preview by a turn in pixels, take the browser's default and hide the line", () => {
    t = setup([[20, 60], [80, 120]]);
    scrollable(t.preview);
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    const e = wheel({ deltaY: 120 });
    expect(e.defaultPrevented).toBe(true);
    expect(t.preview.scrollBy).toHaveBeenCalledWith({ left: 0, top: 120 });
    expect(t.gaps.shownGap()).toBeNull();
    expect((document.querySelector(".grsmd-gap-insert") as HTMLElement).hidden).toBe(true);
  });

  it("(b) should turn lines and pages into pixels and turn a vertical turn sideways with Shift", () => {
    t = setup([[20, 60], [80, 120]]);
    scrollable(t.preview);
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    wheel({ deltaY: 3, deltaMode: WheelEvent.DOM_DELTA_LINE });
    expect(t.preview.scrollBy).toHaveBeenLastCalledWith({ left: 0, top: 120 });
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    wheel({ deltaY: -1, deltaMode: WheelEvent.DOM_DELTA_PAGE });
    expect(t.preview.scrollBy).toHaveBeenLastCalledWith({ left: 0, top: -400 });
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    wheel({ deltaY: 50, shiftKey: true });
    expect(t.preview.scrollBy).toHaveBeenLastCalledWith({ left: 50, top: 0 });
  });

  it("(c) should leave Ctrl+wheel to the browser (as over the preview) and hide the line", () => {
    t = setup([[20, 60], [80, 120]]);
    scrollable(t.preview);
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    const e = wheel({ deltaY: -100, ctrlKey: true });
    expect(e.defaultPrevented).toBe(false);
    expect(t.preview.scrollBy).not.toHaveBeenCalled();
    expect(t.gaps.shownGap()).toBeNull();
  });

  it("(d) should leave the turn to the browser when the document scrolls (touch layout: the preview does not scroll itself)", () => {
    t = setup([[20, 60], [80, 120]]);
    scrollable(t.preview, { overflow: "visible" });
    t.gaps.show(t.gaps.gapAt(100, 70) as GapShown);
    const e = wheel({ deltaY: 120 });
    expect(e.defaultPrevented).toBe(false);
    expect(t.preview.scrollBy).not.toHaveBeenCalled();
    expect(t.gaps.shownGap()).toBeNull();
  });
});

describe("AT-RNG-39 no gap while blocks are selected (INV-74 (2))", () => {
  it("should give null from gapAt while host.isSuppressed() is true, and the gap again after", () => {
    t = setup([[20, 60], [80, 120]]);
    let selected = true;
    t.host.isSuppressed = () => selected;
    expect(t.gaps.gapAt(100, 70)).toBeNull();
    selected = false;
    expect(ids(t.gaps.gapAt(100, 70))).toEqual([1, 2]);
  });
});

import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import type { ReadingPlace } from "../js/classes/ScrollMemento.ts";

/** Summary: The type shall hold what ScrollMemento reads of a block, for a fake element of the container. */
type FakeBox = {
  children: FakeBox[];
  classList: { contains: (c: string) => boolean };
  getClientRects: () => object[];
  getBoundingClientRect: () => { top: number; bottom: number };
  isConnected?: boolean;
  position?: string;
};
type BlockSpec = { h: number; none?: boolean; cls?: string[] };
type EdgedPlace = ReadingPlace & { edge: string };

// Why: jsdom has no layout, so the container and the element tops are fakes.
function stubMatchMedia(coarse: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("coarse") ? coarse : false }));
}

function fakeElement(getTop: () => number) {
  return { getBoundingClientRect: () => ({ top: getTop() }), getClientRects: () => [{}] };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ScrollMemento anchors (INV-46)", () => {
  it("AT-SM-01 should return the element's top in the viewport from captureAnchor and change nothing", () => {
    stubMatchMedia(false);
    const container = { scrollTop: 100 };
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const el = fakeElement(() => 300 - container.scrollTop);
    expect(memento.captureAnchor(el as unknown as Element)).toEqual({ offsetTop: 200 });
    expect(container.scrollTop).toBe(100);
  });

  it("AT-SM-02 should put the element back (+-1 px) with restoreAnchor after the content above grows by 120 px", () => {
    stubMatchMedia(false);
    const container = { scrollTop: 100 };
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    let base = 300;
    const el = fakeElement(() => base - container.scrollTop);
    const anchor = memento.captureAnchor(el as unknown as Element) as { offsetTop: number };
    base += 120;
    memento.restoreAnchor(anchor, el as unknown as Element | Range);
    expect(container.scrollTop).toBe(220);
    expect(Math.abs(el.getBoundingClientRect().top - anchor.offsetTop)).toBeLessThanOrEqual(1);
  });

  it("AT-SM-03 should not change the scroll position with no element or no anchor", () => {
    stubMatchMedia(false);
    const container = { scrollTop: 50 };
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    memento.restoreAnchor({ offsetTop: 10 }, null);
    memento.restoreAnchor(null, fakeElement(() => 0) as unknown as Element | Range);
    expect(container.scrollTop).toBe(50);
    expect(memento.captureAnchor(null)).toBe(null);
  });

  it("AT-SM-04 should scroll the document (window.scrollTo) on touch devices", () => {
    stubMatchMedia(true);
    vi.stubGlobal("scrollY", 400);
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    const memento = new ScrollMemento({ scrollTop: 0 } as unknown as HTMLElement);
    let top = 250;
    const el = fakeElement(() => top);
    const anchor = memento.captureAnchor(el as unknown as Element);
    top = 330;
    memento.restoreAnchor(anchor, el as unknown as Element | Range);
    expect(scrollTo).toHaveBeenCalledWith(0, 480);
  });

  it("AT-SM-05 should return the scroll position from save() and set it with restore(), as before", () => {
    stubMatchMedia(false);
    const container = { scrollTop: 77 };
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    expect(memento.readScrollTop()).toBe(77);
    memento.restore(12);
    expect(container.scrollTop).toBe(12);
  });
});

describe("ScrollMemento reading anchor (5.1, PRT-X08)", () => {
  const NO_BOX = { top: 0, bottom: 0 };

  // Why: The fakes are not elements, so their position is a field (static unless set).
  beforeEach(() => {
    vi.stubGlobal("getComputedStyle", (el: { position?: string }) => ({ position: el.position ?? "static" }));
  });

  function fakeBox(shown: () => boolean, top: () => number, height: number, classes: string[] = [], children: FakeBox[] = []): FakeBox {
    return {
      children,
      classList: { contains: (c: string) => classes.includes(c) },
      getClientRects: () => (shown() ? [{}] : []),
      getBoundingClientRect: () => (shown() ? { top: top(), bottom: top() + height } : NO_BOX),
    };
  }

  /**
   * Summary: The function shall return a container whose children are laid out from specs: {h} is shown with height h, {h, none: true} has no box (display: none), {h, cls} carries classes.
   * Why: grow(i) moves child i down (what appeared above it), inner(i) moves its content down inside it (a table block's strip), and with touch the document scrolls (window.scrollY) and the container's top is 50 - scrollY.
   */
  function scrolled(specs: BlockSpec[], scrollTop: number, grow: (i: number) => number = () => 0, inner: (i: number) => number = () => 0, touch = false) {
    stubMatchMedia(touch);
    const container = { scrollTop, getBoundingClientRect: () => ({ top: touch ? 50 - window.scrollY : 50 }), children: [] as FakeBox[] };
    const scrolledBy = () => (touch ? window.scrollY : container.scrollTop);
    let y = 0;
    specs.forEach((spec, i) => {
      const at = y;
      const shown = () => !spec.none;
      const blockTop = () => 50 + at + grow(i) - scrolledBy();
      const content = fakeBox(shown, () => blockTop() + 5 + inner(i), Math.max(0, spec.h - 5));
      container.children.push(fakeBox(shown, blockTop, spec.h, spec.cls ?? [], [content]));
      if (!spec.none) y += spec.h;
    });
    return container;
  }

  /**
   * Summary: The function shall return the place by looking at every child in turn.
   * Why: Halving must find the same place.
   */
  function linearPlace(container: Pick<FakeBox, "children"> & { getBoundingClientRect: () => { top: number } }): FakeBox | null {
    const top = container.getBoundingClientRect().top;
    const places = container.children.filter((c) => c.getClientRects().length > 0 && !c.classList.contains("md-block-hidden") && !c.classList.contains("md-block-empty"));
    if (places.length === 0) return null;
    return places.find((c) => c.getBoundingClientRect().bottom > top) ?? places[places.length - 1];
  }

  it("AT-SM-06 should find the first block that reaches below the top of what is shown, and anchor its content", () => {
    const container = scrolled([{ h: 100 }, { h: 100 }, { h: 100 }, { h: 100 }], 250);
    const saved = new ScrollMemento(container as unknown as HTMLElement).captureReadingAnchor() as ReadingPlace;
    expect(saved.element).toBe(container.children[2].children[0]);
    expect(saved.anchor).toEqual({ offsetTop: 50 + 200 - 250 + 5 });
  });

  it("AT-SM-07 should put it back with restoreReadingAnchor after 20 px appeared above each of the blocks before it", () => {
    let grown = false;
    const container = scrolled([{ h: 100 }, { h: 100 }, { h: 100 }, { h: 100 }], 250, (i) => (grown ? 20 * (i + 1) : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const saved = memento.captureReadingAnchor() as ReadingPlace;
    grown = true;
    (saved.element as unknown as FakeBox).isConnected = true;
    memento.restoreReadingAnchor(saved);
    expect(saved.element.getBoundingClientRect().top).toBe(saved.anchor.offsetTop);
  });

  it("AT-SM-08 should do nothing with no children or no anchor", () => {
    stubMatchMedia(false);
    const container = { scrollTop: 30, getBoundingClientRect: () => ({ top: 0 }), children: [] };
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    expect(memento.captureReadingAnchor()).toBeNull();
    memento.restoreReadingAnchor(null);
    expect(container.scrollTop).toBe(30);
  });

  it("AT-SM-09 should pass over children without a box (hidden blocks while browsing) and find the same place as looking at every child", () => {
    // Why: The review's document holds a block and then a comment without a box, 60 times, and runs of them.
    const patterns = [
      Array.from({ length: 120 }, (_, i) => (i % 2 === 1 ? { h: 30, none: true } : { h: 80 })),
      Array.from({ length: 50 }, (_, i) => (i % 7 < 4 ? { h: 30, none: true } : { h: 60 })),
      [{ h: 10, none: true }, { h: 10, none: true }, { h: 100 }, { h: 10, none: true }],
    ];
    for (const specs of patterns) {
      const total = specs.filter((s) => !s.none).reduce((sum, s) => sum + s.h, 0);
      for (let scrollTop = 0; scrollTop <= total; scrollTop += 17) {
        const container = scrolled(specs, scrollTop);
        const saved = new ScrollMemento(container as unknown as HTMLElement).captureReadingAnchor() as ReadingPlace;
        expect(saved.element).toBe((linearPlace(container) as FakeBox).children[0]);
      }
    }
  });

  it("AT-SM-10 should not take as the place a band or the empty block that edit mode alone shows, though it has a box", () => {
    const specs = [{ h: 100 }, { h: 20, cls: ["md-block", "md-block-hidden"] }, { h: 30, cls: ["md-block", "md-block-empty"] }, { h: 100 }];
    const container = scrolled(specs, 110);
    const saved = new ScrollMemento(container as unknown as HTMLElement).captureReadingAnchor() as ReadingPlace;
    expect(saved.element).toBe(container.children[3].children[0]);
  });

  it("AT-SM-11 should take as the place a long block whose middle is at the top, anchored by its content above the top", () => {
    const container = scrolled([{ h: 100 }, { h: 5000 }, { h: 100 }], 2600);
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const saved = memento.captureReadingAnchor() as ReadingPlace;
    expect(saved.element).toBe(container.children[1].children[0]);
    expect(saved.anchor.offsetTop).toBe(50 + 100 - 2600 + 5);
  });

  it("AT-SM-12 should pass over a block of height 0 at the top, and not anchor on a first child without a box", () => {
    const container = scrolled([{ h: 100 }, { h: 0 }, { h: 100 }], 100);
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    expect((memento.captureReadingAnchor() as ReadingPlace).element).toBe(container.children[2].children[0]);
    // Why: A table tab has no box while browsing, so the next child is the anchor.
    const block = container.children[2];
    const hiddenFirst = fakeBox(() => false, () => 0, 0);
    const shownNext = block.children[0];
    block.children = [hiddenFirst, shownNext];
    expect((memento.captureReadingAnchor() as ReadingPlace).element).toBe(shownNext);
  });

  it("AT-SM-13 should give the last place when everything shown is above the top, and null when nothing is shown", () => {
    const container = scrolled([{ h: 100 }, { h: 100 }, { h: 10, none: true }], 500);
    expect((new ScrollMemento(container as unknown as HTMLElement).captureReadingAnchor() as ReadingPlace).element).toBe(container.children[1].children[0]);
    const empty = scrolled([{ h: 10, none: true }, { h: 20, cls: ["md-block-empty"] }], 0);
    expect(new ScrollMemento(empty as unknown as HTMLElement).captureReadingAnchor()).toBeNull();
  });

  it("AT-SM-14 should not change the scroll position when the anchor is no longer shown after the change", () => {
    let shown = true;
    const container = scrolled([{ h: 100 }, { h: 100 }], 120);
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const saved = memento.captureReadingAnchor() as ReadingPlace;
    (saved.element as unknown as FakeBox).isConnected = true;
    (saved.element as unknown as FakeBox).getClientRects = () => (shown ? [{}] : []);
    shown = false;
    memento.restoreReadingAnchor(saved);
    expect(container.scrollTop).toBe(120);
  });

  it("AT-SM-15 should take the bottom of the sticky top bar as the top of what is shown when the document scrolls (touch)", () => {
    const bar = document.createElement("div");
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 60 }) as DOMRect;
    document.body.appendChild(bar);
    try {
      window.scrollY = 120;
      let grown = false;
      const scrollTo = vi.fn((_x, y) => {
        window.scrollY = y;
      });
      vi.stubGlobal("scrollTo", scrollTo);
      // Why: The blocks stand at 50..150, 150..250 and 250..350 minus 120, so the second ends at 130, below the bar's 60.
      const container = scrolled([{ h: 100 }, { h: 100 }, { h: 100 }], 0, (i) => (grown ? 20 * i : 0), () => 0, true);
      const memento = new ScrollMemento(container as unknown as HTMLElement, bar);
      const saved = memento.captureReadingAnchor() as ReadingPlace;
      expect(saved.element).toBe(container.children[1].children[0]);
      grown = true;
      (saved.element as unknown as FakeBox).isConnected = true;
      memento.restoreReadingAnchor(saved);
      expect(scrollTo).toHaveBeenCalledWith(0, 140);
      expect(saved.element.getBoundingClientRect().top).toBe(saved.anchor.offsetTop);
    } finally {
      bar.remove();
      window.scrollY = 0;
    }
  });

  it("AT-SM-16 should use the block with its number for an anchor that is gone (no longer in the document) (INV-78), and not change the scroll position with another number of blocks", () => {
    let grown = false;
    const container = scrolled([{ h: 100 }, { h: 100 }], 120, () => (grown ? 30 : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const saved = memento.captureReadingAnchor() as ReadingPlace;
    (saved.element as unknown as FakeBox).isConnected = false;
    grown = true;
    const [other] = container.children.splice(1, 1);
    memento.restoreReadingAnchor(saved);
    expect(container.scrollTop).toBe(120);
    container.children.push(other);
    memento.restoreReadingAnchor(saved);
    expect(container.scrollTop).toBe(150);
  });

  it("AT-SM-17 should put back the content when it moves inside its block (the 20 px strip above a table)", () => {
    let strip = false;
    const container = scrolled([{ h: 100 }, { h: 100 }, { h: 100 }], 150, () => 0, (i) => (strip && i === 1 ? 20 : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const saved = memento.captureReadingAnchor() as ReadingPlace;
    expect(saved.element).toBe(container.children[1].children[0]);
    strip = true;
    (saved.element as unknown as FakeBox).isConnected = true;
    memento.restoreReadingAnchor(saved);
    expect(container.scrollTop).toBe(170);
  });

  it("AT-SM-18 should read each child at most about twice over a long run of children without a box", () => {
    const count = 30000;
    for (const specs of [
      Array.from({ length: count }, (_, i) => (i === count - 1 ? { h: 50 } : { h: 10, none: true })),
      Array.from({ length: count }, (_, i) => (i === 0 || i === count - 1 ? { h: 50 } : { h: 10, none: true })),
    ]) {
      const container = scrolled(specs, 30);
      const spy = vi.spyOn(ScrollMemento, "_canBePlace");
      const saved = new ScrollMemento(container as unknown as HTMLElement).captureReadingAnchor() as ReadingPlace;
      expect(saved.element).toBe((linearPlace(container) as FakeBox).children[0]);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(2 * count + 64);
      spy.mockRestore();
    }
  });

  it("AT-SM-19 should give in capturePlaceAt the place reaching below a given top, and in movedBy how far it has moved", () => {
    let grown = false;
    const container = scrolled([{ h: 100 }, { h: 20, none: true }, { h: 100 }, { h: 100 }], 0, (i) => (grown && i >= 2 ? 22 : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    // Why: The top of the third block is 50 + 100 = 150.
    const place = memento.capturePlaceAt(150) as EdgedPlace;
    expect(place.element).toBe(container.children[2]);
    (place.element as unknown as FakeBox).isConnected = true;
    expect(memento.movedBy(place)).toBe(0);
    grown = true;
    expect(memento.movedBy(place)).toBe(22);
    expect(memento.movedBy(null)).toBe(0);
  });

  it("AT-SM-20 should follow the bottom of the place before for a top in a gap above a place (a band only edit mode shows)", () => {
    let gone = false;
    const specs = [{ h: 100 }, { h: 22, cls: ["md-block-hidden"] }, { h: 100 }];
    // Why: When the band (child 1) goes away, the block after it moves up by 22.
    const container = scrolled(specs, 0, (i) => (gone && i === 2 ? -22 : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const place = memento.capturePlaceAt(50 + 100 + 5) as EdgedPlace;
    expect(place.element).toBe(container.children[0]);
    expect(place.edge).toBe("bottom");
    expect(place.anchor.offsetTop).toBe(50 + 100);
    (place.element as unknown as FakeBox).isConnected = true;
    gone = true;
    expect(memento.movedBy(place)).toBe(0);
  });

  it("AT-SM-21 should follow the shown child that a top inside a place falls in (the table under its strip), or the place at its own top", () => {
    let strip = true;
    const container = scrolled([{ h: 100 }, { h: 120 }, { h: 100 }], 0, () => 0, (i) => (strip && i === 1 ? 20 : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const block = container.children[1];
    // Why: The block's own top (50 + 100) is above its content, so the block itself is followed.
    const own = memento.capturePlaceAt(150) as EdgedPlace;
    expect(own.element).toBe(block);
    // Why: This top is inside the table (below the strip), so the content is followed.
    const inside = memento.capturePlaceAt(200) as EdgedPlace;
    expect(inside.element).toBe(block.children[0]);
    (inside.element as unknown as FakeBox).isConnected = true;
    (own.element as unknown as FakeBox).isConnected = true;
    strip = false;
    expect(memento.movedBy(inside)).toBe(-20);
    expect(memento.movedBy(own)).toBe(0);
  });

  it("AT-SM-22 should change nothing in restoreAnchor on an element without a box (a hidden block outside edit mode)", () => {
    stubMatchMedia(false);
    const container = { scrollTop: 300 };
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const hidden = { getBoundingClientRect: () => ({ top: 0 }), getClientRects: () => [] };
    memento.restoreAnchor({ offsetTop: 400 }, hidden as unknown as Element | Range);
    expect(container.scrollTop).toBe(300);
  });

  it("AT-SM-23 should take 0 as the top of what is shown on touch without a top bar, or with one scrolled away", () => {
    window.scrollY = 120;
    try {
      const container = scrolled([{ h: 100 }, { h: 100 }, { h: 100 }], 0, () => 0, () => 0, true);
      const memento = new ScrollMemento(container as unknown as HTMLElement);
      // Why: The blocks stand at -70..30 and 30..130, so the first reaches below 0.
      expect((memento.captureReadingAnchor() as ReadingPlace).element).toBe(container.children[0].children[0]);
      const bar = document.createElement("div");
      bar.getBoundingClientRect = () => ({ top: -80, bottom: -20 }) as DOMRect;
      document.body.appendChild(bar);
      try {
        const withBar = new ScrollMemento(container as unknown as HTMLElement, bar);
        expect((withBar.captureReadingAnchor() as ReadingPlace).element).toBe(container.children[0].children[0]);
      } finally {
        bar.remove();
      }
    } finally {
      window.scrollY = 0;
    }
  });

  it("AT-SM-24 should follow the table for a top inside a table block below its strip, not the tab placed out of the flow at the block's top", () => {
    let strip = true;
    const container = scrolled([{ h: 100 }, { h: 120 }, { h: 100 }], 0, () => 0, (i) => (strip && i === 1 ? 20 : 0));
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const block = container.children[1];
    const table = block.children[0];
    // Why: The tab is the last child, absolutely placed at the block's top and shown in edit mode only.
    const tab = fakeBox(() => strip, () => block.getBoundingClientRect().top, 18);
    tab.position = "absolute";
    block.children = [table, tab];
    const inside = memento.capturePlaceAt(200) as EdgedPlace;
    expect(inside.element).toBe(table);
    // Why: The table block is the reading place, with the shown tab first, so the content is the table.
    container.scrollTop = 120;
    block.children = [tab, table];
    expect((memento.captureReadingAnchor() as ReadingPlace).element).toBe(table);
    // Why: While browsing the tab has no box (top 0) and is not followed either.
    container.scrollTop = 0;
    strip = false;
    expect((memento.capturePlaceAt(200) as EdgedPlace).element).toBe(table);
  });

  it("AT-SM-25 should follow the child whose top is exactly the given top", () => {
    const container = scrolled([{ h: 100 }, { h: 100 }], 0);
    const block = container.children[1];
    const content = block.children[0];
    // Why: The first child starts at the block's top, as a wrapper's first child does.
    const first = fakeBox(() => true, () => block.getBoundingClientRect().top, 5);
    block.children = [first, content];
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    expect((memento.capturePlaceAt(150) as EdgedPlace).element).toBe(first);
    expect((memento.capturePlaceAt(155) as EdgedPlace).element).toBe(content);
  });

  it("AT-SM-26 should follow the top of the first place for a gap above it, with no place before it", () => {
    const container = scrolled([{ h: 30, cls: ["md-block-hidden"] }, { h: 100 }], 0);
    const memento = new ScrollMemento(container as unknown as HTMLElement);
    const place = memento.capturePlaceAt(60) as EdgedPlace;
    expect(place.element).toBe(container.children[1]);
    expect(place.edge).toBe("top");
    expect(place.anchor.offsetTop).toBe(80);
  });

  it("AT-SM-27 should find a top inside a whole-document block of 30,000 elements by halving", () => {
    const tops = Array.from({ length: 30000 }, (_, i) => 50 + 20 * i);
    const block = fakeBox(() => true, () => 50, 20 * 30000);
    let reads = 0;
    block.children = tops.map((t) => {
      const child = fakeBox(() => true, () => t, 20);
      const rect = child.getBoundingClientRect;
      child.getBoundingClientRect = () => {
        reads++;
        return rect();
      };
      return child;
    });
    stubMatchMedia(false);
    const container = { scrollTop: 0, getBoundingClientRect: () => ({ top: 50 }), children: [block] };
    const found = new ScrollMemento(container as unknown as HTMLElement).capturePlaceAt(50 + 20 * 12345 + 7) as EdgedPlace;
    expect(found.element).toBe(block.children[12345]);
    expect(reads).toBeLessThan(64);
  });

  const STEP = 2.5;
  /** Why: For the emulation's step of 2.513 px, starting positions on steps 100 to 139 spread the part after the point from 0 to 1 (scrollY reads the whole number: the "one more" of the search span); steps of 2.5 and 6 px give only .3 / .8 and .3. */
  function startsOn(step: number) {
    const starts = [];
    for (let n = 100; n < 140; n++) starts.push(0.3 + step * n);
    return starts;
  }
  /**
   * Summary: The function shall return the document scroll of WebKit on a zoomed-out page: positions on steps of step px from 0.3, a request rounded down to a step at or below its whole number, at most max, and scrollY read as a whole number.
   * Why: A step is one screen pixel (the zoom is 1 / step) and devicePixels device pixels; WebKit's devicePixelRatio holds the zoom (measured in the e2e emulation: zoom 0.398, a step of 2.513 px, devicePixelRatio 0.796 with two device pixels and 1.194 with three).
   */
  function steppedDocument(start: number, step = STEP, max = Infinity, devicePixels = 1) {
    // Why: A scroll position is on a step, so the step nearest start is taken.
    let pos = 0.3 + step * Math.round((start - 0.3) / step);
    window.scrollY = Math.floor(pos);
    window.devicePixelRatio = devicePixels / step;
    vi.stubGlobal("visualViewport", { scale: 1 / step });
    const scrollTo = vi.fn((_x, y) => {
      pos = Math.min(max, 0.3 + step * Math.floor((Math.floor(y) - 0.3) / step));
      window.scrollY = Math.floor(pos);
    });
    vi.stubGlobal("scrollTo", scrollTo);
    return { scrollTo, pos: () => pos };
  }

  function touch(run: () => void) {
    stubMatchMedia(true);
    try {
      run();
    } finally {
      window.scrollY = 0;
      window.devicePixelRatio = 1;
    }
  }

  function readingPlace(doc: { pos: () => number }, at: number, shift: () => number) {
    const top = () => at - doc.pos() + shift();
    const content = { getBoundingClientRect: () => ({ top: top(), bottom: top() + 80 }), getClientRects: () => [{}], isConnected: true };
    const block = { children: [content], classList: { contains: () => false }, getClientRects: () => [{}], getBoundingClientRect: () => ({ top: top(), bottom: top() + 80 }) };
    return { top, memento: new ScrollMemento({ getBoundingClientRect: () => ({ top: 0 }), children: [block] } as unknown as HTMLElement) };
  }

  it("AT-SM-28 should put the element as near its aim as a step allows, either way, on touch for a scroll that lands on steps", () => {
    touch(() => {
      // Why: The aims stand on both sides and at every fraction of a step, for steps of 2.5 and 6 px of one device pixel and of 2.513 px of two and three (the emulation); the worst miss per step is checked once, because an expect per try made the test slow enough to time out on a loaded machine.
      for (const [step, devicePixels] of [[STEP, 1], [6, 1], [2.513, 2], [2.513, 3]]) {
        let worst = 0;
        for (const start of startsOn(step)) {
          for (let aim = 60; aim <= 140; aim += 0.37) {
            const doc = steppedDocument(start, step, Infinity, devicePixels);
            const el = { getBoundingClientRect: () => ({ top: start + 125 - doc.pos() }), getClientRects: () => [{}] };
            new ScrollMemento({} as unknown as HTMLElement).restoreAnchor({ offsetTop: aim }, el as unknown as Element | Range);
            worst = Math.max(worst, Math.abs(el.getBoundingClientRect().top - aim));
          }
        }
        expect(worst, `step ${step}`).toBeLessThanOrEqual(step / 2);
      }
    });
  }, 30000);

  it("AT-SM-29 should keep the place within half a step of where it was on touch after going in and out of edit mode again and again", () => {
    touch(() => {
      // Why: The strips have every height from 1 to 40 px, for the same steps, with the place at different fractions of a pixel (the device pixel ratio does not change the search: AT-SM-33); the worst drift per step is checked once, as in AT-SM-28.
      for (const [step, devicePixels] of [[STEP, 1], [6, 1], [2.513, 2]]) {
        let worst = 0;
        for (const at of startsOn(step)) {
          for (let shift = 1; shift <= 40; shift += 0.9) {
            const doc = steppedDocument(at, step, Infinity, devicePixels);
            let edit = false;
            const { top, memento } = readingPlace(doc, at + 37.4 + (shift % 1), () => (edit ? shift : 0));
            const start = top();
            for (let i = 0; i < 10; i++) {
              const saved = memento.captureReadingAnchor();
              edit = !edit;
              memento.restoreReadingAnchor(saved);
              worst = Math.max(worst, Math.abs(top() - start));
            }
          }
        }
        expect(worst, `step ${step}`).toBeLessThanOrEqual(step / 2);
      }
    });
  }, 30000);

  it("AT-SM-30 should scroll once in a browser that lands where asked", () => {
    touch(() => {
      let pos = 300;
      const scrollTo = vi.fn((_x, y) => {
        pos = y;
        window.scrollY = y;
      });
      vi.stubGlobal("scrollTo", scrollTo);
      window.scrollY = pos;
      const el = { getBoundingClientRect: () => ({ top: 500 - pos }), getClientRects: () => [{}] };
      new ScrollMemento({} as unknown as HTMLElement).restoreAnchor({ offsetTop: 100 }, el as unknown as Element | Range);
      expect(scrollTo).toHaveBeenCalledTimes(1);
      expect(el.getBoundingClientRect().top).toBe(100);
    });
  });

  it("AT-SM-31 should make the try and one a span further at the end of the document (it cannot scroll that way), and move nothing", () => {
    touch(() => {
      const doc = steppedDocument(375.3, STEP, 375.3);
      const el = { getBoundingClientRect: () => ({ top: 500 - doc.pos() }), getClientRects: () => [{}] };
      new ScrollMemento({} as unknown as HTMLElement).restoreAnchor({ offsetTop: 100 }, el as unknown as Element | Range);
      expect(doc.scrollTo).toHaveBeenCalledTimes(2);
      expect(doc.pos()).toBe(375.3);
    });
  });

  it("AT-SM-32 should go back with restore() to where save() read on touch, though a request lands a step below it", () => {
    touch(() => {
      const doc = steppedDocument(375.3);
      const memento = new ScrollMemento({} as unknown as HTMLElement);
      const saved = memento.readScrollTop();
      window.scrollTo(0, 900);
      memento.restore(saved);
      expect(window.scrollY).toBe(saved);
      expect(doc.pos()).toBe(375.3);
    });
  });

  it("AT-SM-33 should take one screen pixel and one more as the search span, within its bounds, whatever the device pixel ratio", () => {
    const span = () => ScrollMemento._scrollSearchSpanPx();
    try {
      // Why: The e2e emulation has zoom 0.398 (a step of 2.513 px) and devicePixelRatio 0.796 or 1.194 (two or three device pixels, the zoom held).
      for (const ratio of [0.796, 1.194, 3]) {
        window.devicePixelRatio = ratio;
        vi.stubGlobal("visualViewport", { scale: 0.398 });
        expect(span()).toBe(4);
      }
      // Why: A desktop browser is not zoomed and here has no visualViewport.
      window.devicePixelRatio = 2;
      vi.stubGlobal("visualViewport", { scale: 1 });
      expect(span()).toBe(2);
      vi.stubGlobal("visualViewport", undefined);
      expect(span()).toBe(2);
      window.devicePixelRatio = 1;
      vi.stubGlobal("visualViewport", { scale: 0.01 });
      expect(span()).toBe(32);
      vi.stubGlobal("visualViewport", { scale: 4 });
      expect(span()).toBe(2);
    } finally {
      window.devicePixelRatio = 1;
    }
  });

  it("AT-SM-34 should leave a correction under half a pixel where it is in a browser that rounds to the nearest pixel", () => {
    touch(() => {
      let pos = 300;
      window.scrollY = pos;
      const scrollTo = vi.fn((_x, y) => {
        pos = Math.round(y);
        window.scrollY = pos;
      });
      vi.stubGlobal("scrollTo", scrollTo);
      const el = { getBoundingClientRect: () => ({ top: 500 - pos }), getClientRects: () => [{}] };
      new ScrollMemento({} as unknown as HTMLElement).restoreAnchor({ offsetTop: 199.7 }, el as unknown as Element | Range);
      expect(pos).toBe(300);
      expect(scrollTo).toHaveBeenCalledTimes(1);
    });
  });

  it("AT-SM-35 should end the search on the nearest landing when nothing moves at first but the far try does", () => {
    touch(() => {
      // Why: With steps of 6 px and a request landing on the step nearest it (by the request alone, as scrollTo does), a request within 3 px of where it is stays.
      window.devicePixelRatio = 1 / 6;
      vi.stubGlobal("visualViewport", { scale: 1 / 6 });
      for (let aim = 190; aim <= 210; aim += 0.3) {
        let pos = 300;
        window.scrollY = pos;
        vi.stubGlobal("scrollTo", (_x: number, y: number) => {
          pos = 6 * Math.round(y / 6);
          window.scrollY = pos;
        });
        const el = { getBoundingClientRect: () => ({ top: 500 - pos }), getClientRects: () => [{}] };
        const before = Math.abs(200 - aim);
        new ScrollMemento({} as unknown as HTMLElement).restoreAnchor({ offsetTop: aim }, el as unknown as Element | Range);
        const after = Math.abs(el.getBoundingClientRect().top - aim);
        expect(after).toBeLessThanOrEqual(3);
        expect(after).toBeLessThanOrEqual(before);
      }
    });
  });
});

describe("ScrollMemento.reveal (INV-52: the least scroll to an opened cell or editor)", () => {
  function fakeBox(getTop: () => number, height: number) {
    return {
      getBoundingClientRect: () => ({ top: getTop(), bottom: getTop() + height }),
      getClientRects: () => [{}],
    };
  }
  function container(scrollTop = 1000) {
    return { scrollTop, clientHeight: 500, getBoundingClientRect: () => ({ top: 0 }) };
  }

  it.each([
    ["in view: no scroll", 100, 30, 1000],
    ["below the bottom: its bottom comes to the bottom edge", 600, 30, 1130],
    ["above the top: its top comes to the top edge", -80, 30, 920],
    ["taller than the view and below: its top comes to the top edge", 300, 900, 1300],
  ])("AT-SM-36 should scroll the preview the least (%s)", (_n, top, height, expected) => {
    stubMatchMedia(false);
    const c = container();
    const memento = new ScrollMemento(c as unknown as HTMLElement);
    const base = top + c.scrollTop;
    memento.reveal(fakeBox(() => base - c.scrollTop, height) as unknown as Element);
    expect(c.scrollTop).toBe(expected);
  });

  it("AT-SM-37 should scroll the document at once on touch devices (scrollTo, not smooth), below the top bar", () => {
    stubMatchMedia(true);
    vi.stubGlobal("scrollY", 400);
    vi.stubGlobal("innerHeight", 800);
    const scrollTo = vi.fn();
    vi.stubGlobal("scrollTo", scrollTo);
    const memento = new ScrollMemento(container() as unknown as HTMLElement);
    memento.reveal(fakeBox(() => 900, 40) as unknown as Element);
    expect(scrollTo).toHaveBeenCalledWith(0, 540);
    scrollTo.mockClear();
    memento.reveal(fakeBox(() => 10, 40) as unknown as Element);
    expect(scrollTo).not.toHaveBeenCalled(); // Why: With no top bar here, 10 is in view.
    const bar = document.createElement("div");
    bar.getBoundingClientRect = () => ({ top: 0, bottom: 50 }) as DOMRect;
    document.body.appendChild(bar);
    try {
      new ScrollMemento(container() as unknown as HTMLElement, bar).reveal(fakeBox(() => 10, 40) as unknown as Element); // Why: The box is under the bar, so its top goes to the bar's bottom.
      expect(scrollTo).toHaveBeenCalledWith(0, 360);
    } finally {
      bar.remove();
    }
  });

  it("AT-SM-38 should do nothing with no element or one without a box", () => {
    stubMatchMedia(false);
    const c = container(50);
    const memento = new ScrollMemento(c as unknown as HTMLElement);
    memento.reveal(null);
    memento.reveal({ getClientRects: () => [], getBoundingClientRect: () => ({ top: 9999, bottom: 10000 }) } as unknown as Element);
    expect(c.scrollTop).toBe(50);
  });
});

describe("ScrollMemento user moves (INV-78)", () => {
  let c: HTMLDivElement;
  let memento: ScrollMemento;
  let field: HTMLInputElement;
  const PLACE = { element: {}, anchor: { offsetTop: 7 } };

  beforeEach(() => {
    stubMatchMedia(false);
    c = document.createElement("div");
    Object.defineProperty(c, "clientWidth", { configurable: true, value: 100 });
    Object.defineProperty(c, "clientHeight", { configurable: true, value: 100 });
    field = document.createElement("input");
    document.body.append(c, field);
    memento = new ScrollMemento(c);
    vi.spyOn(memento, "captureReadingAnchor").mockReturnValue(PLACE as unknown as ReadingPlace);
  });

  afterEach(() => {
    c.remove();
    field.remove();
  });

  const scroll = (target = c) => target.dispatchEvent(new Event("scroll"));
  const press = (target: HTMLElement, offsetX: number) => {
    const e = new Event("pointerdown", { bubbles: true });
    Object.defineProperty(e, "offsetX", { value: offsetX });
    Object.defineProperty(e, "offsetY", { value: 10 });
    target.dispatchEvent(e);
  };
  const keyDown = (key: string, target = document.body) => target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  const keyDownOn = (key: string, html: string) => {
    c.id = "preview"; // Why: Outside the preview every input counts as a text field.
    c.innerHTML = html;
    keyDown(key, c.firstElementChild as HTMLElement);
  };

  it.each([
    ["a wheel turn", () => c.dispatchEvent(new Event("wheel", { bubbles: true }))],
    ["a finger moving", () => document.body.dispatchEvent(new Event("touchmove", { bubbles: true }))],
    ["a scroll key", () => keyDown("PageDown")],
    ["Space", () => keyDown(" ")],
    ["PageDown on a radio button, which takes the arrow keys only", () => keyDownOn("PageDown", '<input type="radio">')],
    ["a press on the scroll bar", () => press(c, 105)],
  ])("AT-SM-39 should note the reader's place at a scroll of the view after %s, and keep the last one", (_n, act) => {
    const moves = memento.watchUserMoves();
    scroll(); // Why: The render's own scroll is no move yet.
    expect(moves.place()).toBeNull();
    act();
    expect(moves.place()).toBeNull(); // Why: A move is noted at the scroll it makes.
    scroll();
    expect(moves.place()).toBe(PLACE);
    const last = { element: {}, anchor: { offsetTop: 90 } } as unknown as ReadingPlace;
    vi.mocked(memento.captureReadingAnchor).mockReturnValue(last);
    act();
    scroll();
    expect(moves.place()).toBe(last);
    moves.stop();
  });

  it.each([
    ["Shift (the review's case)", () => keyDown("Shift")],
    ["a scroll key in a text field", () => keyDown("ArrowDown", field)],
    ...["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].flatMap((key) =>
      ['<input type="range">', "<select></select>"].map((html): [string, () => void] => [`${key} on ${html}, whose value it changes`, () => keyDownOn(key, html)]),
    ),
    ...["ArrowUp", "ArrowDown"].map((key): [string, () => void] => [`${key} on a radio button, which it moves on`, () => keyDownOn(key, '<input type="radio">')]),
    ["a press outside the text (a key hint)", () => press(document.body, 5)],
    ["a press in the text", () => press(c, 50)],
    ["a pointer move", () => document.body.dispatchEvent(new Event("pointermove", { bubbles: true }))],
  ])("AT-SM-40 should note nothing at the scrolls after %s, which does not move the view", (_n, act) => {
    const moves = memento.watchUserMoves();
    act();
    scroll();
    expect(moves.place()).toBeNull();
    moves.stop();
  });

  it("AT-SM-51 should note a move whose scroll event has not come yet when the place is asked for, and not a scroll before the move", () => {
    const moves = memento.watchUserMoves();
    c.scrollTop = 40;
    expect(moves.place()).toBeNull();
    c.dispatchEvent(new Event("wheel", { bubbles: true }));
    expect(moves.place()).toBeNull();
    c.scrollTop = 340;
    expect(moves.place()).toBe(PLACE);
    moves.stop();
  });

  it("AT-SM-41 should count only a scroll of the view (not of a panel), note the place at once on scrollTargetTo, and let go on stop()", () => {
    const panel = document.createElement("div");
    document.body.append(panel);
    const moves = memento.watchUserMoves();
    keyDown("ArrowDown");
    scroll(panel);
    expect(moves.place()).toBeNull();
    moves.stop();
    panel.remove();

    const jump = memento.watchUserMoves();
    vi.spyOn(memento, "restoreAnchor").mockImplementation(() => {});
    memento.scrollTargetTo({} as unknown as Element | Range, 8); // Why: An Index entry or a Search match jumps this way.
    expect(jump.place()).toBe(PLACE);
    jump.stop();

    const after = memento.watchUserMoves();
    after.stop();
    keyDown("ArrowDown");
    scroll();
    expect(after.place()).toBeNull();
    vi.mocked(memento.captureReadingAnchor).mockClear();
    memento.scrollTargetTo({} as unknown as Element | Range, 8);
    expect(memento.captureReadingAnchor).not.toHaveBeenCalled();
  });

  it("AT-SM-50 should give the jump listener the target of each jump after the view moved (INV-46)", () => {
    const order: unknown[] = [];
    vi.spyOn(memento, "restoreAnchor").mockImplementation(() => void order.push("moved"));
    const target = document.createElement("p");
    memento.scrollTargetTo(target, 8);
    memento.setJumpListener((jumpedTo, blockTop) => order.push(jumpedTo, blockTop));
    memento.scrollTargetTo(target, 8);
    expect(order).toEqual(["moved", "moved", target, undefined]);
  });
});

describe("ScrollMemento: the last position seen, and a pull back to the end (INV-40)", () => {
  let c: HTMLDivElement;
  let memento: ScrollMemento;

  beforeEach(() => {
    stubMatchMedia(false);
    c = document.createElement("div");
    document.body.append(c);
    memento = new ScrollMemento(c);
  });

  afterEach(() => {
    c.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("AT-SM-42 should note in noteScrolls the position at the start and after each scroll of the view (not of a panel), and let go on stop()", () => {
    c.scrollTop = 40;
    const scrolls = memento.noteScrolls();
    expect(scrolls.last()).toBe(40);
    const read = vi.spyOn(memento, "readScrollTop");
    expect(scrolls.last()).toBe(40);
    expect(read).not.toHaveBeenCalled(); // Why: last() reads nothing.
    read.mockReturnValue(70);
    c.dispatchEvent(new Event("scroll"));
    expect(scrolls.last()).toBe(70);
    const panel = document.createElement("div");
    document.body.append(panel);
    read.mockReturnValue(90);
    panel.dispatchEvent(new Event("scroll"));
    expect(scrolls.last()).toBe(70);
    panel.remove();
    scrolls.stop();
    c.dispatchEvent(new Event("scroll"));
    expect(scrolls.last()).toBe(70);
  });

  it("AT-SM-43a should give true from isPulledBackFrom only when the view is above pos and at its end", () => {
    Object.defineProperty(c, "scrollHeight", { value: 600, configurable: true });
    Object.defineProperty(c, "clientHeight", { value: 100, configurable: true });
    const at = (pos: number) => vi.spyOn(memento, "readScrollTop").mockReturnValue(pos);
    at(500);
    expect(memento.isPulledBackFrom(520)).toBe(true); // Why: The view was pulled back to the end (500).
    at(499.5);
    expect(memento.isPulledBackFrom(520)).toBe(true); // Why: The view is within 1 px of it.
    at(450);
    expect(memento.isPulledBackFrom(520)).toBe(false); // Why: The view is above, but not at the end.
    at(530);
    expect(memento.isPulledBackFrom(520)).toBe(false); // Why: Below, the browser showed the caret.
    at(520);
    expect(memento.isPulledBackFrom(520)).toBe(false);
  });

  it("AT-SM-43b should take the document's end when the document scrolls (touch)", () => {
    stubMatchMedia(true);
    const touch = new ScrollMemento(c);
    Object.defineProperty(document.documentElement, "scrollHeight", { value: 2000, configurable: true });
    vi.spyOn(touch, "readScrollTop").mockReturnValue(2000 - window.innerHeight);
    expect(touch.isPulledBackFrom(2000)).toBe(true);
    delete (document.documentElement as { scrollHeight?: number }).scrollHeight;
  });

  it("AT-SM-44 should give in shownBottomEdge the container's client bottom, and when the document scrolls the visual viewport's bottom (the layout viewport's without one)", () => {
    c.getBoundingClientRect = () => ({ top: 40 }) as DOMRect;
    Object.defineProperty(c, "clientHeight", { value: 300, configurable: true });
    expect(memento.shownBottomEdge()).toBe(340);
    stubMatchMedia(true);
    const touch = new ScrollMemento(c);
    vi.stubGlobal("visualViewport", { offsetTop: 10, height: 400 });
    expect(touch.shownBottomEdge()).toBe(410); // Why: The bottom is above an on-screen keyboard.
    vi.stubGlobal("visualViewport", undefined);
    expect(touch.shownBottomEdge()).toBe(window.innerHeight);
  });
});

describe("ScrollMemento: the place held over a full render (INV-120)", () => {
  const VIEW = 400;
  let c: HTMLDivElement;
  let memento: ScrollMemento;
  let scrollTop: number;
  let heights: number[];
  let observers: { notify: () => void; targets: Element[]; on: boolean }[];

  /** Summary: The function shall return how far the content can scroll, with the room at the end of it. */
  const maxScroll = () => Math.max(0, heights.reduce((a, b) => a + b, 0) + (parseFloat(c.style.paddingBottom) || 0) - VIEW);
  const topOf = (i: number) => heights.slice(0, i).reduce((a, b) => a + b, 0) - c.scrollTop;

  /** Summary: The function shall put new blocks of these heights into the container, as a full render does. */
  function draw(newHeights: number[]) {
    heights = newHeights;
    const blocks = heights.map((_h, i) => {
      const block = document.createElement("div");
      block.getBoundingClientRect = () => ({ top: topOf(i), bottom: topOf(i) + heights[i] }) as DOMRect;
      block.getClientRects = () => [{}] as unknown as DOMRectList;
      return block;
    });
    c.replaceChildren(...blocks);
  }

  /** Summary: The function shall change a block's height and tell the observers, as a frame does after its layout. */
  function resize(i: number, h: number) {
    heights[i] = h;
    for (const o of observers) if (o.on) o.notify();
  }

  beforeEach(() => {
    stubMatchMedia(false);
    scrollTop = 0;
    heights = [];
    observers = [];
    c = document.createElement("div");
    Object.defineProperty(c, "clientHeight", { configurable: true, value: VIEW });
    // Why: A browser pulls the scroll position back when the content gets shorter, and refuses one past the end.
    Object.defineProperty(c, "scrollTop", {
      configurable: true,
      get: () => (scrollTop = Math.min(scrollTop, maxScroll())),
      set: (y: number) => (scrollTop = Math.max(0, Math.min(y, maxScroll()))),
    });
    c.getBoundingClientRect = () => ({ top: 0, left: 0 }) as DOMRect;
    document.body.append(c);
    memento = new ScrollMemento(c);
    vi.stubGlobal(
      "ResizeObserver",
      class {
        declare seat: { notify: () => void; targets: Element[]; on: boolean };
        constructor(cb: () => void) {
          this.seat = { notify: cb, targets: [], on: false };
          observers.push(this.seat);
        }
        observe(el: Element) {
          this.seat.targets.push(el);
          this.seat.on = true;
        }
        disconnect() {
          this.seat.targets = [];
          this.seat.on = false;
        }
      },
    );
  });

  afterEach(() => {
    c.remove();
  });

  it("AT-SM-45 should give from captureBlockPlace the first block that starts in view, else the block at the top, else null", () => {
    expect(memento.captureBlockPlace()).toBeNull();
    draw([300, 300, 300, 2000]);
    c.scrollTop = 300;
    expect(memento.captureBlockPlace()).toMatchObject({ index: 1, count: 4, offsetTop: 0 });
    c.scrollTop = 350;
    expect(memento.captureBlockPlace()).toMatchObject({ index: 2, offsetTop: 250 });
    c.scrollTop = 1500;
    expect(memento.captureBlockPlace()).toMatchObject({ index: 3, offsetTop: -600 });
  });

  it("AT-SM-46 should keep the top of the block read when the blocks are replaced by shorter ones, and at each height that changes, and let go on stop()", () => {
    draw([500, 500, 500, 500, 500]);
    c.scrollTop = 1400;
    const place = memento.captureBlockPlace();
    expect(place).toMatchObject({ index: 3, offsetTop: 100 });
    draw([200, 200, 500, 500, 500]);
    const hold = memento.holdPlace(place);
    expect(topOf(3)).toBe(100);
    expect(observers[0].targets).toEqual([...c.children]);
    resize(0, 500);
    expect(topOf(3)).toBe(100);
    resize(1, 700);
    expect(topOf(3)).toBe(100);
    hold.stop();
    resize(1, 500);
    expect(topOf(3)).toBe(-100);
  });

  it("AT-SM-47 should take the user's last move as the place from then on, and the view from the opening of an editor on (its own scroll stays)", () => {
    draw([500, 500, 500, 500, 500]);
    c.scrollTop = 1000;
    const place = memento.captureBlockPlace();
    const moves = memento.watchUserMoves();
    draw([200, 500, 500, 500, 500]);
    const hold = memento.holdPlace(place);
    expect(topOf(2)).toBe(0);
    c.dispatchEvent(new Event("wheel", { bubbles: true }));
    c.scrollTop += 100;
    c.dispatchEvent(new Event("scroll"));
    expect(topOf(2)).toBe(-100);
    resize(0, 500);
    expect(topOf(2)).toBe(-100);

    const field = document.createElement("textarea");
    c.children[2].append(field);
    field.dispatchEvent(new Event("focusin", { bubbles: true }));
    // Why: The editor follows its caret by itself, with no key or wheel that counts.
    c.scrollTop += 30;
    c.dispatchEvent(new Event("scroll"));
    resize(2, 540);
    expect(topOf(2)).toBe(-130);
    hold.stop();
    moves.stop();

    // Why: A field outside the view (the top box) has nothing to do with the place.
    const outside = document.createElement("textarea");
    document.body.append(outside);
    const watch = memento.watchUserMoves();
    outside.dispatchEvent(new Event("focusin", { bubbles: true }));
    expect(watch.place()).toBeNull();
    watch.stop();
    outside.remove();
  });

  it("AT-SM-53 should tell a listener the first block that starts in view at each move of the user, and count no editor that opens and no hold of a full render", () => {
    draw([500, 500, 500, 500, 500]);
    c.scrollTop = 1000;
    const full = memento.watchUserMoves();
    const told: [Element, number][] = [];
    const moves = memento.watchUserMoves((block: object, blockTop: number) => void told.push([block as Element, blockTop]));
    const field = document.createElement("textarea");
    c.children[2].append(field);
    // Why: The editor that opens has its own place, and follows its caret by itself.
    field.dispatchEvent(new Event("focusin", { bubbles: true }));
    c.scrollTop += 30;
    c.dispatchEvent(new Event("scroll"));
    expect(told).toEqual([]);
    c.dispatchEvent(new Event("wheel", { bubbles: true }));
    c.scrollTop += 100;
    c.dispatchEvent(new Event("scroll"));
    expect(told).toEqual([[c.children[3], 370]]);
    // Why: The scroll event comes a frame after the view moved.
    c.scrollTop += 20;
    moves.place();
    moves.place();
    expect(told.slice(1)).toEqual([[c.children[3], 350]]);
    // Why: The watch of the full render under way still hears of a jump.
    moves.stop();
    memento.scrollTargetTo(c.children[4], 0);
    expect(full.place()).toMatchObject({ element: c.children[4] });
    expect(told).toHaveLength(2);
    full.stop();
  });

  it("AT-SM-48 should give a document too short for the place room at its end until stop()", () => {
    draw([500, 500, 500]);
    c.scrollTop = 1000;
    const place = memento.captureBlockPlace();
    draw([500, 500, 100]);
    const hold = memento.holdPlace(place);
    expect(topOf(2)).toBe(0);
    expect(c.style.paddingBottom).toBe("300px");
    resize(2, 500);
    hold.stop();
    expect(c.style.paddingBottom).toBe("");
    expect(topOf(2)).toBe(0);
  });

  it("AT-SM-49 should watch in follow() the blocks replaced meanwhile, and move nothing for another number of blocks", () => {
    draw([500, 500, 500, 500]);
    c.scrollTop = 1000;
    const place = memento.captureBlockPlace();
    draw([300, 500, 500, 500]);
    const hold = memento.holdPlace(place);
    draw([400, 500, 500, 500]);
    hold.follow();
    expect(topOf(2)).toBe(0);
    expect(observers[0].targets).toEqual([...c.children]);
    draw([100, 500, 500]);
    c.scrollTop = 50;
    hold.follow();
    expect(c.scrollTop).toBe(50);
    hold.stop();
  });

  // Spec: INV-120 (1), INV-78.
  describe("AT-SM-52 one list longer than the view: the text read inside it is held, not the top of the list", () => {
    /** Summary: The function shall make the one block a list whose items are a diagram and a text in turn, with the heights given; bars adds the copy buttons, which take 25 px. */
    function drawList(parts: number[], bars: boolean) {
      c.innerHTML = `<div class="md-block"><ul>${parts.map((h, i) => (i % 2 === 0 ? `<li>${bars ? '<div class="diagram-copy-bar" data-h="25"></div>' : ""}<div class="mermaid" data-h="${h}"></div></li>` : `<li><p data-h="${h}">Text ${i}</p></li>`)).join("")}</ul></div>`;
      const leaves = [...c.querySelectorAll<HTMLElement>("[data-h]")];
      heights = leaves.map((leaf) => Number(leaf.dataset.h));
      const heightOf = (el: Element) => leaves.filter((leaf) => el.contains(leaf)).reduce((sum, leaf) => sum + Number(leaf.dataset.h), 0);
      for (const el of c.querySelectorAll("*")) {
        el.getClientRects = () => [{}] as unknown as DOMRectList;
        el.getBoundingClientRect = () => {
          const first = leaves.findIndex((leaf) => el.contains(leaf));
          const top = leaves.slice(0, first).reduce((sum, leaf) => sum + Number(leaf.dataset.h), 0) - c.scrollTop;
          return { top, bottom: top + heightOf(el), height: heightOf(el) } as DOMRect;
        };
      }
    }
    const textTop = () => c.querySelectorAll("p")[2].getBoundingClientRect().top;

    it("(a) should hold the text read in a full render, though the diagrams above it come back with other heights and copy buttons", () => {
      drawList([300, 40, 300, 40, 900, 40, 3000], true);
      c.scrollTop = 1640;
      const top = textTop();
      expect(top).toBeGreaterThan(0);
      const place = memento.captureBlockPlace();
      drawList([300, 40, 300, 40, 300, 40, 3000], false);
      const hold = memento.holdPlace(place);
      expect(textTop()).toBe(top);
      drawList([300, 40, 300, 40, 300, 40, 3000], true);
      hold.follow();
      expect(textTop()).toBe(top);
      hold.stop();
      expect(textTop()).toBe(top);
    });

    it("(b) should hold the text read when its block is drawn again for the late KaTeX", () => {
      drawList([300, 40, 300, 40, 900, 40, 3000], true);
      c.scrollTop = 1640;
      const top = textTop();
      const saved = memento.captureReadingAnchor();
      drawList([300, 80, 300, 80, 900, 40, 3000], true);
      memento.restoreReadingAnchor(saved);
      expect(textTop()).toBe(top);
    });
  });
});

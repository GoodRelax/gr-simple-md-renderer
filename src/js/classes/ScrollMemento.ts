import { isTypingTarget } from "../utils.ts";

// Why: The top bar stays at the top when the document scrolls (style.css, touch), so what is shown starts under it.
const STICKY_BAR_ID = "topbar";
// Summary: The bounds shall say how far past a request the document scroll is tried (CSS px): one screen pixel and one more (see _scrollSearchSpan).
const SCROLL_SEARCH_MIN_PX = 2;
const SCROLL_SEARCH_MAX_PX = 32;
// Spec: INV-78.
// Summary: The constant shall hold the events that move the view: a wheel turn, a finger moving, a scroll key (not in a text field), a press on the scroll bar.
// Why: The jumps the user asks for (an Index entry, a Search match) are not listed, because scrollTargetTo notes their place itself.
const USER_ACTS = ["wheel", "touchmove", "keydown", "pointerdown"];
const MOVE_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

type ScrollAnchor = { offsetTop: number };

export type ReadingPlace = { element: Element; anchor: ScrollAnchor };

// Summary: The type shall hold a block by its element and by its number among the container's children, with the top it had on screen.
type BlockPlace = { element: Element; index: number; count: number; offsetTop: number };

// Summary: The field top shall hold the scroll position when the user began to move the view, or at the last place noted.
type ScrollWatch = { moving: boolean; top: number; place: ReadingPlace | null; block: BlockPlace | null };

export type PlaceHold = { follow: () => void; stop: () => void };

export default class ScrollMemento {
  declare container: HTMLElement;
  declare useDocumentScroll: boolean;
  declare _watch: ScrollWatch | null;
  declare _onJump: ((target: Element | Range) => void) | null;

  /** @purity non-pure */
  constructor(container: HTMLElement) {
    this.container = container;
    this.useDocumentScroll = window.matchMedia(
      "(any-pointer: coarse)",
    ).matches;
    // Spec: INV-78.
    // Summary: The field shall hold the watch of a full render, or null when none runs.
    this._watch = null;
    this._onJump = null; // Summary: The field shall hold what is told each jump (setJumpListener), or null.
  }

  /** @purity semi-pure-mutable */
  save(): number {
    return this.useDocumentScroll
      ? window.scrollY
      : this.container.scrollTop;
  }

  /**
   * Summary: When the document scrolls, the method shall try the requests from pos up to the search span past it until scrollY reads pos, and keep the nearest.
   * Why: A request can land a step below pos (see _scrollDocumentNear), and where it lands depends on the request alone, so going back to the nearest one lands where it did.
   * @purity non-pure
   */
  restore(pos: number) {
    if (!this.useDocumentScroll) {
      this.container.scrollTop = pos;
      return;
    }
    window.scrollTo(0, pos);
    const span = ScrollMemento._scrollSearchSpan();
    let best = pos;
    let bestMiss = Math.abs(window.scrollY - pos);
    let last = pos;
    for (let k = 1; k <= span && window.scrollY < pos; k++) {
      last = pos + k;
      window.scrollTo(0, last);
      const miss = Math.abs(window.scrollY - pos);
      if (miss < bestMiss) {
        best = last;
        bestMiss = miss;
      }
    }
    if (last !== best) window.scrollTo(0, best);
  }

  /**
   * Spec: INV-40.
   * Summary: From now until stop(), last() shall give the position after the view's last scroll, without laying out the page.
   * @purity non-pure
   */
  noteScrolls(): { last: () => number; stop: () => void } {
    let last = this.save();
    /** @purity non-pure */
    const onScroll = (e: Event) => {
      if (e.target === this.container || e.target === document) last = this.save();
    };
    window.addEventListener("scroll", onScroll, true);
    return {
      last: () => last,
      /** @purity non-pure */
      stop: () => window.removeEventListener("scroll", onScroll, true),
    };
  }

  /**
   * Summary: The method shall return true when the browser pulled the view back because the document got shorter.
   * Why: The caller reads it while the layout is current, so that it lays out nothing.
   * @param pos - a position save() returned
   * @purity semi-pure-mutable
   */
  isPulledBackFrom(pos: number): boolean {
    const now = this.save();
    if (now >= pos) return false;
    const end = this.useDocumentScroll
      ? document.documentElement.scrollHeight - window.innerHeight
      : this.container.scrollHeight - this.container.clientHeight;
    return now >= end - 1;
  }

  /**
   * Spec: INV-78.
   * Summary: place() shall be the last place noted, or null when the user has not moved the view.
   * Why: The acts are seen in the capture phase, before any handler can stop them.
   * @purity non-pure
   */
  watchUserMoves(): { place: () => ReadingPlace | null; stop: () => void } {
    const watch: ScrollWatch = { moving: false, top: 0, place: null, block: null };
    /** @purity non-pure */
    const onAct = (e: Event) => {
      if (watch.moving || !this._isMove(e)) return;
      watch.moving = true;
      watch.top = this.save();
    };
    /** @purity non-pure */
    const onScroll = (e: Event) => {
      if (watch.moving && (e.target === this.container || e.target === document)) this._notePlace(watch);
    };
    // Spec: INV-120 (3).
    // Why: The editor moves the view by itself to follow the caret, and its height changes as the user types, so from its opening the place is where the view is.
    /** @purity non-pure */
    const onFocus = (e: Event) => {
      if (!isTypingTarget(e.target as Element | null) || !this.container.contains(e.target as Node)) return;
      watch.moving = true;
      this._notePlace(watch);
    };
    for (const type of USER_ACTS) window.addEventListener(type, onAct, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("focusin", onFocus, true);
    this._watch = watch;
    return {
      // Why: The scroll event comes a frame after the view moved, and the place asked for in between would be the one before the move.
      /** @purity non-pure */
      place: () => {
        if (watch.moving && this.save() !== watch.top) this._notePlace(watch);
        return watch.place;
      },
      /** @purity non-pure */
      stop: () => {
        for (const type of USER_ACTS) window.removeEventListener(type, onAct, true);
        window.removeEventListener("scroll", onScroll, true);
        window.removeEventListener("focusin", onFocus, true);
        if (this._watch === watch) this._watch = null;
      },
    };
  }

  /**
   * Spec: INV-78, INV-120 (3).
   * @purity non-pure
   */
  _notePlace(watch: ScrollWatch) {
    watch.top = this.save();
    watch.place = this.captureReadingAnchor();
    watch.block = this._blockPlace(this._placeIndex(this.shownTop()));
  }

  /**
   * Spec: INV-120 (1).
   * Summary: The method shall return the first block that starts in what is shown, or, without one, the block at the top of what is shown, or null without a block.
   * Why: A block that starts above the top (a diagram the reader is inside of) can change its height in the part that is not shown, and what starts below it would move.
   * @purity semi-pure-mutable
   */
  captureBlockPlace(): BlockPlace | null {
    const children = this.container.children;
    const top = this.shownTop();
    const at = this._placeIndex(top);
    if (at < 0 || children[at].getBoundingClientRect().top >= top) return this._blockPlace(at);
    const next = ScrollMemento._placeFrom(children, at + 1, children.length);
    const isShown = next < children.length && children[next].getBoundingClientRect().top < this.shownBottom();
    return this._blockPlace(isShown ? next : at);
  }

  /** @purity semi-pure-mutable */
  _blockPlace(index: number): BlockPlace | null {
    if (index < 0) return null;
    const element = this.container.children[index];
    return { element, index, count: this.container.children.length, offsetTop: element.getBoundingClientRect().top };
  }

  /**
   * Spec: INV-120.
   * Summary: From now until stop(), the method shall bring the view back to the user's last place, or else to kept, at once and each time a block changes its height, before that frame is shown.
   * Why: A ResizeObserver is told after the layout and before the paint of a frame, so no frame shows the view elsewhere.
   * @param kept - from captureBlockPlace() before the blocks were drawn again, or null to keep only the user's place
   * @returns follow: the blocks were replaced since; stop: let go, with the view at the place
   * @purity non-pure
   */
  holdPlace(kept: BlockPlace | null): PlaceHold {
    const watch = this._watch;
    let isHeld = true;
    /** @purity non-pure */
    const restore = () => {
      const place = watch?.block ?? kept;
      const element = place && this._elementOf(place);
      if (!place || !element) return;
      this.restoreAnchor(place, element);
      if (isHeld && this._addRoomBelow(element, place.offsetTop)) this.restoreAnchor(place, element);
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(restore) : null;
    /** @purity non-pure */
    const follow = () => {
      observer?.disconnect();
      // Why: Without an observer the children are not read, because a read of them makes jsdom slow down each removal after it (AT-PERF-12).
      if (observer) for (const child of this.container.children) observer.observe(child);
      restore();
    };
    follow();
    return {
      follow,
      /** @purity non-pure */
      stop: () => {
        if (!isHeld) return;
        isHeld = false;
        observer?.disconnect();
        this.container.style.paddingBottom = "";
        restore();
      },
    };
  }

  /**
   * Spec: INV-120 (5).
   * Summary: When the element is still below the top it must have, the method shall make the container that much longer at its end and return true.
   * Why: While the diagrams are short source texts, the document can end too early for the view to reach the place.
   * Why: A miss within the search span is the rounding of a scroll (see _scrollDocumentNear), not the end of the document.
   * @purity non-pure
   */
  _addRoomBelow(element: Element, offsetTop: number): boolean {
    const missing = element.getBoundingClientRect().top - offsetTop;
    if (missing <= ScrollMemento._scrollSearchSpan()) return false;
    const padding = parseFloat(window.getComputedStyle(this.container).paddingBottom) || 0;
    this.container.style.paddingBottom = `${padding + missing}px`;
    return true;
  }

  /**
   * Summary: The method shall return the element of the place, or, when the block was drawn again, the one that has its number now (kept on the place), or null when the number of blocks changed.
   * @purity non-pure
   */
  _elementOf(place: BlockPlace): Element | null {
    const children = this.container.children;
    if (!place.element.isConnected) {
      if (children.length !== place.count) return null;
      place.element = children[place.index];
    }
    return place.element;
  }

  /**
   * Spec: INV-78.
   * @purity semi-pure-mutable
   */
  _isMove(e: Event): boolean {
    if (e.type === "keydown") return MOVE_KEYS.has((e as KeyboardEvent).key) && !isTypingTarget(e.target as Element | null);
    if (e.type === "pointerdown") return this.isScrollbarPress(e as PointerEvent);
    return true;
  }

  /**
   * Spec: INV-30, INV-78.
   * @purity semi-pure-mutable
   */
  isScrollbarPress(e: PointerEvent | MouseEvent): boolean {
    const el = e.target as HTMLElement;
    if (el !== this.container && el !== document.documentElement) return false;
    return (el.clientWidth > 0 && e.offsetX > el.clientWidth) || (el.clientHeight > 0 && e.offsetY > el.clientHeight);
  }

  /**
   * Spec: INV-46.
   * Summary: From now on, each jump shall tell the listener the target after the view moved.
   * @purity non-pure
   */
  setJumpListener(listener: (target: Element | Range) => void) {
    this._onJump = listener;
  }

  /**
   * Spec: INV-77 (3), INV-80 (4), INV-113 (5), INV-126 (3), INV-78, INV-46.
   * Summary: The method shall put the target's top offsetPx below the top of what is shown, and during a full render make that the place where the view goes back to.
   * Why: Every jump the user asks for comes here, and the press may have committed an open block, whose partial render puts that block back where it was once the page is stable, so the listener gives that render the new place.
   * @purity non-pure
   */
  scrollTargetTo(target: Element | Range, offsetPx: number) {
    this.restoreAnchor({ offsetTop: this.shownTop() + offsetPx }, target);
    if (this._watch) this._notePlace(this._watch);
    this._onJump?.(target);
  }

  /**
   * Spec: INV-46.
   * @purity semi-pure-mutable
   */
  captureAnchor(element: Element | null): ScrollAnchor | null {
    if (!element) return null;
    return { offsetTop: element.getBoundingClientRect().top };
  }

  /**
   * Summary: The method shall return the first child that is shown and reaches below the top of what is shown, with the top of its content (its first shown element in the flow), or null.
   * Why: A table block's tab is placed out of the flow, so it does not stand for where the content is.
   * Why: A child without a box (display: none) is passed over, and so is a block that edit mode alone shows (.md-block-hidden, .md-block-empty), because it is not there on the other side of the change.
   * @purity semi-pure-mutable
   */
  captureReadingAnchor(): ReadingPlace | null {
    const index = this._placeIndex(this.shownTop());
    if (index < 0) return null;
    const block = this.container.children[index];
    const first = ScrollMemento._placeFrom(block.children, 0, block.children.length, true);
    const element = first < block.children.length ? block.children[first] : block;
    return { element, anchor: this.captureAnchor(element) as ScrollAnchor };
  }

  /**
   * Summary: The method shall return what lies at top on screen: inside a place, the last child of it in the flow and shown that starts at or above top, or the place itself, and in a gap above a place (a band that only edit mode shows, or a margin) the bottom of the place before it.
   * Why: A table's tab is never the child, because it is placed out of the flow.
   * @param top - a top on screen (an anchor's offsetTop)
   * @returns
   *   edge "top" or "bottom": which edge of element offsetTop is
   * @purity semi-pure-mutable
   */
  capturePlaceAt(top: number): (ReadingPlace & { edge: string }) | null {
    const index = this._placeIndex(top);
    if (index < 0) return null;
    const children = this.container.children;
    const block = children[index];
    const blockTop = block.getBoundingClientRect().top;
    if (blockTop > top) {
      let before = index - 1;
      while (before >= 0 && !ScrollMemento._canBePlace(children[before])) before--;
      if (before >= 0) {
        const element = children[before];
        return { element, anchor: { offsetTop: element.getBoundingClientRect().bottom }, edge: "bottom" };
      }
      return { element: block, anchor: { offsetTop: blockTop }, edge: "top" };
    }
    const element = ScrollMemento._childAt(block, top) ?? block;
    return { element, anchor: this.captureAnchor(element) as ScrollAnchor, edge: "top" };
  }

  /**
   * Summary: The method shall return how far the element of a saved place has moved on screen since it was saved, or 0 when there is none, or it is gone or no longer shown.
   * @purity semi-pure-mutable
   */
  movedBy(saved: (ReadingPlace & { edge?: string }) | null): number {
    if (!saved || !saved.element.isConnected || saved.element.getClientRects().length === 0) return 0;
    const rect = saved.element.getBoundingClientRect();
    return (saved.edge === "bottom" ? rect.bottom : rect.top) - saved.anchor.offsetTop;
  }

  /**
   * Summary: The method shall bring the view back to the place captureReadingAnchor saw, and leave it without one or when its element is gone or no longer shown.
   * @purity non-pure
   */
  restoreReadingAnchor(saved: ReadingPlace | null) {
    if (this.movedBy(saved) === 0) return;
    this.restoreAnchor((saved as ReadingPlace).anchor, (saved as ReadingPlace).element);
  }

  /**
   * Summary: The method shall return the left of the container's scroll bar, or, when the document scrolls, the left of the page's.
   * @purity semi-pure-mutable
   */
  shownRight(): number {
    if (this.useDocumentScroll) return document.documentElement.clientWidth;
    return this.container.getBoundingClientRect().left + this.container.clientLeft + this.container.clientWidth;
  }

  /**
   * Summary: The method shall return the container's top, or, when the document scrolls (touch), the bottom of the sticky top bar (0 without one).
   * @purity semi-pure-mutable
   */
  shownTop(): number {
    if (!this.useDocumentScroll) return this.container.getBoundingClientRect().top;
    const bar = document.getElementById(STICKY_BAR_ID);
    return bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
  }

  /**
   * Summary: The method shall return the bottom of the container's client area, or, when the document scrolls (touch), the bottom of the visual viewport (above an on-screen keyboard; the layout viewport's where there is none).
   * @purity semi-pure-mutable
   */
  shownBottom(): number {
    if (!this.useDocumentScroll) return this.container.getBoundingClientRect().top + this.container.clientHeight;
    const viewport = window.visualViewport;
    return viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  }

  /**
   * Summary: The method shall return the first child that can be the place and reaches below top, the last such child when all are above it, or -1 when there is none.
   * Why: The search halves over "the next place at or after i reaches below top", because that test rises with i (the shown children are in order).
   * Why: A scan for the next place stops at the end of the range, so the halving reads each child at most once, and the last scan reads a child once more at most.
   * @purity semi-pure-mutable
   */
  _placeIndex(top: number): number {
    const children = this.container.children;
    let lo = 0;
    let hi = children.length; // Why: hi starts past the last child, because the test holds there (no place, or one below top).
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const at = ScrollMemento._placeFrom(children, mid, hi);
      if (at === hi || children[at].getBoundingClientRect().bottom > top) hi = mid;
      else lo = at + 1;
    }
    const at = ScrollMemento._placeFrom(children, lo, children.length);
    if (at < children.length) return at;
    // Why: Everything shown is above the top, so lo moved only past places.
    return lo - 1;
  }

  /**
   * Summary: The method shall return the last child of block in the flow and shown that starts at or above top, or null when there is none.
   * Why: A whole-document block can hold every element of the document, so the search halves as in _placeIndex, which works because the tops of such children are in order.
   * @purity semi-pure-mutable
   */
  static _childAt(block: Element, top: number): Element | null {
    const children = block.children;
    let lo = 0;
    let hi = children.length; // Why: hi starts past the last child, because the test holds there (none, or one starting below top).
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const at = ScrollMemento._placeFrom(children, mid, hi, true);
      if (at === hi || children[at].getBoundingClientRect().top > top) hi = mid;
      else lo = at + 1;
    }
    // Why: lo moved only past children in the flow that start at or above top.
    return lo > 0 ? children[lo - 1] : null;
  }

  /**
   * Summary: The method shall return the first child in [i, end) that can be the reader's place, or, with inFlow, that is shown and in the flow (end when there is none).
   * @purity semi-pure-mutable
   */
  static _placeFrom(children: HTMLCollection, i: number, end: number, inFlow = false): number {
    while (i < end && !(inFlow ? ScrollMemento._inFlow(children[i]) : ScrollMemento._canBePlace(children[i]))) i++;
    return i;
  }

  /**
   * Why: What is placed out of the flow (the tab of a table, at the top of its block) is skipped, because it does not stand for where the content is.
   * @purity semi-pure-mutable
   */
  static _inFlow(child: Element): boolean {
    if (child.getClientRects().length === 0) return false;
    const position = window.getComputedStyle(child).position;
    return position !== "absolute" && position !== "fixed";
  }

  /** @purity semi-pure-mutable */
  static _canBePlace(child: Element): boolean {
    if (child.classList.contains("md-block-hidden") || child.classList.contains("md-block-empty")) return false;
    return child.getClientRects().length > 0;
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall move nothing when the element is in view, else bring its nearer edge to that edge of what is shown (its top, when it is taller), not smooth.
   * @purity non-pure
   */
  reveal(element: Element | null) {
    if (!element || element.getClientRects().length === 0) return;
    const rect = element.getBoundingClientRect();
    const top = this.shownTop();
    const bottom = this.useDocumentScroll
      ? window.innerHeight
      : this.container.getBoundingClientRect().top + this.container.clientHeight;
    let delta = 0;
    if (rect.top < top) delta = rect.top - top;
    else if (rect.bottom > bottom) delta = Math.min(rect.bottom - bottom, rect.top - top);
    if (delta === 0) return;
    if (this.useDocumentScroll) window.scrollTo(0, window.scrollY + delta);
    else this.container.scrollTop += delta;
  }

  /**
   * Spec: 5.14.9.
   * Summary: The method shall bring the element's top back where captureAnchor saw it, and change nothing without an element or an anchor, or for an element without a box (a hidden block outside edit mode reads as top 0).
   * @param element - found by the caller from anchorBlockId
   * @purity non-pure
   */
  restoreAnchor(anchor: ScrollAnchor | null, element: Element | Range | null) {
    if (!anchor || !element || element.getClientRects().length === 0) return;
    const delta = element.getBoundingClientRect().top - anchor.offsetTop;
    if (delta === 0) return;
    if (this.useDocumentScroll) {
      this._scrollDocumentNear(element, anchor.offsetTop, window.scrollY + delta);
    } else {
      this.container.scrollTop += delta;
    }
  }

  /**
   * Summary: The method shall try the requests from request up to the search span past it (toward the aim), and keep the one that lands nearest.
   * Why: WebKit on a zoomed-out page (no viewport meta) scrolls by steps (measured in the e2e emulation: one screen pixel, 1 / the zoom, about 2.5 CSS px, whatever the device pixel ratio), rounding down, and reads scrollY as a whole number, so one request lands below the aim, and corrections that follow one another (in and out of edit mode, again and again) would add up.
   * Why: The nearest request is within half a step of the aim (nearer cannot be scrolled to), and back on the same step when the layout comes back, so nothing adds up.
   * Why: A browser that lands where asked (Chromium) stops at the first, and a document that cannot scroll that way (at its end) stops there too.
   * Why: Where a request lands depends on the request alone (scrollTo goes to a position, not by a distance), so going back to the best request lands where it did.
   * @purity non-pure
   */
  _scrollDocumentNear(element: Element | Range, targetTop: number, request: number) {
    const before = element.getBoundingClientRect().top - targetTop;
    let best = request;
    let bestMiss = this._missAfterScroll(element, targetTop, request);
    let last = request;
    const toward = bestMiss > 0 ? 1 : -1;
    const span = ScrollMemento._scrollSearchSpan();
    // Why: Nothing moved, and nothing moves a whole span further either, so the
    // document is at its end that way (when the far try does move, the search
    // below ends on the best try, so the page does not stay there).
    if (Math.abs(bestMiss) >= 0.5 && bestMiss === before) {
      last = request + toward * span;
      if (this._missAfterScroll(element, targetTop, last) === before) return;
    }
    for (let k = 1; k <= span && Math.abs(bestMiss) >= 0.5; k++) {
      last = request + toward * k;
      const miss = this._missAfterScroll(element, targetTop, last);
      if (Math.abs(miss) < Math.abs(bestMiss)) {
        best = last;
        bestMiss = miss;
      }
      if (miss * toward < 0) break; // Why: The loop stops here, because the request is past the aim.
    }
    if (last !== best) window.scrollTo(0, best);
  }

  /**
   * Summary: The method shall return one screen pixel (1 / the zoom) rounded up, and one more for the whole number scrollY reads, within the bounds.
   * Why: One screen pixel is the step of WebKit on a zoomed-out page as measured in the e2e emulation, whatever the device pixel ratio, which there already holds the zoom.
   * @purity semi-pure-mutable
   */
  static _scrollSearchSpan(): number {
    const scale = window.visualViewport?.scale || 1;
    return Math.min(SCROLL_SEARCH_MAX_PX, Math.max(SCROLL_SEARCH_MIN_PX, Math.ceil(1 / scale) + 1));
  }

  /**
   * Summary: The method shall return a positive number when the element's top is below targetTop.
   * @purity non-pure
   */
  _missAfterScroll(element: Element | Range, targetTop: number, y: number): number {
    window.scrollTo(0, y);
    return element.getBoundingClientRect().top - targetTop;
  }
}

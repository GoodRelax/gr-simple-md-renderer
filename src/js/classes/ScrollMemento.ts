// Spec: INV-46, INV-78, INV-80, INV-120, INV-144.
// Summary: The class shall keep and restore the position of the preview.

import { firstIndexIn, halveTo, indexRange, lastIndexIn } from "../ranges.ts";
import { isTypingTarget, usesMoveKey } from "../utils.ts";
import type { PlaceHold, ScrollPort } from "../renderingPorts.ts";
import ChildElementIndices from "./ChildElementIndices.ts";

// Summary: The bounds shall say how far past a request the document scroll is tried (CSS px): one screen pixel and one more (see _scrollSearchSpanPx).
const SCROLL_SEARCH_MIN_PX = 2;
const SCROLL_SEARCH_MAX_PX = 32;
// Spec: INV-78.
// Summary: The constant shall hold the events that move the view: a wheel turn, a finger moving, a scroll key (not in a text field), a press on the scroll bar.
// Why: The jumps the user asks for (an Index entry, a Find match) are not listed, because scrollTargetTo notes their place itself.
const USER_ACTS = ["wheel", "touchmove", "keydown", "pointerdown"];
const MOVE_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

type ScrollAnchor = { offsetTop: number };

// Summary: The field block shall stand for the element when the element is drawn again.
export type ReadingPlace = { element: Element; anchor: ScrollAnchor; block?: BlockPlace };

// Summary: The type shall hold an element inside a block by its numbers from the block down, with the screen position of its edge.
type InnerPart = { path: number[]; edge: "top" | "bottom"; offsetTop: number };

// Summary: The type shall hold a block by its element and by its number among the container's children, with the top it had on screen, and for a block that began above the view what is read inside it.
type BlockPlace = { element: Element; index: number; count: number; offsetTop: number; inner?: InnerPart };

// Spec: INV-132 (3).
// Summary: The type shall hold an element with the screen position its edge is wanted at, the block around it for when the element is drawn again, and at, the scroll position the view had when it was last brought there.
type KeptPlace = { element: Element; edge: "top" | "bottom"; offsetTop: number; block: BlockPlace; isJump: boolean; at: number };

type InnerPlace = { element: Element; edge: "top" | "bottom"; startsInView: boolean };

// Spec: INV-132 (3).
// Summary: The constant shall select what can hold texts and diagrams under each other, so that the place is looked for inside it.
const COPY_BAR_CLASS = "diagram-copy-bar";
const CONTAINER_SELECTOR = "ul, ol, li, dl, dd, blockquote, details[open], section, article, div:not(.mermaid, .plantuml-wrapper, .katex-display, .diagram-copy-bar)";

// Spec: INV-132 (3).
// Summary: The constant shall hold every act of the user, after which the view is where the user wants it (a commit comes from one of them).
const KEPT_PLACE_ENDERS = ["wheel", "touchmove", "pointerdown", "click", "keydown", "input", "focusin", "resize"];

// Summary: The field top shall hold the scroll position when the user began to move the view, or at the last place noted.
type ScrollWatch = { isMoving: boolean; top: number; place: ReadingPlace | null; block: BlockPlace | null; isCurrent: () => boolean };

export default class ScrollMemento implements ScrollPort {
  declare container: HTMLElement;
  declare _stickyBar: HTMLElement | null;
  declare isDocumentScrollUsed: boolean;
  declare _watch: ScrollWatch | null;
  declare _onJump: ((target: Element | Range, blockTop?: number) => void) | null;
  declare _kept: KeptPlace | null;
  declare _isLettingGo: boolean;
  declare _childIndices: ChildElementIndices | null;

  /**
   * @param stickyBar - the top bar, which stays at the top when the document scrolls (style.css, touch), so that what is shown starts under it; null: none
   * @purity non-pure
   */
  constructor(container: HTMLElement, stickyBar: HTMLElement | null = null) {
    this.container = container;
    this._stickyBar = stickyBar;
    this.isDocumentScrollUsed = window.matchMedia(
      "(any-pointer: coarse)",
    ).matches;
    // Spec: INV-78.
    // Summary: The field shall hold the watch of a full render, or null when none runs.
    this._watch = null;
    this._onJump = null; // Summary: The field shall hold what is told each jump (setJumpListener), or null.
    this._kept = null; // Summary: The field shall hold the one place that later changes of heights bring the view back to (INV-132 (3)), or null.
    this._isLettingGo = false; // Summary: The field shall be true once the acts of the user are listened to, from the first place kept on.
    this._childIndices = null;
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  readScrollTop(): number {
    return this.isDocumentScrollUsed
      ? window.scrollY
      : this.container.scrollTop;
  }

  /**
   * Summary: The method shall return true when the browser pulled the view back because the document got shorter.
   * Why: The caller reads it while the layout is current, so that it lays out nothing.
   * @param pos - a position readScrollTop() returned
   * @purity semi-pure-mutable
   */
  isPulledBackFrom(pos: number): boolean {
    const now = this.readScrollTop();
    if (now >= pos) return false;
    const end = this.isDocumentScrollUsed
      ? document.documentElement.scrollHeight - window.innerHeight
      : this.container.scrollHeight - this.container.clientHeight;
    return now >= end - 1;
  }

  /**
   * Spec: INV-120 (1).
   * Summary: The method shall return the first block that starts in what is shown, or, without one, the block at the top of what is shown, or null without a block.
   * Why: A block that starts above the top (a diagram the reader is inside of) can change its height in the part that is not shown, and what starts below it would move.
   * @purity semi-pure-mutable
   */
  captureBlockPlace(): BlockPlace | null {
    const children = this.container.children;
    const top = this.shownTopEdge();
    const at = this._placeIndex(top);
    if (at < 0 || children[at].getBoundingClientRect().top >= top) return this._blockPlace(at);
    const next = ScrollMemento._placeIndexFrom(children, at + 1, children.length);
    const isShown = next < children.length && children[next].getBoundingClientRect().top < this.shownBottomEdge();
    return isShown ? this._blockPlace(next) : this._withInner(this._blockPlace(at));
  }

  /**
   * Spec: INV-120 (2).
   * Summary: The method shall return the place of captureBlockPlace and of each later block that starts in what is shown.
   * @purity semi-pure-mutable
   */
  captureShownBlocks(): BlockPlace[] {
    const first = this.captureBlockPlace();
    if (!first) return [];
    const places = [first];
    const children = this.container.children;
    const bottom = this.shownBottomEdge();
    /** @purity non-pure */
    firstIndexIn(first.index + 1, children.length, (index) => {
      if (!ScrollMemento._canBePlace(children[index])) return false;
      const place = this._blockPlace(index) as BlockPlace;
      const isBelow = place.offsetTop >= bottom;
      if (!isBelow) places.push(place);
      return isBelow;
    });
    return places;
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
    const index = this._placeIndex(this.shownTopEdge());
    if (index < 0) return null;
    const block = this.container.children[index];
    const first = ScrollMemento._placeIndexFrom(block.children, 0, block.children.length, true);
    const element = first < block.children.length ? block.children[first] : block;
    return { element, anchor: this.captureAnchor(element) as ScrollAnchor, block: this._withInner(this._blockPlace(index)) as BlockPlace };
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
      const before = lastIndexIn(0, index, (i) => ScrollMemento._canBePlace(children[i]));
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
    const isStillShown = saved && saved.element.isConnected && saved.element.getClientRects().length > 0;
    if (!isStillShown) return 0;
    const rect = saved.element.getBoundingClientRect();
    return (saved.edge === "bottom" ? rect.bottom : rect.top) - saved.anchor.offsetTop;
  }

  /**
   * Summary: The method shall return the left of the container's scroll bar, or, when the document scrolls, the left of the page's.
   * @purity semi-pure-mutable
   */
  shownRightEdge(): number {
    if (this.isDocumentScrollUsed) return document.documentElement.clientWidth;
    return this.container.getBoundingClientRect().left + this.container.clientLeft + this.container.clientWidth;
  }

  /**
   * Summary: The method shall return the container's top, or, when the document scrolls (touch), the bottom of the sticky top bar (0 without one).
   * @purity semi-pure-mutable
   */
  shownTopEdge(): number {
    if (!this.isDocumentScrollUsed) return this.container.getBoundingClientRect().top;
    return this._stickyBar ? Math.max(0, this._stickyBar.getBoundingClientRect().bottom) : 0;
  }

  /**
   * Summary: The method shall return the bottom of the container's client area, or, when the document scrolls (touch), the bottom of the visual viewport (above an on-screen keyboard; the layout viewport's where there is none).
   * @purity semi-pure-mutable
   */
  shownBottomEdge(): number {
    if (!this.isDocumentScrollUsed) return this.container.getBoundingClientRect().top + this.container.clientHeight;
    const viewport = window.visualViewport;
    return viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
  }

  /**
   * Spec: INV-120 (1).
   * Summary: The method shall add to a block that began above what is shown the element read inside it.
   * Why: A list or a details can be longer than the view, and with its own top held the text being read would move when a diagram above it in the same block gets another height.
   * @purity semi-pure-mutable
   */
  _withInner(place: BlockPlace | null): BlockPlace | null {
    const top = this.shownTopEdge();
    if (!place || place.offsetTop >= top) return place;
    const inner = ScrollMemento._placeInside(place.element, top, this.shownBottomEdge());
    const path = inner && ScrollMemento._pathTo(place.element, inner.element);
    return path ? { ...place, inner: { path, edge: inner.edge, offsetTop: inner.element.getBoundingClientRect()[inner.edge] } } : place;
  }

  /**
   * Why: The copy buttons come and go with the diagrams, so they are not counted.
   * @purity semi-pure-mutable
   */
  static _partsOf(parent: Element): Element[] {
    return [...parent.children].filter((child) => !child.classList.contains(COPY_BAR_CLASS));
  }

  /**
   * @returns the numbers of the elements from the block down to element, or null when one of them is not counted
   * @purity semi-pure-mutable
   */
  static _pathTo(block: Element, element: Element): number[] | null {
    const path: number[] = [];
    for (let at = element; at !== block; at = at.parentElement as Element) {
      if (!at.parentElement) return null;
      path.unshift(ScrollMemento._partsOf(at.parentElement).indexOf(at));
    }
    return path.includes(-1) ? null : path;
  }

  /**
   * Spec: INV-132 (3), INV-120 (1).
   * Summary: The method shall return the first element that starts in what is shown, looked for inside a block that began above it too, or, without one, what is at the top of what is shown.
   * Why: A list or a details can hold many texts and diagrams, and with its own top held the text being read would move when a diagram above it in the same block changes its height.
   * @purity semi-pure-mutable
   */
  _placeRead(): KeptPlace | null {
    const block = this.captureBlockPlace();
    if (!block) return null;
    const top = this.shownTopEdge();
    const first = this._blockPlace(this._placeIndex(top)) as BlockPlace;
    const inner = first.offsetTop < top ? ScrollMemento._placeInside(first.element, top, this.shownBottomEdge()) : null;
    const isInside = inner !== null && (inner.startsInView || block.element === first.element);
    const { element, edge } = isInside ? inner : { element: block.element, edge: "top" as const };
    return { element, edge, offsetTop: element.getBoundingClientRect()[edge], block: isInside ? first : block, isJump: false, at: this.readScrollTop() };
  }

  /**
   * Summary: The method shall return the first element in the parent that starts in what is shown, or else the one at top, or the bottom of the one that ended above top, where a bare text can follow it.
   * @purity semi-pure-mutable
   */
  static _placeInside(parent: Element, top: number, bottom: number): InnerPlace | null {
    if (!parent.matches?.(CONTAINER_SELECTOR)) return null;
    const last = ScrollMemento._childAt(parent, top);
    let atTop: InnerPlace | null = null;
    if (last) {
      const rect = last.getBoundingClientRect();
      if (rect.top >= top) return { element: last, edge: "top", startsInView: true };
      const inner = rect.bottom > top ? ScrollMemento._placeInside(last, top, bottom) : null;
      if (inner?.startsInView) return inner;
      atTop = inner ?? { element: last, edge: rect.bottom > top ? "top" : "bottom", startsInView: false };
    }
    let next = last ? last.nextElementSibling : parent.firstElementChild;
    const isBesideText = (element: Element) => element.classList.contains(COPY_BAR_CLASS) || !ScrollMemento._isInFlow(element);
    while (next && isBesideText(next)) next = next.nextElementSibling;
    if (next && next.getBoundingClientRect().top < bottom) return { element: next, edge: "top", startsInView: true };
    return atTop;
  }

  /** @purity semi-pure-mutable */
  _blockPlace(index: number): BlockPlace | null {
    if (index < 0) return null;
    const element = this.container.children[index];
    return { element, index, count: this.container.children.length, offsetTop: element.getBoundingClientRect().top };
  }

  /**
   * Spec: INV-78.
   * @purity semi-pure-mutable
   */
  _isMove(e: Event): boolean {
    if (e.type === "keydown") {
      const { key } = e as KeyboardEvent;
      const pressed = e.target as Element | null;
      return MOVE_KEYS.has(key) && !isTypingTarget(pressed) && !usesMoveKey(pressed, key);
    }
    if (e.type === "pointerdown") return this.isScrollbarPress(e as PointerEvent);
    return true;
  }

  /**
   * Spec: INV-144 (8).
   * Why: A Range shrinks to nothing when its text is drawn again, so the element around the text stands for it, and the block for that element.
   * @purity non-pure
   */
  _placeOfTarget(target: Element | Range, offsetTop: number): KeptPlace | null {
    const element = target instanceof Range ? target.startContainer.parentElement : target;
    let node: Node | null | undefined = element;
    while (node && node.parentNode !== this.container) node = node.parentNode;
    if (!element || !node) return null;
    const indices = this._childIndices ??= new ChildElementIndices(this.container);
    const index = indices.indexOf(node as Element);
    const block = index === null ? null : this._blockPlace(index);
    if (!block) return null;
    const moved = offsetTop - target.getBoundingClientRect().top;
    return { element, edge: "top", offsetTop: element.getBoundingClientRect().top + moved, block: { ...block, offsetTop: block.offsetTop + moved }, isJump: true, at: this.readScrollTop() };
  }

  /**
   * Summary: The method shall return the first child that can be the place and reaches below top, the last such child when all are above it, or -1 when there is none.
   * Why: The search halves over "the next place at or after i reaches below top", because that test rises with i (the shown children are in order).
   * Why: A scan for the next place stops at the end of the range, so the halving reads each child at most once, and the last scan reads a child once more at most.
   * @purity semi-pure-mutable
   */
  _placeIndex(top: number): number {
    const children = this.container.children;
    /** @purity semi-pure-mutable */
    const above = halveTo(0, children.length, (middle, end) => {
      const at = ScrollMemento._placeIndexFrom(children, middle, end);
      return at === end || children[at].getBoundingClientRect().bottom > top ? middle : at + 1;
    });
    const at = ScrollMemento._placeIndexFrom(children, above, children.length);
    if (at < children.length) return at;
    // Why: Everything shown is above the top, so the search passed only places.
    return above - 1;
  }

  /**
   * Summary: The method shall return the last child of block in the flow and shown that starts at or above top, or null when there is none.
   * Why: A whole-document block can hold every element of the document, so the search halves as in _placeIndex, which works because the tops of such children are in order.
   * @purity semi-pure-mutable
   */
  static _childAt(block: Element, top: number): Element | null {
    const children = block.children;
    /** @purity semi-pure-mutable */
    const above = halveTo(0, children.length, (middle, end) => {
      const at = ScrollMemento._placeIndexFrom(children, middle, end, true);
      return at === end || children[at].getBoundingClientRect().top > top ? middle : at + 1;
    });
    // Why: The search passed only children in the flow that start at or above top.
    return above > 0 ? children[above - 1] : null;
  }

  /**
   * Summary: The method shall return the first child in [i, end) that can be the reader's place, or, with inFlow, that is shown and in the flow (end when there is none).
   * @purity semi-pure-mutable
   */
  static _placeIndexFrom(children: HTMLCollection, i: number, end: number, inFlow = false): number {
    return firstIndexIn(i, end, (index) => (inFlow ? ScrollMemento._isInFlow(children[index]) : ScrollMemento._canBePlace(children[index])));
  }

  /**
   * Why: What is placed out of the flow (the tab of a table, at the top of its block) is skipped, because it does not stand for where the content is.
   * @purity semi-pure-mutable
   */
  static _isInFlow(child: Element): boolean {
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
   * Summary: The method shall return one screen pixel (1 / the zoom) rounded up, and one more for the whole number scrollY reads, within the bounds.
   * Why: One screen pixel is the step of WebKit on a zoomed-out page as measured in the e2e emulation, whatever the device pixel ratio, which there already holds the zoom.
   * @purity semi-pure-mutable
   */
  static _scrollSearchSpanPx(): number {
    const scale = window.visualViewport?.scale || 1;
    return Math.min(SCROLL_SEARCH_MAX_PX, Math.max(SCROLL_SEARCH_MIN_PX, Math.ceil(1 / scale) + 1));
  }

  // Section: non-pure

  /**
   * Summary: When the document scrolls, the method shall try the requests from pos up to the search span past it until scrollY reads pos, and keep the nearest.
   * Why: A request can land a step below pos (see _scrollDocumentNear), and where it lands depends on the request alone, so going back to the nearest one lands where it did.
   * @purity non-pure
   */
  restore(pos: number, isHorizontalReset = false) {
    if (isHorizontalReset) this.container.scrollLeft = 0;
    if (!this.isDocumentScrollUsed) {
      this.container.scrollTop = pos;
      return;
    }
    const left = isHorizontalReset ? 0 : window.scrollX;
    window.scrollTo(left, pos);
    const span = ScrollMemento._scrollSearchSpanPx();
    let best = pos;
    let bestMiss = Math.abs(window.scrollY - pos);
    let last = pos;
    for (const k of indexRange(1, span + 1)) {
      if (window.scrollY >= pos) break;
      last = pos + k;
      window.scrollTo(left, last);
      const miss = Math.abs(window.scrollY - pos);
      if (miss < bestMiss) {
        best = last;
        bestMiss = miss;
      }
    }
    if (last !== best) window.scrollTo(left, best);
  }

  /**
   * Spec: INV-40.
   * Summary: From now until stop(), last() shall give the position after the view's last scroll, without laying out the page.
   * @purity non-pure
   */
  noteScrolls(): { last: () => number; stop: () => void } {
    let last = this.readScrollTop();
    /** @purity non-pure */
    const onScroll = (e: Event) => {
      if (e.target === this.container || e.target === document) last = this.readScrollTop();
    };
    window.addEventListener("scroll", onScroll, true);
    return {
      last: () => last,
      /** @purity non-pure */
      stop: () => window.removeEventListener("scroll", onScroll, true),
    };
  }

  /**
   * Spec: INV-78, INV-46 (18).
   * Summary: place() shall be the last place noted, or null when the user has not moved the view.
   * Why: The acts are seen in the capture phase, before any handler can stop them.
   * @param onMoved - is told, in place of a note, the block read after each move with its top; such a watch counts no editor that opens, because the editor gives the drawing of a change its own place
   * @purity non-pure
   */
  watchUserMoves(
    onMoved: ((block: Element, blockTop: number) => void) | null = null,
    isCurrent: () => boolean = () => true,
  ): { place: () => ReadingPlace | null; stop: () => void } {
    const watch: ScrollWatch = { isMoving: false, top: 0, place: null, block: null, isCurrent };
    /** @purity non-pure */
    const note = () => {
      if (!onMoved) return this._notePlace(watch);
      watch.top = this.readScrollTop();
      const block = this.captureBlockPlace();
      if (block) onMoved(block.element, block.offsetTop);
    };
    /** @purity non-pure */
    const onAct = (e: Event) => {
      if (watch.isMoving || !this._isMove(e)) return;
      watch.isMoving = true;
      watch.top = this.readScrollTop();
    };
    /** @purity non-pure */
    const onScroll = (e: Event) => {
      const isScrollOfView = e.target === this.container || e.target === document;
      if (watch.isMoving && isScrollOfView) note();
    };
    // Spec: INV-120 (3).
    // Why: The editor moves the view by itself to follow the caret, and its height changes as the user types, so from its opening the place is where the view is.
    /** @purity non-pure */
    const onFocus = (e: Event) => {
      if (!isTypingTarget(e.target as Element | null) || !this.container.contains(e.target as Node)) return;
      watch.isMoving = true;
      this._notePlace(watch);
    };
    for (const type of USER_ACTS) window.addEventListener(type, onAct, true);
    window.addEventListener("scroll", onScroll, true);
    if (!onMoved) {
      window.addEventListener("focusin", onFocus, true);
      this._watch = watch;
    }
    return {
      // Why: The scroll event comes a frame after the view moved, and the place asked for in between would be the one before the move.
      /** @purity non-pure */
      place: () => {
        if (watch.isMoving && this.readScrollTop() !== watch.top) note();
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
   * Spec: INV-132 (3).
   * Summary: The method shall return the place to bring the view back to after a change of heights: the one kept, or, when the view is not there any more, the place being read, which is kept from now on.
   * Why: Taking it anew each time would add up the parts of a pixel (or of a step, WebKit) that a scroll misses.
   * @purity non-pure
   */
  keepPlace(): KeptPlace | null {
    const kept = this._kept;
    const isViewAtPlace = kept && kept.at === this.readScrollTop() && (kept.element.isConnected || this._elementOf(kept.block));
    if (isViewAtPlace) return kept;
    return this._keep(this._placeRead());
  }

  /**
   * Spec: INV-132 (3), INV-78.
   * Summary: The method shall bring the view back to a place, and during a full render note where it is then when the user moved it before.
   * Why: The hold of a full render brings the view back to the place noted, which for a jump out of reach is not the one it reaches now.
   * @param place - from keepPlace()
   * @purity non-pure
   */
  returnTo(place: KeptPlace) {
    const { element, edge, offsetTop, block } = place;
    if (element.isConnected) this.restoreAnchor({ offsetTop: edge === "top" ? offsetTop : offsetTop - element.getBoundingClientRect().height }, element);
    else this._restoreBlock(block);
    place.at = this.readScrollTop();
    if (this._watch?.place) this._notePlace(this._watch);
  }

  /**
   * Spec: INV-132 (3).
   * Summary: The method shall let go of the kept place, or, with butJump, of one that is no jump.
   * Why: A change of the document lets go of every place, and a jump made between the change and its render is newer than the change.
   * @purity non-pure
   */
  letGoOfPlace(butJump = false) {
    if (!butJump || !this._kept?.isJump) this._kept = null;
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
    this._kept = null; // Why: The blocks it counts are being drawn again.
    const watch = this._watch;
    let isHeld = true;
    /** @purity non-pure */
    const restore = () => {
      // Spec: INV-144 (3).
      // Why: A superseded drawing must release its observer and padding without moving the new document.
      if (watch && !watch.isCurrent()) return;
      const place = watch?.block ?? kept;
      const held = place && this._heldOf(place);
      if (!held) return;
      this.restoreAnchor(held, held.element);
      if (isHeld && this._addRoomBelow(held.element, held.offsetTop)) this.restoreAnchor(held, held.element);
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
   * Spec: INV-46.
   * Summary: From now on, each jump shall tell the listener the target after the view moved, and the top its block is wanted at (undefined outside the blocks).
   * @purity non-pure
   */
  setJumpListener(listener: (target: Element | Range, blockTop?: number) => void) {
    this._onJump = listener;
  }

  /**
   * Spec: INV-77 (3), INV-80 (4), INV-113 (5), INV-126 (3), INV-78, INV-46, INV-132 (3).
   * Summary: The method shall put the target's top offsetPx below the top of what is shown, and during a full render make that the place where the view goes back to.
   * Why: The press may have committed an open block whose partial render would move the view back without the listener.
   * Why: Near the end of a document the target can be out of reach until a diagram below it is drawn, so its block is kept with the top it is wanted at.
   * @purity non-pure
   */
  scrollTargetTo(target: Element | Range, offsetPx: number) {
    const offsetTop = this.shownTopEdge() + offsetPx;
    this.restoreAnchor({ offsetTop }, target);
    const kept = this._keep(this._placeOfTarget(target, offsetTop));
    if (this._watch) this._notePlace(this._watch);
    this._onJump?.(target, kept?.block.offsetTop);
  }

  /** Spec: INV-144. @purity non-pure */
  scrollToDocumentEdge(edge: "top" | "bottom") {
    const scroller = this.isDocumentScrollUsed ? document.documentElement : this.container;
    const top = edge === "top" ? 0 : scroller.scrollHeight;
    if (this.isDocumentScrollUsed) window.scrollTo({ left: window.scrollX, top, behavior: "instant" });
    else scroller.scrollTop = top;
    this.letGoOfPlace();
    if (this._watch) this._notePlace(this._watch);
    const block = this._blockPlace(this._placeIndex(this.shownTopEdge()));
    if (block?.element.classList.contains("md-block")) this._onJump?.(block.element, block.offsetTop);
  }

  /**
   * Spec: INV-78.
   * Summary: The method shall bring the view back to the place captureReadingAnchor saw, by the block with the same number when its element was drawn again, and leave it without one or when it is no longer shown.
   * @purity non-pure
   */
  restoreReadingAnchor(saved: ReadingPlace | null) {
    if (saved?.block && !saved.element.isConnected) return this._restoreBlock(saved.block);
    if (this.movedBy(saved) === 0) return;
    this.restoreAnchor((saved as ReadingPlace).anchor, (saved as ReadingPlace).element);
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall move nothing when the element is in view, else bring its nearer edge to that edge of what is shown (its top, when it is taller), not smooth.
   * @purity non-pure
   */
  reveal(element: Element | null) {
    if (!element || element.getClientRects().length === 0) return;
    const rect = element.getBoundingClientRect();
    const top = this.shownTopEdge();
    const bottom = this.isDocumentScrollUsed
      ? window.innerHeight
      : this.container.getBoundingClientRect().top + this.container.clientHeight;
    let delta = 0;
    if (rect.top < top) delta = rect.top - top;
    else if (rect.bottom > bottom) delta = Math.min(rect.bottom - bottom, rect.top - top);
    if (delta === 0) return;
    if (this.isDocumentScrollUsed) window.scrollTo(window.scrollX, window.scrollY + delta);
    else this.container.scrollTop += delta;
  }

  /**
   * Spec: 5.14.9.
   * Summary: The method shall bring the element's top back where captureAnchor saw it, and change nothing without an element or an anchor, or for an element without a box (a hidden block outside edit mode reads as top 0).
   * @param element - found by the caller from anchorBlockId
   * @purity non-pure
   */
  restoreAnchor(anchor: ScrollAnchor | null, element: Element | Range | null) {
    const canRestore = anchor && element && element.getClientRects().length > 0;
    if (!canRestore) return;
    const delta = element.getBoundingClientRect().top - anchor.offsetTop;
    if (delta === 0) return;
    if (this.isDocumentScrollUsed) {
      this._scrollDocumentNear(element, anchor.offsetTop, window.scrollY + delta);
    } else {
      this.container.scrollTop += delta;
    }
  }

  /**
   * Spec: INV-78, INV-120 (3).
   * @purity non-pure
   */
  _notePlace(watch: ScrollWatch) {
    watch.top = this.readScrollTop();
    watch.place = this.captureReadingAnchor();
    watch.block = this._withInner(this._blockPlace(this._placeIndex(this.shownTopEdge())));
  }

  /**
   * Spec: INV-120, INV-78.
   * Summary: The method shall return the element that stands for the place now, with the top it is wanted at: the part of the block that has the same numbers, or the block itself, or null when the block is gone.
   * @purity non-pure
   */
  _heldOf(place: BlockPlace): { element: Element; offsetTop: number } | null {
    const block = this._elementOf(place);
    if (!block) return null;
    const { inner } = place;
    let part: Element | undefined = inner && block;
    for (const number of inner?.path ?? []) part = part && ScrollMemento._partsOf(part)[number];
    if (!inner || !part?.getClientRects().length) return { element: block, offsetTop: place.offsetTop };
    const { edge, offsetTop } = inner;
    return { element: part, offsetTop: edge === "top" ? offsetTop : offsetTop - part.getBoundingClientRect().height };
  }

  /**
   * Spec: INV-132 (3).
   * Why: The acts are seen in the capture phase, before the handler of a press that jumps.
   * @purity non-pure
   */
  _keep(place: KeptPlace | null): KeptPlace | null {
    this._kept = place;
    if (this._isLettingGo) return place;
    this._isLettingGo = true;
    /** @purity non-pure */
    const letGo = () => {
      this._kept = null;
    };
    for (const type of KEPT_PLACE_ENDERS) window.addEventListener(type, letGo, { capture: true, passive: true });
    return place;
  }

  /** @purity non-pure */
  _restoreBlock(block: BlockPlace) {
    const held = this._heldOf(block);
    if (held) this.restoreAnchor(held, held.element);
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
    if (missing <= ScrollMemento._scrollSearchSpanPx()) return false;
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
    const span = ScrollMemento._scrollSearchSpanPx();
    // Why: Nothing moved, and nothing moves a whole span further either, so the
    // document is at its end that way (when the far try does move, the search
    // below ends on the best try, so the page does not stay there).
    if (Math.abs(bestMiss) >= 0.5 && bestMiss === before) {
      last = request + toward * span;
      if (this._missAfterScroll(element, targetTop, last) === before) return;
    }
    for (const k of indexRange(1, span + 1)) {
      if (Math.abs(bestMiss) < 0.5) break;
      last = request + toward * k;
      const miss = this._missAfterScroll(element, targetTop, last);
      if (Math.abs(miss) < Math.abs(bestMiss)) {
        best = last;
        bestMiss = miss;
      }
      if (miss * toward < 0) break; // Why: The loop stops here, because the request is past the aim.
    }
    if (last !== best) window.scrollTo(window.scrollX, best);
  }

  /**
   * Summary: The method shall return a positive number when the element's top is below targetTop.
   * @purity non-pure
   */
  _missAfterScroll(element: Element | Range, targetTop: number, y: number): number {
    window.scrollTo(window.scrollX, y);
    return element.getBoundingClientRect().top - targetTop;
  }
}

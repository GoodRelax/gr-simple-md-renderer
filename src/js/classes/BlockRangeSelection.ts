import { CONFIG } from "../config.ts";
import { firstInOrder, indexRange } from "../ranges.ts";
import { nextFrame, isTypingTarget, isBeyondDragThreshold } from "../utils.ts";
import { placementNearLine } from "../floatingPlacement.ts";
import { forwardWheel } from "../wheelForwarding.ts";
import type EventTurn from "./EventTurn.ts";
import type MarkdownRenderer from "./MarkdownRenderer.ts";

const RANGE_MESSAGES = CONFIG.messages.blockRange;

const RANGE_CLASS = "md-block-range";

const STROKE = 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

// Why: Icons are inlined in each button as the palette's (spec 5.15.3), with no <use>, because a user-written id in the preview must not change them.
const ICONS: Record<string, string> = {
  delete: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/></svg>`,
  cut: `<svg viewBox="0 0 24 24" ${STROKE}><circle cx="6.5" cy="17.5" r="3"/><circle cx="17.5" cy="17.5" r="3"/><path d="M8.6 15.4L19 3.5M15.4 15.4L5 3.5"/></svg>`,
  copy: `<svg viewBox="0 0 24 24" ${STROKE}><rect x="8.5" y="8" width="11.5" height="13" rx="1.5"/><path d="M15.5 8V4.5A1.5 1.5 0 0 0 14 3H5.5A1.5 1.5 0 0 0 4 4.5V15a1.5 1.5 0 0 0 1.5 1.5h3"/></svg>`,
  check: `<svg viewBox="0 0 24 24" ${STROKE}><path d="M5 12.5l4.5 4.5L19 7.5" stroke-width="2.2"/></svg>`,
};

const KINDS = ["delete", "cut", "copy"];

// Spec: INV-74 (1).
// Summary: A selection end in one of these shall make no range (ruling U5): an editor, a cell, a gap editor or another text entry.
const ENTRY_SELECTOR = "textarea, input, select, .md-block-editing, .md-block-gap";

/** Summary: The type shall hold the top-level blocks a selection touches, by id. */
export type BlockRange = { kind: "blockRange"; firstId: number; lastId: number };

/** Summary: The type shall hold one end of a selection. */
type SelectionPoint = { node: Node; offset: number };

/** Summary: The type shall hold a range as indices into the renderer's list of block wrappers. */
type RangeIndices = { wrappers: ReadonlyArray<HTMLElement>; first: number; last: number };

/** Summary: The type shall hold a range found from the selection, with the end point the bar goes under. */
type FoundRange = RangeIndices & { end: SelectionPoint | null };

export type BlockRangeHost = {
  turn: EventTurn;
  canSelect: () => boolean;
  isPaletteNode: (node: Node) => boolean;
  onRangeChanged: (range: BlockRange | null) => void;
  onActionRequested: (kind: string, range: BlockRange) => void;
};

/**
 * Summary: The function shall tell whether the node holds something a reader sees: text that is not only white space, or an element other than a table's tab (a control).
 * @purity semi-pure-mutable
 */
function hasContent(node: Node, isTab: (node: Node) => boolean): boolean {
  if (node.nodeType === Node.TEXT_NODE) return (node as Text).data.trim() !== "";
  return node.nodeType === Node.ELEMENT_NODE && !isTab(node);
}

/**
 * Summary: The function shall tell whether nothing a reader sees lies between the start of wrapper and the point (container, offset), or with after true between the point and the end of wrapper, so the point is at the very start (end) of the block.
 * @purity semi-pure-mutable
 */
function isAtEdge(wrapper: Element, container: Node, offset: number, after: boolean, isTab: (node: Node) => boolean): boolean {
  if (container.nodeType === Node.TEXT_NODE) {
    const part = after ? (container as Text).data.slice(offset) : (container as Text).data.slice(0, offset);
    if (part.trim() !== "") return false;
  } else {
    const children = [...container.childNodes];
    const part = after ? children.slice(offset) : children.slice(0, offset);
    if (part.some((child) => hasContent(child, isTab))) return false;
  }
  for (let node = container as Node | null; node && node !== wrapper; node = node.parentNode as Node | null) {
    for (let s = after ? node.nextSibling : node.previousSibling; s; s = after ? s.nextSibling : s.previousSibling) {
      if (hasContent(s, isTab)) return false;
    }
  }
  return true;
}

/**
 * Spec: INV-74, INV-41, INV-34, INV-36, 11-c.
 * Why: Owner rulings D1 to D14 decided the block range.
 * Summary: The bar's buttons shall only ask host.onActionRequested(kind, range), and 11-c does the work.
 * Why: selectionchange, scrolls and resizes can come many times a frame, so they are gathered and update() runs once per frame at most.
 * Why: An end outside every block goes inward to the next block (U2, U4), so that no more is deleted than the selection shows.
 * Why: The bar under a drag would stop the selection, so the frame follows and the bar waits for the release.
 * Why: Only the blocks within a screen of the viewport get the frame (it follows the scroll), so Ctrl+A on 1 MB frames a screen, not some 24,000 blocks.
 * Why: The release of a mouse drag (it moved past CONFIG.pan.activationThresholdPx) that started in the preview and left a selection there, in editModeIdle at the release, has its default stopped, because Edge then shows no mini menu, which would take the next key (Delete) from the page (owner ruling S1, 2026-10-25). A click keeps its default, also on the selected text, where the browser clears the selection on release.
 * Why: The bar is one element on the body (position: fixed), never in the preview, whose children the renderer owns (as BlockGapInsert).
 * Why: The bar is outside the preview, so the browser would not scroll the preview on a wheel turn over the bar; forwardWheel does it (as on the gap line, AQ8).
 */
export default class BlockRangeSelection {
  declare preview: HTMLElement;
  declare blockLocator: MarkdownRenderer;
  declare host: BlockRangeHost;
  declare requestFrame: (fn: () => void) => void;
  declare _modifier: string;
  declare _isEnabled: boolean;
  declare _isUpdateScheduled: boolean;
  declare _range: BlockRange | null;
  declare _marked: { wrappers: ReadonlyArray<HTMLElement>; first: number; last: number } | null;
  declare _bar: HTMLElement | null;
  declare _buttons: Record<string, HTMLButtonElement> | null;
  declare _press: { button: HTMLButtonElement; kind: string; range: BlockRange } | null;
  declare _copiedTimer: number | null;
  declare _isPointerHeld: boolean;
  declare _mousePress: { x: number; y: number; isDrag: boolean } | null;
  declare _onChange: () => void;
  declare _onPointerDown: (e: PointerEvent) => void;
  declare _onMouseUp: (e: MouseEvent) => void;
  declare _onPointerUp: () => void;
  declare _onPointerMove: (e: PointerEvent) => void;
  declare _onBarPress: (e: PointerEvent) => void;
  declare _onBarRelease: (e: PointerEvent) => void;
  declare _onBarCancel: () => void;
  declare _keepSelection: (e: Event) => void;
  declare _onBarWheel: (e: WheelEvent) => boolean;

  /** @purity non-pure */
  constructor(
    preview: HTMLElement,
    blockLocator: MarkdownRenderer,
    host: BlockRangeHost,
    options: { isApple?: boolean; requestFrame?: (fn: () => void) => void } = {},
  ) {
    this.preview = preview;
    this.blockLocator = blockLocator;
    this.host = host;
    this.requestFrame = options.requestFrame ?? nextFrame;
    this._modifier = options.isApple ? CONFIG.messages.palette.modifier.apple : CONFIG.messages.palette.modifier.other;
    this._isEnabled = false;
    this._isUpdateScheduled = false;
    this._range = null; // Summary: The field shall hold the range update() last showed, {kind: "blockRange", firstId, lastId}, or null.
    this._marked = null; // Summary: The field shall hold the wrappers with the frame, as {wrappers, first, last}.
    this._bar = null;
    this._buttons = null;
    this._press = null; // Summary: The field shall hold the { button, kind, range } of a press on the bar.
    this._copiedTimer = null;
    this._isPointerHeld = false; // Why: The bar waits for the release of a mouse drag that is making the selection.
    this._mousePress = null; // Summary: The field shall hold a main-button mouse press in the preview until its mouseup, as {x, y, isDrag}.
    this._onChange = this.host.turn.entry(() => this._schedule());
    /** @purity non-pure */
    this._onPointerDown = this.host.turn.entry((e: PointerEvent) => this._handlePointerDown(e));
    /** @purity non-pure */
    this._onMouseUp = this.host.turn.entry((e: MouseEvent) => this._handleMouseUp(e));
    /** @purity non-pure */
    this._onPointerUp = this.host.turn.entry(() => this._handlePointerUp());
    /** @purity non-pure */
    this._onPointerMove = this.host.turn.entry((e: PointerEvent) => this._handlePointerMove(e));
    /** @purity non-pure */
    this._onBarPress = this.host.turn.entry((e: PointerEvent) => this._handleBarPress(e));
    /** @purity non-pure */
    this._onBarRelease = this.host.turn.entry((e: PointerEvent) => this._handleBarRelease(e));
    /** @purity non-pure */
    this._onBarCancel = this.host.turn.entry(() => {
      this._press = null;
    });
    /** @purity non-pure */
    this._keepSelection = this.host.turn.entry((e: Event) => e.preventDefault()); // Why: A press on the bar keeps the selection and the focus.
    /** @purity non-pure */
    this._onBarWheel = this.host.turn.entry((e: WheelEvent) => forwardWheel(e, this.preview)); // Why: The bar is on the body, so the turn goes to the preview.
  }

  // Section: Queries (semi-pure-mutable: they read the selection and the layout, and change nothing)

  /**
   * Summary: The method shall return the range the selection makes now, read again, or null (none, edit mode off or busy, or the focus in a text entry), and show nothing.
   * @purity semi-pure-mutable
   */
  readRange(): BlockRange | null {
    const found = this._findRange();
    return found ? this._readRangeIds(found) : null;
  }

  /** @purity semi-pure-mutable */
  hasRange(): boolean {
    return this._range !== null;
  }

  /** @purity semi-pure-mutable */
  isBarNode(node: EventTarget | null): boolean {
    return this._bar !== null && node instanceof Node && this._bar.contains(node);
  }

  /**
   * Why: One test serves the range and the release of a drag, so both agree on "some text is selected in the preview".
   * Summary: The method shall return the ends of the selection when it is not empty and touches the preview, else null.
   * @purity semi-pure-mutable
   */
  _readSelectionInPreview(): { start: SelectionPoint; end: SelectionPoint } | null {
    const selection = window.getSelection();
    const isNothingSelected = !selection || selection.rangeCount === 0 || selection.isCollapsed;
    if (isNothingSelected) return null;
    const head = selection.getRangeAt(0);
    const tail = selection.getRangeAt(selection.rangeCount - 1); // Why: Firefox makes one range per table cell, so the end is in the last range.
    const whole = document.createRange();
    whole.setStart(head.startContainer, head.startOffset);
    whole.setEnd(tail.endContainer, tail.endOffset);
    if (!whole.intersectsNode(this.preview)) return null;
    return { start: { node: head.startContainer, offset: head.startOffset }, end: { node: tail.endContainer, offset: tail.endOffset } };
  }

  /**
   * Summary: The method shall tell whether the press became a drag: the point is past the threshold, or an earlier move was (BlockEditController looks at the release only).
   * @purity pure
   */
  _isDragFrom(press: { x: number; y: number; isDrag: boolean }, point: { clientX: number; clientY: number }): boolean {
    return press.isDrag || isBeyondDragThreshold(press, { x: point.clientX, y: point.clientY });
  }

  /** @purity semi-pure-mutable */
  _findRange(): FoundRange | null {
    const canSelectBlocks = this._isEnabled && this.host.canSelect() && !isTypingTarget(document.activeElement);
    if (!canSelectBlocks) return null;
    const ends = this._readSelectionInPreview();
    if (!ends) return null;
    let { start, end } = ends;
    if (this._isExcludedEnd(start.node) || this._isExcludedEnd(end.node)) return null;
    const preview = this.preview;
    // Why: Only the part in the preview counts (U4: Ctrl+A).
    if (!preview.contains(start.node)) start = { node: preview, offset: 0 };
    let isEndInBlock = true;
    if (!preview.contains(end.node)) {
      end = { node: preview, offset: preview.childNodes.length };
      isEndInBlock = false;
    }
    const wrappers = this.blockLocator.getBlockElements();
    const first = this._findEdgeIndex(wrappers, start, true).index;
    const last = this._findEdgeIndex(wrappers, end, false);
    const hasNoBlock = first < 0 || last.index < first || last.index >= wrappers.length;
    if (hasNoBlock) return null;
    return { wrappers, first, last: last.index, end: isEndInBlock && !last.rounded ? end : null };
  }

  /** @purity semi-pure-mutable */
  _readRangeIds(found: RangeIndices): BlockRange {
    return {
      kind: "blockRange",
      firstId: this.blockLocator.findBlockIdAt(found.wrappers[found.first]) as number,
      lastId: this.blockLocator.findBlockIdAt(found.wrappers[found.last]) as number,
    };
  }

  /** @purity semi-pure-mutable */
  _isExcludedEnd(node: Node): boolean {
    const el = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement) as HTMLElement | null;
    if (!el) return false;
    if (this.isBarNode(el) || this.host.isPaletteNode(el)) return true;
    return el.isContentEditable === true || el.closest(ENTRY_SELECTOR) !== null;
  }

  /**
   * Summary: The method shall return the block index one end of the selection stands for, moving the start forward and the end backward when it is not in a block or at the very edge of one (U2: inward), with rounded telling that it moved.
   * @purity semi-pure-mutable
   */
  _findEdgeIndex(
    wrappers: ReadonlyArray<HTMLElement>,
    point: SelectionPoint,
    isStart: boolean,
  ): { index: number; rounded: boolean } {
    const preview = this.preview;
    if (point.node === preview) {
      const child = isStart ? preview.childNodes[point.offset] : preview.childNodes[point.offset - 1];
      return { index: this._findNearestWrapper(wrappers, child ?? null, isStart), rounded: true };
    }
    let child = point.node as HTMLElement;
    while (child.parentNode !== preview) child = child.parentNode as HTMLElement;
    const index = wrappers.indexOf(child);
    if (index < 0) return { index: this._findNearestWrapper(wrappers, child, isStart), rounded: true };
    /** @purity semi-pure-mutable */
    const isTab = (node: Node) => this.blockLocator.isTableTab(node);
    if (isAtEdge(child, point.node, point.offset, isStart, isTab)) return { index: isStart ? index + 1 : index - 1, rounded: true };
    return { index, rounded: false };
  }

  /**
   * Summary: The method shall return, by a binary search, the index of the first wrapper at or after a child of the preview (forward) or the last at or before it (backward), where a null child is the end of the preview (forward) or its start (backward).
   * @purity semi-pure-mutable
   * @returns an index; wrappers.length or -1 when there is none
   */
  _findNearestWrapper(wrappers: ReadonlyArray<HTMLElement>, child: Node | null, forward: boolean): number {
    if (child === null) return forward ? wrappers.length : -1;
    /** @purity semi-pure-mutable */
    const next = firstInOrder(0, wrappers.length, (index) => {
      const wrapper = wrappers[index];
      return wrapper === child || (child.compareDocumentPosition(wrapper) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    });
    if (forward) return next;
    return wrappers[next] === child ? next : next - 1;
  }

  /**
   * Summary: The method shall return the part of first..last that gets the frame: the wrappers within one screen above and below the viewport (by a binary search over their boxes, in order), and all of them without layout (every box at 0).
   * @purity semi-pure-mutable
   */
  _findFramedPart(found: RangeIndices): { first: number; last: number } {
    const { wrappers } = found;
    const reach = window.innerHeight;
    /** @purity semi-pure-mutable */
    const findFirstWhere = (test: (box: DOMRect) => boolean) =>
      firstInOrder(found.first, found.last + 1, (index) => test(wrappers[index].getBoundingClientRect()));
    const first = findFirstWhere((box) => box.bottom >= -reach);
    const last = findFirstWhere((box) => box.top > 2 * reach) - 1;
    return last < first ? { first, last: first - 1 } : { first, last };
  }

  /**
   * Summary: The method shall return the line the selection ends on: the box of its end point, or, when the end was moved to a block edge (or has no box), the bottom of the last block in the range.
   * @purity semi-pure-mutable
   */
  _measureEndLine(end: SelectionPoint | null, lastWrapper: HTMLElement): { x: number; top: number; bottom: number } {
    const rect = end ? this._measurePointRect(end) : null;
    if (rect) return { x: rect.left, top: rect.top, bottom: rect.bottom };
    const box = lastWrapper.getBoundingClientRect();
    return { x: box.left + Math.min(box.width, 2 * CONFIG.edit.blockRangeBarMarginPx), top: box.bottom, bottom: box.bottom };
  }

  /**
   * Summary: The method shall return the box of the line at a selection point, or null (no layout, or no box).
   * @purity semi-pure-mutable
   */
  _measurePointRect(point: SelectionPoint): DOMRect | null {
    const r = document.createRange();
    if (typeof r.getClientRects !== "function") return null;
    r.setStart(point.node, point.offset);
    r.collapse(true);
    let rects = r.getClientRects();
    const hasCharacterBefore = point.node.nodeType === Node.TEXT_NODE && point.offset > 0;
    if (rects.length === 0 && hasCharacterBefore) {
      // Why: A collapsed point at a line end may have no box, so the character before it gives the box.
      r.setStart(point.node, point.offset - 1);
      r.setEnd(point.node, point.offset);
      rects = r.getClientRects();
    }
    const rect = rects.length > 0 ? rects[rects.length - 1] : null;
    return rect && rect.height > 0 ? rect : null;
  }

  /** @purity semi-pure-mutable */
  _findButtonKindAt(node: EventTarget | null): string | null {
    if (!(node instanceof Node)) return null;
    return KINDS.find((kind) => (this._buttons as Record<string, HTMLButtonElement>)[kind].contains(node)) ?? null;
  }

  // Section: Commands (non-pure)

  /**
   * @purity non-pure
   */
  enable() {
    if (this._isEnabled) return;
    this._isEnabled = true;
    document.addEventListener("selectionchange", this._onChange);
    document.addEventListener("pointerdown", this._onPointerDown, true);
    document.addEventListener("pointerup", this._onPointerUp, true);
    document.addEventListener("pointercancel", this._onPointerUp, true);
    document.addEventListener("mouseup", this._onMouseUp, true);
    document.addEventListener("pointermove", this._onPointerMove, { capture: true, passive: true });
    this.preview.addEventListener("scroll", this._onChange, { passive: true });
    window.addEventListener("scroll", this._onChange, { passive: true });
    window.addEventListener("resize", this._onChange);
    this._schedule();
  }

  /**
   * Why: The browser's selection stays after edit mode ended, because outside edit mode it is the browser's own.
   * Summary: The method shall take away the frame, the bar and the listeners when edit mode ends.
   * @purity non-pure
   */
  disable() {
    if (!this._isEnabled) return;
    this._isEnabled = false;
    document.removeEventListener("selectionchange", this._onChange);
    document.removeEventListener("pointerdown", this._onPointerDown, true);
    document.removeEventListener("pointerup", this._onPointerUp, true);
    document.removeEventListener("pointercancel", this._onPointerUp, true);
    document.removeEventListener("mouseup", this._onMouseUp, true);
    document.removeEventListener("pointermove", this._onPointerMove, true);
    this._isPointerHeld = false;
    this._mousePress = null;
    this.preview.removeEventListener("scroll", this._onChange);
    window.removeEventListener("scroll", this._onChange);
    window.removeEventListener("resize", this._onChange);
    this.reset();
  }

  /**
   * @purity non-pure
   */
  update() {
    this._apply(this._findRange());
  }

  /**
   * @purity non-pure
   */
  reset() {
    this._apply(null);
  }

  /**
   * Spec: INV-74 (3).
   * @purity non-pure
   */
  clearSelection() {
    window.getSelection()?.removeAllRanges();
    this.reset();
  }

  /**
   * Summary: The method shall show a check on the Copy button for a moment (D11, U3), as the diagrams' copy buttons show their message (CONFIG.ui.copyFeedbackDuration), and make the bar if no frame has shown it yet.
   * @purity non-pure
   */
  showCopied() {
    const button = this._barElement() && (this._buttons as Record<string, HTMLButtonElement>).copy;
    clearTimeout(this._copiedTimer as number | undefined);
    button.innerHTML = ICONS.check; // Why: ICONS holds only static markup, so setting innerHTML is safe.
    button.classList.add("is-copied");
    /** @purity non-pure */
    this._copiedTimer = setTimeout(this.host.turn.entry(() => {
      button.innerHTML = ICONS.copy;
      button.classList.remove("is-copied");
    }), CONFIG.ui.copyFeedbackDuration);
  }

  /**
   * @purity non-pure
   */
  _schedule() {
    if (this._isUpdateScheduled) return;
    this._isUpdateScheduled = true;
    /** @purity non-pure */
    this.requestFrame(this.host.turn.entry(() => {
      this._isUpdateScheduled = false;
      this.update();
    }));
  }

  /**
   * Summary: The method shall show the frame and the bar for found (or neither) and tell the host when the range changed.
   * Why: The layout is read (the bar's place, the framed part) before any class changes, so that the read does not force the browser to work out the new styles first.
   * @purity non-pure
   */
  _apply(found: FoundRange | null) {
    // Why: While the mouse still drags, the bar would come under it and stop the selection.
    if (found && !this._isPointerHeld) this._showBar(found, found.wrappers[found.last]);
    else this._hideBar();
    this._mark(found ? { wrappers: found.wrappers, ...this._findFramedPart(found) } : null);
    const previous = this._range;
    this._range = found ? this._readRangeIds(found) : null;
    const changed = previous?.firstId !== this._range?.firstId || previous?.lastId !== this._range?.lastId;
    if (changed) this.host.onRangeChanged(this._range);
  }

  /**
   * Why: On the same list only the wrappers that come or go change, because a drag grows the range a little each frame and a scroll moves the framed part.
   * @purity non-pure
   */
  _mark(next: RangeIndices | null) {
    const old = this._marked;
    const isMarkedAlready = old && next && old.wrappers === next.wrappers && old.first === next.first && old.last === next.last;
    if (isMarkedAlready) return;
    const isSameList = old !== null && next !== null && old.wrappers === next.wrappers;
    /** @purity pure */
    const isIn = (part: { first: number; last: number } | null, i: number) => isSameList && i >= (part as { first: number; last: number }).first && i <= (part as { first: number; last: number }).last;
    if (old) for (const i of indexRange(old.first, old.last + 1)) if (!isIn(next, i)) old.wrappers[i].classList.remove(RANGE_CLASS);
    if (next) for (const i of indexRange(next.first, next.last + 1)) if (!isIn(old, i)) next.wrappers[i].classList.add(RANGE_CLASS);
    this._marked = next;
  }

  /**
   * Spec: INV-74 (2).
   * @purity non-pure
   */
  _showBar(found: { end: SelectionPoint | null }, lastWrapper: HTMLElement) {
    const bar = this._barElement();
    bar.hidden = false;
    const line = this._measureEndLine(found.end, lastWrapper);
    const view = { width: document.documentElement.clientWidth || window.innerWidth, height: window.innerHeight };
    const size = { width: bar.offsetWidth, height: bar.offsetHeight };
    const at = placementNearLine(line, size, view, CONFIG.edit.blockRangeBarGapPx, CONFIG.edit.blockRangeBarMarginPx);
    bar.style.left = `${at.left}px`;
    bar.style.top = `${at.top}px`;
  }

  /**
   * @purity non-pure
   */
  _hideBar() {
    if (this._bar) this._bar.hidden = true;
  }

  /** @purity non-pure */
  _barElement(): HTMLElement {
    if (this._bar) return this._bar;
    const bar = document.createElement("div");
    bar.className = "grsmd-block-range-bar";
    bar.setAttribute("role", "toolbar");
    bar.setAttribute("aria-label", RANGE_MESSAGES.bar);
    bar.hidden = true;
    const labels: Record<string, string> = { delete: RANGE_MESSAGES.delete, cut: RANGE_MESSAGES.cut(this._modifier), copy: RANGE_MESSAGES.copy(this._modifier) };
    this._buttons = {};
    for (const kind of KINDS) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "grsmd-block-range-btn";
      button.title = labels[kind];
      button.setAttribute("aria-label", labels[kind]);
      button.tabIndex = -1; // Why: The button never takes the keyboard focus, as the palette (INV-53).
      button.innerHTML = ICONS[kind]; // Why: ICONS holds only static markup, so setting innerHTML is safe.
      bar.appendChild(button);
      this._buttons[kind] = button;
    }
    bar.addEventListener("pointerdown", this._onBarPress);
    bar.addEventListener("mousedown", this._keepSelection);
    bar.addEventListener("touchstart", this._keepSelection, { passive: false });
    bar.addEventListener("pointerup", this._onBarRelease);
    bar.addEventListener("pointercancel", this._onBarCancel);
    // Why: Not passive, because the turn is taken over when the preview scrolls (as the gap line, AQ8).
    bar.addEventListener("wheel", this._onBarWheel, { passive: false });
    document.body.appendChild(bar);
    this._bar = bar;
    return bar;
  }

  /**
   * Spec: INV-74 (2).
   * @purity non-pure
   */
  _handlePointerDown(e: PointerEvent) {
    this._mousePress = null; // Why: Any press ends the last one, whose mouseup may never have come (L1).
    const canStartDrag = e.pointerType === "mouse" && e.button === 0 && !this.isBarNode(e.target);
    if (!canStartDrag) return;
    this._isPointerHeld = true;
    if (e.target instanceof Node && this.preview.contains(e.target)) this._mousePress = { x: e.clientX, y: e.clientY, isDrag: false };
    this._hideBar();
  }

  /**
   * Spec: INV-74 (2), INV-30.
   * Why: Owner ruling S1: no Edge mini menu after a drag that selected in the preview; editModeIdle is read at the release because the press may have closed an open editor.
   * @purity non-pure
   */
  _handleMouseUp(e: MouseEvent) {
    const press = this._mousePress;
    this._mousePress = null;
    const isEndOfSelecting = press && e.button === 0 && this.host.canSelect();
    if (!isEndOfSelecting) return;
    if (this._isDragFrom(press, e) && this._readSelectionInPreview()) e.preventDefault();
  }

  /** @purity non-pure */
  _handlePointerUp() {
    if (!this._isPointerHeld) return;
    this._isPointerHeld = false;
    this._schedule();
  }

  /**
   * Why: A release outside the window may never arrive, so a move with no button held ends the drag too.
   * @purity non-pure
   */
  _handlePointerMove(e: PointerEvent) {
    const isReleaseMissed = this._isPointerHeld && e.pointerType === "mouse" && e.buttons === 0;
    if (isReleaseMissed) this._handlePointerUp();
    const press = this._mousePress;
    const isDragging = press && e.pointerType === "mouse" && this._isDragFrom(press, e);
    if (isDragging) press.isDrag = true;
  }

  /**
   * Spec: INV-74 (1).
   * Why: A press on a button reads the range again and keeps it for the release, because a touch may take the selection away before it.
   * @purity non-pure
   */
  _handleBarPress(e: PointerEvent) {
    e.preventDefault();
    const kind = this._findButtonKindAt(e.target);
    const range = kind && e.button === 0 ? this.readRange() : null;
    this._press = range ? { kind: kind as string, button: (this._buttons as Record<string, HTMLButtonElement>)[kind as string], range } : null;
  }

  /** @purity non-pure */
  _handleBarRelease(e: PointerEvent) {
    const press = this._press;
    this._press = null;
    if (!press) return;
    // Why: A touch keeps the pressed element as the target, so the code asks where it was released.
    const over = typeof document.elementFromPoint === "function" ? document.elementFromPoint(e.clientX, e.clientY) : e.target;
    if (!(over instanceof Node) || !press.button.contains(over)) return;
    e.preventDefault();
    this.host.onActionRequested(press.kind, press.range);
  }
}

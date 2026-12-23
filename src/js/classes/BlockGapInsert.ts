import { CONFIG } from "../config.ts";
import { firstInOrder } from "../ranges.ts";
import { nextFrame } from "../utils.ts";
import { forwardWheel } from "../wheelForwarding.ts";
import type EventTurn from "./EventTurn.ts";
import type MarkdownRenderer from "./MarkdownRenderer.ts";

// Summary: The constant shall be the room left between the end of the line and a table's tab.
// Provisional: OPI-8
const TAB_MARGIN_PX = 8;

// Spec: INV-29.
// Why: These targets keep a press for themselves, so the line is not shown over them.
const CONTROL_SELECTOR = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "summary",
  "[role=button]",
  ".external-image-placeholder",
  ".plantuml-pending",
  ".diagram-copy-btn",
].join(", ");

/** Summary: A null afterBlockId shall mean the start of the document, and a null beforeBlockId its end. */
export type GapTarget = { kind: "gap"; afterBlockId: number | null; beforeBlockId: number | null };

/** Spec: 3.2. */
export type BlockGapHost = { turn: EventTurn; onGapChosen: (target: GapTarget) => void; isSuppressed: () => boolean };

type GapZone = GapTarget & { top: number; bottom: number; line: number };

export type GapShown = GapZone & { left: number; width: number };

/**
 * Spec: INV-73, INV-51, INV-74.
 * Why: Owner ruling B1 puts a gap before the first block and after the last one too.
 * Why: The line is one element on the body (position: fixed), never in the preview, whose children the renderer owns.
 * Why: The blocks are found by a binary search over the renderer's list, made again only when the document changes, because a 1 MB document has some 9,000 blocks; the mouse is followed once per frame at most.
 */
export default class BlockGapInsert {
  declare preview: HTMLElement;
  declare blockLocator: MarkdownRenderer;
  declare host: BlockGapHost;
  declare requestFrame: (fn: () => void) => void;
  declare _move: { x: number; y: number; over: boolean } | null;
  declare _isMoveScheduled: boolean;
  declare _line: HTMLElement | null;
  declare _shown: GapShown | null;
  declare _isPressed: boolean;
  declare _isEnabled: boolean;
  declare _onPointerMove: (e: PointerEvent) => void;
  declare _onScroll: () => void;
  declare _onLineClick: (e: MouseEvent) => void;
  declare _onLineWheel: (e: WheelEvent) => void;
  declare _onLinePress: (e: PointerEvent) => void;

  /**
   * @param blockLocator - getBlockElements(), findBlockIdAt(), isTableTab()
   * @param options - the mouse is followed once per frame
   * @purity non-pure
   */
  constructor(
    preview: HTMLElement,
    blockLocator: MarkdownRenderer,
    host: BlockGapHost,
    options: { requestFrame?: (fn: () => void) => void } = {},
  ) {
    this.preview = preview;
    this.blockLocator = blockLocator;
    this.host = host;
    this.requestFrame = options.requestFrame ?? nextFrame;
    this._move = null; // Summary: The field shall hold the last mouse move not followed yet: {x, y, over}.
    this._isMoveScheduled = false;
    this._line = null;
    this._shown = null;
    this._isPressed = false; // Summary: The field shall be true when a press began on the line, so its click inserts.
    this._isEnabled = false;
    /** @purity non-pure */
    this._onPointerMove = this.host.turn.entry((e: PointerEvent) => this._handlePointerMove(e));
    this._onScroll = this.host.turn.entry(() => this.hide());
    /** @purity non-pure */
    this._onLineClick = this.host.turn.entry((e: MouseEvent) => this._handleLineClick(e));
    /** @purity non-pure */
    this._onLineWheel = this.host.turn.entry((e: WheelEvent) => this._handleLineWheel(e));
    /** @purity non-pure */
    this._onLinePress = this.host.turn.entry((e: PointerEvent) => {
      if (e.button !== 0) return; // Why: Only the main button ends in a click.
      this._isPressed = true;
      this._move = null; // Why: The press keeps the line, so a move before it is stale.
    });
  }

  /**
   * @purity non-pure
   */
  enable() {
    if (this._isEnabled) return;
    this._isEnabled = true;
    document.addEventListener("pointermove", this._onPointerMove, { passive: true });
    this.preview.addEventListener("scroll", this._onScroll, { passive: true });
    window.addEventListener("scroll", this._onScroll, { passive: true });
  }

  /**
   * @purity non-pure
   */
  disable() {
    if (!this._isEnabled) return;
    this._isEnabled = false;
    document.removeEventListener("pointermove", this._onPointerMove);
    this.preview.removeEventListener("scroll", this._onScroll);
    window.removeEventListener("scroll", this._onScroll);
    this._move = null;
    this.hide();
  }

  /** @purity semi-pure-mutable */
  isLineNode(node: Node | null): boolean {
    return this._line !== null && node instanceof Node && this._line.contains(node);
  }

  /**
   * Spec: INV-73 (1).
   * Summary: The method shall return the gap at a point of the viewport, or null away from every gap, over a table's tab, a control or anything else covering the preview, while blocks are selected, and outside edit mode.
   * Why: A gap next to an open gap editor has none, because that editor is the insert.
   * @purity semi-pure-mutable
   */
  gapAt(x: number, y: number): GapShown | null {
    if (!this._isEnabled || this.host.isSuppressed()) return null;
    const area = this.preview.getBoundingClientRect();
    const style = getComputedStyle(this.preview);
    const left = area.left + parseFloat(style.paddingLeft || "0");
    const right = area.right - parseFloat(style.paddingRight || "0");
    const isOutside = x < left || x > right || y < area.top || y > area.bottom;
    if (isOutside) return null;
    const wrappers = this._solidElements();
    if (wrappers.length === 0) return null;
    const below = firstInOrder(0, wrappers.length, (index) => wrappers[index].getBoundingClientRect().top > y);
    for (const k of [below, below - 1]) {
      if (k < 0 || k > wrappers.length) continue;
      const zone = this._zone(wrappers, k, area);
      const isInZone = zone && y >= zone.top && y <= zone.bottom;
      if (isInZone) {
        // Spec: INV-29 (b).
        // Why: A table's tab sits in the gap above it, so the line stops short of it and the tab stays the tab's.
        const tab = k < wrappers.length ? this._tableTab(wrappers[k]) : null;
        const end = tab ? Math.min(right, tab.getBoundingClientRect().left - TAB_MARGIN_PX) : right;
        if (x > end || this._isOverControl(x, y)) return null;
        return { ...zone, left, width: Math.max(end - left, 0) };
      }
    }
    return null;
  }

  /**
   * @purity non-pure
   * @param target - from gapAt()
   */
  show(target: GapShown) {
    const line = this._lineElement();
    line.style.left = `${target.left}px`;
    line.style.width = `${target.width}px`;
    line.style.top = `${target.top}px`;
    line.style.height = `${Math.max(target.bottom - target.top, 1)}px`;
    line.style.setProperty("--grsmd-gap-line", `${target.line - target.top}px`);
    line.hidden = false;
    this._shown = target;
  }

  /**
   * @purity non-pure
   */
  hide() {
    if (this._line) this._line.hidden = true;
    this._shown = null;
    this._isPressed = false;
    this._move = null; // Why: A move before the hide must not show the line again.
  }

  /** @purity semi-pure-mutable */
  shownGap(): GapShown | null {
    return this._shown;
  }

  // Section: internals

  /**
   * Summary: The method shall return the block wrappers in order with an open gap editor among them, whose id is null so that the gaps next to it are not offered.
   * @purity semi-pure-mutable
   */
  _solidElements(): ReadonlyArray<HTMLElement> {
    const wrappers = this.blockLocator.getBlockElements();
    const gapEditor = this.preview.querySelector(":scope > .md-block-gap");
    if (!gapEditor) return wrappers;
    // Why: The renderer's list is shared, so the result is a copy with the gap editor in it.
    const index = wrappers.findIndex((w) => gapEditor.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING);
    const at = index < 0 ? wrappers.length : index;
    return [...wrappers.slice(0, at), gapEditor as HTMLElement, ...wrappers.slice(at)];
  }

  /** @purity semi-pure-mutable */
  _zone(elements: ReadonlyArray<HTMLElement>, k: number, area: DOMRect): GapZone | null {
    const hit = CONFIG.edit.gapHitPx;
    const above = k > 0 ? elements[k - 1] : null;
    const below = k < elements.length ? elements[k] : null;
    const isBesideGapEditor = (above && !this._isBlock(above)) || (below && !this._isBlock(below));
    if (isBesideGapEditor) return null;
    const a = above?.getBoundingClientRect() ?? null;
    const b = below?.getBoundingClientRect() ?? null;
    const upper = a ? a.bottom : Math.max(area.top, (b as DOMRect).top - 2 * hit);
    const lower = b ? b.top : Math.min(area.bottom, (a as DOMRect).bottom + 2 * hit);
    const line = (upper + lower) / 2;
    /** @purity semi-pure-mutable */
    const into = (rect: DOMRect | null, el: HTMLElement | null) => (rect && !(el as HTMLElement).classList.contains("md-block-editing") ? Math.min(hit / 2, rect.height / 4) : 0);
    // Spec: INV-73 (1).
    const top = Math.max(Math.min(upper, line - hit), upper - into(a, above));
    const bottom = Math.min(Math.max(lower, line + hit), lower + into(b, below));
    return {
      kind: "gap",
      afterBlockId: above ? this.blockLocator.findBlockIdAt(above) : null,
      beforeBlockId: below ? this.blockLocator.findBlockIdAt(below) : null,
      top: Math.max(top, area.top),
      bottom: Math.min(bottom, area.bottom),
      line,
    };
  }

  /** @purity semi-pure-mutable */
  _isBlock(el: HTMLElement): boolean {
    return this.blockLocator.findBlockIdAt(el) !== null;
  }

  /**
   * Summary: The method shall return true when the topmost element at the point under the line is a control of the preview (CONTROL_SELECTOR, or a table's tab) or is not in the preview at all (the top bar over the preview in a touch layout, the palette).
   * @purity semi-pure-mutable
   */
  _isOverControl(x: number, y: number): boolean {
    if (typeof document.elementsFromPoint !== "function") return false;
    for (const el of document.elementsFromPoint(x, y)) {
      if (this.isLineNode(el)) continue;
      if (el === this.preview) return false;
      if (!this.preview.contains(el)) return true;
      return el.closest(CONTROL_SELECTOR) !== null || this.blockLocator.isTableTab(el);
    }
    return false;
  }

  /**
   * Why: The tab is known by reference, because an element of the user's document can carry the same class.
   * @purity semi-pure-mutable
   */
  _tableTab(wrapper: HTMLElement): HTMLElement | null {
    for (const child of wrapper.children) if (this.blockLocator.isTableTab(child)) return child as HTMLElement;
    return null;
  }

  /** @purity non-pure */
  _lineElement(): HTMLElement {
    if (this._line) return this._line;
    const line = document.createElement("div");
    line.className = "grsmd-gap-insert";
    line.title = CONFIG.messages.edit.gapInsert;
    line.hidden = true;
    const plus = document.createElement("span");
    plus.className = "grsmd-gap-insert-plus";
    plus.textContent = "+";
    line.appendChild(plus);
    line.addEventListener("pointerdown", this._onLinePress);
    line.addEventListener("click", this._onLineClick);
    // Why: The listener is not passive (AQ8), because the turn is taken over when the preview scrolls.
    line.addEventListener("wheel", this._onLineWheel, { passive: false });
    document.body.appendChild(line);
    this._line = line;
    return line;
  }

  /**
   * Spec: INV-51.
   * Why: While a button is held (a press on the line, a selection being made) the line stays as it is, so the press on it ends in its click.
   * @purity non-pure
   */
  _handlePointerMove(e: PointerEvent) {
    if (e.pointerType !== "mouse" || e.buttons !== 0) return;
    const over = e.target instanceof Node && (this.preview.contains(e.target) || this.isLineNode(e.target));
    this._move = { x: e.clientX, y: e.clientY, over };
    if (this._isMoveScheduled) return;
    this._isMoveScheduled = true;
    this.requestFrame(this.host.turn.entry(() => this._followMove()));
  }

  /**
   * @purity non-pure
   */
  _followMove() {
    this._isMoveScheduled = false;
    const move = this._move;
    this._move = null;
    if (!move || !this._isEnabled) return;
    const gap = move.over ? this.gapAt(move.x, move.y) : null;
    if (gap) this.show(gap);
    else this.hide();
  }

  /**
   * Why: The line hides in every case (AQ8), because what is under it moves; the turn goes to the preview through wheelForwarding.forwardWheel when the preview scrolls itself.
   * @purity non-pure
   */
  _handleLineWheel(e: WheelEvent) {
    this.hide();
    forwardWheel(e, this.preview);
  }

  /**
   * Why: The click of the touch tap that showed the line lands on it too, because it is there by then, and that one only shows it.
   * @purity non-pure
   */
  _handleLineClick(e: MouseEvent) {
    if (!this._isPressed) return;
    const target = this._shown;
    e.preventDefault();
    this.hide();
    if (target) this.host.onGapChosen({ kind: "gap", afterBlockId: target.afterBlockId, beforeBlockId: target.beforeBlockId });
  }
}

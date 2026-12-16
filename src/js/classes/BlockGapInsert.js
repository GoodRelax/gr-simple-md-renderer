import { CONFIG } from "../config.js";
import { nextFrame } from "../utils.js";
import { forwardWheel } from "../wheelForwarding.js";

// Summary: The constant shall be the room left between the end of the line and a table's tab.
const TAB_MARGIN_PX = 8;

// Spec: INV-29.
// Why: A press keeps these targets for itself, so the line is not shown over them.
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

/**
 * @typedef {{kind: "gap", afterBlockId: number|null, beforeBlockId: number|null}} GapTarget
 */

/**
 * @typedef {GapTarget & {top: number, bottom: number, line: number}} GapZone
 */

/**
 * @typedef {GapZone & {left: number, width: number}} GapShown
 */

/**
 * Spec: INV-73, INV-51, INV-74.
 * Why: Owner ruling B1 puts a gap before the first block and after the last one too.
 * Why: The line is one element on the body (position: fixed), never in the preview, whose children the renderer owns.
 * Why: The blocks are found by a binary search over the renderer's list, made again only when the document changes, because a 1 MB document has some 9,000 blocks; the mouse is followed once per frame at most.
 */
export default class BlockGapInsert {
  /**
   * @param {HTMLElement} preview
   * @param {import("./MarkdownRenderer.js").default} blockLocator - getBlockElements(), findBlockIdAt(), isTableTab()
   * @param {{onGapChosen: (target: GapTarget) => void, isSuppressed: () => boolean}} host
   * @param {{requestFrame?: (fn: () => void) => void}} [options] - the mouse is followed once per frame
   * @purity non-pure
   */
  constructor(preview, blockLocator, host, options = {}) {
    this.preview = preview;
    this.blockLocator = blockLocator;
    this.host = host;
    this.requestFrame = options.requestFrame ?? nextFrame;
    /** @type {{x: number, y: number, over: boolean}|null} */
    this._move = null; // Summary: Holds the last mouse move not followed yet: {x, y, over}.
    this._moveScheduled = false;
    /** @type {HTMLElement|null} */
    this._line = null;
    /** @type {GapShown|null} */
    this._shown = null;
    this._pressed = false; // Summary: Is true when a press began on the line, so its click inserts.
    this._enabled = false;
    /**
     * @purity non-pure
     * @param {PointerEvent} e
     */
    this._onPointerMove = (e) => this._handlePointerMove(e);
    this._onScroll = () => this.hide();
    /**
     * @purity non-pure
     * @param {MouseEvent} e
     */
    this._onLineClick = (e) => this._handleLineClick(e);
    /**
     * @purity non-pure
     * @param {WheelEvent} e
     */
    this._onLineWheel = (e) => this._handleLineWheel(e);
    /**
     * @purity non-pure
     * @param {PointerEvent} e
     */
    this._onLinePress = (e) => {
      if (e.button !== 0) return; // Why: Only the main button ends in a click.
      this._pressed = true;
      this._move = null; // Why: The press keeps the line, so a move before it is stale.
    };
  }

  /**
   * @purity non-pure
   */
  enable() {
    if (this._enabled) return;
    this._enabled = true;
    document.addEventListener("pointermove", this._onPointerMove, { passive: true });
    this.preview.addEventListener("scroll", this._onScroll, { passive: true });
    window.addEventListener("scroll", this._onScroll, { passive: true });
  }

  /**
   * @purity non-pure
   */
  disable() {
    if (!this._enabled) return;
    this._enabled = false;
    document.removeEventListener("pointermove", this._onPointerMove);
    this.preview.removeEventListener("scroll", this._onScroll);
    window.removeEventListener("scroll", this._onScroll);
    this._move = null;
    this.hide();
  }

  /**
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isLineNode(node) {
    return this._line !== null && node instanceof Node && this._line.contains(node);
  }

  /**
   * Summary: The method shall return the gap at a point of the viewport, within CONFIG.edit.gapHitPx of its middle or in the gap itself, or null over a table's tab, a control, anything else covering the preview, or while blocks are selected.
   * Why: Into a block the zone reaches half that distance, a quarter of its height at most, and not into an open editor.
   * Why: A gap next to an open gap editor has none, because that editor is the insert.
   * @purity semi-pure-mutable
   * @param {number} x
   * @param {number} y
   * @returns {GapShown|null}
   */
  gapAt(x, y) {
    if (!this._enabled || this.host.isSuppressed()) return null;
    const area = this.preview.getBoundingClientRect();
    const style = getComputedStyle(this.preview);
    const left = area.left + parseFloat(style.paddingLeft || "0");
    const right = area.right - parseFloat(style.paddingRight || "0");
    if (x < left || x > right || y < area.top || y > area.bottom) return null;
    const wrappers = this._solidElements();
    if (wrappers.length === 0) return null;
    let lo = 0;
    let hi = wrappers.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (wrappers[mid].getBoundingClientRect().top > y) hi = mid;
      else lo = mid + 1;
    }
    for (const k of [lo, lo - 1]) {
      if (k < 0 || k > wrappers.length) continue;
      const zone = this._zone(wrappers, k, area);
      if (zone && y >= zone.top && y <= zone.bottom) {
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
   * @param {GapShown} target - from gapAt()
   */
  show(target) {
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
    this._pressed = false;
    this._move = null; // Why: A move before the hide must not show the line again.
  }

  /**
   * @purity semi-pure-mutable
   * @returns {GapShown|null}
   */
  shownGap() {
    return this._shown;
  }

  // Section: internals

  /**
   * Summary: The method shall return the block wrappers in order with an open gap editor among them, whose id is null so that the gaps next to it are not offered.
   * @purity semi-pure-mutable
   * @returns {ReadonlyArray<HTMLElement>}
   */
  _solidElements() {
    const wrappers = this.blockLocator.getBlockElements();
    const gapEditor = this.preview.querySelector(":scope > .md-block-gap");
    if (!gapEditor) return wrappers;
    // Why: The renderer's list is shared, so the result is a copy with the gap editor in it.
    const index = wrappers.findIndex((w) => gapEditor.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING);
    const at = index < 0 ? wrappers.length : index;
    return [...wrappers.slice(0, at), /** @type {HTMLElement} */ (gapEditor), ...wrappers.slice(at)];
  }

  /**
   * @purity semi-pure-mutable
   * @param {ReadonlyArray<HTMLElement>} elements
   * @param {number} k
   * @param {DOMRect} area
   * @returns {GapZone|null}
   */
  _zone(elements, k, area) {
    const hit = CONFIG.edit.gapHitPx;
    const above = k > 0 ? elements[k - 1] : null;
    const below = k < elements.length ? elements[k] : null;
    if ((above && !this._isBlock(above)) || (below && !this._isBlock(below))) return null;
    const a = above?.getBoundingClientRect() ?? null;
    const b = below?.getBoundingClientRect() ?? null;
    // Why: The room before the first block and after the last one reaches up to the preview's padding, at least the hit distance.
    const upper = a ? a.bottom : Math.max(area.top, /** @type {DOMRect} */ (b).top - 2 * hit);
    const lower = b ? b.top : Math.min(area.bottom, /** @type {DOMRect} */ (a).bottom + 2 * hit);
    const line = (upper + lower) / 2;
    /**
     * @purity semi-pure-mutable
     * @param {DOMRect|null} rect
     * @param {HTMLElement|null} el
     */
    const into = (rect, el) => (rect && !(/** @type {HTMLElement} */ (el)).classList.contains("md-block-editing") ? Math.min(hit / 2, rect.height / 4) : 0);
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

  /**
   * @purity semi-pure-mutable
   * @param {HTMLElement} el
   * @returns {boolean}
   */
  _isBlock(el) {
    return this.blockLocator.findBlockIdAt(el) !== null;
  }

  /**
   * Summary: The method shall return true when the topmost element at the point under the line is a control of the preview (CONTROL_SELECTOR, or a table's tab) or is not in the preview at all (the top bar over the preview in a touch layout, the palette).
   * @purity semi-pure-mutable
   * @param {number} x
   * @param {number} y
   * @returns {boolean}
   */
  _isOverControl(x, y) {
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
   * Why: The tab is known by reference, because a document's own class is not one.
   * @purity semi-pure-mutable
   * @param {HTMLElement} wrapper
   * @returns {HTMLElement|null}
   */
  _tableTab(wrapper) {
    for (const child of wrapper.children) if (this.blockLocator.isTableTab(child)) return /** @type {HTMLElement} */ (child);
    return null;
  }

  /**
   * @purity non-pure
   * @returns {HTMLElement}
   */
  _lineElement() {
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
   * @param {PointerEvent} e
   */
  _handlePointerMove(e) {
    if (e.pointerType !== "mouse" || e.buttons !== 0) return;
    const over = e.target instanceof Node && (this.preview.contains(e.target) || this.isLineNode(e.target));
    this._move = { x: e.clientX, y: e.clientY, over };
    if (this._moveScheduled) return;
    this._moveScheduled = true;
    this.requestFrame(() => this._followMove());
  }

  /**
   * @purity non-pure
   */
  _followMove() {
    this._moveScheduled = false;
    const move = this._move;
    this._move = null;
    if (!move || !this._enabled) return;
    const gap = move.over ? this.gapAt(move.x, move.y) : null;
    if (gap) this.show(gap);
    else this.hide();
  }

  /**
   * Why: The line hides in every case (AQ8), because what is under it moves; the turn goes to the preview through wheelForwarding.forwardWheel when the preview scrolls itself.
   * @purity non-pure
   * @param {WheelEvent} e
   */
  _handleLineWheel(e) {
    this.hide();
    forwardWheel(e, this.preview);
  }

  /**
   * Why: The click of the touch tap that showed the line lands on it too, because it is there by then, and that one only shows it.
   * @purity non-pure
   * @param {MouseEvent} e
   */
  _handleLineClick(e) {
    if (!this._pressed) return;
    const target = this._shown;
    e.preventDefault();
    this.hide();
    if (target) this.host.onGapChosen({ kind: "gap", afterBlockId: target.afterBlockId, beforeBlockId: target.beforeBlockId });
  }
}

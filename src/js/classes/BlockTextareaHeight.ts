import { CONFIG } from "../config.ts";
import BlockCaretMap from "./BlockCaretMap.ts";
import { isOnlyInsertion } from "../textChanges.ts";
import type ScrollMemento from "./ScrollMemento.ts";

// Spec: INV-40.
// Summary: The constant shall be a line height of "normal" as a multiple of the font size, about what browsers use.
const NORMAL_LINE_HEIGHT = 1.2;

/**
 * Spec: INV-40.
 * Summary: The class shall fit the height of a block's text box to its text, and keep what the reader looks at in its place.
 * Why: One is made with each text box, so what was fitted last is never of another box.
 */
export default class BlockTextareaHeight {
  declare _textarea: HTMLTextAreaElement;
  declare _scrollMemento: ScrollMemento;
  declare _isComposing: () => boolean;
  declare _scrolls: { last: () => number; stop: () => void } | null;
  declare _fitted: string | null;
  declare _fittedWidth: number | null;

  /**
   * @purity non-pure
   * @param isComposing - tells whether an IME composes in the text box now
   */
  constructor(textarea: HTMLTextAreaElement, scrollMemento: ScrollMemento, isComposing: () => boolean) {
    this._textarea = textarea;
    this._scrollMemento = scrollMemento;
    this._isComposing = isComposing;
    this._scrolls = null;
    this._fitted = null;
    this._fittedWidth = null;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-40.
   * Why: In an editor that is in view as a whole the caret is in view too, so its line need not be measured (G10).
   * @purity semi-pure-mutable
   */
  _isPartlyOutOfView(): boolean {
    const { top, bottom } = this._textarea.getBoundingClientRect();
    return top < this._scrollMemento.shownTopEdge() || bottom > this._scrollMemento.shownBottomEdge();
  }

  // Section: non-pure

  /** @purity non-pure */
  fit() {
    this._fitTo(null);
  }

  /**
   * Spec: INV-40.
   * Summary: The method shall fit the height after an input, and keep the view, or bring the caret's line into it.
   * @param isCaretPlaced - the caret was put elsewhere after the input, maybe on another line
   * @purity non-pure
   */
  fitKeepingView(isCaretPlaced: boolean = false) {
    // Why: The view before this input is where it was at its last scroll, because reading it now would lay out the document once more (G10).
    const before = this._scrolls ? this._scrolls.last() : null;
    const now = this._fitTo(before);
    if (now) this._keepViewAcrossInput(before as number, { ...now, caretLineMoved: now.caretLineMoved || isCaretPlaced });
  }

  /**
   * Spec: INV-40.
   * Summary: The method shall fit the height as if nothing was fitted before, so that a text that got shorter is measured in full.
   * @purity non-pure
   */
  refit() {
    this._fitted = null;
    this.fitKeepingView();
  }

  /**
   * Spec: INV-40.
   * Summary: The method shall note where the view is at each scroll from now on, for fitKeepingView().
   * @purity non-pure
   */
  noteScrolls() {
    this._scrolls = this._scrollMemento.noteScrolls();
  }

  /** @purity non-pure */
  stop() {
    this._scrolls?.stop();
  }

  /**
   * Spec: INV-40.
   * Why: An input that only added text (or one during an IME composition, or no change) cannot make the editor shorter while its width stays, so its own scrollHeight shows how much it grew and it is not made short to be measured; made short, WebKit can move the view to the start of the block (the iPad, beta2).
   * Why: When the editor opens, after an input that took text away (a deletion, a replacement, an undo), and when the editor got wider (fewer lines wrap), the height is set to auto, because a shorter text can only be measured so; _keepViewAcrossInput puts back a view the browser moves then.
   * @purity non-pure
   * @param before - the view's position before the input:
   *   the view is then read too
   * @returns the view's position,
   *   whether it was pulled back to its end from before (both read in the layout
   *   of the measure, before the new height) and whether the input can have put
   *   the caret on another line, or null when not asked
   */
  _fitTo(before: number | null): { at: number; pulled: boolean; caretLineMoved: boolean } | null {
    const textarea = this._textarea;
    const oldHeight = textarea.style.height;
    const text = textarea.value;
    const prev = this._fitted;
    const grew = prev !== null && (text === prev || this._isComposing() || isOnlyInsertion(prev, text, textarea.selectionEnd));
    this._fitted = text;
    // Why: style.css sets box-sizing: border-box, so the height includes the borders.
    const measure = () => textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight;
    let height = grew ? measure() : null;
    // Why: The width is read in the layout that measure() just made, and an editor whose width changed is measured short.
    if (height !== null && textarea.clientWidth !== this._fittedWidth) height = null;
    const shortened = height === null;
    if (height === null) {
      textarea.style.height = "auto";
      height = measure();
    }
    this._fittedWidth = textarea.clientWidth;
    let view = null;
    if (before !== null) {
      const at = this._scrollMemento.readScrollTop();
      // Why: An Enter where a line wraps and a deletion can move the caret a line with the height unchanged; a typed letter has none of the three, so it is not measured (G10).
      const caretLineMoved = `${height}px` !== oldHeight || shortened || text[textarea.selectionEnd - 1] === "\n";
      view = { at, pulled: at < before && this._scrollMemento.isPulledBackFrom(before), caretLineMoved };
    }
    textarea.style.height = `${height}px`;
    return view;
  }
  /**
   * Spec: INV-40.
   * Summary: The method shall put the view back where it was before the input and from there scroll the least that shows the caret's line, none when the line is in view.
   * Why: WebKit can move the view far off at an insert, even past the caret (the iPad, beta2: to the start of the block, and back at the next key), and Chromium's scroll anchoring moves it a line at a hard break.
   * Why: A browser can leave the view where it is at an Enter on the last line shown of a long paragraph, so the caret's line is looked for too after an input that can put the caret on another line (_fitTo).
   * Why: A caret too far into a wrapping text to be measured keeps the browser's move, except for a view pulled back to the end, because measuring it costs a layout; layout happens only after a move or such an input.
   * @purity non-pure
   * @param before - the view's position before the input
   * @param now - its position after it,
   *   whether the browser pulled it back to its end while the editor was
   *   short (both read in the layout of the measure), and whether the
   *   input can have put the caret on another line
   */
  _keepViewAcrossInput(before: number, now: { at: number; pulled: boolean; caretLineMoved: boolean }) {
    if (Math.abs(now.at - before) < 1 && !now.caretLineMoved) return;
    const textarea = this._textarea;
    // Why: The view is read again with the new height, in the layout the caret's line is read in: when an editor made short to be measured grows again, Chromium's scroll anchoring can move the view by that height.
    const at = this._scrollMemento.readScrollTop();
    const moved = at - before;
    const isCaretInView = Math.abs(moved) < 1 && !(now.caretLineMoved && this._isPartlyOutOfView());
    if (isCaretInView) return;
    const lineTop = BlockCaretMap.caretLineTopIn(textarea, textarea.selectionEnd, CONFIG.edit.caretLineMaxChars);
    if (lineTop === null) {
      // Why: When the caret's line cannot be measured, only a view pulled back to the end is put back (ESF-1, ESF-8) and another move is the browser's.
      if (now.pulled) this._scrollMemento.restore(before);
      return;
    }
    const style = getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * NORMAL_LINE_HEIGHT;
    const top = textarea.getBoundingClientRect().top + lineTop + moved;
    const shownTop = this._scrollMemento.shownTopEdge();
    const shownBottom = this._scrollMemento.shownBottomEdge();
    let target = before;
    if (top < shownTop) target += top - shownTop;
    else if (top + lineHeight > shownBottom) target += Math.min(top + lineHeight - shownBottom, top - shownTop);
    if (Math.abs(target - at) >= 1) this._scrollMemento.restore(target);
  }
}

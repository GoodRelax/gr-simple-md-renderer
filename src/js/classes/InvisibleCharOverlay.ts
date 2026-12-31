import { nextFrame } from "../utils.ts";
import { EDITOR_PADDING_PROPS, EDITOR_TEXT_PROPS } from "../editorTextStyle.ts";
import { segments, withSpellMarks } from "../overlaySegments.ts";
import { shiftMarks } from "../textChanges.ts";

const OVERLAID_CLASS = "md-block-editor-overlaid";
// Spec: INV-114 (2).
const SPELL_MISS_CLASS = "spell-miss";
const SPELL_LAYER_CLASS = "md-invisible-overlay-spell";
// Spec: INV-83.
// Summary: The layer shall take the same text style that the block editor takes from its block.
const MATCHED_PROPS = [...EDITOR_TEXT_PROPS, ...EDITOR_PADDING_PROPS];

/**
 * Spec: INV-70, INV-83, INV-51, INV-114 (2).
 * Why: A textarea cannot color its characters, so the same text is drawn in a
 * layer right behind it, with the same font, size, padding and wrapping (style.css,
 * and the text style the editor takes from its block), and the marked characters get a background there.
 * Why: It is drawn in the next frame, and again at most once per frame after an
 * input (the first draw too), so opening an editor forces no second layout, and
 * a change of the editor's size only moves the layer.
 * Why: Above maxChars characters, or maxMarks marks, there is no layer (and no
 * marks), and with no mark there is none either, because it would show only the
 * editor's own background and its layout costs a frame for a large text such as a long table's source.
 * Why: The suspect words' wavy lines share the layer, and drawing it again on each key is slow
 * in WebKit, so while typing in an editor with no mark there is no layer and no wavy line until
 * the next setSpellMarks().
 */
export default class InvisibleCharOverlay {
  declare textarea: HTMLTextAreaElement;
  declare maxChars: number;
  declare maxMarks: number;
  declare lineEndMarks: ((text: string) => boolean[]) | null;
  declare requestFrame: (fn: () => void) => void;
  declare _layer: HTMLDivElement | null;
  declare _observer: ResizeObserver | null;
  declare _isAttached: boolean;
  declare _pending: string | null;
  declare _spellText: string;
  declare _spellRanges: Array<{ start: number; length: number }>;
  declare _isTyping: boolean;
  declare _onChange: () => void;
  declare _onResize: () => void;

  /**
   * @param textarea - in its wrapper, which is positioned
   * @param options.maxChars - CONFIG.edit.invisibleMarkMaxChars
   * @param options.maxMarks - CONFIG.edit.invisibleMarkMaxMarks
   * @param options.lineEndMarks - per line: mark the
   *   line end spaces (INV-71 blocks); null for none
   * @purity non-pure
   */
  constructor(textarea: HTMLTextAreaElement, options: {
    maxChars?: number;
    maxMarks?: number;
    lineEndMarks?: ((text: string) => boolean[]) | null;
    requestFrame?: (fn: () => void) => void;
  } = {}) {
    this.textarea = textarea;
    this.maxChars = options.maxChars ?? Infinity;
    this.maxMarks = options.maxMarks ?? Infinity;
    this.lineEndMarks = options.lineEndMarks ?? null;
    this.requestFrame = options.requestFrame ?? nextFrame;
    this._layer = null;
    this._observer = null;
    this._isAttached = false;
    this._pending = null; // Summary: The field shall hold what the asked-for frame does, "draw" or "place" (a size change).
    // Spec: INV-114 (2).
    // Summary: _spellRanges shall hold the places of the suspect words in _spellText.
    this._spellText = "";
    this._spellRanges = [];
    // Spec: INV-114 (2).
    // Summary: The field shall be true from a key until the next check (setSpellMarks).
    this._isTyping = false;
    /** @purity non-pure */
    this._onChange = () => {
      this._isTyping = true;
      this.refresh();
    };
    this._onResize = () => this._schedule("place");
  }

  /**
   * Summary: The method shall underline these suspect words of this text (INV-114 (2)) when the next frame draws the layer again.
   * @param text - the editor's text the places are in
   * @purity non-pure
   */
  setSpellMarks(text: string, ranges: Array<{ start: number; length: number }>) {
    this._spellText = text;
    this._spellRanges = [...ranges].sort((a, b) => a.start - b.start);
    this._isTyping = false;
    this.refresh();
  }

  /**
   * Summary: The method shall let the layer follow the editor's input and size (a ResizeObserver on the editor, or the window's resize event where there is none).
   * Why: The editor's width also changes without a window resize.
   * @purity non-pure
   */
  attach() {
    if (this._isAttached) return;
    this._isAttached = true;
    this.textarea.addEventListener("input", this._onChange);
    if (typeof ResizeObserver === "function") {
      this._observer = new ResizeObserver(this._onResize);
      this._observer.observe(this.textarea);
    } else {
      window.addEventListener("resize", this._onResize);
    }
    this.refresh();
  }

  /**
   * Summary: After detach(), a frame already asked for shall draw nothing.
   * @purity non-pure
   */
  detach() {
    if (!this._isAttached) return;
    this._isAttached = false;
    this.textarea.removeEventListener("input", this._onChange);
    if (this._observer) this._observer.disconnect();
    else window.removeEventListener("resize", this._onResize);
    this._observer = null;
    this._isTyping = false;
    this._removeLayer();
  }

  /**
   * Summary: The method shall draw once for many changes before the next frame.
   * @purity non-pure
   */
  refresh() {
    this._schedule("draw");
  }

  // Section: internals

  /**
   * Summary: The method shall ask only for a placing when the text did not change (the size did), because a draw also places.
   * @purity non-pure
   */
  _schedule(what: "draw" | "place") {
    if (!this._isAttached) return;
    if (this._pending) {
      if (what === "draw") this._pending = "draw";
      return;
    }
    this._pending = what;
    /** @purity non-pure */
    this.requestFrame(() => {
      const pending = this._pending;
      this._pending = null;
      if (!this._isAttached) return;
      if (pending === "draw") this._draw();
      else if (this._layer) this._place();
    });
  }

  /**
   * @purity non-pure
   */
  _draw() {
    const value = this.textarea.value;
    if (value.length > this.maxChars) {
      this._removeLayer();
      return;
    }
    const flags = this.lineEndMarks ? this.lineEndMarks(value) : [];
    const segmented = segments(value, flags);
    let marks = 0;
    for (const part of segmented) if (part.mark) marks++;
    // Spec: INV-114 (1)(2).
    this._spellRanges = shiftMarks(this._spellText, value, this._spellRanges);
    this._spellText = value;
    const ranges = this._spellRanges;
    // Spec: INV-114 (2).
    // Why: Owner ruling JGQA S8 = a hides the wavy lines while typing in an editor with no invisible mark, until the check after the pause.
    const hasNothingToShow = marks === 0 && (ranges.length === 0 || this._isTyping);
    if (hasNothingToShow || marks > this.maxMarks) {
      // Why: with no mark the layer would show only the editor's own background, and
      // laying out a copy of a large text costs a frame (INV-51); while typing that copy
      // is what made WebKit slow (INV-114 (2)); with too many, as many elements as
      // marks, typing would wait for them (INV-70)
      this._removeLayer();
      return;
    }
    if (!this._layer) this._createLayer();
    (this._layer as HTMLDivElement).classList.toggle(SPELL_LAYER_CLASS, ranges.length > 0);
    /** @purity non-pure */
    const nodes = withSpellMarks(segmented, ranges).map((part) => {
      if (part.kind === null) return document.createTextNode(part.text);
      const span = document.createElement("span");
      span.className = part.kind === "spell" ? SPELL_MISS_CLASS : "grsmd-invisible";
      span.textContent = part.text;
      return span;
    });
    (this._layer as HTMLDivElement).replaceChildren(...nodes);
    this._place();
  }

  /**
   * @purity non-pure
   */
  _createLayer() {
    const layer = document.createElement("div");
    layer.className = "md-invisible-overlay";
    layer.setAttribute("inert", "");
    layer.setAttribute("aria-hidden", "true");
    for (const prop of MATCHED_PROPS)
      (layer.style as unknown as Record<string, string>)[prop] =
        (this.textarea.style as unknown as Record<string, string>)[prop];
    this.textarea.before(layer);
    this.textarea.classList.add(OVERLAID_CLASS);
    this._layer = layer;
  }

  /**
   * @purity non-pure
   */
  _removeLayer() {
    this._layer?.remove();
    this._layer = null;
    this.textarea.classList.remove(OVERLAID_CLASS);
  }

  /**
   * Spec: INV-40.
   * Why: The editor's height follows its content, so there is no scroll to follow.
   * @purity non-pure
   */
  _place() {
    const { textarea } = this;
    const style = (this._layer as HTMLDivElement).style;
    style.top = `${textarea.offsetTop}px`;
    style.left = `${textarea.offsetLeft}px`;
    style.width = `${textarea.offsetWidth}px`;
    style.height = `${textarea.offsetHeight}px`;
  }
}

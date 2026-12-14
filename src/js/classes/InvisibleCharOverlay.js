import { nextFrame } from "../utils.js";
import MarkdownTextOps from "./MarkdownTextOps.js";
import { EDITOR_PADDING_PROPS, EDITOR_TEXT_PROPS } from "../editorTextStyle.js";
import { flagTagLength, HIDDEN_CHAR_CLASS_NO_ZWJ } from "../hiddenChars.js";

// INV-70: characters that look like a space (U+00A0, U+2007, U+202F), the
// soft hyphen (U+00AD), and the hidden characters of INV-101 (1) but ZWJ:
// the zero width characters, the tag characters and the characters that
// change the text direction (owner ruling AQ10), from the one list in
// hiddenChars.js. ZWJ (U+200D) and the variation selectors are not here,
// nor the tags of an RGI flag (INV-101 (2) (b)): an emoji stays one glyph.
const MARKED_RUN = new RegExp(`[\\u00a0\\u2007\\u202f\\u00ad${HIDDEN_CHAR_CLASS_NO_ZWJ}]+`, "gu");
const OVERLAID_CLASS = "md-block-editor-overlaid";
// Spec: INV-114 (2). A suspect word's wavy line, and the layer that has some (its
// overflow shows, so the last line's wavy line is not cut off).
const SPELL_MISS_CLASS = "spell-miss";
const SPELL_LAYER_CLASS = "md-invisible-overlay-spell";
// The text style a block editor can take from its block (INV-83), set on
// the editor itself: the layer takes the same.
const MATCHED_PROPS = [...EDITOR_TEXT_PROPS, ...EDITOR_PADDING_PROPS];

/**
 * The marks layer behind a block editor (INV-70). A textarea cannot color
 * its characters, so the same text is drawn in a layer right behind it,
 * with the same font, size, padding and wrapping (style.css, and the text
 * style the editor takes from its block, INV-83), and the marked
 * characters get a background there. The layer is built from text nodes
 * and elements only (the user's text is never read as HTML), is inert,
 * hidden from assistive technology, takes no pointer, and its text is
 * transparent. It is drawn in the next frame, and again at most once per
 * frame after an input (the first draw too: opening an editor forces no
 * second layout, INV-51); a change of the editor's size only moves the
 * layer. Above maxChars characters, or maxMarks marks, there is no layer
 * (and no marks); with no mark there is none either (it would show only
 * the editor's own background, and its layout costs a frame for a large
 * text such as a long table's source, INV-51). The suspect words' wavy lines
 * (INV-114 (2)) share the layer; while typing in an editor with no mark,
 * they are hidden (no layer) until the next setSpellMarks().
 */
export default class InvisibleCharOverlay {
  /**
   * @param {HTMLTextAreaElement} textarea - in its wrapper, which is positioned
   * @param {object} [options]
   * @param {number} [options.maxChars] - CONFIG.edit.invisibleMarkMaxChars
   * @param {number} [options.maxMarks] - CONFIG.edit.invisibleMarkMaxMarks
   * @param {((text: string) => boolean[])|null} [options.lineEndMarks] - per line: mark the
   *   line end spaces (INV-71 blocks); null for none
   * @param {(fn: () => void) => void} [options.requestFrame]
   * @purity non-pure
   */
  constructor(textarea, options = {}) {
    this.textarea = textarea;
    this.maxChars = options.maxChars ?? Infinity;
    this.maxMarks = options.maxMarks ?? Infinity;
    this.lineEndMarks = options.lineEndMarks ?? null;
    this.requestFrame = options.requestFrame ?? nextFrame;
    /** @type {HTMLDivElement|null} */
    this._layer = null;
    this._observer = null;
    this._attached = false;
    this._pending = null; // what the asked-for frame does: "draw", or "place" (a size change)
    // Spec: INV-114 (2). The suspect words to underline, and the text their places are in.
    this._spellText = "";
    /** @type {Array<{start: number, length: number}>} */
    this._spellRanges = [];
    // Spec: INV-114 (2). True from a key until the next check (setSpellMarks): meanwhile an editor with no
    // invisible mark shows no wavy lines (an editor with marks moves them with the text).
    this._isTyping = false;
    /** @purity non-pure */
    this._onChange = () => {
      this._isTyping = true;
      this.refresh();
    };
    this._onResize = () => this._schedule("place");
  }

  /**
   * The parts of text, marked or not; neighbours of the same kind are one
   * part.
   * @purity pure
   * @param {string} text
   * @param {boolean[]} lineEndFlags - per line: mark its end spaces (two or more)
   * @returns {{text: string, mark: boolean}[]}
   */
  static segments(text, lineEndFlags = []) {
    /** @type {{text: string, mark: boolean}[]} */
    const out = [];
    /**
     * @purity pure
     * @param {string} part
     * @param {boolean} mark
     */
    const push = (part, mark) => {
      if (part === "") return;
      const last = out[out.length - 1];
      if (last && last.mark === mark) last.text += part;
      else out.push({ text: part, mark });
    };
    const lines = text.split("\n");
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n];
      if (n > 0) push("\n", false);
      let body = line;
      let tail = "";
      const end = lineEndFlags[n] ? MarkdownTextOps.lineBreakSpaceCount(line) : 0;
      if (end > 0) {
        body = line.slice(0, line.length - end);
        tail = line.slice(line.length - end);
      }
      let last = 0;
      for (const m of body.matchAll(MARKED_RUN)) {
        push(body.slice(last, m.index), false);
        // a flag's tags can only start a run: right after U+1F3F4
        const flag = flagTagLength(body, m.index);
        push(m[0].slice(0, flag), false);
        push(m[0].slice(flag), true);
        last = m.index + m[0].length;
      }
      push(body.slice(last), false);
      push(tail, true);
    }
    return out;
  }

  /**
   * Summary: the places of marks after the text changed, or dropped where the change touched them.
   * Spec: INV-114 (1)(2). The text before and after share a start and an end; a
   * mark in the shared start stays, one in the shared end moves with it, and one
   * that reaches into the changed stretch is dropped until the next check.
   * @purity pure
   * @param {string} before
   * @param {string} after
   * @param {Array<{start: number, length: number}>} ranges - sorted
   * @returns {Array<{start: number, length: number}>}
   */
  static shiftMarks(before, after, ranges) {
    if (before === after || ranges.length === 0) return ranges;
    let head = 0;
    const shortest = Math.min(before.length, after.length);
    while (head < shortest && before[head] === after[head]) head++;
    let tail = 0;
    while (tail < shortest - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
    const changedEnd = before.length - tail;
    const delta = after.length - before.length;
    const out = [];
    for (const range of ranges) {
      if (range.start + range.length <= head) out.push(range);
      else if (range.start >= changedEnd) out.push({ start: range.start + delta, length: range.length });
    }
    return out;
  }

  /**
   * Summary: the parts of segments() cut again where suspect words are, each part with its kind.
   * @purity pure
   * @param {{text: string, mark: boolean}[]} parts
   * @param {Array<{start: number, length: number}>} ranges - sorted, not overlapping
   * @returns {{text: string, kind: "invisible"|"spell"|null}[]}
   */
  static withSpellMarks(parts, ranges) {
    /** @type {{text: string, kind: "invisible"|"spell"|null}[]} */
    const out = [];
    let offset = 0;
    let r = 0;
    for (const part of parts) {
      const end = offset + part.text.length;
      let at = offset;
      while (at < end) {
        while (r < ranges.length && ranges[r].start + ranges[r].length <= at) r++;
        const range = ranges[r];
        if (part.mark || !range || range.start >= end) {
          out.push({ text: part.text.slice(at - offset), kind: part.mark ? "invisible" : null });
          at = end;
        } else if (range.start > at) {
          out.push({ text: part.text.slice(at - offset, range.start - offset), kind: null });
          at = range.start;
        } else {
          const stop = Math.min(end, range.start + range.length);
          out.push({ text: part.text.slice(at - offset, stop - offset), kind: "spell" });
          at = stop;
        }
      }
      offset = end;
    }
    return out;
  }

  /**
   * Summary: underline these suspect words of this text (INV-114 (2)); the layer is drawn again in the next frame.
   * @param {string} text - the editor's text the places are in
   * @param {Array<{start: number, length: number}>} ranges
   * @purity non-pure
   */
  setSpellMarks(text, ranges) {
    this._spellText = text;
    this._spellRanges = [...ranges].sort((a, b) => a.start - b.start);
    this._isTyping = false;
    this.refresh();
  }

  /**
   * Draw the layer in the next frame and follow the editor's input and size
   * (a ResizeObserver on the editor: its width also changes without a
   * window resize; the window's resize event where there is none).
   * @purity non-pure
   */
  attach() {
    if (this._attached) return;
    this._attached = true;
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
   * Remove the layer and the listeners; a frame already asked for draws nothing.
   * @purity non-pure
   */
  detach() {
    if (!this._attached) return;
    this._attached = false;
    this.textarea.removeEventListener("input", this._onChange);
    if (this._observer) this._observer.disconnect();
    else window.removeEventListener("resize", this._onResize);
    this._observer = null;
    this._isTyping = false;
    this._removeLayer();
  }

  /**
   * Draw again in the next frame (once, however many changes come before it).
   * @purity non-pure
   */
  refresh() {
    this._schedule("draw");
  }

  // ---- internals ----

  /**
   * Ask for one frame: a draw, or only a placing when the text did not
   * change (the size did); a draw also places.
   * @purity non-pure
   * @param {"draw"|"place"} what
   */
  _schedule(what) {
    if (!this._attached) return;
    if (this._pending) {
      if (what === "draw") this._pending = "draw";
      return;
    }
    this._pending = what;
    /** @purity non-pure */
    this.requestFrame(() => {
      const pending = this._pending;
      this._pending = null;
      if (!this._attached) return;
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
    const segmented = InvisibleCharOverlay.segments(value, flags);
    let marks = 0;
    for (const part of segmented) if (part.mark) marks++;
    // Spec: INV-114 (1). Typing moves the suspect words' marks with the text; the next check places them again.
    this._spellRanges = InvisibleCharOverlay.shiftMarks(this._spellText, value, this._spellRanges);
    this._spellText = value;
    const ranges = this._spellRanges;
    // Spec: INV-114 (2) (owner ruling JGQA S8 = a). While typing, an editor with no invisible mark has no layer:
    // the wavy lines come back with the check after the pause. WebKit took about two frames a key to copy the text.
    if ((marks === 0 && (ranges.length === 0 || this._isTyping)) || marks > this.maxMarks) {
      // Why: with no mark the layer would show only the editor's own background, and
      // laying out a copy of a large text costs a frame (INV-51); while typing that copy
      // is what made WebKit slow (INV-114 (2)); with too many, as many elements as
      // marks, typing would wait for them (INV-70)
      this._removeLayer();
      return;
    }
    if (!this._layer) this._createLayer();
    /** @type {HTMLDivElement} */ (this._layer).classList.toggle(SPELL_LAYER_CLASS, ranges.length > 0);
    /** @purity non-pure */
    const nodes = InvisibleCharOverlay.withSpellMarks(segmented, ranges).map((part) => {
      if (part.kind === null) return document.createTextNode(part.text);
      const span = document.createElement("span");
      span.className = part.kind === "spell" ? SPELL_MISS_CLASS : "grsmd-invisible";
      span.textContent = part.text;
      return span;
    });
    /** @type {HTMLDivElement} */ (this._layer).replaceChildren(...nodes);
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
      /** @type {Record<string, string>} */ (/** @type {unknown} */ (layer.style))[prop] =
        /** @type {Record<string, string>} */ (/** @type {unknown} */ (this.textarea.style))[prop];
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
   * The layer covers the editor exactly (the editor's height follows its
   * content, INV-40, so there is no scroll to follow).
   * @purity non-pure
   */
  _place() {
    const { textarea } = this;
    const style = /** @type {HTMLDivElement} */ (this._layer).style;
    style.top = `${textarea.offsetTop}px`;
    style.left = `${textarea.offsetLeft}px`;
    style.width = `${textarea.offsetWidth}px`;
    style.height = `${textarea.offsetHeight}px`;
  }
}

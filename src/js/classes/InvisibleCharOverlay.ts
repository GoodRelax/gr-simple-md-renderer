import { nextFrame } from "../utils.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import { EDITOR_PADDING_PROPS, EDITOR_TEXT_PROPS } from "../editorTextStyle.ts";
import { flagTagLength, HIDDEN_CHAR_CLASS_NO_ZWJ } from "../hiddenChars.ts";

// Spec: INV-70, INV-101 (1), INV-101 (2) (b).
// Why: Owner ruling AQ10 puts the hidden characters but ZWJ here, from the one list in hiddenChars.ts.
// Summary: The marked characters are those that look like a space (U+00A0, U+2007, U+202F), the soft hyphen (U+00AD), and the hidden characters but ZWJ (the zero width characters, the tag characters and the characters that change the text direction).
// Why: ZWJ (U+200D), the variation selectors and the tags of an RGI flag are not here, so an emoji stays one glyph.
const MARKED_RUN = new RegExp(`[\\u00a0\\u2007\\u202f\\u00ad${HIDDEN_CHAR_CLASS_NO_ZWJ}]+`, "gu");
const OVERLAID_CLASS = "md-block-editor-overlaid";
// Spec: INV-114 (2). A suspect word's wavy line, and the layer that has some (its
// overflow shows, so the last line's wavy line is not cut off).
const SPELL_MISS_CLASS = "spell-miss";
const SPELL_LAYER_CLASS = "md-invisible-overlay-spell";
// Spec: INV-83.
// Summary: The layer takes the same text style that the block editor takes from its block.
const MATCHED_PROPS = [...EDITOR_TEXT_PROPS, ...EDITOR_PADDING_PROPS];

/**
 * Spec: INV-70, INV-83, INV-51, INV-114 (2).
 * Why: A textarea cannot color its characters, so the same text is drawn in a
 * layer right behind it, with the same font, size, padding and wrapping (style.css,
 * and the text style the editor takes from its block), and the marked characters get a background there.
 * Summary: The layer is built from text nodes and elements only (the user's text is never read as HTML), is inert, hidden from assistive technology, takes no pointer, and its text is transparent.
 * Why: It is drawn in the next frame, and again at most once per frame after an
 * input (the first draw too), so opening an editor forces no second layout, and
 * a change of the editor's size only moves the layer.
 * Why: Above maxChars characters, or maxMarks marks, there is no layer (and no
 * marks), and with no mark there is none either, because it would show only the
 * editor's own background and its layout costs a frame for a large text such as a long table's source.
 * Why: The suspect words' wavy lines share the layer, so while typing in an editor
 * with no mark, they are hidden (no layer) until the next setSpellMarks().
 */
export default class InvisibleCharOverlay {
  declare textarea: HTMLTextAreaElement;
  declare maxChars: number;
  declare maxMarks: number;
  declare lineEndMarks: ((text: string) => boolean[]) | null;
  declare requestFrame: (fn: () => void) => void;
  declare _layer: HTMLDivElement | null;
  declare _observer: ResizeObserver | null;
  declare _attached: boolean;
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
    this._attached = false;
    this._pending = null; // Summary: What the asked-for frame does: "draw", or "place" (a size change).
    // Spec: INV-114 (2). The suspect words to underline, and the text their places are in.
    this._spellText = "";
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
   * Summary: Neighbours of the same kind are one part.
   * @purity pure
   * @param lineEndFlags - per line: mark its end spaces (two or more)
   */
  static segments(text: string, lineEndFlags: boolean[] = []): { text: string; mark: boolean }[] {
    const out: { text: string; mark: boolean }[] = [];
    /** @purity pure */
    const push = (part: string, mark: boolean) => {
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
        // Why: A flag's tags can only start a run: right after U+1F3F4.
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
   * @param ranges - sorted
   */
  static shiftMarks(
    before: string,
    after: string,
    ranges: Array<{ start: number; length: number }>,
  ): Array<{ start: number; length: number }> {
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
   * @param ranges - sorted, not overlapping
   */
  static withSpellMarks(
    parts: { text: string; mark: boolean }[],
    ranges: Array<{ start: number; length: number }>,
  ): { text: string; kind: "invisible" | "spell" | null }[] {
    const out: { text: string; kind: "invisible" | "spell" | null }[] = [];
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
   * Summary: The layer follows the editor's input and size (a ResizeObserver on the editor, or the window's resize event where there is none).
   * Why: The editor's width also changes without a window resize.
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
   * Summary: A frame already asked for draws nothing.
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
   * Summary: Many changes before the next frame draw once.
   * @purity non-pure
   */
  refresh() {
    this._schedule("draw");
  }

  // Section: internals

  /**
   * Summary: A draw also places, so only a placing is asked for when the text did not change (the size did).
   * @purity non-pure
   */
  _schedule(what: "draw" | "place") {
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
    (this._layer as HTMLDivElement).classList.toggle(SPELL_LAYER_CLASS, ranges.length > 0);
    /** @purity non-pure */
    const nodes = InvisibleCharOverlay.withSpellMarks(segmented, ranges).map((part) => {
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

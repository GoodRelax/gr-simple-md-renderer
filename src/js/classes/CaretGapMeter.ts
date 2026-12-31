import { CONFIG } from "../config.ts";
import { charSpacingPx, layerLineHtml, linesOver } from "../longLineTokens.ts";
import { indexRange } from "../ranges.ts";
import { escapeHtml } from "../textTransforms.ts";
import { jsonSpacingPx } from "../nearScreenRange.ts";
import type { JsonPieces } from "../jsonTokens.ts";

// Why: A long sample shows a text box's sum error (WebKit 0.0004 px a character at 4,096 characters, Chromium none), so the width comes from a short sample, exact in 32-bit floats at a zoom of 3 too.
const CHAR_SAMPLE_CLASS = "code-edit-char-sample";
const CHAR_SAMPLE_EXACT_CHARS = 256;
const CHAR_SAMPLE_SHORT_CHARS = 1024;
const CHAR_SAMPLE_LONG_CHARS = 4096;
// Why: This is the error limit because over it a long sample differs from a short one by more than rounding (1/64 px over 1,024 characters); under a zoom of 0.3 rounding passes it, and the spacing goes on in Chromium too, at no harm but its time.
const CHAR_WIDTH_ERROR_PX = 5e-5;
// Why: The width is taken under the step by this much, so a rounding up stays on the step; 30,000 characters add 0.3 px.
const CHAR_WIDTH_MARGIN_PX = 1e-5;

// Why: the samples take the editor's own spacing, whatever it is now
const EDITOR_SPACING = "var(--code-edit-spacing, normal)";
// Why: two widths of one text can differ by this much through rounding to whole px.
export const WIDTH_ROUNDING_PX = 1;
const JSON_PIECES_PER_SAMPLE = 8;

/**
 * @purity semi-pure-mutable
 * @returns the left edge of the character, in the px of rectangles (a CSS zoom scales them)
 */
function charLeftPx(node: Text, offset: number): number {
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return range.getBoundingClientRect().left;
}

// Section: non-pure

/**
 * Spec: INV-130, INV-86 (e).
 * Summary: The class shall be the one place that tells whether the colors (the characters the layer shows) stand off the caret, for a text, in this browser, at this zoom.
 * Why: The caret goes where the textarea's layout puts it, and the layer lays the same line out in other boxes, so the two sums of widths part far along a line. No API tells the caret's place, and no one reading does in every browser (spec 5.19.12), so _measureCaretGap takes two: the width of a hidden textarea that holds the start of the line, and the place inside a copy of the whole line, where that copy is as wide as a textarea.
 * Why: It reads the caret and not the textarea's painted characters, because in Firefox those stand off the caret themselves and no API tells it.
 */
export default class CaretGapMeter {
  declare _host: HTMLElement;
  declare _hasWidthError: boolean | null;
  declare _isOff: boolean;
  declare _graphemes: Intl.Segmenter | null;
  declare _measured: Map<string, number>;
  declare _isDivAsTextarea: boolean;
  declare _jsonGaps: WeakMap<JsonPieces, { spacingPx: number; gap: number }>;
  declare jsonCharWidthPx: number;

  /**
   * @purity non-pure
   * @param host - the samples go into it, to take the editor's font
   */
  constructor(host: HTMLElement) {
    this._host = host;
    this._hasWidthError = null; // Summary: The field shall hold whether the browser's character widths add up with an error (INV-86 (e)), or null when not read yet.
    this._isOff = false; // Summary: The field shall hold the last answer, because the way back has a lower limit (INV-130 (3)).
    this._graphemes = null; // Summary: The field shall be null until a line is measured.
    this._measured = new Map(); // Summary: The field shall hold the gap of each long line of the last text (_measureCaretGap), so a key elsewhere measures none again.
    this._isDivAsTextarea = true; // Summary: The field shall be false once a div was not as wide as a textarea with the same text (Chromium).
    this._jsonGaps = new WeakMap();
    this.jsonCharWidthPx = 1;
  }

  /**
   * Spec: INV-130.
   * Why: It reads the whole text and the layout, so the start, the pause and a change of the window call it, never a key.
   * @purity non-pure
   * @param text - LF text of any length; the editor's letter spacing is set for it already
   */
  checkGapOverLimit(text: string): boolean {
    const { snapLineChars, standOffLimitChars, standOffReturnShare } = CONFIG.codeEdit;
    const limit = this._isOff ? standOffLimitChars * standOffReturnShare : standOffLimitChars;
    const known = this._measured;
    this._measured = new Map();
    this._isOff = false;
    for (const line of linesOver(text, snapLineChars)) {
      const gap = known.get(line) ?? this._measureCaretGap(line);
      this._measured.set(line, gap);
      if (gap > limit) this._isOff = true;
    }
    return this._isOff;
  }

  /**
   * Spec: INV-130 (4).
   * Why: A zoom changes every width, so nothing measured before it counts.
   * @purity non-pure
   */
  forgetMeasures(isJsonWindow = false) {
    this._hasWidthError = null;
    this._measured.clear();
    this._jsonGaps = new WeakMap();
    if (isJsonWindow) this._isDivAsTextarea = true;
  }

  /**
   * Spec: INV-148.
   * Why: A rounded offsetHeight of a short editor gives too little precision for a line a million px wide.
   * @purity non-pure
   */
  measureJsonScale(): number {
    const sample = this._addSample("div");
    const lengthPx = 2 ** 20;
    try {
      sample.style.width = `${lengthPx}px`;
      const scale = sample.getBoundingClientRect().width / lengthPx;
      return scale > 0 ? scale : 1;
    } finally {
      sample.remove();
    }
  }

  /**
   * Spec: INV-148, INV-130.
   * Summary: The method shall measure the layer's pieces and the caret in separate turns, retrying with a representable width at most once.
   * Why: Only the final answer changes the hysteresis. A cancelled check leaves the last completed answer in force.
   * @purity non-pure
   */
  *checkJson(lines: ReadonlyArray<readonly [string, JsonPieces]>, root: HTMLElement, scale: number): Generator<void, boolean> {
    const { snapLineChars, standOffLimitChars, standOffReturnShare, charWidthStepPx, jsonMaxWidthChange } = CONFIG.codeEdit;
    const limit = this._isOff ? standOffLimitChars * standOffReturnShare : standOffLimitChars;
    let longest = 0;
    for (const [line, pieces] of lines) {
      // Why: Logical offsets do not give the visual positions of a bidirectional line.
      if (pieces.isWhole && line.length > snapLineChars) {
        this._isOff = true;
        return true;
      }
      if (!pieces.isWhole) longest = Math.max(longest, line.length);
    }
    const widthPx = this._readCharWidthPx(CHAR_SAMPLE_EXACT_CHARS) / scale;
    const correctionPx = longest > snapLineChars ? jsonSpacingPx(widthPx, scale, longest, charWidthStepPx, jsonMaxWidthChange) : null;
    const currentPx = parseFloat(root.style.getPropertyValue("--code-edit-spacing")) || 0;
    const canKeep = Math.abs(currentPx) <= widthPx * jsonMaxWidthChange;
    const firstPx = canKeep && longest > snapLineChars ? currentPx : 0;
    const attempts = correctionPx !== null && correctionPx !== firstPx ? [firstPx, correctionPx] : [firstPx];
    let isOff = false;
    for (const spacingPx of attempts) {
      if (spacingPx === 0) root.style.removeProperty("--code-edit-spacing");
      else root.style.setProperty("--code-edit-spacing", `${spacingPx}px`);
      isOff = false;
      yield;
      for (const [line, pieces] of lines) {
        if (pieces.isWhole) continue;
        const known = this._jsonGaps.get(pieces);
        const gap = known?.spacingPx === spacingPx ? known.gap : yield* this._jsonGap(line, pieces, widthPx + spacingPx, scale, spacingPx);
        if (gap > limit) {
          isOff = true;
          break;
        }
      }
      if (!isOff) {
        this.jsonCharWidthPx = widthPx > 0 ? widthPx + spacingPx : 1;
        break;
      }
    }
    this._isOff = isOff;
    return isOff;
  }

  /**
   * Spec: INV-148.
   * Why: Each batch starts at the true indent of its first character, so a tab still uses the line's tab stops.
   * Why: A sample contains only a few pieces and is removed before yielding. No hidden line survives an edit.
   * @purity non-pure
   */
  *_jsonGap(line: string, pieces: JsonPieces, widthPx: number, scale: number, spacingPx = 0): Generator<void, number> {
    const { cuts } = pieces;
    const count = cuts.length - 1;
    const xPx = widthPx > 0 ? [0] : cuts.slice();
    const batches = widthPx > 0 ? Math.ceil(count / JSON_PIECES_PER_SAMPLE) : 0;
    for (const batch of indexRange(0, batches)) {
      const from = batch * JSON_PIECES_PER_SAMPLE;
      const to = Math.min(count, from + JSON_PIECES_PER_SAMPLE);
      const sample = this._addSample("div");
      try {
        sample.style.textIndent = `${xPx[from]}px`;
        for (const index of indexRange(from, to)) {
          const part = document.createElement("span");
          part.textContent = line.slice(cuts[index], cuts[index + 1]);
          sample.append(part);
        }
        const leftScreenPx = sample.getBoundingClientRect().left;
        for (const part of sample.children) xPx.push((part.getBoundingClientRect().right - leftScreenPx) / scale);
      } finally {
        sample.remove();
      }
      yield;
    }
    let gap = 0;
    const places = widthPx > 0 && line.length > CONFIG.codeEdit.snapLineChars ? CONFIG.codeEdit.standOffPlaces : 0;
    for (const place of indexRange(1, places + 1).reverse()) {
      const index = Math.round((count - 1) * place / places);
      const before = line.slice(0, cuts[index]);
      const caretPx = this.caretPlacePx(before);
      gap = Math.max(gap, Math.abs(xPx[index] - caretPx) / widthPx);
      yield;
      if (gap > CONFIG.codeEdit.standOffLimitChars) break;
    }
    // Why: A cancelled retry must leave the positions paired with the last completed measurement.
    pieces.xPx = xPx;
    this._jsonGaps.set(pieces, { spacingPx, gap });
    return gap;
  }

  /**
   * Spec: INV-86 (e).
   * @purity non-pure
   * @param text - LF text
   * @returns the letter spacing in px that puts a half-width character on the step; null: none (no long line, no width error, or the width not known)
   */
  spacingPx(text: string): number | null {
    if (this._hasWidthError === false || linesOver(text, CONFIG.codeEdit.snapLineChars).length === 0) return null;
    return this._checkWidthErrorExists() ? this._stepSpacingPx() : null;
  }

  /**
   * Spec: INV-85.
   * @purity non-pure
   * @returns how wide the editor lays out the widest of these lines, in px
   */
  textWidthPx(lines: string): number {
    const input = this._addSample("textarea") as HTMLTextAreaElement;
    input.wrap = "off";
    input.value = lines;
    const widthPx = input.scrollWidth;
    input.remove();
    return widthPx;
  }

  /**
   * Spec: INV-86 (2), INV-130 (1).
   * Why: The two readings are those of _measureCaretGap, each of the line's start only, because in a line of 5 MB a copy of the whole line takes longer than both.
   * @purity non-pure
   * @param before - the line up to the caret
   * @returns how far the caret stands from the line's left edge, in px
   */
  caretPlacePx(before: string): number {
    const input = this._addSample("textarea") as HTMLTextAreaElement;
    input.wrap = "off";
    let placePx: number | null = null;
    if (this._isDivAsTextarea) {
      const start = this._addSample("div");
      const measured = `${before}0`; // Why: WebKit tells the place of a character inside the text truly, and that of the text's end not.
      start.textContent = measured;
      input.value = measured;
      this._isDivAsTextarea = Math.abs(start.offsetWidth - input.scrollWidth) <= WIDTH_ROUNDING_PX;
      const box = start.getBoundingClientRect();
      if (this._isDivAsTextarea) placePx = ((charLeftPx(start.firstChild as Text, before.length) - box.left) * start.offsetWidth) / box.width;
      start.remove();
    }
    if (placePx === null) {
      input.value = before;
      placePx = input.scrollWidth;
    }
    input.remove();
    return placePx;
  }

  /**
   * Spec: INV-130 (1).
   * Why: The gap does not grow evenly (it can cross 0 on the way), so it is read at places all along the line; most often it is largest at the end, so the reading starts there and stops at the first place over the limit.
   * @purity non-pure
   * @param line - a long line
   * @returns the first gap found over standOffLimitChars, else the largest, in half-width characters
   */
  _measureCaretGap(line: string): number {
    this._graphemes ??= new Intl.Segmenter(undefined, { granularity: "grapheme" });
    const layer = this._addSample("div");
    layer.innerHTML = layerLineHtml(`<span class="">${escapeHtml(line)}</span>`, this._graphemes); // Spec: INV-19.
    const whole = this._addSample("div");
    whole.textContent = line;
    const start = this._addSample("div");
    const input = this._addSample("textarea") as HTMLTextAreaElement;
    input.wrap = "off";
    const chunks = [...layer.children] as HTMLElement[];
    const offsets: number[] = [];
    let at = 0;
    for (const chunk of chunks) {
      offsets.push(at);
      at += (chunk.textContent as string).length;
    }
    const { standOffPlaces, standOffLimitChars } = CONFIG.codeEdit;
    start.textContent = "0".repeat(CHAR_SAMPLE_EXACT_CHARS);
    const charPx = start.offsetWidth / CHAR_SAMPLE_EXACT_CHARS;
    const charRectPx = start.getBoundingClientRect().width / CHAR_SAMPLE_EXACT_CHARS;
    let largest = 0;
    for (const place of charPx > 0 ? indexRange(1, standOffPlaces + 1).reverse() : []) {
      const index = Math.round(((chunks.length - 1) * place) / standOffPlaces);
      if (index === 0) break;
      const before = line.slice(0, offsets[index]);
      input.value = before;
      largest = Math.max(largest, Math.abs(chunks[index].offsetLeft - input.scrollWidth) / charPx);
      if (largest > standOffLimitChars) break;
      const inside = Math.abs(charLeftPx(chunks[index].firstChild as Text, 0) - charLeftPx(whole.firstChild as Text, offsets[index])) / charRectPx;
      if (inside <= largest) continue;
      start.textContent = before;
      // Why: Chromium lays a div out wider or narrower than a textarea, and then the place inside the div is not the caret's
      if (Math.abs(start.offsetWidth - input.scrollWidth) <= WIDTH_ROUNDING_PX) largest = inside;
      if (largest > standOffLimitChars) break;
    }
    for (const sample of [layer, whole, start, input]) sample.remove();
    return largest;
  }

  /** @purity non-pure */
  _addSample(tagName: "div" | "textarea"): HTMLElement {
    const sample = document.createElement(tagName);
    sample.className = CHAR_SAMPLE_CLASS;
    sample.style.letterSpacing = EDITOR_SPACING;
    this._host.append(sample);
    return sample;
  }

  /**
   * @purity non-pure
   * @returns null when the width is not known (no layout)
   */
  _checkWidthErrorExists(): boolean | null {
    if (this._hasWidthError === null) {
      const shortWidthPx = this._readCharWidthPx(CHAR_SAMPLE_SHORT_CHARS);
      if (!(shortWidthPx > 0)) return null;
      this._hasWidthError = Math.abs(this._readCharWidthPx(CHAR_SAMPLE_LONG_CHARS) - shortWidthPx) > CHAR_WIDTH_ERROR_PX;
    }
    return this._hasWidthError;
  }

  /** @purity non-pure */
  _stepSpacingPx(): number {
    return charSpacingPx(this._readCharWidthPx(CHAR_SAMPLE_EXACT_CHARS), CONFIG.codeEdit.charWidthStepPx, CHAR_WIDTH_MARGIN_PX);
  }

  /**
   * @purity non-pure
   * @param length - the characters of the sample
   * @returns the width in px, 0 when unknown
   */
  _readCharWidthPx(length: number): number {
    const sample = document.createElement("span");
    sample.className = CHAR_SAMPLE_CLASS;
    sample.textContent = "0".repeat(length);
    this._host.append(sample);
    const width = sample.getBoundingClientRect().width / length;
    sample.remove();
    return width;
  }
}

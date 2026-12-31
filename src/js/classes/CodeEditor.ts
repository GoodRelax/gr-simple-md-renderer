import { CONFIG } from "../config.ts";
import { escapeHtml } from "../textTransforms.ts";
import { runEditStep } from "../editSteps.ts";
import { inferIndentUnit, indentChange, leadingIndentAt } from "../indentText.ts";
import { FIND_HIGHLIGHTS } from "./MatchHighlight.ts";
import CaretGapMeter, { WIDTH_ROUNDING_PX } from "./CaretGapMeter.ts";
import LongLineSyntaxColors from "./LongLineSyntaxColors.ts";
import JsonWindowLayer from "./JsonWindowLayer.ts";
import JsonPrintLayer from "./JsonPrintLayer.ts";
import { lineFeedsIn } from "../caretMatching.ts";
import { firstInOrder, indexRange, lineStartIn } from "../ranges.ts";
import { blockCounts, isChunkedLine } from "../longLineTokens.ts";
import { whenPrintEnds } from "../printEnd.ts";
import { keepTextFromBrowser } from "../unkeptText.ts";
import { releaseCodeView } from "./SourceFileRenderer.ts";
import type CodeEditHistory from "./CodeEditHistory.ts";
import type { CodeEditorHost, PlainReason } from "../codeEditPorts.ts";
import type { TextEdit } from "./MarkdownTextOps.ts";
import { textChange } from "../textChanges.ts";
import { BLOCK_CLASS, lineOfOffset, textBeforeInLine, blockInnerHtml, blocksHtml, gutterText, lineNumberCharIndex } from "../codeEditorText.ts";
import { splitHighlightedLines } from "../highlightedLines.ts";
import { isImeKey, shortcutLetter } from "../keyInput.ts";
import { hasBidirectionalText } from "../codeLineGeometry.ts";

// Spec: INV-88.
// Why: These keys move the caret without typing, so the next typing starts a new undo step (NE-18).
const CARET_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

const PLAIN_CLASS = "code-edit-plain";
// Spec: INV-86.
// Why: The layer could not follow an edit (plain, or the text grew over the plain limit), so the textarea's text shows until the pause.
const TYPING_CLASS = "code-edit-typing";
// Spec: INV-86 (2).
const MATCH_CLASS = "code-edit-match";
// Spec: INV-86 (c).
// Why: The textarea's own mark is transparent with its text, so the layer carries the CSS highlight of the IME composition's text.
const COMPOSING_HIGHLIGHT = "grsmd-code-composing";
// Summary: The class of a highlight.js sub-language's span (xml's <script> / <style>) shall be "language-<id>".
const LANGUAGE_PREFIX = "language-";
// Summary: When the textarea had to scroll itself, the editor shall add GROW_PX of room past the text.
const GROW_PX = 64;
// Spec: INV-85 (1).
// Why: WebKit adds up the rounding of the lines' heights from 2^18 px on, and at the largest zoom of a browser (500 %) line 2,526 is there, so a shorter text is not measured.
const UNROUNDED_LINES = 2500;
const MIN_SHIFT_PX = 0.5;

/**
 * Spec: INV-86 (b).
 * Summary: The function shall tell what the tags open at a line's start (carried) mean for coloring that line alone: how many there are, whether the innermost is a scope of text (a comment, a string: CONFIG.codeEdit.textScopeClasses), and the innermost sub-language, if any.
 * @purity semi-pure-immutable
 */
function carriedScope(carried: string): { depth: number; isText: boolean; language: string | null } {
  const classes = [...carried.matchAll(/class="([^"]*)"/g)].map((m) => m[1].split(" "));
  const innermost = classes.at(-1) ?? [];
  const language = classes.flat().findLast((name) => name.startsWith(LANGUAGE_PREFIX));
  return {
    depth: classes.length,
    isText: innermost.some((name) => CONFIG.codeEdit.textScopeClasses.includes(name)),
    language: language ? language.slice(LANGUAGE_PREFIX.length) : null,
  };
}

/**
 * @purity semi-pure-mutable
 * @returns the top edge of the character, in the px of rectangles (a CSS zoom scales them)
 */
function charTopPx(node: Text, offset: number): number {
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + 1);
  return range.getBoundingClientRect().top;
}

/**
 * Summary: The function shall return the value of each place, read at few of them and taken from the straight line between two readings where the readings in between lie on it.
 * Why: The rounding of a browser changes its step at few places of a long text, so what it adds up goes in straight parts, and WebKit takes 2 to 4 ms for each reading in a text of 20,000 to 46,000 lines (measured 2026-12-26).
 * Why: A part ends only when its middle and the middle of its half lie on the line, because a line can cross a bent part in its middle.
 * @param at - the places, in rising order, at least one
 * @purity semi-pure-mutable
 */
function readStraightParts(at: number[], read: (index: number) => number): number[] {
  const last = at.length - 1;
  const values = [read(0)];
  if (last > 0) values[last] = read(last);
  /** @purity non-pure */
  const fill = (from: number, to: number, isPartStraight: boolean) => {
    if (to - from < 2) return;
    const onLine = (index: number) => values[from] + ((values[to] - values[from]) * (at[index] - at[from])) / (at[to] - at[from]);
    const middle = (from + to) >> 1;
    const value = read(middle);
    const isStraight = Math.abs(value - onLine(middle)) < MIN_SHIFT_PX;
    if (isStraight && isPartStraight) {
      for (const index of indexRange(from + 1, to)) values[index] = onLine(index);
      return;
    }
    values[middle] = value;
    fill(from, middle, isStraight);
    fill(middle, to, isStraight);
  };
  fill(0, last, false);
  return values;
}

/** @purity semi-pure-mutable */
function rangeIn(root: Element, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let from: [Text, number] | null = null;
  let at = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    const next = at + node.data.length;
    if (!from && start < next) from = [node, start - at];
    if (from && end <= next) {
      const range = document.createRange();
      range.setStart(...from);
      range.setEnd(node, end - at);
      return range;
    }
    at = next;
  }
  return null;
}

// Section: non-pure

/**
 * Spec: SC-27, INV-85, INV-86, INV-87, INV-88, INV-92.
 * Summary: The class shall be the editing surface of the code view: the whole file in one textarea laid over a highlighted layer, with line numbers, no wrapping and no scroll of its own (the page scrolls as in the view).
 * Why: The layer holds blocks of lines (CONFIG.codeEdit.layerBlockLines a block), because one element a line costs WebKit too much.
 * Why: A key makes again the lines it touched while the layer stays shown under the textarea, whose text is transparent, so the text typed is colored at once (BI-26).
 * Why: Each line is colored alone, so inside a comment or a string of several lines it takes that scope's color, and inside another span open at its start (a sub-language of an HTML file, parameters over several lines) it is colored in that span's language and wrapped in the span.
 * Why: In lines longer than CONFIG.codeEdit.typedColorMaxChars a key runs no highlight.js, so an edit writes its characters, line feeds too, into the lines' colored text and the pause colors them.
 * Summary: In the port CodeEditorHost (codeEditWiring.ts), highlight shall give highlight.js HTML in a language (the file's by default) or null when not colored, canFold whether the fold keys are taken (JSON), and onTextSettled comes when typing stopped for CONFIG.codeEdit.highlightPauseMs (the pause).
 */
export default class CodeEditor {
  declare _page: { preview: HTMLElement; info: HTMLElement | null };
  declare _host: CodeEditorHost;
  declare _isApple: boolean;
  declare _root: HTMLDivElement | null;
  declare _gutter: HTMLDivElement | null;
  declare _stack: HTMLDivElement | null;
  declare _code: HTMLElement | null;
  declare _input: HTMLTextAreaElement | null;
  declare _history: CodeEditHistory | null;
  declare _unit: string;
  declare _lineCount: number;
  declare _plainReason: PlainReason | null;
  declare _isTyping: boolean;
  declare _isLayerHidden: boolean;
  declare _shown: string;
  declare _lines: (string | null)[];
  declare _carried: string[];
  declare _blocks: { el: Element; count: number }[];
  declare _composing: { start: number; end: number } | null;
  declare _extraLines: number;
  declare _before: number[] | null;
  declare _colors: LongLineSyntaxColors | null;
  declare _standOff: CaretGapMeter | null;
  declare _settleTimer: number;
  declare _viewTimer: number;
  declare _layers: { json: JsonWindowLayer | null; paper: Text | HTMLElement | null };
  declare _fitted: { text: string; spacing: string; widthPx: number; roomPx: number } | null;
  declare _match: { line: HTMLElement; start: number; needsIndent: boolean } | null;
  declare _onViewChanged: () => void;
  declare _isLayerForPrint: boolean;
  declare _onBeforePrint: () => void;
  declare _stopPrintEnds: (() => void) | null;

  /**
   * @purity non-pure
   * @param previewEl - #preview: the editor replaces the view's body there
   * @param host - CodeEditorHost
   * @param platform - isApple: Cmd is the primary modifier, the
   *   fold keys are Cmd+Option+[ / ] (INV-14, INV-92)
   */
  constructor(previewEl: HTMLElement, host: CodeEditorHost, { isApple = false, fileInfo = null }: { isApple?: boolean; fileInfo?: HTMLElement | null } = {}) {
    this._page = { preview: previewEl, info: fileInfo };
    this._host = host;
    this._isApple = isApple;
    this._root = null; // Summary: The field shall hold #codeEditBody while editing.
    this._gutter = null;
    this._stack = null;
    this._code = null; // Summary: The field shall hold the layer's <code>.
    this._input = null;
    this._history = null;
    this._unit = CONFIG.codeEdit.defaultIndent;
    this._lineCount = 0; // Summary: The field shall hold the count of the lines the gutter shows, or 0 when not written yet.
    this._plainReason = null; // Summary: The field shall hold why the text has no colors, or null while it is colored.
    this._isTyping = false; // Summary: The field shall be true when the text was edited since the layer was written whole, so its offsets wait for the pause.
    this._isLayerHidden = false; // Summary: The field shall be true when the layer could not follow an edit and is hidden until the pause (TYPING_CLASS).
    this._shown = ""; // Summary: The field shall hold the text the layer holds (colored), line by line.
    this._lines = []; // Summary: The field shall hold the HTML of each line of the layer (its spans closed), or null when _writeEditInLayer wrote the line and it was not taken back yet.
    this._carried = []; // Summary: The field shall hold for each line of the layer the highlight.js tags open at its start.
    this._blocks = []; // Summary: The field shall hold the layer's blocks in order as {el, count}, where count is the number of their lines.
    this._composing = null; // Summary: The field shall hold the place of the IME composition's text that is marked on the layer, as {start, end}.
    this._extraLines = 0; // Summary: The field shall hold the count of the lines added since the layer was written.
    this._before = null; // Summary: The field shall hold the selection at the last beforeinput, where a typing step begins.
    this._colors = null; // Summary: The field shall be null when not editing, or when the browser has no CSS highlights (INV-86 (e)).
    this._standOff = null; // Summary: The field shall be null when not editing.
    this._settleTimer = 0;
    this._viewTimer = 0;
    this._layers = { json: null, paper: null };
    this._isLayerForPrint = false;
    this._fitted = null; // Summary: The field shall hold the text whose width the stack has now, its letter spacing, how wide its widest line was at least, and the room given to it, or null when the width is not known (_fitWidth).
    this._match = null; // Summary: The field shall hold the match put into the empty layer (_putMatch) and its place in the text, or null when the layer was written since.
    this._onViewChanged = () => this._scheduleViewCheck();
    this._onBeforePrint = () => this._fillLayerForPrint();
    this._stopPrintEnds = null;
  }

  // Section: semi-pure-immutable: internals

  /**
   * Summary: The method shall return the fold key pressed, by its place (event.code, NE-27): Ctrl+Shift+[ / ] (Mac: Cmd+Option+[ / ], without Shift); null for any other key.
   * @purity semi-pure-immutable
   */
  _foldDirection(e: KeyboardEvent): "fold" | "unfold" | null {
    const hasMacModifiers = e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey;
    const hasOtherModifiers = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
    const isHeld = this._isApple ? hasMacModifiers : hasOtherModifiers;
    if (!isHeld) return null;
    if (e.code === "BracketLeft") return "fold";
    if (e.code === "BracketRight") return "unfold";
    return null;
  }

  // Section: semi-pure-mutable

  /**
   * @purity semi-pure-mutable
   * @returns true while editing
   */
  isActive(): boolean {
    return this._root !== null;
  }

  /**
   * Spec: INV-87.
   * @purity semi-pure-mutable
   */
  get indentUnit(): string {
    return this._unit;
  }

  /**
   * Spec: INV-86 (2), INV-130.
   * Summary: The property shall hold why the start, the last pause or the last change of the window showed the text with no colors, or null while it is colored or not edited.
   * @purity semi-pure-mutable
   */
  get plainReason(): PlainReason | null {
    return this._root === null ? null : this._plainReason;
  }

  /** @purity semi-pure-mutable */
  get isPlain(): boolean {
    return this.plainReason !== null;
  }

  /**
   * @purity semi-pure-mutable
   * @returns the text being edited ("" when not editing)
   */
  text(): string {
    return this._input ? this._input.value : "";
  }

  /**
   * @purity semi-pure-mutable
   * @returns where the selection begins (0 when not editing)
   */
  caret(): number {
    return this._input ? this._input.selectionStart : 0;
  }

  /** @purity semi-pure-mutable */
  get input(): HTMLTextAreaElement | null {
    return this._input;
  }

  /** @purity semi-pure-mutable */
  canUndo(): boolean {
    return Boolean(this._history?.canUndo());
  }

  /** @purity semi-pure-mutable */
  canRedo(): boolean {
    return Boolean(this._history?.canRedo());
  }

  /**
   * Summary: The method shall return where a line is: the textarea, and how far below its top the line's top is (for ScrollMemento.scrollTargetTo).
   * @purity non-pure
   * @param line - 0-based
   */
  linePlace(line: number): { element: HTMLElement; offset: number; heightPx: number } | null {
    if (!this._root) return null;
    const { top, lineHeight } = this._metrics();
    const offset = this._layers.json?.readLineTop(line) ?? this._readLineTops()(line);
    return { element: this._input as HTMLTextAreaElement, offset: top + offset, heightPx: lineHeight };
  }

  /** @purity non-pure */
  placeOf(offset: number): { element: HTMLElement; offset: number } | null {
    if (!this._root) return null;
    return this.linePlace(this._layers.json?.lineOf(offset) ?? lineOfOffset((this._input as HTMLTextAreaElement).value, offset));
  }

  // Section: semi-pure-mutable: internals

  /**
   * Summary: The method shall return the text an input inserted, from the event (not from the whole text): its data, a line break, or the piece between the selection before it and the caret after it (a paste or a drop without data), and "" when not known.
   * @purity semi-pure-mutable
   * @param text - the text after the input
   * @param before - the selection before the input
   */
  _insertedText(e: { data?: string | null; inputType?: string } | undefined, text: string, before: number[] | null): string {
    if (!e) return "";
    if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") return "\n";
    if (typeof e.data === "string") return e.data;
    const isInsertWithoutData = before && typeof e.inputType === "string" && e.inputType.startsWith("insert");
    if (isInsertWithoutData) {
      return text.slice(before[0], Math.max(before[0], (this._input as HTMLTextAreaElement).selectionEnd));
    }
    return "";
  }

  /**
   * Summary: The method shall return whether the layer can follow an edit that leaves this text: it holds the colored text (not plain, not hidden) and the text is not over the plain limit.
   * Why: The layer follows an edit only within the plain limit, so the comparison stays within it.
   * @purity semi-pure-mutable
   */
  _canFollow(text: string): boolean {
    return this._plainReason === null && !this._isLayerHidden && text.length <= CONFIG.codeEdit.highlightMaxChars;
  }

  /**
   * Summary: The method shall return the blocks that hold count lines from the line first: their indexes [from, to), the line the first starts with, and their lines in all; null when the layer does not hold those lines (a block missing, or taken off the layer).
   * @purity semi-pure-mutable
   * @param count - at least 1
   */
  _blockSpan(first: number, count: number): { from: number; to: number; start: number; count: number } | null {
    const blocks = this._blocks;
    let lines = 0;
    const ends = blocks.map((block) => (lines += block.count)); // Summary: The constant shall hold for each block the line after its last.
    if (lines < first + count) return null;
    const from = ends.findIndex((end) => end > first);
    const to = ends.findIndex((end) => end >= first + count) + 1;
    if (blocks.slice(from, to).some(({ el }) => !el.isConnected)) return null;
    const start = ends[from] - blocks[from].count;
    return { from, to, start, count: ends[to - 1] - start };
  }

  /**
   * Spec: INV-86 (e).
   * @purity semi-pure-mutable
   */
  _makeLayerLine(html: string): string {
    return this._colors ? this._colors.makeLayerLine(html) : html;
  }

  /**
   * Summary: The method shall return a DOM range over the layer's text from start to end, within one line (found in its block, not by walking the whole layer), or null when the layer does not hold that text.
   * @purity semi-pure-mutable
   */
  _lineRange(start: number, end: number): Range | null {
    if (this._layers.json) {
      const row = this._layers.json.findVisibleLine(start);
      if (!row || row.start > start) return null;
      return rangeIn(row.el, start - row.start, end - row.start);
    }
    const text = this._shown;
    if (end > text.length) return null;
    const span = this._blockSpan(lineOfOffset(text, start), 1);
    if (!span) return null;
    const blockStart = lineStartIn(text, span.start);
    return rangeIn(this._blocks[span.from].el, start - blockStart, end - blockStart);
  }

  /**
   * Spec: INV-86 (2), INV-130 (6).
   * @purity semi-pure-mutable
   */
  _isLayerEmpty(): boolean {
    return this._plainReason !== null && this._plainReason !== "longLine";
  }

  /**
   * Spec: INV-80 (5), INV-91.
   * Why: Browsers round the height of each line their own way (WebKit in 32-bit sums, other steps further down), so a line number times the line height was up to 1,700 px off at line 100,000; the gutter has the same lines at the same places, and to read there lays nothing out.
   * @purity semi-pure-mutable
   * @returns how far a line's top (0-based) is below the first one's; what all lines share is read once, here
   */
  _readLineTops(): (line: number) => number {
    const { lineHeight } = this._metrics();
    const gutter = this._gutter as HTMLDivElement;
    const numbers = gutter.firstChild as Text | null;
    const height = gutter.offsetHeight;
    if (!numbers || height === 0) return (line) => line * lineHeight;
    const box = gutter.getBoundingClientRect();
    const scale = box.height / height;
    const firstTop = charTopPx(numbers, 0);
    const count = this._lineCount;
    // Why: The position cache can ask for another line after the whole gutter has scrolled.
    return (line) => (line >= count ? line * lineHeight
      : (charTopPx(numbers, lineNumberCharIndex(line)) - firstTop - (this._layers.json ? gutter.getBoundingClientRect().top - box.top : 0)) / scale);
  }

  /** @purity semi-pure-mutable */
  _metrics(): { top: number; lineHeight: number } {
    const style = window.getComputedStyle(this._input as HTMLTextAreaElement);
    const top = parseFloat(style.paddingTop);
    const lineHeight = parseFloat(style.lineHeight);
    return { top: Number.isFinite(top) ? top : 0, lineHeight: Number.isFinite(lineHeight) ? lineHeight : 0 };
  }

  /**
   * Why: The caret goes to the first line shown at the top of the preview when editing starts, so the view does not move.
   * @purity non-pure
   */
  _firstShownLine(): number {
    const { top, lineHeight } = this._metrics();
    if (lineHeight <= 0) return 0;
    const shownTopScreenPx = Math.max(0, this._page.preview.getBoundingClientRect().top);
    const input = this._input as HTMLTextAreaElement;
    const box = input.getBoundingClientRect();
    const json = this._layers.json;
    const heightPx = json ? input.offsetHeight : 0;
    const scale = heightPx > 0 ? box.height / heightPx : 1;
    const below = (shownTopScreenPx - box.top) / (scale || 1) - top;
    const read = this._readLineTops();
    const topOf = (line: number) => json?.readLineTop(line) ?? read(line);
    return firstInOrder(0, this._lineCount, (line) => !(topOf(line) < below));
  }

  /**
   * Spec: INV-85 (1).
   * Summary: The method shall return a reader of how far below its place in the flow the textarea lays out the middle line of a block of the layer.
   * Why: The middle line stands for the block, so what the lines inside it are off is shared between its ends.
   * @purity semi-pure-mutable
   * @returns starts, the first line of each block, and shiftOf; what all blocks share is read once, here
   */
  _readBlockShifts(): { starts: number[]; shiftOf: (index: number) => number } {
    const topOf = this._readLineTops();
    const stack = this._stack as HTMLDivElement;
    const scale = stack.getBoundingClientRect().height / stack.offsetHeight;
    const blocks = this._blocks;
    const firstTop = blocks[0].el.getBoundingClientRect().top;
    let lines = 0;
    const starts = blocks.map(({ count }) => (lines += count) - count);
    /** @purity semi-pure-mutable */
    const shiftOf = (index: number) => {
      const { el, count } = blocks[index];
      const middle = count >> 1;
      const { top, height } = el.getBoundingClientRect();
      const inLayer = (top - firstTop + (height * middle) / count) / scale;
      return topOf(starts[index] + middle) - inLayer + (parseFloat((el as HTMLElement).style.top) || 0);
    };
    return { starts, shiftOf };
  }

  // Section: non-pure

  /**
   * Why: The editor takes the place of the view's body in the preview at the same scroll place (the same line height and top), so the view does not move.
   * @purity non-pure
   * @param text - LF text
   * @param history - kept by the caller across edit modes
   */
  start(text: string, history: CodeEditHistory) {
    if (this._root) this.stop();
    this._history = history;
    this._unit = inferIndentUnit(text, CONFIG.codeEdit.defaultIndent);
    this._build();
    this._colors = LongLineSyntaxColors.isSupported() ? new LongLineSyntaxColors(this._code as HTMLElement) : null;
    this._standOff = new CaretGapMeter(this._stack as HTMLDivElement);
    const input = this._input as HTMLTextAreaElement;
    input.value = text;
    this._lineCount = 0;
    const scrollY = window.scrollY;
    releaseCodeView(this._page.preview);
    this._page.preview.replaceChildren(this._root as HTMLDivElement);
    this._drawLayer(text);
    if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
    const first = this._firstShownLine();
    const caret = this._layers.json?.startOf(first) ?? lineStartIn(text, first);
    input.setSelectionRange(caret, caret);
    history.noteSelection(caret, caret);
    history.readSelectionWith(() => [input.selectionStart, input.selectionEnd]);
    input.focus({ preventScroll: true });
    window.addEventListener("beforeprint", this._onBeforePrint);
    this._stopPrintEnds = whenPrintEnds(window, () => this._restoreLayerAfterPrint());
    window.addEventListener("resize", this._onViewChanged);
  }

  /**
   * @purity non-pure
   * @returns the text edited
   */
  stop(): string {
    if (!this._root) return "";
    const text = (this._input as HTMLTextAreaElement).value;
    clearTimeout(this._settleTimer);
    this._settleTimer = 0;
    clearTimeout(this._viewTimer);
    this._viewTimer = 0;
    this._composing = null;
    runEditStep("composition", () => this._markComposition());
    runEditStep("layer", () => this._layers.json?.stop());
    this._layers.json = null;
    runEditStep("layer", () => this._colors?.stop());
    this._colors = null;
    this._standOff = null;
    if (!runEditStep("history", () => this._closeHistory())) this._restartHistory(text);
    (this._history as CodeEditHistory).readSelectionWith(null);
    window.removeEventListener("beforeprint", this._onBeforePrint);
    this._stopPrintEnds?.();
    this._stopPrintEnds = null;
    this._layers.paper = null;
    this._isLayerForPrint = false;
    window.removeEventListener("resize", this._onViewChanged);
    this._root.remove();
    this._root = null;
    this._gutter = null;
    this._stack = null;
    this._code = null;
    this._input = null;
    this._isTyping = false;
    this._isLayerHidden = false;
    this._plainReason = null;
    this._shown = "";
    this._lines = [];
    this._carried = [];
    this._blocks = [];
    this._extraLines = 0;
    this._before = null;
    this._match = null;
    this._fitted = null;
    return text;
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   * @returns true when a step was undone
   */
  undo(): boolean {
    return this._replay(false);
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   * @returns true when a step was redone
   */
  redo(): boolean {
    return this._replay(true);
  }

  /**
   * Spec: INV-88.
   * Summary: The method shall apply a whole operation (a fold, a replace, a replace of all) as one undo step (NE-18).
   * Summary: The method shall write only the part that changed into the textarea (N1).
   * @purity non-pure
   */
  setText(text: string, selStart: number, selEnd: number) {
    if (!this._root) return;
    this._operate(textChange((this._input as HTMLTextAreaElement).value, text), selStart, selEnd);
  }

  /**
   * Spec: INV-90 (7).
   * Why: Save as gave a name of another language, so the layer follows the text now: the pause's work at once.
   * Why: A pause that waited would tell the host that typing stopped, so its work here tells it too, or the unsaved mark would stay as it was.
   * @purity non-pure
   */
  recolor() {
    if (!this._root) return;
    const didPauseWait = this._settleTimer !== 0;
    clearTimeout(this._settleTimer);
    this._settleTimer = 0;
    this._settleNow();
    if (didPauseWait) this._host.onTextSettled();
  }

  /**
   * Summary: The method shall select a range (a Find match) without moving the focus, and the next typing starts a new undo step from it.
   * @purity non-pure
   */
  select(start: number, end: number) {
    if (!this._root) return;
    this._noteInHistory((history) => history.noteSelection(start, end)); // Summary: First, a typing step shall end where its caret is.
    this._putSelection(start, end);
  }

  /**
   * @purity non-pure
   * @param line - 0-based
   */
  moveCaretToLine(line: number) {
    if (!this._root) return;
    const at = this._layers.json?.startOf(line) ?? lineStartIn((this._input as HTMLTextAreaElement).value, line);
    this.select(at, at);
  }

  /**
   * Spec: INV-80 (5), INV-86 (2), INV-130 (6).
   * Summary: The method shall return a DOM range over the layer's text from start to end (a Find match is marked on it), or null when Find's offsets wait for the pause (edited since the layer was written whole).
   * Why: An empty layer gets that text alone, so the range of an earlier call is gone then.
   * @purity non-pure
   */
  rangeOf(start: number, end: number): Range | null {
    if (!this._root || this._isTyping) return null;
    const isSeparate = this._layers.json !== null || this._isLayerEmpty();
    return isSeparate ? this._putMatch(start, end) : rangeIn(this._code as HTMLElement, start, end);
  }

  /**
   * Summary: The method shall end the open typing step with the selection now.
   * @purity non-pure
   */
  _closeHistory() {
    (this._history as CodeEditHistory).noteCaretMove();
    (this._history as CodeEditHistory).shrinkClosedSteps();
  }

  /**
   * Spec: INV-137 (7).
   * Summary: The method shall tell the history of a move of the caret, which ends the open typing step.
   * Why: When it throws, the step can be lost, and an Undo past it would write a text that never was.
   * @purity non-pure
   */
  _noteInHistory(note: (history: CodeEditHistory) => void) {
    if (!runEditStep("history", () => note(this._history as CodeEditHistory))) this._restartHistory(this.text());
  }

  /**
   * Spec: INV-137 (7).
   * Summary: The method shall make the history begin again from this text, with nothing to undo or redo.
   * Why: After a record that failed, the parts kept in the older steps have other places in the text now, so an Undo of them would write a text that never was.
   * @purity non-pure
   */
  _restartHistory(text: string) {
    const input = this._input as HTMLTextAreaElement;
    (this._history as CodeEditHistory).reset(text, input.selectionStart, input.selectionEnd);
  }

  // Section: non-pure: internals

  /**
   * Summary: The DOM of the editor shall be #codeEditBody > .code-edit-gutter + .code-edit-stack > (pre.code-edit-layer > code > span.code-edit-block*) + textarea.
   * @purity non-pure
   */
  _build() {
    const root = document.createElement("div");
    root.id = "codeEditBody";
    const gutter = document.createElement("div");
    gutter.className = "code-edit-gutter";
    gutter.setAttribute("aria-hidden", "true");
    const stack = document.createElement("div");
    stack.className = "code-edit-stack";
    const layer = document.createElement("pre");
    layer.className = "code-edit-layer";
    layer.setAttribute("aria-hidden", "true");
    const code = document.createElement("code");
    layer.append(code);
    const input = document.createElement("textarea");
    input.className = "code-edit-input";
    input.spellcheck = false;
    input.wrap = "off";
    input.setAttribute("autocapitalize", "off");
    keepTextFromBrowser(input);
    input.setAttribute("autocorrect", "off");
    input.setAttribute("aria-label", CONFIG.messages.codeEdit.editorLabel);
    stack.append(layer, input);
    root.append(gutter, stack);
    input.addEventListener("input", (e) => this._onInput(e));
    input.addEventListener("keydown", (e) => this._onKeyDown(e));
    input.addEventListener("beforeinput", (e) => this._onBeforeInput(e));
    input.addEventListener("pointerdown", () => this._noteInHistory((history) => history.noteCaretMove()));
    input.addEventListener("scroll", () => this._onScroll());
    input.addEventListener("compositionstart", () => this._onCompositionStart());
    input.addEventListener("compositionend", () => this._onCompositionEnd());
    this._root = root;
    this._gutter = gutter;
    this._stack = stack;
    this._code = code;
    this._input = input;
  }

  /**
   * Spec: INV-137 (1)(2).
   * Summary: When the user types (or the browser edits), the method shall first tell the host the new text, and then send the text and the selection to the undo history (no comparison), let the layer follow (colored: the lines touched, found by comparing the text with the layer's; plain: the lines typed make room), and wait for the pause.
   * @purity non-pure
   */
  _onInput(e: { data?: string | null; inputType?: string } | undefined) {
    const input = this._input as HTMLTextAreaElement;
    const text = input.value;
    const before = this._before;
    this._before = null;
    this._reportTextChanged(text);
    // Why: The selection after is read only when needed, because reading it costs WebKit time that grows with the text.
    if (!runEditStep("history", () => (this._history as CodeEditHistory).recordTyping(text, null, null, before))) this._restartHistory(text);
    const composing = this._composing;
    const typed = e?.data;
    const isComposedText = composing && e?.inputType === "insertCompositionText" && typeof typed === "string";
    if (isComposedText) composing.end = composing.start + typed.length;
    if (!runEditStep("layer", () => this._followTyping(e, text, before))) this._hideLayer();
    runEditStep("pause", () => this._scheduleSettle());
  }

  /** @purity non-pure */
  _followTyping(e: { data?: string | null; inputType?: string } | undefined, text: string, before: number[] | null) {
    if (this._layers.json) {
      this._followJson(text, null);
      return;
    }
    if (this._canFollow(text)) this._followEdit(text, textChange(this._shown, text));
    else this._leaveLayer(lineFeedsIn(this._insertedText(e, text, before)));
  }

  /**
   * Why: The layer gives the height of the lines it holds, so lines added since it was written need room; lines removed by the editor's own edits are taken off (count < 0), while those removed by typing are not known, so the room is never less than the lines need.
   * @purity non-pure
   */
  _addRoomForLines(count: number) {
    if (count === 0) return;
    this._extraLines += count;
    (this._stack as HTMLDivElement).style.setProperty("--code-extra-lines", String(Math.max(0, this._extraLines)));
  }

  /**
   * Spec: INV-86.
   * Summary: The method shall make the lines an edit touched again, each colored alone, and write only the blocks holding them (BI-26).
   * Why: highlight.js takes too long for a key on long lines, so when the touched lines are longer than CONFIG.codeEdit.typedColorMaxChars in all, the edit goes into the layer's colored text instead (_writeEditInLayer) and the pause colors it.
   * @purity non-pure
   * @param text - the text after the edit
   * @param change - from the layer's text
   */
  _followEdit(text: string, change: { at: number; removed: string; inserted: string }) {
    const { at, removed, inserted } = change;
    const first = lineOfOffset(text, at);
    const replaced = lineFeedsIn(removed) + 1;
    const span = this._blockSpan(first, replaced);
    const start = at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
    const next = text.indexOf("\n", at + inserted.length);
    const end = next < 0 ? text.length : next;
    const now = end - start <= CONFIG.codeEdit.typedColorMaxChars;
    const isFollowed = span && (now || this._writeEditInLayer(span, first, change));
    if (!isFollowed) {
      this._leaveLayer(lineFeedsIn(inserted) - lineFeedsIn(removed));
      return;
    }
    if (now) {
      this._takeLinesFromLayer(span);
      const carried = this._carried[first] ?? "";
      const scope = carriedScope(carried);
      const lines = text.slice(start, end).split("\n");
      this._lines.splice(first, replaced, ...lines.map((line) => this._lineHtml(line, carried, scope)));
      this._carried.splice(first, replaced, ...lines.map(() => carried));
      this._writeBlocks(span, span.count - replaced + lines.length, { first: first - span.start, replaced, added: lines.length });
    }
    this._colors?.colorNearScreenSoon(); // Why: an edit can bring chunks onto the screen with no scroll
    this._shown = text;
    this._isTyping = true;
    this._markComposition();
  }

  /**
   * Spec: INV-86 (b-1), (b-2).
   * Summary: The method shall write an edit in long lines, its characters and line feeds too, into the layer's text as it is colored, so the lines keep their colors and no highlight.js runs.
   * Why: The layer holds the colors, so the lines' HTML is taken from it when a block is written again.
   * Why: The text node after a line feed starts a line, so a place at a line's start is taken there and an insert lands in that line, not at the end of the line before.
   * @purity non-pure
   * @param span - _blockSpan of the lines
   * @param firstLine - the first line (0-based)
   * @param change - from the layer's text
   * @returns false when the layer does not hold the place (nothing usable written)
   */
  _writeEditInLayer(
    span: { from: number; to: number; start: number },
    firstLine: number,
    { at, removed, inserted }: { at: number; removed: string; inserted: string },
  ): boolean {
    const offset = at - lineStartIn(this._shown, span.start);
    const block = this._joinBlocks(span);
    const walker = document.createTreeWalker(block.el, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode() as Text | null;
    let seen = 0;
    while (node) {
      if (seen + node.data.length > offset) break;
      const after = walker.nextNode() as Text | null;
      const isPlaceAtNodeEnd = seen + node.data.length === offset && (!node.data.endsWith("\n") || !after);
      if (isPlaceAtNodeEnd) break;
      seen += node.data.length;
      node = after;
    }
    if (!node) return false;
    walker.currentNode = node;
    // Spec: 5.19.12.
    // Why: Whole values, not insertData / deleteData: Chromium takes about 0.9 s for insertData in a 47 KB line, and no time for a new value.
    const local = offset - seen;
    const here = Math.min(removed.length, node.data.length - local);
    const touched = [node];
    let taken = here;
    // Why: writing the node may cut its chunk at the inserted line feeds, and the walker would go into those parts
    for (let piece = walker.nextNode() as Text | null; piece; piece = walker.nextNode() as Text | null) {
      if (taken === removed.length) break;
      const cut = Math.min(removed.length - taken, piece.data.length);
      piece.data = piece.data.slice(cut);
      this._colors?.noteEdit(piece, 0, cut, 0);
      taken += cut;
      touched.push(piece);
    }
    node.data = node.data.slice(0, local) + inserted + node.data.slice(local + here);
    this._colors?.noteEdit(node, local, here, inserted.length);
    this._dropFindMarks((node) => (touched as Node[]).includes(node));
    if (taken < removed.length) return false;
    const lines = lineFeedsIn(inserted) + 1;
    const old = lineFeedsIn(removed) + 1;
    this._lines.splice(firstLine, old, ...Array(lines).fill(null));
    this._carried.splice(firstLine, old, ...Array(lines).fill(this._carried[firstLine] ?? ""));
    block.count += lines - old;
    return true;
  }

  /**
   * Summary: The method shall make the blocks of a span one (their nodes moved into the first), so an edit over them can go into one block's text.
   * Why: Find's marks with an end in the nodes moved are taken away first, because moving them puts the ends elsewhere.
   * @purity non-pure
   * @param span - _blockSpan
   * @returns the block
   */
  _joinBlocks(span: { from: number; to: number }): { el: Element; count: number } {
    const blocks = this._blocks;
    const block = blocks[span.from];
    const moved = blocks.splice(span.from, span.to - span.from, block).slice(1);
    if (moved.length > 0) this._dropFindMarks((node) => moved.some(({ el }) => el.contains(node)));
    for (const { el, count } of moved) {
      // Why: one node a call: a paste into a long line can leave more children in a block than a call takes as arguments
      for (let node = el.firstChild; node; node = el.firstChild) block.el.append(node);
      el.remove();
      block.count += count;
    }
    return block;
  }

  /**
   * Spec: INV-86 (4).
   * Why: A new value or a move puts the ends of the ranges elsewhere, so Find's marks with an end in nodes an edit wrote into or moved are taken away; Find marks again when typing stops.
   * @purity non-pure
   * @param touches - whether an end's node was written into or moved
   */
  _dropFindMarks(touches: (node: Node) => boolean) {
    const highlights = globalThis.CSS?.highlights;
    if (!highlights) return;
    for (const name of FIND_HIGHLIGHTS) {
      const ranges = highlights.get(name);
      if (ranges && [...ranges].some((range) => touches(range.startContainer) || touches(range.endContainer))) highlights.delete(name);
    }
  }

  /**
   * Summary: The method shall take the HTML of lines written into the layer's text (_writeEditInLayer) back from their blocks (cut into lines with their open tags), so a block can be written again from _lines.
   * @purity non-pure
   * @param span - _blockSpan
   */
  _takeLinesFromLayer(span: { from: number; to: number; start: number }) {
    let start = span.start;
    for (const { el, count } of this._blocks.slice(span.from, span.to)) {
      if (this._lines.slice(start, start + count).includes(null)) this._takeBlockLines(el, start, count);
      start += count;
    }
  }

  /**
   * @purity non-pure
   * @param start - the first line of the block
   * @param count - the number of its lines
   */
  _takeBlockLines(block: Element, start: number, count: number) {
    const { lines, carried } = splitHighlightedLines(block.innerHTML);
    for (const n of indexRange(0, count)) {
      if (this._lines[start + n] !== null) continue;
      this._lines[start + n] = lines[n];
      this._carried[start + n] = carried[n] || this._carried[start + n]; // Why: A block cut alone loses the context, so an earlier carried value is kept when the new one is empty.
    }
  }

  /**
   * Spec: INV-86 (e).
   * @purity non-pure
   * @param span - _blockSpan
   * @param edit - the lines the edit replaced and those it made, from the span's start (LongLineSyntaxColors.recolorChunks)
   */
  _writeBlocks(
    span: { from: number; to: number; start: number },
    count: number,
    edit: { first: number; replaced: number; added: number },
  ) {
    const blocks = this._blocks;
    const size = CONFIG.codeEdit.layerBlockLines;
    const lines = this._lines.slice(span.start, span.start + count) as string[];
    const block = blocks[span.from];
    const oldElements = blocks.slice(span.from, span.to).map(({ el }) => el);
    const coloredPlaces = this._colors?.readColoredPlaces(oldElements);
    this._colors?.releaseChunks(oldElements);
    const canRewriteInPlace = oldElements.length === 1 && count <= size && (count === 1 || !lines.some(isChunkedLine));
    if (canRewriteInPlace) {
      block.el.innerHTML = blockInnerHtml(lines); // Spec: INV-19.
      block.count = count;
      this._colors?.recolorChunks([block.el], coloredPlaces as Map<number, Set<number>>, edit);
      return;
    }
    const counts = blockCounts(lines, size);
    const fresh = document.createElement("template");
    fresh.innerHTML = blocksHtml(lines, counts);
    const written = [...fresh.content.children] as HTMLElement[];
    const { cssText } = (block.el as HTMLElement).style;
    if (cssText !== "") for (const el of written) el.style.cssText = cssText; // Why: The lines stay where _placeBlocks put them until the pause.
    block.el.before(fresh.content);
    for (const el of oldElements) el.remove();
    blocks.splice(span.from, oldElements.length, ...written.map((el, i) => ({ el, count: counts[i] })));
    this._colors?.recolorChunks(written, coloredPlaces as Map<number, Set<number>>, edit);
  }

  /**
   * Spec: INV-86 (b).
   * Summary: The method shall return one line colored alone, in the tags open at its start (carried): inside a scope of text (a comment, a string) in that scope's color, else colored by highlight.js in the innermost sub-language open (or the file's language) and wrapped in those tags.
   * Why: The purity is that of highlight, which the host gives (it may keep measurements and start coloring in the background).
   * @purity non-pure
   * @param carried - the tags open at the line's start
   * @param scope - carriedScope(carried)
   */
  _lineHtml(line: string, carried: string, scope: { depth: number; isText: boolean; language: string | null }): string {
    if (line === "") return "";
    const close = "</span>".repeat(scope.depth);
    if (scope.isText) return this._makeLayerLine(carried + escapeHtml(line) + close);
    const html = scope.language ? this._host.highlight(line, scope.language) : this._host.highlight(line);
    return this._makeLayerLine(carried + (html ?? escapeHtml(line)) + close);
  }

  /**
   * Why: The layer cannot follow (plain, or the text grew over the plain limit), so the lines added make room, and the textarea's text shows until the pause writes the layer again.
   * @purity non-pure
   * @param lines - the lines added (less than 0: removed)
   */
  _leaveLayer(lines: number) {
    this._addRoomForLines(lines);
    if (this._isLayerHidden) this._isTyping = true;
    else {
      this._hideLayer();
      this._markComposition();
    }
  }

  /**
   * Spec: INV-137 (8).
   * Summary: The method shall show the textarea's text in place of the layer until the layer is written again.
   * Why: A layer that failed halfway shows another text than the one that is saved.
   * @purity non-pure
   */
  _hideLayer() {
    this._isTyping = true;
    this._isLayerHidden = true;
    (this._root as HTMLDivElement).classList.add(TYPING_CLASS);
  }

  /**
   * Spec: INV-137 (8).
   * @purity non-pure
   */
  _drawLayer(text: string) {
    if (!runEditStep("layer", () => this._writeLayer(text))) this._hideLayer();
  }

  /**
   * Spec: INV-86 (c), INV-148.
   * Why: The JSON window can become ready during an active composition, so it needs the start even while the textarea is visible.
   * @purity non-pure
   */
  _onCompositionStart() {
    const canWindow = this._canWindowJson((this._input as HTMLTextAreaElement).value);
    const isPlain = this._plainReason !== null || this._isLayerHidden;
    if (!canWindow && isPlain) return;
    const start = (this._input as HTMLTextAreaElement).selectionStart;
    this._composing = { start, end: start };
  }

  /**
   * @purity non-pure
   */
  _onCompositionEnd() {
    this._composing = null;
    this._markComposition();
  }

  /**
   * Spec: INV-86 (c).
   * Summary: The method shall underline the IME composition's text on the layer (a CSS highlight over the layer's text), or take the underline away when there is no composition, an empty one, or a layer that does not hold the text.
   * @purity non-pure
   */
  _markComposition() {
    const highlights = globalThis.CSS?.highlights;
    if (!highlights || typeof Highlight !== "function") return;
    const composing = this._composing;
    const shown = composing && composing.end > composing.start && this._root && this._plainReason === null && !this._isLayerHidden;
    const range = shown ? this._lineRange(composing.start, composing.end) : null;
    if (range) highlights.set(COMPOSING_HIGHLIGHT, new Highlight(range));
    else highlights.delete(COMPOSING_HIGHLIGHT);
  }

  /**
   * Spec: INV-88 (3).
   * Summary: The method shall replace the browser's Undo / Redo (the Edit menu, a context menu) by this editor's own (NE-7).
   * Why: Any other input that begins a typing step, or pastes or drops, needs the selection before it (where the step begins); it is read only then, because WebKit's cost grows with the text.
   * @purity non-pure
   */
  _onBeforeInput(e: InputEvent) {
    if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
      e.preventDefault();
      if (e.inputType === "historyUndo") this.undo();
      else this.redo();
      return;
    }
    const pasted = typeof e.inputType === "string" && e.inputType.startsWith("insertFrom");
    this._before = pasted || (this._history as CodeEditHistory).isNextTypingNewStep() ? [(this._input as HTMLTextAreaElement).selectionStart, (this._input as HTMLTextAreaElement).selectionEnd] : null;
  }

  /**
   * Spec: INV-87, INV-88, INV-92, INV-14 (2).
   * Why: A key taken here is preventDefault-ed, so the document's shortcuts see it handled.
   * Why: Keys during IME composition belong to the IME, so none acts.
   * Why: A held fold, Undo or Redo key acts once, as the shortcuts outside it.
   * @purity non-pure
   */
  _onKeyDown(e: KeyboardEvent) {
    if (isImeKey(e)) return;
    if (CARET_KEYS.has(e.key)) {
      this._noteInHistory((history) => history.noteCaretMove());
      return;
    }
    const direction = this._foldDirection(e);
    if (direction) {
      if (!this._host.canFold()) return;
      e.preventDefault();
      if (!e.repeat) this._host.onFold(direction);
      return;
    }
    const letter = shortcutLetter(e, this._isApple);
    const isRedo = (letter === "z" && e.shiftKey) || (letter === "y" && !e.shiftKey && !this._isApple);
    const isUndo = letter === "z" && !e.shiftKey;
    if (isUndo || isRedo) {
      e.preventDefault();
      if (e.repeat) return;
      if (isRedo) this.redo();
      else this.undo();
      return;
    }
    const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
    if (hasModifier) return;
    if (e.key === "Tab") {
      e.preventDefault();
      this._indent(e.shiftKey);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const input = this._input as HTMLTextAreaElement;
      this._insertTyped("\n" + leadingIndentAt(input.value, input.selectionStart));
    } else if (e.key === "Escape") {
      e.preventDefault();
      (this._input as HTMLTextAreaElement).blur(); // Why: Esc blurs the textarea so that Tab then moves the focus (NE-5).
    }
  }

  /**
   * Summary: The method shall indent or outdent the selected lines by one unit (Tab / Shift+Tab, NE-5) as one undo step.
   * @purity non-pure
   */
  _indent(outdent: boolean) {
    const input = this._input as HTMLTextAreaElement;
    const change = indentChange(input.value, input.selectionStart, input.selectionEnd, this._unit, outdent);
    if (change) this._operate(change, change.start, change.end);
  }

  /**
   * Spec: INV-80 (5), INV-88 (7).
   * Why: In Chromium a mouse press on a button leaves the selection of the page in the textarea, and that one then puts the caret back where it was, or at 0 after a write.
   * @purity non-pure
   */
  _putSelection(start: number, end: number) {
    const input = this._input as HTMLTextAreaElement;
    const page = window.getSelection();
    if (document.activeElement !== input && page?.anchorNode?.childNodes[page.anchorOffset] === input) page.removeAllRanges();
    input.setSelectionRange(start, end);
  }

  /**
   * Why: setRangeText fires no input event, so writing the operation's changed part starts no typing step, and the history records that part, so the texts are not compared.
   * @purity non-pure
   * @param selStart - the selection after it
   */
  _operate(change: { at: number; removed: string; inserted: string }, selStart: number, selEnd: number) {
    const input = this._input as HTMLTextAreaElement;
    const before = [input.selectionStart, input.selectionEnd];
    const history = this._history as CodeEditHistory;
    const isStepClosed = runEditStep("history", () => history.noteCaretMove()); // Summary: An open typing step shall end with the selection before the edit.
    const text = this._writePart(change.at, change.removed, change.inserted);
    runEditStep("selection", () => this._putSelection(selStart, selEnd));
    const isRecorded = isStepClosed && runEditStep("history", () => history.recordOperation(text, selStart, selEnd, before, change));
    if (!isRecorded) this._restartHistory(text);
    this._edited(change, text);
  }

  /**
   * Summary: The method shall undo (redo false) or redo one step: the step's changed part is written back into the textarea, and the selection of the step is put.
   * @purity non-pure
   * @returns true when a step was undone / redone
   */
  _replay(redo: boolean): boolean {
    if (!this._root) return false;
    let change = null as { at: number; removed: string; inserted: string } | null;
    /** @purity non-pure */
    const edit = (at: number, removed: string, inserted: string) => {
      change = { at, removed, inserted };
      return this._writePart(at, removed, inserted);
    };
    const history = this._history as CodeEditHistory;
    let step = null as TextEdit | null;
    /** @purity non-pure */
    const replay = () => {
      step = redo ? history.redo(edit) : history.undo(edit);
    };
    if (!runEditStep("history", replay)) this._restartHistory(this.text());
    const placed = step as TextEdit | null; // Why: The compiler does not see that replay sets it.
    if (placed) runEditStep("selection", () => this._putSelection(placed.selStart, placed.selEnd));
    if (!change) return false;
    this._edited(change, placed?.text ?? this.text());
    return true;
  }

  /**
   * Spec: INV-88, INV-137 (1).
   * Summary: The method shall write the changed part into the textarea, and tell the host the new text before anything else can fail.
   * @purity non-pure
   * @returns the text after it
   */
  _writePart(at: number, removed: string, inserted: string): string {
    const input = this._input as HTMLTextAreaElement;
    input.setRangeText(inserted, at, at + removed.length);
    const text = input.value;
    this._reportTextChanged(text);
    return text;
  }

  /** Spec: INV-148. @purity non-pure */
  _reportTextChanged(text: string) {
    if (this._isLargeJson(text)) this._host.stopWholeColoring?.();
    this._host.onTextChanged(text);
  }

  /**
   * Summary: The method shall insert typed text at the selection as the browser types it (its own scroll to the caret, an input event), and by setRangeText where the browser cannot.
   * @purity non-pure
   */
  _insertTyped(text: string) {
    let inserted = false;
    try {
      inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }
    if (inserted) return;
    const input = this._input as HTMLTextAreaElement;
    this._before = [input.selectionStart, input.selectionEnd];
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    this._onInput({ data: text });
  }

  /**
   * Summary: After the editor's own edit (Undo, Redo, an operation), the method shall let the layer follow its changed part (colored: the lines it touched; plain: room for the lines it added, counted in its changed part only) and wait for the pause, as for typing.
   * @purity non-pure
   * @param change - the changed part
   * @param text - the text now
   */
  _edited(change: { at: number; removed: string; inserted: string }, text: string) {
    if (!runEditStep("layer", () => this._followOwnEdit(change, text))) this._hideLayer();
    runEditStep("pause", () => this._scheduleSettle());
  }

  /** @purity non-pure */
  _followOwnEdit(change: { at: number; removed: string; inserted: string }, text: string) {
    if (this._layers.json) {
      this._followJson(text, change);
      return;
    }
    const isLayerInStep = this._shown.length - change.removed.length + change.inserted.length === text.length;
    if (isLayerInStep && this._canFollow(text)) this._followEdit(text, change);
    else this._leaveLayer(lineFeedsIn(change.inserted) - lineFeedsIn(change.removed));
  }

  /** Spec: INV-148. @purity non-pure */
  _followJson(text: string, change: { at: number; removed: string; inserted: string } | null) {
    const json = this._layers.json as JsonWindowLayer;
    const isFollowed = json.edit(text, change);
    this._isTyping = true;
    this._match?.line.remove();
    this._match = null;
    const count = json.index(text);
    this._addRoomForLines(count - this._lineCount - this._extraLines);
    if (!isFollowed) this._hideLayer();
    this._markComposition();
  }

  /**
   * Summary: When the textarea scrolled itself (more lines, or a longer line, than the room made while typing), the method shall make it as large as its text plus some room, put it back unscrolled, and scroll the page by as much where the caret would otherwise be past the window's edge.
   * @purity non-pure
   */
  _onScroll() {
    const input = this._input as HTMLTextAreaElement;
    if (!input) return;
    const dx = input.scrollLeft;
    const dy = input.scrollTop;
    if (dx === 0 && dy === 0) return;
    const rect = input.getBoundingClientRect();
    if (dy !== 0) (this._stack as HTMLDivElement).style.minHeight = `${input.scrollHeight + GROW_PX}px`;
    if (dx !== 0) this._widen(GROW_PX);
    input.scrollTop = 0;
    input.scrollLeft = 0;
    const right = rect.right + dx - window.innerWidth;
    const down = rect.bottom + dy - window.innerHeight;
    if (right > 0 || down > 0) window.scrollBy(Math.max(0, right), Math.max(0, down));
  }

  /**
   * @purity non-pure
   */
  _scheduleSettle() {
    clearTimeout(this._settleTimer);
    /** @purity non-pure */
    this._settleTimer = setTimeout(() => {
      this._settleTimer = 0;
      this._settleNow();
      this._host.onTextSettled();
    }, CONFIG.codeEdit.highlightPauseMs);
  }

  /**
   * @purity non-pure
   */
  _settleNow() {
    if (!this._root) return;
    const text = this.text();
    if (!runEditStep("history", () => (this._history as CodeEditHistory).shrinkClosedSteps())) this._restartHistory(text);
    this._drawLayer(text);
  }

  /**
   * Spec: INV-130 (4).
   * Why: A zoom and a new window size come as many resize events, and neither is a key, so one check waits for the last of them.
   * @purity non-pure
   */
  _scheduleViewCheck() {
    clearTimeout(this._viewTimer);
    this._fitted = null; // Why: A zoom changes the widths of the characters.
    if (this._layers.json) {
      this._standOff?.forgetMeasures(true);
      const { top, lineHeight } = this._metrics();
      this._layers.json.invalidateCheck(this._readLineTops(), lineHeight, top);
    }
    /** @purity non-pure */
    this._viewTimer = setTimeout(() => {
      this._viewTimer = 0;
      if (!this._layers.json) this._standOff?.forgetMeasures();
      if (this._settleTimer !== 0) return; // Why: the pause to come does the same work
      if (!this._layers.json && this._readPlainReason((this._input as HTMLTextAreaElement).value) === this._plainReason) {
        if (this._plainReason !== null) this._fitWidth(this.text());
        this._placeMatch(); // Why: a zoom lays the lines out anew, and the match and the blocks stand by px.
        this._placeBlocks();
        return;
      }
      this._settleNow();
      this._host.onLayoutChanged();
    }, CONFIG.codeEdit.highlightPauseMs);
  }

  /**
   * Spec: INV-86 (2).
   * Summary: The method shall put a match into the empty layer, transparent, where the textarea lays it out, in place of the match put before.
   * Why: The whole text there takes too long (INV-86 (2)), and Find marks one match at a time here.
   * Why: A short line goes in from its start; far along a line two boxes' sums of widths part, so there the match alone goes in, at the place measured, as an indent, which keeps the tab stops.
   * Why: A match can be the whole text, so only as much of it goes in as a colored layer holds.
   * @purity non-pure
   * @returns null when the text ends before the match
   */
  _putMatch(start: number, end: number): Range | null {
    const text = (this._input as HTMLTextAreaElement).value;
    if (end > text.length) return null;
    const before = textBeforeInLine(text, start);
    const matchEnd = Math.min(end, start + CONFIG.codeEdit.highlightMaxChars);
    const match = text.slice(start, matchEnd);
    const nextBreak = text.indexOf("\n", matchEnd);
    const after = text.slice(matchEnd, nextBreak < 0 ? text.length : nextBreak);
    const hasBidi = hasBidirectionalText(before) || hasBidirectionalText(match) || hasBidirectionalText(after);
    const needsIndent = !hasBidi && before.length > CONFIG.codeEdit.snapLineChars;
    const line = document.createElement("span");
    line.className = `${BLOCK_CLASS} ${MATCH_CLASS}`;
    line.textContent = (needsIndent ? "" : before) + match + (hasBidi ? after : "");
    if (this._layers.json) {
      this._match?.line.remove();
      (this._code as HTMLElement).prepend(line);
    } else (this._code as HTMLElement).replaceChildren(line);
    this._match = { line, start, needsIndent };
    this._placeMatch();
    const from = needsIndent ? 0 : before.length;
    return rangeIn(line, from, from + match.length);
  }

  /**
   * Spec: INV-86 (2), INV-130 (4).
   * Summary: The method shall put the match of _putMatch, if the layer holds one, at the place the textarea gives its characters now.
   * Why: The match moves with its range, so Find need not mark it again.
   * @purity non-pure
   */
  _placeMatch() {
    if (!this._match) return;
    const { line, start, needsIndent } = this._match;
    line.style.top = `${(this.placeOf(start) as { offset: number }).offset}px`;
    if (!needsIndent) return;
    const before = textBeforeInLine((this._input as HTMLTextAreaElement).value, start);
    line.style.textIndent = `${(this._standOff as CaretGapMeter).caretPlacePx(before)}px`;
  }

  /**
   * Spec: INV-85 (1).
   * Summary: The method shall move each block of the layer to where the textarea lays out its lines.
   * Why: WebKit adds up the rounding of the lines' heights in one long text, as in the textarea and the gutter, but not over blocks, so at some zooms the colors stood off the characters far down.
   * @purity non-pure
   */
  _placeBlocks() {
    if (this._lineCount < UNROUNDED_LINES || this._blocks.length === 0) return;
    if ((this._stack as HTMLDivElement).offsetHeight === 0) return;
    const blocks = this._blocks;
    const { starts, shiftOf } = this._readBlockShifts();
    const last = blocks.length - 1;
    const isAnyMoved = blocks.some(({ el }) => (el as HTMLElement).style.top !== "");
    const isAnyOff = () => [last, last >> 1].some((index) => Math.abs(shiftOf(index)) >= MIN_SHIFT_PX);
    if (!isAnyMoved && !isAnyOff()) return; // Why: At most zooms no line is off.
    const shifts = readStraightParts(starts, shiftOf);
    for (const [index, { el }] of blocks.entries()) {
      (el as HTMLElement).style.cssText = Math.abs(shifts[index]) >= MIN_SHIFT_PX ? `position: relative; top: ${shifts[index].toFixed(2)}px` : "";
    }
  }

  /**
   * Spec: INV-86 (2), INV-130.
   * Why: A text with no colors is asked too, because its layer is laid out as a colored one's (INV-130 (7)).
   * @purity non-pure
   */
  _readPlainReason(text: string): PlainReason | null {
    if (text.length > CONFIG.codeEdit.highlightMaxChars) {
      if (!this._host.isJson?.()) return "length";
      if (text.length > CONFIG.codeEdit.jsonColorMaxChars) return "jsonLength";
      if (!CONFIG.codeEdit.hasJsonColorsAfterGiveUp && this._host.isColoringOff?.(text)) return "slow";
      return null;
    }
    this._keepLongLineInPlace(text);
    if (this._host.isColoringOff?.(text)) return "slow";
    return (this._standOff as CaretGapMeter).checkGapOverLimit(text) ? "longLine" : null;
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  _isLargeJson(text: string): boolean {
    return text.length > CONFIG.codeEdit.highlightMaxChars && this._host.isJson?.() === true;
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  _canWindowJson(text: string): boolean {
    return text.length <= CONFIG.codeEdit.jsonColorMaxChars && this._isLargeJson(text);
  }

  /**
   * Spec: INV-85, INV-148.
   * Summary: The method shall return whether the text can be narrower than the one the stack was fitted to: an edit took characters or a line's end away from a line that may have been the widest.
   * Why: Only the lines the edit touched are measured. While the window gives the textarea more room than the text needs, no text narrows it.
   * @purity non-pure
   */
  _canBeNarrower(fitted: { text: string; widthPx: number; roomPx: number }, text: string): boolean {
    const input = this._input as HTMLTextAreaElement;
    const isWindowWider = input.clientWidth > fitted.roomPx;
    if (isWindowWider || fitted.text === text) return false;
    const { at, removed, inserted } = textChange(fitted.text, text);
    if (removed === "" && !inserted.includes("\n")) return false;
    const end = fitted.text.indexOf("\n", at + removed.length);
    const touched = textBeforeInLine(fitted.text, at) + fitted.text.slice(at, end < 0 ? fitted.text.length : end);
    if (touched.length > CONFIG.codeEdit.highlightMaxChars) return true;
    const { paddingLeft, paddingRight } = window.getComputedStyle(input);
    const paddingPx = (parseFloat(paddingLeft) || 0) + (parseFloat(paddingRight) || 0);
    return (this._standOff as CaretGapMeter).textWidthPx(touched) + paddingPx + WIDTH_ROUNDING_PX >= fitted.widthPx;
  }

  /** Spec: INV-85. @purity non-pure */
  _widen(extraPx: number) {
    const widthPx = (this._input as HTMLTextAreaElement).scrollWidth;
    const roomPx = widthPx + extraPx;
    (this._stack as HTMLDivElement).style.minWidth = `${roomPx}px`;
    if (this._fitted) this._fitted = { ...this._fitted, widthPx, roomPx };
  }

  /**
   * Spec: INV-85, INV-148.
   * Summary: The method shall make the stack as wide as the text, and only wider when no edit can have made the text narrower.
   * Why: The stack keeps its old width until the textarea reports the width of the current text independently of that minimum.
   * Why: Each new width of the textarea lays the whole text out again (about 0.2 s for 5 MB, measured 2026-12-29), and this runs at each typing pause.
   * @purity non-pure
   */
  _fitWidth(text: string) {
    const input = this._input as HTMLTextAreaElement;
    const stack = this._stack as HTMLElement;
    const spacing = (this._root as HTMLDivElement).style.getPropertyValue("--code-edit-spacing");
    const fitted = this._fitted;
    if (fitted?.spacing === spacing && !this._canBeNarrower(fitted, text)) {
      this._fitted = { ...fitted, text };
      const grownPx = input.scrollWidth - input.clientWidth;
      // Why: Typing at the end of the widest line grows it by a character or two at each pause, and room past it spares most of them a new layout.
      if (grownPx > 0) this._widen(grownPx <= GROW_PX ? GROW_PX : 0);
      return;
    }
    const isLayerFlat = [...(this._code as HTMLElement).childNodes].every((node) => node === this._match?.line);
    if (stack.style.minWidth === "" && isLayerFlat) {
      // Why: Nothing but the window gives the textarea its width here, so it tells the text's as it is.
      const widthPx = input.scrollWidth;
      const isWiderThanWindow = widthPx > input.clientWidth;
      if (isWiderThanWindow) stack.style.minWidth = `${widthPx}px`;
      this._fitted = { text, spacing, widthPx, roomPx: isWiderThanWindow ? widthPx : 0 };
      return;
    }
    const left = this._page.preview.scrollLeft;
    const pageLeft = window.scrollX;
    const width = input.style.width;
    input.style.width = "0px";
    const needed = input.scrollWidth;
    input.style.width = width;
    stack.style.minWidth = `${needed}px`;
    this._fitted = { text, spacing, widthPx: needed, roomPx: needed };
    if (this._page.preview.scrollLeft !== left) this._page.preview.scrollLeft = left;
    if (window.scrollX !== pageLeft) window.scrollTo(pageLeft, window.scrollY);
  }

  /** Spec: INV-148. @purity non-pure */
  _createJsonLayer(): JsonWindowLayer {
    return new JsonWindowLayer({
      root: this._root as HTMLElement,
      fitWidth: () => this._fitWidth(this.text()),
      code: this._code as HTMLElement,
      input: this._input as HTMLTextAreaElement,
      preview: this._page.preview,
      info: this._page.info,
      colors: this._colors,
      meter: this._standOff as CaretGapMeter,
      host: this._host,
      composition: () => this._markComposition(),
      /** Spec: INV-148. @purity non-pure */
      checked: (reason) => {
        this._plainReason = reason;
        this._root?.classList.toggle(PLAIN_CLASS, reason !== null);
        this._placeMatch();
        this._host.onAlignmentChanged?.();
      },
    });
  }

  /**
   * Summary: The method shall do the work kept off the keys (the pause, and the start): plain or colored by _readPlainReason, the gutter when the number of lines changed, and the room made while typing taken back.
   * @purity non-pure
   */
  _writeLayer(text: string) {
    const isLargeJson = this._isLargeJson(text);
    if (isLargeJson) this._host.stopWholeColoring?.();
    const canWindow = isLargeJson && text.length <= CONFIG.codeEdit.jsonColorMaxChars;
    if (!canWindow && this._layers.json) {
      this._layers.json.stop();
      this._layers.json = null;
      (this._standOff as CaretGapMeter).forgetMeasures();
    }
    const reason = this._readPlainReason(text);
    const isPlain = reason !== null;
    if (canWindow && !isPlain) this._layers.json ??= this._createJsonLayer();
    if (isPlain && this._layers.json) {
      this._layers.json.stop();
      this._layers.json = null;
    }
    const style = (this._stack as HTMLDivElement).style;
    if (!this._layers.json || this._plainReason !== "failed") this._plainReason = reason;
    this._match?.line.remove();
    this._match = null;
    (this._root as HTMLDivElement).classList.toggle(PLAIN_CLASS, this._plainReason !== null);
    const count = this._layers.json?.index(text) ?? lineFeedsIn(text) + 1;
    if (count !== this._lineCount) {
      this._lineCount = count;
      (this._gutter as HTMLDivElement).textContent = gutterText(count);
      style.setProperty("--code-lines", String(count));
    }
    style.removeProperty("--code-extra-lines");
    style.minHeight = "";
    this._extraLines = 0;
    if (this._layers.json) {
      this._shown = "";
      this._lines = [];
      this._carried = [];
      this._blocks = [];
      const { top, lineHeight } = this._metrics();
      this._layers.json.draw(this._readLineTops(), lineHeight, top);
    } else if (isPlain) {
      // Why: The spacing stays in a long line (_readPlainReason set it), so no character jumps when the colors go or come back.
      if (reason === "length" || reason === "jsonLength") (this._root as HTMLDivElement).style.removeProperty("--code-edit-spacing");
      this._fitWidth(text);
      this._colors?.clear();
      // Why: One box a line, with no chunks, stands where the textarea's characters do in the browser that has such a line (spec 5.19.12).
      const plainLines = this._isLayerEmpty() ? [] : escapeHtml(text).split("\n");
      (this._code as HTMLElement).innerHTML = blocksHtml(plainLines, blockCounts(plainLines, CONFIG.codeEdit.layerBlockLines)); // Spec: INV-19.
      this._shown = "";
      this._lines = [];
      this._carried = [];
      this._blocks = [];
    } else {
      const size = CONFIG.codeEdit.layerBlockLines;
      const html = this._host.highlight(text);
      const { lines: colored, carried } = splitHighlightedLines(html ?? escapeHtml(text));
      const lines = colored.map((line) => this._makeLayerLine(line));
      const counts = blockCounts(lines, size);
      this._colors?.clear();
      (this._code as HTMLElement).innerHTML = blocksHtml(lines, counts); // Why: highlight.js output and escaped text only, so no script (INV-19)
      this._shown = text;
      this._lines = lines;
      this._carried = carried;
      this._blocks = [...(this._code as HTMLElement).children].map((el, i) => ({ el, count: counts[i] }));
      style.minWidth = "";
      this._fitted = null;
      this._placeBlocks();
      this._colors?.colorNearScreen();
    }
    this._isTyping = false;
    if (this._isLayerHidden) {
      this._isLayerHidden = false;
      (this._root as HTMLDivElement).classList.remove(TYPING_CLASS);
    }
    this._markComposition();
  }

  /**
   * Spec: INV-86 (e).
   * Why: the width stays on once set, so that no line jumps at the length; it is read at the pause because a zoom may have changed
   * @purity non-pure
   */
  _keepLongLineInPlace(text: string) {
    const spacingPx = (this._standOff as CaretGapMeter).spacingPx(text);
    if (spacingPx !== null) (this._root as HTMLDivElement).style.setProperty("--code-edit-spacing", `${spacingPx}px`);
  }

  /**
   * Spec: INV-85 (7).
   * Why: Print shows the layer, so the pause's work runs now if it waits, and a plain text gets its text in the layer.
   * @purity non-pure
   */
  _fillLayerForPrint() {
    if (!this._root) return;
    this._restoreLayerAfterPrint(); // Why: A second print may start before the end of the first one is told.
    this._isLayerForPrint = true;
    const text = this.text();
    if (text.length > CONFIG.codeEdit.highlightMaxChars && this._host.isJson?.()) {
      this._layers.paper = JsonPrintLayer.append(this._root, text);
      return;
    }
    if (this._settleTimer) {
      clearTimeout(this._settleTimer);
      this._settleTimer = 0;
      this._settleNow();
      this._host.onTextSettled();
    }
    if (this._isLayerEmpty()) {
      this._layers.paper = document.createTextNode(`${(this._input as HTMLTextAreaElement).value}\n`);
      (this._code as HTMLElement).append(this._layers.paper); // Why: beside the match (hidden in print), whose range would end if it left the layer.
    }
    this._colors?.colorAll();
  }

  /**
   * Spec: INV-85 (7).
   * Why: This runs at each press and key, so it does nothing where no print filled the layer.
   * @purity non-pure
   */
  _restoreLayerAfterPrint() {
    if (!this._root || !this._isLayerForPrint) return;
    this._isLayerForPrint = false;
    this._layers.paper?.remove();
    this._layers.paper = null;
    this._colors?.colorNearScreen();
  }
}

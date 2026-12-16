import { CONFIG } from "../config.js";
import { escapeHtml, shortcutLetter } from "../utils.js";
import { inferIndentUnit, indentChange, leadingIndentAt } from "../indentText.js";
import { textChange } from "./CodeEditHistory.js";
import { SEARCH_HIGHLIGHTS } from "./DocumentSearch.js";
import LongLineColors from "./LongLineColors.js";
import { lineFeedsIn } from "../caretMatching.js";
import { blockCounts, charSpacingPx, hasLineOver, isChunkedLine } from "../longLineTokens.js";
import { releaseCodeView, splitHighlightedLines } from "./SourceFileRenderer.js";

// Spec: INV-88.
// Why: These keys move the caret without typing, so the next typing starts a new undo step (NE-18).
const CARET_KEYS = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"]);

const PLAIN_CLASS = "code-edit-plain";
// Spec: INV-86.
// Why: The layer could not follow an edit (plain, or the text grew over the plain limit), so the textarea's text shows until the pause.
const TYPING_CLASS = "code-edit-typing";
// Spec: INV-86 (a).
// Why: A block holds lines of the layer, so an edit writes again only its blocks.
const BLOCK_CLASS = "code-edit-block";
// Spec: INV-86 (c).
// Why: The textarea's own mark is transparent with its text, so the layer carries the CSS highlight of the IME composition's text.
const COMPOSING_HIGHLIGHT = "grsmd-code-composing";
// Summary: The class of a highlight.js sub-language's span (xml's <script> / <style>) is "language-<id>".
const LANGUAGE_PREFIX = "language-";
// Summary: GROW_PX is the room added past the text, in px, when the textarea had to scroll itself.
const GROW_PX = 64;
// Why: A long sample shows a text box's sum error (WebKit 0.0004 px a character at 4,096 characters, Chromium none), so the width comes from a short sample, exact in 32-bit floats at a zoom of 3 too.
const CHAR_SAMPLE_CLASS = "code-edit-char-sample";
const CHAR_SAMPLE_EXACT_CHARS = 256;
const CHAR_SAMPLE_SHORT_CHARS = 1024;
const CHAR_SAMPLE_LONG_CHARS = 4096;
// Why: This is the error limit because over it a long sample differs from a short one by more than rounding (1/64 px over 1,024 characters); under a zoom of 0.3 rounding passes it, and the spacing goes on in Chromium too, at no harm but its time.
const CHAR_WIDTH_ERROR_PX = 5e-5;
// Why: The width is taken under the step by this much, so a rounding up stays on the step; 30,000 characters add 0.3 px.
const CHAR_WIDTH_MARGIN_PX = 1e-5;

/**
 * @typedef {object} CodeEditorHost
 * @property {(text: string, language?: string|null) => string|null} highlight
 * @property {() => boolean} canFold
 * @property {(direction: "fold"|"unfold") => void} onFold
 * @property {(text: string) => void} onTextChanged
 * @property {() => void} onTextSettled
 */

/**
 * @purity pure
 * @param {string} text
 * @param {number} line
 * @returns {number}
 */
function lineStartOffset(text, line) {
  let at = 0;
  for (let n = 0; n < line; n++) {
    const next = text.indexOf("\n", at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return at;
}

/**
 * @purity pure
 * @param {string} text
 * @param {number} offset
 * @returns {number}
 */
function lineOfOffset(text, offset) {
  let line = 0;
  for (let at = text.indexOf("\n"); at >= 0 && at < offset; at = text.indexOf("\n", at + 1)) line++;
  return line;
}

/**
 * Spec: INV-86 (b).
 * Summary: The function shall tell what the tags open at a line's start (carried) mean for coloring that line alone: how many there are, whether the innermost is a scope of text (a comment, a string: CONFIG.codeEdit.textScopeClasses), and the innermost sub-language (a highlight.js "language-<id>" span), if any.
 * @purity semi-pure-immutable
 * @param {string} carried
 * @returns {{depth: number, isText: boolean, language: string|null}}
 */
function carriedScope(carried) {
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
 * @param {Element} root
 * @param {number} start
 * @param {number} end
 * @returns {Range|null}
 */
function rangeIn(root, start, end) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  /** @type {[Text, number]|null} */
  let from = null;
  let at = 0;
  for (let node = /** @type {Text|null} */ (walker.nextNode()); node; node = /** @type {Text|null} */ (walker.nextNode())) {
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

/**
 * @purity pure
 * @param {string[]} lines
 * @returns {string}
 */
function blockInnerHtml(lines) {
  return `${lines.join("\n")}\n`;
}

/**
 * @purity pure
 * @param {string[]} lines - the lines' HTML
 * @param {number[]} counts - blockCounts
 * @returns {string}
 */
function blocksHtml(lines, counts) {
  let html = "";
  let at = 0;
  for (const count of counts) {
    html += `<span class="${BLOCK_CLASS}">${blockInnerHtml(lines.slice(at, at + count))}</span>`;
    at += count;
  }
  return html;
}

/**
 * @purity pure
 * @param {number} count
 * @returns {string}
 */
function gutterText(count) {
  return Array.from({ length: count }, (_, i) => i + 1).join("\n");
}

/**
 * Spec: SC-27, INV-85, INV-86, INV-87, INV-88, INV-92.
 * Summary: The class is the editing surface of the code view: the whole file in one textarea laid over a highlighted layer, with line numbers, no wrapping and no scroll of its own (the page scrolls as in the view).
 * Why: The layer holds blocks of lines (CONFIG.codeEdit.layerBlockLines a block), because one element a line costs WebKit too much.
 * Why: A key makes again the lines it touched (INV-86, BI-26): the textarea's text stays transparent and the layer stays shown, so the text typed is colored at once.
 * Why: Each line is colored alone, so inside a comment or a string of several lines it takes that scope's color, and inside another span open at its start (a sub-language of an HTML file, parameters over several lines) it is colored in that span's language and wrapped in the span.
 * Why: In lines longer than CONFIG.codeEdit.typedColorMaxChars a key runs no highlight.js, so an edit writes its characters, line feeds too, into the lines' colored text and the pause colors them.
 * Why: Finding the lines compares the text with the layer's, which only a colored text (at most CONFIG.codeEdit.highlightMaxChars) does; a key writes no gutter and reads no layout.
 * Why: When typing stops for CONFIG.codeEdit.highlightPauseMs (the pause), the whole layer is written again (colored in context) and the gutter follows the number of lines; the IME composition's text is underlined on the layer by a CSS highlight.
 * Why: A text longer than CONFIG.codeEdit.highlightMaxChars is plain, so the textarea's text always shows, the layer stays empty (print fills it), a key does no work on the whole text (G10), the lines typed (known from the input event) make room under the text at once, and the number of lines gives the height.
 * Why: Should the textarea scroll itself (a line longer, or more lines, than the room made), it is made larger at once and the page scrolls instead; isPlain tells the caller (a toast once a document, INV-86 (2)).
 * Why: Undo and Redo are its own (INV-88): a CodeEditHistory given by the caller (it lives as long as the document); Tab / Shift+Tab, a fold and a replace are one step each, and typing is one step until it pauses or the caret moves.
 * Why: These operations, Undo and Redo write only the part that changed into the textarea (setRangeText; N1): no assignment of the whole value, and no count or comparison over the whole text (a replace or a fold, given a whole new text, finds the changed part by textChange's block comparison).
 * Why: The editor calls back the port CodeEditorHost (CodeEditController), so these meanings hold: highlight(text, language?) -> string|null (highlight.js HTML in a language, default the file's; null: not colored), canFold() -> boolean (the fold keys are taken: JSON, INV-92), onFold(direction) ("fold" / "unfold" pressed in the editor), onTextChanged(text) (the text changed: typing, Undo, an operation) and onTextSettled() (typing stopped for highlightPauseMs, the pause).
 */
export default class CodeEditor {
  /**
   * @purity non-pure
   * @param {HTMLElement} previewEl - #preview: the editor replaces the view's body there
   * @param {CodeEditorHost} host - CodeEditorHost
   * @param {{isApple?: boolean}} [platform] - isApple: Cmd is the primary modifier, the
   *   fold keys are Cmd+Option+[ / ] (INV-14, INV-92)
   */
  constructor(previewEl, host, { isApple = false } = {}) {
    this._previewEl = previewEl;
    this._host = host;
    this._isApple = isApple;
    /** @type {HTMLDivElement|null} */
    this._root = null; // Summary: #codeEditBody while editing.
    /** @type {HTMLDivElement|null} */
    this._gutter = null;
    /** @type {HTMLDivElement|null} */
    this._stack = null;
    /** @type {HTMLElement|null} */
    this._code = null; // Summary: The layer's <code>.
    /** @type {HTMLTextAreaElement|null} */
    this._input = null; // Summary: The textarea.
    /** @type {import("./CodeEditHistory.js").default|null} */
    this._history = null;
    this._unit = CONFIG.codeEdit.defaultIndent;
    this._lineCount = 0; // Summary: The lines the gutter shows; 0: not written yet.
    this._plain = false;
    this._typing = false; // Summary: Edited since the layer was written whole: its offsets wait for the pause.
    this._hidden = false; // Summary: The layer could not follow an edit: hidden until the pause (TYPING_CLASS).
    this._shown = ""; // Summary: The text the layer holds (colored), line by line.
    /** @type {(string|null)[]} */
    this._lines = []; // Summary: A line of the layer: its HTML (its spans closed).
    /** @type {string[]} */
    this._carried = []; // Summary: A line of the layer: the highlight.js tags open at its start.
    /** @type {{el: Element, count: number}[]} */
    this._blocks = []; // Summary: The layer's blocks in order: {el, count} (count: its lines).
    this._composing = null; // Summary: {start, end}: the IME composition's text, marked on the layer.
    this._extraLines = 0; // Summary: Lines added since the layer was written.
    this._before = null; // Summary: The selection at the last beforeinput: where a typing step begins.
    this._colors = null; // Spec: INV-86 (e). null: not editing, or the browser has no CSS highlights
    this._hasWidthError = null; // Spec: INV-86 (e). null: not read yet
    this._settleTimer = 0;
    this._onBeforePrint = () => this._fillLayerForPrint();
    this._onAfterPrint = () => this._restoreLayerAfterPrint();
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean} true while editing
   */
  isActive() {
    return this._root !== null;
  }

  /**
   * Spec: INV-87.
   * @purity semi-pure-mutable
   * @returns {string}
   */
  get indentUnit() {
    return this._unit;
  }

  /**
   * Spec: INV-86 (2). Summary: true while editing a text the start or the last pause found over CONFIG.codeEdit.highlightMaxChars (no colors).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  get isPlain() {
    return this._root !== null && this._plain;
  }

  /**
   * Why: The editor takes the place of the view's body in the preview at the same scroll place (the same line height and top), so the view does not move.
   * @purity non-pure
   * @param {string} text - LF text
   * @param {import("./CodeEditHistory.js").default} history - kept by the caller across edit modes
   */
  start(text, history) {
    if (this._root) this.stop();
    this._history = history;
    this._unit = inferIndentUnit(text, CONFIG.codeEdit.defaultIndent);
    this._build();
    this._colors = LongLineColors.isSupported() ? new LongLineColors(/** @type {HTMLElement} */ (this._code)) : null;
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    input.value = text;
    this._lineCount = 0;
    const scrollY = window.scrollY;
    releaseCodeView(this._previewEl);
    this._previewEl.replaceChildren(/** @type {HTMLDivElement} */ (this._root));
    this._writeLayer(text);
    if (window.scrollY !== scrollY) window.scrollTo(0, scrollY);
    const caret = lineStartOffset(text, this._firstShownLine());
    input.setSelectionRange(caret, caret);
    history.noteSelection(caret, caret);
    history.readSelectionWith(() => [input.selectionStart, input.selectionEnd]);
    input.focus({ preventScroll: true });
    window.addEventListener("beforeprint", this._onBeforePrint);
    window.addEventListener("afterprint", this._onAfterPrint);
  }

  /**
   * @purity non-pure
   * @returns {string} the text edited
   */
  stop() {
    if (!this._root) return "";
    const text = /** @type {HTMLTextAreaElement} */ (this._input).value;
    clearTimeout(this._settleTimer);
    this._settleTimer = 0;
    this._composing = null;
    this._markComposition();
    this._colors?.stop();
    this._colors = null;
    this._hasWidthError = null;
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).noteCaretMove(); // Summary: The typing step shall end with the selection now.
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).readSelectionWith(null);
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).settle();
    window.removeEventListener("beforeprint", this._onBeforePrint);
    window.removeEventListener("afterprint", this._onAfterPrint);
    this._root.remove();
    this._root = null;
    this._gutter = null;
    this._stack = null;
    this._code = null;
    this._input = null;
    this._typing = false;
    this._hidden = false;
    this._shown = "";
    this._lines = [];
    this._carried = [];
    this._blocks = [];
    this._extraLines = 0;
    this._before = null;
    return text;
  }

  /**
   * @purity semi-pure-mutable
   * @returns {string} the text being edited ("" when not editing)
   */
  text() {
    return this._input ? this._input.value : "";
  }

  /**
   * @purity semi-pure-mutable
   * @returns {HTMLTextAreaElement|null}
   */
  get input() {
    return this._input;
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canUndo() {
    return Boolean(this._history?.canUndo());
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canRedo() {
    return Boolean(this._history?.canRedo());
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   * @returns {boolean} true when a step was undone
   */
  undo() {
    return this._replay(false);
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   * @returns {boolean} true when a step was redone
   */
  redo() {
    return this._replay(true);
  }

  /**
   * Spec: INV-88.
   * Summary: The method shall apply a whole operation (a fold, a replace, a replace of all) as one undo step (NE-18).
   * Why: Only the part that changed is written into the textarea (N1).
   * @purity non-pure
   * @param {string} text
   * @param {number} selStart
   * @param {number} selEnd
   */
  setText(text, selStart, selEnd) {
    if (!this._root) return;
    this._operate(textChange(/** @type {HTMLTextAreaElement} */ (this._input).value, text), selStart, selEnd);
  }

  /**
   * Spec: INV-90 (7).
   * Why: Save as gave a name of another language, so the layer follows the text now: the pause's work at once.
   * @purity non-pure
   */
  recolor() {
    if (!this._root) return;
    clearTimeout(this._settleTimer);
    this._settleTimer = 0;
    this._settleNow();
  }

  /**
   * Summary: The method shall select a range (a Search match) without moving the focus, and the next typing starts a new undo step from it.
   * @purity non-pure
   * @param {number} start
   * @param {number} end
   */
  select(start, end) {
    if (!this._root) return;
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).noteSelection(start, end); // Summary: First, a typing step shall end where its caret is.
    /** @type {HTMLTextAreaElement} */ (this._input).setSelectionRange(start, end);
  }

  /**
   * @purity non-pure
   * @param {number} line - 0-based
   */
  moveCaretToLine(line) {
    if (!this._root) return;
    const at = lineStartOffset(/** @type {HTMLTextAreaElement} */ (this._input).value, line);
    this.select(at, at);
  }

  /**
   * Summary: The method shall return where a line is: the textarea, and how far below its top the line's top is (for ScrollMemento.scrollTargetTo).
   * @purity semi-pure-mutable
   * @param {number} line - 0-based
   * @returns {{element: HTMLElement, offset: number}|null}
   */
  linePlace(line) {
    if (!this._root) return null;
    const { top, lineHeight } = this._metrics();
    return { element: /** @type {HTMLTextAreaElement} */ (this._input), offset: top + line * lineHeight };
  }

  /**
   * @purity semi-pure-mutable
   * @param {number} offset
   * @returns {{element: HTMLElement, offset: number}|null}
   */
  placeOf(offset) {
    if (!this._root) return null;
    return this.linePlace(lineOfOffset(/** @type {HTMLTextAreaElement} */ (this._input).value, offset));
  }

  /**
   * Summary: The method shall return a DOM range over the layer's text from start to end (a Search match is marked on it), or null when the layer does not hold the text now (plain) or the Search's offsets wait for the pause (edited since the layer was written whole).
   * @purity semi-pure-mutable
   * @param {number} start
   * @param {number} end
   * @returns {Range|null}
   */
  rangeOf(start, end) {
    if (!this._root || this._plain || this._typing) return null;
    return rangeIn(/** @type {HTMLElement} */ (this._code), start, end);
  }

  // Section: internals

  /**
   * Summary: The DOM of the editor is #codeEditBody > .code-edit-gutter + .code-edit-stack > (pre.code-edit-layer > code > span.code-edit-block*) + textarea.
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
    input.setAttribute("autocomplete", "off");
    input.setAttribute("autocorrect", "off");
    input.setAttribute("aria-label", CONFIG.messages.codeEdit.editorLabel);
    stack.append(layer, input);
    root.append(gutter, stack);
    input.addEventListener("input", (e) => this._onInput(e));
    input.addEventListener("keydown", (e) => this._onKeyDown(e));
    input.addEventListener("beforeinput", (e) => this._onBeforeInput(e));
    input.addEventListener("pointerdown", () => /** @type {import("./CodeEditHistory.js").default} */ (this._history).noteCaretMove());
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
   * Summary: When the user types (or the browser edits), the method shall send the text and the selection to the undo history (no comparison), let the layer follow (colored: the lines touched, found by comparing the text with the layer's; plain: the lines typed make room), and wait for the pause.
   * @purity non-pure
   * @param {{data?: string|null, inputType?: string}|undefined} e
   */
  _onInput(e) {
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    const text = input.value;
    const before = this._before;
    this._before = null;
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).recordTyping(text, null, null, before); // Why: The selection after is read only when needed, because reading it costs WebKit time that grows with the text.
    if (this._composing && e?.inputType === "insertCompositionText" && typeof e.data === "string") {
      this._composing.end = this._composing.start + e.data.length;
    }
    if (this._canFollow(text)) this._followEdit(text, textChange(this._shown, text));
    else this._leaveLayer(lineFeedsIn(this._insertedText(e, text, before)));
    this._scheduleSettle();
    this._host.onTextChanged(text);
  }

  /**
   * Summary: The method shall return the text an input inserted, from the event (not from the whole text): its data, a line break, or the piece between the selection before it and the caret after it (a paste or a drop without data), and "" when not known.
   * @purity semi-pure-mutable
   * @param {{data?: string|null, inputType?: string}|undefined} e
   * @param {string} text - the text after the input
   * @param {number[]|null} before - the selection before the input
   * @returns {string}
   */
  _insertedText(e, text, before) {
    if (!e) return "";
    if (e.inputType === "insertLineBreak" || e.inputType === "insertParagraph") return "\n";
    if (typeof e.data === "string") return e.data;
    if (before && typeof e.inputType === "string" && e.inputType.startsWith("insert")) {
      return text.slice(before[0], Math.max(before[0], /** @type {HTMLTextAreaElement} */ (this._input).selectionEnd));
    }
    return "";
  }

  /**
   * Why: The layer gives the height of the lines it holds, so lines added since it was written need room; lines removed by the editor's own edits are taken off (count < 0), while those removed by typing are not known, so the room is never less than the lines need.
   * @purity non-pure
   * @param {number} count
   */
  _addLines(count) {
    if (count === 0) return;
    this._extraLines += count;
    /** @type {HTMLDivElement} */ (this._stack).style.setProperty("--code-extra-lines", String(Math.max(0, this._extraLines)));
  }

  /**
   * Summary: The method shall return whether the layer can follow an edit that leaves this text: it holds the colored text (not plain, not hidden) and the text is not over the plain limit.
   * Why: The layer follows an edit only within the plain limit, so the comparison stays within it.
   * @purity semi-pure-mutable
   * @param {string} text
   * @returns {boolean}
   */
  _canFollow(text) {
    return !this._plain && !this._hidden && text.length <= CONFIG.codeEdit.highlightMaxChars;
  }

  /**
   * Spec: INV-86.
   * Summary: The method shall make the lines an edit touched again, each colored alone, and write only the blocks holding them (BI-26).
   * Why: When the touched lines are longer than CONFIG.codeEdit.typedColorMaxChars in all, the edit goes into the layer's colored text instead (_writeInText: no highlight.js; the pause colors it).
   * @purity non-pure
   * @param {string} text - the text after the edit
   * @param {{at: number, removed: string, inserted: string}} change - from the layer's text
   */
  _followEdit(text, change) {
    const { at, removed, inserted } = change;
    const first = lineOfOffset(text, at);
    const replaced = lineFeedsIn(removed) + 1;
    const span = this._blockSpan(first, replaced);
    const start = at === 0 ? 0 : text.lastIndexOf("\n", at - 1) + 1;
    const next = text.indexOf("\n", at + inserted.length);
    const end = next < 0 ? text.length : next;
    const now = end - start <= CONFIG.codeEdit.typedColorMaxChars;
    if (!span || (!now && !this._writeInText(span, first, change))) {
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
    this._typing = true;
    this._markComposition();
  }

  /**
   * Spec: INV-86 (b-1), (b-2).
   * Summary: The method shall write an edit in long lines, its characters and line feeds too, into the layer's text as it is colored, so the lines keep their colors and no highlight.js runs.
   * Why: The edit works on the text nodes, so the removed characters are taken out from the place on, the inserted ones are put into the text node there, and blocks the edit spans become one.
   * Why: The layer holds the colors, so the lines' HTML is taken from it when a block is written again.
   * Why: The text node after a line feed starts a line, so a place at a line's start is taken there and an insert lands in that line, not at the end of the line before.
   * @purity non-pure
   * @param {{from: number, to: number, start: number}} span - _blockSpan of the lines
   * @param {number} firstLine - the first line (0-based)
   * @param {{at: number, removed: string, inserted: string}} change - from the layer's text
   * @returns {boolean} false when the layer does not hold the place (nothing usable written)
   */
  _writeInText(span, firstLine, { at, removed, inserted }) {
    const offset = at - lineStartOffset(this._shown, span.start);
    const block = this._joinBlocks(span);
    const walker = document.createTreeWalker(block.el, NodeFilter.SHOW_TEXT);
    let node = /** @type {Text|null} */ (walker.nextNode());
    let seen = 0;
    while (node && seen + node.data.length <= offset) {
      const after = /** @type {Text|null} */ (walker.nextNode());
      if (seen + node.data.length === offset && (!node.data.endsWith("\n") || !after)) break;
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
    let rest = removed.length - here;
    // Why: writing the node may cut its chunk at the inserted line feeds, and the walker would go into those parts
    for (let piece = /** @type {Text|null} */ (walker.nextNode()); rest > 0 && piece; piece = /** @type {Text|null} */ (walker.nextNode())) {
      const taken = Math.min(rest, piece.data.length);
      piece.data = piece.data.slice(taken);
      this._colors?.noteEdit(piece, 0, taken, 0);
      rest -= taken;
      touched.push(piece);
    }
    node.data = node.data.slice(0, local) + inserted + node.data.slice(local + here);
    this._colors?.noteEdit(node, local, here, inserted.length);
    this._dropSearchMarks((node) => /** @type {Node[]} */ (touched).includes(node));
    if (rest > 0) return false;
    const lines = lineFeedsIn(inserted) + 1;
    const old = lineFeedsIn(removed) + 1;
    this._lines.splice(firstLine, old, ...Array(lines).fill(null));
    this._carried.splice(firstLine, old, ...Array(lines).fill(this._carried[firstLine] ?? ""));
    block.count += lines - old;
    return true;
  }

  /**
   * Summary: The method shall make the blocks of a span one (their nodes moved into the first), so an edit over them can go into one block's text.
   * Why: The Search's marks with an end in the nodes moved are taken away first, because moving them puts the ends elsewhere.
   * @purity non-pure
   * @param {{from: number, to: number}} span - _blockSpan
   * @returns {{el: Element, count: number}} the block
   */
  _joinBlocks(span) {
    const blocks = this._blocks;
    const block = blocks[span.from];
    const moved = blocks.slice(span.from + 1, span.to + 1).map(({ el }) => el);
    if (moved.length > 0) this._dropSearchMarks((node) => moved.some((el) => el.contains(node)));
    for (let b = span.from + 1; b <= span.to; b++) {
      // Why: one node a call: a paste into a long line can leave more children in a block than a call takes as arguments
      const source = blocks[b].el;
      for (let node = source.firstChild; node; node = source.firstChild) block.el.append(node);
      blocks[b].el.remove();
      block.count += blocks[b].count;
    }
    blocks.splice(span.from + 1, span.to - span.from);
    return block;
  }

  /**
   * Spec: INV-86 (4).
   * Why: A new value or a move puts the ends of the ranges elsewhere, so the Search's marks with an end in nodes an edit wrote into or moved are taken away; the Search marks again when typing stops.
   * @purity non-pure
   * @param {(node: Node) => boolean} touches - whether an end's node was written into or moved
   */
  _dropSearchMarks(touches) {
    const highlights = globalThis.CSS?.highlights;
    if (!highlights) return;
    for (const name of SEARCH_HIGHLIGHTS) {
      const ranges = highlights.get(name);
      if (ranges && [...ranges].some((range) => touches(range.startContainer) || touches(range.endContainer))) highlights.delete(name);
    }
  }

  /**
   * Summary: The method shall take the HTML of lines written into the layer's text (_writeInText) back from their blocks (cut into lines with their open tags), so a block can be written again from _lines.
   * @purity non-pure
   * @param {{from: number, to: number, start: number}} span - _blockSpan
   */
  _takeLinesFromLayer(span) {
    let start = span.start;
    for (let b = span.from; b <= span.to; b++) {
      const { el, count } = this._blocks[b];
      if (this._lines.slice(start, start + count).includes(null)) {
        const { lines, carried } = splitHighlightedLines(el.innerHTML);
        for (let n = 0; n < count; n++) {
          if (this._lines[start + n] !== null) continue;
          this._lines[start + n] = lines[n];
          this._carried[start + n] = carried[n] || this._carried[start + n]; // Why: A block cut alone loses the context, so an earlier carried value is kept when the new one is empty.
        }
      }
      start += count;
    }
  }

  /**
   * Summary: The method shall return the blocks that hold count lines from the line first: the indexes of the first and the last, the line the first starts with, and their lines in all; null when the layer does not hold those lines (a block missing, or taken off the layer).
   * @purity semi-pure-mutable
   * @param {number} first
   * @param {number} count
   * @returns {{from: number, to: number, start: number, count: number}|null}
   */
  _blockSpan(first, count) {
    const blocks = this._blocks;
    let from = 0;
    let start = 0;
    while (from < blocks.length && start + blocks[from].count <= first) start += blocks[from++].count;
    let to = from;
    let lines = 0;
    for (; to < blocks.length; to++) {
      lines += blocks[to].count;
      if (start + lines >= first + count) break;
    }
    if (to >= blocks.length) return null;
    for (let b = from; b <= to; b++) if (!blocks[b].el.isConnected) return null;
    return { from, to, start, count: lines };
  }

  /**
   * Spec: INV-86 (e).
   * @purity non-pure
   * @param {{from: number, to: number, start: number}} span - _blockSpan
   * @param {number} count
   * @param {{first: number, replaced: number, added: number}} edit - the lines the edit replaced and those it made, from the span's start (LongLineColors.putChunks)
   */
  _writeBlocks(span, count, edit) {
    const blocks = this._blocks;
    const size = CONFIG.codeEdit.layerBlockLines;
    const lines = /** @type {string[]} */ (this._lines.slice(span.start, span.start + count));
    const block = blocks[span.from];
    const oldElements = blocks.slice(span.from, span.to + 1).map(({ el }) => el);
    const coloredPlaces = this._colors?.readColoredPlaces(oldElements);
    this._colors?.releaseChunks(oldElements);
    if (span.from === span.to && count <= size && (count === 1 || !lines.some(isChunkedLine))) {
      block.el.innerHTML = blockInnerHtml(lines); // Spec: INV-19.
      block.count = count;
      this._colors?.putChunks([block.el], /** @type {Map<number, Set<number>>} */ (coloredPlaces), edit);
      return;
    }
    const counts = blockCounts(lines, size);
    const fresh = document.createElement("template");
    fresh.innerHTML = blocksHtml(lines, counts);
    const written = [...fresh.content.children];
    block.el.before(fresh.content);
    for (let b = span.from; b <= span.to; b++) blocks[b].el.remove();
    blocks.splice(span.from, span.to - span.from + 1, ...written.map((el, i) => ({ el, count: counts[i] })));
    this._colors?.putChunks(written, /** @type {Map<number, Set<number>>} */ (coloredPlaces), edit);
  }

  /**
   * Spec: INV-86 (b).
   * Summary: The method shall return one line colored alone, in the tags open at its start (carried): inside a scope of text (a comment, a string) in that scope's color, else colored by highlight.js in the innermost sub-language open (or the file's language) and wrapped in those tags.
   * @purity semi-pure-immutable
   * @param {string} line
   * @param {string} carried - the tags open at the line's start
   * @param {{depth: number, isText: boolean, language: string|null}} scope - carriedScope(carried)
   * @returns {string}
   */
  _lineHtml(line, carried, scope) {
    if (line === "") return "";
    const close = "</span>".repeat(scope.depth);
    if (scope.isText) return this._makeLayerLine(carried + escapeHtml(line) + close);
    const html = scope.language ? this._host.highlight(line, scope.language) : this._host.highlight(line);
    return this._makeLayerLine(carried + (html ?? escapeHtml(line)) + close);
  }

  /**
   * Spec: INV-86 (e).
   * @purity semi-pure-mutable
   * @param {string} html
   * @returns {string}
   */
  _makeLayerLine(html) {
    return this._colors ? this._colors.makeLayerLine(html) : html;
  }

  /**
   * Why: The layer cannot follow (plain, or the text grew over the plain limit), so the lines added make room, and the textarea's text shows until the pause writes the layer again.
   * @purity non-pure
   * @param {number} lines - the lines added (less than 0: removed)
   */
  _leaveLayer(lines) {
    this._addLines(lines);
    this._typing = true;
    if (this._hidden) return;
    this._hidden = true;
    /** @type {HTMLDivElement} */ (this._root).classList.add(TYPING_CLASS);
    this._markComposition();
  }

  /**
   * Why: The mark starts from the selection's start (read once, as at a typing step's start), and not on a plain text, where WebKit's read takes time growing with it.
   * @purity non-pure
   */
  _onCompositionStart() {
    if (this._plain || this._hidden) return;
    const start = /** @type {HTMLTextAreaElement} */ (this._input).selectionStart;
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
    const shown = composing && composing.end > composing.start && this._root && !this._plain && !this._hidden;
    const range = shown ? this._lineRange(composing.start, composing.end) : null;
    if (range) highlights.set(COMPOSING_HIGHLIGHT, new Highlight(range));
    else highlights.delete(COMPOSING_HIGHLIGHT);
  }

  /**
   * Summary: The method shall return a DOM range over the layer's text from start to end, within one line (found in its block, not by walking the whole layer), or null when the layer does not hold that text.
   * @purity semi-pure-mutable
   * @param {number} start
   * @param {number} end
   * @returns {Range|null}
   */
  _lineRange(start, end) {
    const text = this._shown;
    if (end > text.length) return null;
    const span = this._blockSpan(lineOfOffset(text, start), 1);
    if (!span) return null;
    const blockStart = lineStartOffset(text, span.start);
    return rangeIn(this._blocks[span.from].el, start - blockStart, end - blockStart);
  }

  /**
   * Spec: INV-88 (3).
   * Summary: The method shall replace the browser's Undo / Redo (the Edit menu, a context menu) by this editor's own (NE-7).
   * Why: Any other input that begins a typing step, or pastes or drops, needs the selection before it (where the step begins); it is read only then, because WebKit's cost grows with the text.
   * @purity non-pure
   * @param {InputEvent} e
   */
  _onBeforeInput(e) {
    if (e.inputType === "historyUndo" || e.inputType === "historyRedo") {
      e.preventDefault();
      if (e.inputType === "historyUndo") this.undo();
      else this.redo();
      return;
    }
    const pasted = typeof e.inputType === "string" && e.inputType.startsWith("insertFrom");
    this._before = pasted || /** @type {import("./CodeEditHistory.js").default} */ (this._history).startsStep() ? [/** @type {HTMLTextAreaElement} */ (this._input).selectionStart, /** @type {HTMLTextAreaElement} */ (this._input).selectionEnd] : null;
  }

  /**
   * Spec: INV-87, INV-88, INV-92, INV-14 (2).
   * Why: A key taken here is preventDefault-ed, so the document's shortcuts see it handled.
   * Why: Keys during IME composition belong to the IME, so none acts.
   * Why: A held fold, Undo or Redo key acts once, as the shortcuts outside it.
   * @purity non-pure
   * @param {KeyboardEvent} e
   */
  _onKeyDown(e) {
    if (e.isComposing || e.keyCode === 229) return;
    if (CARET_KEYS.has(e.key)) {
      /** @type {import("./CodeEditHistory.js").default} */ (this._history).noteCaretMove();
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
    if ((letter === "z" && !e.shiftKey) || isRedo) {
      e.preventDefault();
      if (e.repeat) return;
      if (isRedo) this.redo();
      else this.undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Tab") {
      e.preventDefault();
      this._indent(e.shiftKey);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const input = /** @type {HTMLTextAreaElement} */ (this._input);
      this._insertTyped("\n" + leadingIndentAt(input.value, input.selectionStart));
    } else if (e.key === "Escape") {
      e.preventDefault();
      /** @type {HTMLTextAreaElement} */ (this._input).blur(); // Why: Esc blurs the textarea so that Tab then moves the focus (NE-5).
    }
  }

  /**
   * Summary: The method shall return the fold key pressed, by its place (event.code, NE-27): Ctrl+Shift+[ / ] (Mac: Cmd+Option+[ / ], without Shift); null for any other key.
   * @purity semi-pure-immutable
   * @param {KeyboardEvent} e
   * @returns {"fold"|"unfold"|null}
   */
  _foldDirection(e) {
    const held = this._isApple
      ? e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey
      : e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;
    if (!held) return null;
    if (e.code === "BracketLeft") return "fold";
    if (e.code === "BracketRight") return "unfold";
    return null;
  }

  /**
   * Summary: The method shall indent or outdent the selected lines by one unit (Tab / Shift+Tab, NE-5) as one undo step.
   * @purity non-pure
   * @param {boolean} outdent
   */
  _indent(outdent) {
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    const change = indentChange(input.value, input.selectionStart, input.selectionEnd, this._unit, outdent);
    if (change) this._operate(change, change.start, change.end);
  }

  /**
   * Why: Its changed part is written into the textarea by setRangeText (no input event, so no typing step), and the history records that part (no comparison of the texts).
   * @purity non-pure
   * @param {{at: number, removed: string, inserted: string}} change
   * @param {number} selStart - the selection after it
   * @param {number} selEnd
   */
  _operate(change, selStart, selEnd) {
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    const before = [input.selectionStart, input.selectionEnd];
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).noteCaretMove(); // Summary: An open typing step shall end with the selection before the edit.
    const text = this._writePart(change.at, change.removed, change.inserted);
    input.setSelectionRange(selStart, selEnd);
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).recordOperation(text, selStart, selEnd, before, change);
    this._edited(change, text);
  }

  /**
   * Summary: The method shall undo (redo false) or redo one step: the step's changed part is written back into the textarea, and the selection of the step is put.
   * @purity non-pure
   * @param {boolean} redo
   * @returns {boolean} true when a step was undone / redone
   */
  _replay(redo) {
    if (!this._root) return false;
    let change = /** @type {{at: number, removed: string, inserted: string}|null} */ (null);
    /**
     * @purity non-pure
     * @param {number} at
     * @param {string} removed
     * @param {string} inserted
     */
    const edit = (at, removed, inserted) => {
      change = { at, removed, inserted };
      return this._writePart(at, removed, inserted);
    };
    const step = redo ? /** @type {import("./CodeEditHistory.js").default} */ (this._history).redo(edit) : /** @type {import("./CodeEditHistory.js").default} */ (this._history).undo(edit);
    if (!step) return false;
    /** @type {HTMLTextAreaElement} */ (this._input).setSelectionRange(step.selStart, step.selEnd);
    this._edited(/** @type {{at: number, removed: string, inserted: string}} */ (change), step.text);
    return true;
  }

  /**
   * Spec: INV-88.
   * Why: Only the changed part is written (removed, at at, becomes inserted); the textarea's own undo is not used.
   * @purity non-pure
   * @param {number} at
   * @param {string} removed
   * @param {string} inserted
   * @returns {string} the text after it
   */
  _writePart(at, removed, inserted) {
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    input.setRangeText(inserted, at, at + removed.length);
    return input.value;
  }

  /**
   * Summary: The method shall insert typed text at the selection as the browser types it (its own scroll to the caret, an input event), and by setRangeText where the browser cannot.
   * @purity non-pure
   * @param {string} text
   */
  _insertTyped(text) {
    let inserted = false;
    try {
      inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, text);
    } catch {
      inserted = false;
    }
    if (inserted) return;
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    this._before = [input.selectionStart, input.selectionEnd];
    input.setRangeText(text, input.selectionStart, input.selectionEnd, "end");
    this._onInput({ data: text });
  }

  /**
   * Summary: After the editor's own edit (Undo, Redo, an operation), the method shall let the layer follow its changed part (colored: the lines it touched; plain: room for the lines it added, counted in its changed part only) and wait for the pause, as for typing.
   * @purity non-pure
   * @param {{at: number, removed: string, inserted: string}} change - the changed part
   * @param {string} text - the text now
   */
  _edited(change, text) {
    if (this._canFollow(text) && this._shown.length - change.removed.length + change.inserted.length === text.length) {
      this._followEdit(text, change);
    } else {
      this._leaveLayer(lineFeedsIn(change.inserted) - lineFeedsIn(change.removed));
    }
    this._scheduleSettle();
    this._host.onTextChanged(text);
  }

  /**
   * Summary: When the textarea scrolled itself (more lines, or a longer line, than the room made while typing), the method shall make it as large as its text plus some room, put it back unscrolled, and scroll the page by as much where the caret would otherwise be past the window's edge.
   * @purity non-pure
   */
  _onScroll() {
    const input = /** @type {HTMLTextAreaElement} */ (this._input);
    if (!input) return;
    const dx = input.scrollLeft;
    const dy = input.scrollTop;
    if (dx === 0 && dy === 0) return;
    const rect = input.getBoundingClientRect();
    if (dy !== 0) /** @type {HTMLDivElement} */ (this._stack).style.minHeight = `${input.scrollHeight + GROW_PX}px`;
    if (dx !== 0) /** @type {HTMLDivElement} */ (this._stack).style.minWidth = `${input.scrollWidth + GROW_PX}px`;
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
    /** @type {import("./CodeEditHistory.js").default} */ (this._history).settle();
    this._writeLayer(/** @type {HTMLTextAreaElement} */ (this._input).value);
  }

  /**
   * Summary: The method shall do the work kept off the keys (the pause, and the start): plain or colored by the text's length, the gutter when the number of lines changed, and the room made while typing taken back.
   * @purity non-pure
   * @param {string} text
   */
  _writeLayer(text) {
    const plain = text.length > CONFIG.codeEdit.highlightMaxChars;
    const style = /** @type {HTMLDivElement} */ (this._stack).style;
    if (plain !== this._plain || this._lineCount === 0) {
      this._plain = plain;
      /** @type {HTMLDivElement} */ (this._root).classList.toggle(PLAIN_CLASS, plain);
    }
    const count = lineFeedsIn(text) + 1;
    if (count !== this._lineCount) {
      this._lineCount = count;
      /** @type {HTMLDivElement} */ (this._gutter).textContent = gutterText(count);
      style.setProperty("--code-lines", String(count));
    }
    style.removeProperty("--code-extra-lines");
    style.minHeight = "";
    this._extraLines = 0;
    if (plain) {
      /** @type {HTMLDivElement} */ (this._root).style.removeProperty("--code-edit-spacing");
      this._colors?.clear();
      /** @type {HTMLElement} */ (this._code).textContent = "";
      this._shown = "";
      this._lines = [];
      this._carried = [];
      this._blocks = [];
      if (style.minWidth === "") style.minWidth = `${/** @type {HTMLTextAreaElement} */ (this._input).scrollWidth}px`;
    } else {
      const size = CONFIG.codeEdit.layerBlockLines;
      const html = this._host.highlight(text);
      if (html !== null) this._keepLongLineInPlace(text);
      const { lines: colored, carried } = splitHighlightedLines(html ?? escapeHtml(text));
      const lines = colored.map((line) => this._makeLayerLine(line));
      const counts = blockCounts(lines, size);
      this._colors?.clear();
      /** @type {HTMLElement} */ (this._code).innerHTML = blocksHtml(lines, counts); // Why: highlight.js output and escaped text only, so no script (INV-19)
      this._colors?.colorNearScreen();
      this._shown = text;
      this._lines = lines;
      this._carried = carried;
      this._blocks = [.../** @type {HTMLElement} */ (this._code).children].map((el, i) => ({ el, count: counts[i] }));
      style.minWidth = "";
    }
    this._typing = false;
    if (this._hidden) {
      this._hidden = false;
      /** @type {HTMLDivElement} */ (this._root).classList.remove(TYPING_CLASS);
    }
    this._markComposition();
  }

  /**
   * Spec: INV-86 (e).
   * Why: the width stays on once set, so that no line jumps at the length; it is read at the pause because a zoom may have changed
   * @purity non-pure
   * @param {string} text
   */
  _keepLongLineInPlace(text) {
    if (this._hasWidthError === false || !hasLineOver(text, CONFIG.codeEdit.snapLineChars)) return;
    if (this._hasWidthError === null) {
      const shortWidthPx = this._readCharWidthPx(CHAR_SAMPLE_SHORT_CHARS);
      if (!(shortWidthPx > 0)) return;
      this._hasWidthError = Math.abs(this._readCharWidthPx(CHAR_SAMPLE_LONG_CHARS) - shortWidthPx) > CHAR_WIDTH_ERROR_PX;
      if (!this._hasWidthError) return;
    }
    const spacingPx = charSpacingPx(this._readCharWidthPx(CHAR_SAMPLE_EXACT_CHARS), CONFIG.codeEdit.charWidthStepPx, CHAR_WIDTH_MARGIN_PX);
    /** @type {HTMLDivElement} */ (this._root).style.setProperty("--code-edit-spacing", `${spacingPx}px`);
  }

  /**
   * @purity non-pure
   * @param {number} length - the sample's characters
   * @returns {number} the width in px, 0 when unknown
   */
  _readCharWidthPx(length) {
    const sample = document.createElement("span");
    sample.className = CHAR_SAMPLE_CLASS;
    sample.textContent = "0".repeat(length);
    /** @type {HTMLDivElement} */ (this._stack).append(sample);
    const width = sample.getBoundingClientRect().width / length;
    sample.remove();
    return width;
  }

  /**
   * Spec: INV-85 (7).
   * Why: Print shows the layer, so the pause's work runs now if it waits, and a plain text gets its text in the layer.
   * @purity non-pure
   */
  _fillLayerForPrint() {
    if (!this._root) return;
    if (this._settleTimer) {
      clearTimeout(this._settleTimer);
      this._settleTimer = 0;
      this._settleNow();
      this._host.onTextSettled();
    }
    if (this._plain) /** @type {HTMLElement} */ (this._code).textContent = /** @type {HTMLTextAreaElement} */ (this._input).value + "\n";
    this._colors?.colorAll();
  }

  /**
   * @purity non-pure
   */
  _restoreLayerAfterPrint() {
    if (!this._root) return;
    if (this._plain) /** @type {HTMLElement} */ (this._code).textContent = "";
    this._colors?.colorNearScreen();
  }

  /**
   * @purity semi-pure-mutable
   * @returns {{top: number, lineHeight: number}}
   */
  _metrics() {
    const style = window.getComputedStyle(/** @type {HTMLTextAreaElement} */ (this._input));
    const top = parseFloat(style.paddingTop);
    const lineHeight = parseFloat(style.lineHeight);
    return { top: Number.isFinite(top) ? top : 0, lineHeight: Number.isFinite(lineHeight) ? lineHeight : 0 };
  }

  /**
   * Why: The caret goes to the first line shown at the top of the preview when editing starts, so the view does not move.
   * @purity semi-pure-mutable
   * @returns {number}
   */
  _firstShownLine() {
    const { top, lineHeight } = this._metrics();
    if (lineHeight <= 0) return 0;
    const shownTop = Math.max(0, this._previewEl.getBoundingClientRect().top);
    const below = shownTop - /** @type {HTMLTextAreaElement} */ (this._input).getBoundingClientRect().top - top;
    return Math.max(0, Math.ceil(below / lineHeight));
  }
}

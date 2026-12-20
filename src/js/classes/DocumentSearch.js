// Spec: INV-80, INV-48, INV-88, SC-27.
// Why: The owner ruled the search behavior in S1 to S14, 2026-10-25.
// Summary: In the Markdown view the search shall look through the document's source (the model's body) and in the code view through the file's text, and it replaces in the edit modes only.

import { placeSidePanels } from "../sidePanels.js";
import { searchPattern, findMatches, occurrences, countOccurrences, replaceOne, replaceAll } from "../textSearch.js";
import { nextFrame, cancelFrame } from "../utils.js";

/** @typedef {import("./ScrollMemento.js").default} ScrollMemento */
/** @typedef {{button: HTMLButtonElement, column: HTMLElement, panel: HTMLElement, preview: HTMLElement, input: HTMLInputElement, matchCase: HTMLElement, regex: HTMLElement, count: HTMLElement, prev: HTMLElement, next: HTMLElement, close: HTMLElement, replaceRow: HTMLElement, replaceInput: HTMLInputElement, replaceOne: HTMLButtonElement, replaceAll: HTMLButtonElement}} SearchElements */
/** @typedef {{getModel: () => import("./MarkdownBlockModel.js").default|null, blockElement: (blockId: number) => HTMLElement|null, replaceBody: (text: string, offset: number) => Promise<void>}} SearchDocuments */
/** @typedef {{beforeReplace: () => boolean, toast: (message: string) => void}} SearchHost */
/** @typedef {{text: () => string, select: (start: number, end: number) => void, rangeOf: (start: number, end: number) => Range|null, placeOf: (offset: number) => {element: HTMLElement, offset: number}|null, setText: (text: string, selStart: number, selEnd: number) => void}} SearchCodeEditor */
/** @typedef {{query: string, isRegex: boolean, matchCase: boolean}} SearchConditions */

/** Summary: The constant shall hold the most matches counted and visited, while Replace all replaces every one. */
const MAX_MATCHES = 10000;
/** Summary: The constant shall hold the most marks put on the text of one block or line (more when the current match is further on). */
const MAX_MARKS = 100;
/** Summary: The constants shall name the CSS highlights (style.css ::highlight) of the other places and of the current one. */
const HIGHLIGHT = "grsmd-search";
const HIGHLIGHT_CURRENT = "grsmd-search-current";
/**
 * Spec: INV-86 (b).
 * Summary: The constant shall hold the highlight names that the code editor takes away from text it writes into.
 */
export const SEARCH_HIGHLIGHTS = Object.freeze([HIGHLIGHT, HIGHLIGHT_CURRENT]);
/** Why: Typing moves the view to the first match when it stops for this long (G10: a key costs little). */
export const TYPING_PAUSE_MS = 150;
/** Why: A regular expression is searched when typing stops for this long (owner ruling S13). */
export const REGEX_TYPING_PAUSE_MS = 300;
/** Summary: A scroll to a match shall put it a quarter of what is shown down, at least this far below its top. */
const REVEAL_RATIO = 0.25;
const REVEAL_MIN_PX = 8;

/**
 * Summary: The function shall return no range when the rendered text differs from the source (markup).
 * @purity semi-pure-immutable
 * @param {HTMLElement} element
 * @param {string} text
 * @param {boolean} matchCase
 * @param {number} atLeast
 * @returns {Range[]}
 */
export function textRanges(element, text, matchCase, atLeast) {
  if (text === "") return [];
  /** @type {Array<{node: Text, start: number}>} */
  const nodes = [];
  let joined = "";
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: /** @type {Text} */ (node), start: joined.length });
    joined += /** @type {Text} */ (node).data;
  }
  const hay = matchCase ? joined : joined.toLowerCase();
  const needle = matchCase ? text : text.toLowerCase();
  const ranges = [];
  let i = 0;
  /**
   * @purity non-pure
   * @param {number} offset
   * @param {boolean} isEnd
   * @returns {[Text, number]}
   */
  const point = (offset, isEnd) => {
    while (i + 1 < nodes.length && (isEnd ? nodes[i + 1].start < offset : nodes[i + 1].start <= offset)) i++;
    return [nodes[i].node, offset - nodes[i].start];
  };
  const most = Math.max(MAX_MARKS, atLeast);
  for (const at of occurrences(hay, needle)) {
    if (ranges.length >= most) break;
    const range = document.createRange();
    range.setStart(...point(at, false));
    range.setEnd(...point(at + needle.length, true));
    ranges.push(range);
  }
  return ranges;
}

export default class DocumentSearch {
  /**
   * @param {SearchElements} elements - button, column, panel, preview, input,
   *   matchCase, regex, count, prev, next, close, replaceRow, replaceInput,
   *   replaceOne, replaceAll
   * @param {ScrollMemento} scrollMemento - where the view is and how it scrolls
   * @param {SearchDocuments} documents - getModel() (MarkdownBlockModel|null),
   *   blockElement(blockId), replaceBody(text, offset) -> Promise
   * @param {SearchHost} host - beforeReplace(): boolean (commits the open
   *   edits first; false: replace nothing), toast(message)
   * @param {typeof import("../config.js").CONFIG.messages.search} messages - CONFIG.messages.search
   * @purity non-pure
   */
  constructor(elements, scrollMemento, documents, host, messages) {
    this.el = elements;
    this.scrollMemento = scrollMemento;
    this.documents = documents;
    this.host = host;
    this.messages = messages;
    this._mode = "unrendered";
    /** @type {SearchCodeEditor|null} */
    this._codeEditor = null; // Summary: The field shall hold the code editor while the code view is in edit mode (setCodeEditor).
    /** @type {RegExp|null} */
    this._pattern = null; // Summary: The field shall hold the pattern of the matches, or null for none (an empty query, or an invalid one: _invalid).
    this._invalid = false;
    /** @type {SearchConditions|null} */
    this._searched = null; // Summary: The field shall hold the conditions of the matches ({query, isRegex, matchCase}), or null when not searched for this text.
    this._stale = false; // Summary: The field shall be true when the text changed after a regular expression search, which is not run again by itself (M2).
    this._text = "";
    /** @type {RegExpExecArray[]} */
    this._matches = [];
    this._current = -1; // Summary: The field shall hold the index of the match gone to, or -1 for none yet.
    /** @type {HTMLElement|null} */
    this._hit = null; // Summary: The field shall hold the block or line marked, or null for none.
    this._typingTimer = 0; // Summary: The field shall hold the timer of the move (or the regular expression search) after typing stops, or 0 for none.
    this._pendingSteps = 0; // Summary: The field shall hold the count of the next / previous presses not yet moved to (negative: back).
    this._stepFrame = 0; // Summary: The field shall hold the frame that moves (a nextFrame id), or 0 when none is asked for.
    this._onResize = () => placeSidePanels(this.el.column, this.scrollMemento);
    this._wire();
  }

  /** @purity non-pure */
  _wire() {
    const el = this.el;
    el.button.addEventListener("click", () => (this.isShown() ? this.hide() : this.open()));
    el.close.addEventListener("click", () => this.hide());
    el.prev.addEventListener("click", () => this._queueStep(-1));
    el.next.addEventListener("click", () => this._queueStep(1));
    el.replaceOne.addEventListener("click", () => this._replace(false));
    el.replaceAll.addEventListener("click", () => this._replace(true));
    for (const toggle of [el.matchCase, el.regex]) {
      /** @purity non-pure */
      toggle.addEventListener("click", () => {
        toggle.setAttribute("aria-pressed", String(!this._isOn(toggle)));
        this._cancelPending();
        this._search();
      });
    }
    // Why: A key costs only the search (G10); the view moves when typing stops.
    // Why: A regular expression is searched only then (owner ruling S13): a slow
    // one does not block each key typed.
    /** @purity non-pure */
    el.input.addEventListener("input", () => {
      this._cancelPending();
      this._stale = false;
      if (this._isOn(el.regex)) {
        this._showCount();
        this._typingTimer = setTimeout(() => this._search(), REGEX_TYPING_PAUSE_MS);
        return;
      }
      this._run();
      this._showCount();
      this._typingTimer = setTimeout(() => this._step(1), TYPING_PAUSE_MS);
    });
    // Why: Down / Up: next / previous (owner ruling S7). Enter does nothing in
    // either field (S7, S12: it is pressed by mistake); Esc closes the panel
    // at once (S11).
    /** @purity non-pure */
    el.panel.addEventListener("keydown", (/** @type {KeyboardEvent} */ e) => {
      if (e.isComposing || e.keyCode === 229) return; // Why: The IME's own keys (choosing, canceling) must not act as panel keys.
      if (e.key === "Escape") {
        e.preventDefault();
        this.hide();
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target === el.input) {
        e.preventDefault();
        this._queueStep(e.key === "ArrowDown" ? 1 : -1);
      }
    });
  }

  /** @purity semi-pure-immutable */
  isShown() {
    return !this.el.panel.hidden;
  }

  /**
   * @param {'unrendered'|'markdown'|'code'} mode
   * @purity non-pure
   */
  setMode(mode) {
    this._mode = mode;
    this.el.button.disabled = mode === "unrendered";
    this._showReplaceRow();
    if (mode === "unrendered") this.hide();
    else if (this.isShown()) this.refresh();
  }

  /**
   * Spec: SC-27.
   * Summary: The method shall make the editor's text the one searched, selected in and replaced in (one undo step of the editor), until null brings the code view's lines back.
   * @param {SearchCodeEditor|null} editor - CodeEditor: text(), select(start, end),
   *   rangeOf(start, end) -> Range|null, placeOf(offset) -> {element, offset}|null,
   *   setText(text, selStart, selEnd) (one undo step)
   * @purity non-pure
   */
  setCodeEditor(editor) {
    this._codeEditor = editor;
    this._showReplaceRow();
    if (this.isShown()) this.refresh();
  }

  /**
   * Summary: The method shall show the replace row where replacing can be: the Markdown view and the code editor (its controls are on in edit mode only).
   * @purity non-pure
   */
  _showReplaceRow() {
    this.el.replaceRow.hidden = this._mode !== "markdown" && !this._codeEditor;
  }

  /**
   * Why: Owner ruling 2026-10-25: replacing is for the edit mode only.
   * @param {boolean} canReplace
   * @purity non-pure
   */
  setReplaceEnabled(canReplace) {
    for (const control of [this.el.replaceInput, this.el.replaceOne, this.el.replaceAll]) control.disabled = !canReplace;
  }

  /**
   * @purity non-pure
   */
  open() {
    if (this.el.button.disabled) return;
    if (!this.isShown()) {
      this.el.panel.hidden = false;
      this.el.button.setAttribute("aria-expanded", "true");
      this._onResize();
      window.addEventListener("resize", this._onResize);
      this.refresh();
    }
    this.el.input.focus();
    this.el.input.select();
  }

  /** @purity non-pure */
  hide() {
    if (!this.isShown()) return;
    if (this.el.panel.contains(document.activeElement)) /** @type {HTMLElement} */ (document.activeElement).blur();
    this._cancelPending();
    this._clearHit();
    window.removeEventListener("resize", this._onResize);
    this.el.panel.hidden = true;
    this.el.button.setAttribute("aria-expanded", "false");
  }

  /**
   * Summary: After a change of the document, the method shall search a plain query again without scrolling, and for a regular expression drop the matches and let the count say that Down searches again.
   * Why: A slow regular expression would block the page at each commit (M2).
   * @purity non-pure
   */
  refresh() {
    if (!this.isShown() || this._searched === null || this._invalid || this._documentText() === this._text) return this._showCount();
    if (this._searched.isRegex) {
      this._dropMatches();
      this._stale = true;
    } else {
      this._searchAgain();
    }
    this._showCount();
  }

  // Section: internals

  /**
   * @purity semi-pure-immutable
   * @param {HTMLElement} toggle
   * @returns {boolean}
   */
  _isOn(toggle) {
    return toggle.getAttribute("aria-pressed") === "true";
  }

  /**
   * @purity semi-pure-immutable
   * @returns {SearchConditions}
   */
  _conditions() {
    return { query: this.el.input.value, isRegex: this._isOn(this.el.regex), matchCase: this._isOn(this.el.matchCase) };
  }

  /**
   * @purity pure
   * @param {SearchConditions} a
   * @param {SearchConditions} b
   * @returns {boolean}
   */
  static _same(a, b) {
    return a.query === b.query && a.isRegex === b.isRegex && a.matchCase === b.matchCase;
  }

  /**
   * @purity semi-pure-immutable
   */
  _isSearched() {
    return this._searched !== null && DocumentSearch._same(this._searched, this._conditions());
  }

  /**
   * @purity semi-pure-immutable
   */
  _documentText() {
    if (this._codeEditor) return this._codeEditor.text();
    if (this._mode === "markdown") return this.documents.getModel()?.toBody() ?? "";
    return Array.from(this._codeLines(), (line) => line.textContent).join("\n");
  }

  /** @purity semi-pure-immutable */
  _codeLines() {
    return this.el.preview.querySelector("#codeViewBody")?.children ?? [];
  }

  /**
   * @purity non-pure
   */
  _run() {
    this._clearHit();
    const conditions = this._conditions();
    this._searched = conditions;
    this._stale = false;
    this._text = this._documentText();
    this._current = -1;
    this._invalid = false;
    try {
      this._pattern = searchPattern(conditions.query, conditions);
    } catch {
      this._pattern = null;
      this._invalid = true;
    }
    this._matches = this._pattern ? findMatches(this._text, this._pattern, MAX_MATCHES) : [];
    return !this._invalid;
  }

  /**
   * Summary: The method shall keep the place of the match gone to.
   * @purity non-pure
   */
  _searchAgain() {
    const current = this._current;
    this._run();
    this._current = Math.min(current, this._matches.length - 1);
  }

  /** @purity non-pure */
  _dropMatches() {
    this._clearHit();
    this._searched = null;
    this._pattern = null;
    this._invalid = false;
    this._matches = [];
    this._current = -1;
  }

  /** @purity non-pure */
  _search() {
    if (this._run()) this._step(1);
    else this._showCount();
  }

  /** @purity non-pure */
  _showCount() {
    const total = this._matches.length;
    const count = this.el.count;
    if (!this._isSearched()) count.textContent = this._stale ? this.messages.stale : "";
    else if (this._invalid) count.textContent = this.messages.invalid;
    else if (!this._pattern) count.textContent = "";
    else if (total === 0) count.textContent = this.messages.none;
    else count.textContent = /** @type {string} */ (this.messages.count(this._current + 1, total >= MAX_MATCHES ? `${total}+` : `${total}`));
  }

  /**
   * Why: A held key repeats, so the presses of one frame move the view once (G10).
   * @param {number} direction - 1 or -1
   * @purity non-pure
   */
  _queueStep(direction) {
    clearTimeout(this._typingTimer);
    this._pendingSteps += direction;
    if (this._stepFrame) return;
    /** @purity non-pure */
    this._stepFrame = nextFrame(() => {
      this._stepFrame = 0;
      const steps = this._pendingSteps;
      this._pendingSteps = 0;
      if (steps !== 0) this._step(steps);
    });
  }

  /** @purity non-pure */
  _cancelPending() {
    clearTimeout(this._typingTimer);
    cancelFrame(this._stepFrame);
    this._stepFrame = 0;
    this._pendingSteps = 0;
  }

  /**
   * Summary: When no match is chosen yet, the method shall start at the first going forward and at the last going back.
   * @param {number} steps
   * @purity non-pure
   */
  _step(steps) {
    if (!this._isSearched() && !this._run()) return this._showCount();
    const total = this._matches.length;
    if (total > 0) {
      const from = this._current >= 0 ? this._current : steps > 0 ? -1 : 0;
      this._current = (((from + steps) % total) + total) % total;
      this._go(this._matches[this._current]);
    }
    this._showCount();
  }

  /**
   * Why: The match is the n-th place of its text from where the block (or line)
   * starts, so the n-th place in the rendered text is the one scrolled to a
   * quarter of the view (a wide table also scrolls sideways).
   * Summary: When the rendered text does not read the same as the match, the method shall go to its table row or to the block.
   * @purity non-pure
   * @param {RegExpExecArray} match
   */
  _go(match) {
    this._clearHit();
    if (this._codeEditor) {
      this._goInEditor(match);
      return;
    }
    const place = this._mode === "code" ? this._codePlace(match) : this._blockPlace(match);
    if (!place) return;
    const { element, start } = place;
    element.classList.add("search-hit");
    this._hit = element;
    const matchCase = this._isOn(this.el.matchCase);
    /**
     * @purity pure
     * @param {string} text
     */
    const fold = (text) => (matchCase ? text : text.toLowerCase());
    const before = this._text.slice(start, match.index);
    const nth = countOccurrences(fold(before), fold(match[0]));
    const ranges = textRanges(element, match[0], matchCase, nth + 1);
    const current = ranges[nth] ?? null;
    if (typeof Highlight === "function") {
      CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges.filter((range) => range !== current)));
      if (current) CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(current));
    }
    const target = current ?? this._tableRow(element, before) ?? element;
    const box = /** @type {HTMLElement} */ (current ? current.startContainer.parentElement : target);
    box.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    const shown = window.innerHeight - this.scrollMemento.shownTop();
    this.scrollMemento.scrollTargetTo(target, Math.max(REVEAL_MIN_PX, REVEAL_RATIO * shown));
  }

  /**
   * Summary: The method shall leave the focus where it is, and color the editor's layer when it holds the text.
   * @purity non-pure
   * @param {RegExpExecArray} match
   */
  _goInEditor(match) {
    const editor = /** @type {SearchCodeEditor} */ (this._codeEditor);
    const end = match.index + match[0].length;
    editor.select(match.index, end);
    const range = editor.rangeOf(match.index, end);
    if (range && typeof Highlight === "function") CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(range));
    // Summary: Sideways, the method shall scroll the colored piece that holds the match (a long line), not a block of lines.
    const piece = range?.startContainer.parentElement;
    if (piece?.tagName === "SPAN" && !piece.classList.contains("code-edit-block")) {
      piece.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    }
    const place = editor.placeOf(match.index);
    if (!place) return;
    const shown = window.innerHeight - this.scrollMemento.shownTop();
    this.scrollMemento.scrollTargetTo(place.element, Math.max(REVEAL_MIN_PX, REVEAL_RATIO * shown) - place.offset);
  }

  /**
   * @purity semi-pure-immutable
   * @param {RegExpExecArray} match
   * @returns {{element: HTMLElement, start: number}|null}
   */
  _blockPlace(match) {
    const model = this.documents.getModel();
    const id = model ? model.blockIdAt(match.index) : null;
    const element = id === null ? null : this.documents.blockElement(id);
    return element ? { element, start: /** @type {import("./MarkdownBlockModel.js").default} */ (model).startOffsetOf(/** @type {number} */ (id)) } : null;
  }

  /**
   * @purity semi-pure-immutable
   * @param {RegExpExecArray} match
   * @returns {{element: HTMLElement, start: number}|null}
   */
  _codePlace(match) {
    let line = 0;
    let start = 0;
    for (let at = this._text.indexOf("\n"); at >= 0 && at < match.index; at = this._text.indexOf("\n", at + 1)) {
      line++;
      start = at + 1;
    }
    const element = /** @type {HTMLElement|undefined} */ (this._codeLines()[line]);
    return element ? { element, start } : null;
  }

  /**
   * Summary: The method shall count the first two source lines for the header (the header and the delimiter row), then one a row.
   * @purity semi-pure-immutable
   * @param {HTMLElement} element
   * @param {string} before - the block's source up to the match
   * @returns {HTMLTableRowElement|null}
   */
  _tableRow(element, before) {
    const table = element.querySelector("table");
    if (!table) return null;
    const line = countOccurrences(before, "\n");
    return table.rows[line < 2 ? 0 : line - 1] ?? null;
  }

  /** @purity non-pure */
  _clearHit() {
    this._hit?.classList.remove("search-hit");
    this._hit = null;
    if (typeof Highlight === "function") {
      CSS.highlights.delete(HIGHLIGHT);
      CSS.highlights.delete(HIGHLIGHT_CURRENT);
    }
  }

  /**
   * Spec: INV-80 (5), INV-88.
   * Why: The open block editor or cell is committed first, so the replace works on the committed text.
   * @purity non-pure
   * @param {boolean} all
   */
  _replace(all) {
    const editor = this._codeEditor;
    if ((this._mode !== "markdown" && !editor) || this.el.replaceOne.disabled) return;
    this._cancelPending();
    const pressed = this._conditions();
    const current = this._isSearched() ? this._current : -1;
    if (!editor && !this.host.beforeReplace()) return;
    // Why: The commit may have changed the text; a regular expression is then
    // not searched again by itself (M2), so the press searches it.
    if (!this._isSearched() || this._documentText() !== this._text) {
      this._run();
      this._current = Math.min(current, this._matches.length - 1);
    }
    if (!this._pattern || this._matches.length === 0) return this._showCount();
    const isRegex = pressed.isRegex;
    const template = this.el.replaceInput.value;
    if (all) {
      const at = this._matches[Math.max(this._current, 0)].index;
      const { text, count } = replaceAll(this._text, this._pattern, template, isRegex);
      void this._replaceText(text, at);
      this.host.toast(this.messages.replaced(count));
      return;
    }
    if (this._current < 0) return this._step(1);
    const match = this._matches[this._current];
    const text = replaceOne(this._text, match, this._pattern, template, isRegex);
    // Why: The next match starts after the replacement, because the replacement may match again.
    const after = match.index + text.length - this._text.length + match[0].length;
    /** @purity non-pure */
    void this._replaceText(text, match.index).then(() => {
      // Why: Closed, or another query since the press: nothing more (review L8).
      if (!this.isShown() || !DocumentSearch._same(pressed, this._conditions())) return;
      // Why: refresh() (the model changed) has searched a plain query again by now, so _run() is skipped when the query is searched and the text equals this._text.
      if (!this._isSearched() || this._documentText() !== this._text) this._run();
      const next = this._matches.findIndex((m) => m.index >= after);
      this._current = (next < 0 ? 0 : next) - 1;
      this._step(1);
    });
  }

  /**
   * Summary: The method shall make the text after a replace the document's (the Markdown body, a full render queued) or the code editor's (one undo step, the caret at offset).
   * @param {string} text
   * @param {number} offset - where the (first) replaced match was
   * @returns {Promise<void>}
   * @purity non-pure
   */
  _replaceText(text, offset) {
    if (!this._codeEditor) return this.documents.replaceBody(text, offset);
    this._codeEditor.setText(text, offset, offset);
    return Promise.resolve();
  }
}

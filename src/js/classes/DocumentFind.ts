// Spec: INV-80, INV-48, INV-88, SC-27.
// Why: The owner ruled the search behavior in S1 to S14, 2026-10-25.
// Summary: In the Markdown view the search shall look through the document's source (the model's body) and in the code view through the file's text, and it replaces in the edit modes only.

import { placeSidePanels } from "../sidePanels.ts";
import { countBefore, endOfRun, lineStartIn } from "../ranges.ts";
import { searchPattern, findMatches, countMatches, countOccurrences, replaceOne, replaceAll } from "../textSearch.ts";
import { nextFrame, cancelFrame, isImeKey } from "../utils.ts";
import type EventTurn from "./EventTurn.ts";
import type ScrollMemento from "./ScrollMemento.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import { CONFIG } from "../config.ts";
import type BackgroundTask from "./BackgroundTask.ts";
import type { Outcome } from "./BackgroundTask.ts";
import type { FindTask, ReplaceResult, ReplaceTask, ResultOf, WorkerTask } from "../backgroundTasks.ts";
import type { TextMatch } from "../textSearch.ts";

type FindElements = {
  button: HTMLButtonElement;
  column: HTMLElement;
  panel: HTMLElement;
  preview: HTMLElement;
  input: HTMLInputElement;
  matchCase: HTMLElement;
  regex: HTMLElement;
  count: HTMLElement;
  prev: HTMLElement;
  next: HTMLElement;
  close: HTMLElement;
  replaceRow: HTMLElement;
  replaceInput: HTMLInputElement;
  replaceOne: HTMLButtonElement;
  replaceAll: HTMLButtonElement;
};
type FindDocuments = {
  getModel: () => MarkdownBlockModel | null;
  getBody: () => string;
  blockElement: (blockId: number) => HTMLElement | null;
  replaceBody: (text: string, offset: number, newOffset?: number) => Promise<void>;
  /** Spec: INV-46 (20). */
  offsetsToHold: (offset: number) => number[];
  /** Spec: INV-132 (5). */
  drawDiagramsIn?: (element: Element) => Promise<boolean>;
};
type FindHost = { turn: EventTurn; beforeReplace: (then: () => void, failed?: () => void) => boolean; toast: (message: string) => void };
type FindCodeEditor = {
  text: () => string;
  select: (start: number, end: number) => void;
  rangeOf: (start: number, end: number) => Range | null;
  placeOf: (offset: number) => { element: HTMLElement; offset: number } | null;
  setText: (text: string, selStart: number, selEnd: number) => void;
};
type FindConditions = { query: string; isRegex: boolean; matchesCase: boolean };
type ReplacePress = FindConditions & { template: string; editor: FindCodeEditor | null };
/** Spec: INV-80 (2), INV-128. */
type FindProblem = "invalid" | "tooSlow" | "unavailable";

/** Summary: The constant shall hold the most matches counted and visited, while Replace all replaces every one. */
const MAX_MATCHES = 10000;
/** Summary: The constant shall hold the most marks put on the text of one block or line (more when the current match is further on). */
const MAX_MARKS = 100;
/** Summary: The constants shall name the CSS highlights (style.css ::highlight) of the other places and of the current one. */
const HIGHLIGHT = "grsmd-find";
const HIGHLIGHT_CURRENT = "grsmd-find-current";
/**
 * Spec: INV-86 (b).
 * Summary: The constant shall hold the highlight names that the code editor takes away from text it writes into.
 */
export const FIND_HIGHLIGHTS = Object.freeze([HIGHLIGHT, HIGHLIGHT_CURRENT]);
/** Why: Typing moves the view to the first match when it stops for this long (G10: a key costs little). */
export const TYPING_PAUSE_MS = 150;
/** Why: A regular expression is searched when typing stops for this long (owner ruling S13). */
export const REGEX_TYPING_PAUSE_MS = 300;
/** Summary: A scroll to a match shall put it a quarter of what is shown down, at least this far below its top. */
const REVEAL_RATIO = 0.25;
const REVEAL_MIN_PX = 8;

/**
 * Summary: The function shall return no range when the rendered text differs from the source (markup).
 * Why: The search's own expression finds the places, because a text in lower case can be longer (U+0130), and then its places are others.
 * @purity semi-pure-mutable
 */
export function textRanges(element: HTMLElement, text: string, matchesCase: boolean, atLeast: number): Range[] {
  const pattern = searchPattern(text, { isRegex: false, matchesCase });
  if (!pattern) return [];
  const nodes: Array<{ node: Text; start: number }> = [];
  let joined = "";
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as Text, start: joined.length });
    joined += (node as Text).data;
  }
  const ranges = [];
  let i = 0;
  /** @purity non-pure */
  const point = (offset: number, isEnd: boolean): [Text, number] => {
    i = endOfRun(nodes, i + 1, ({ start }) => (isEnd ? start < offset : start <= offset)) - 1; // Why: The last node of the run holds the offset.
    return [nodes[i].node, offset - nodes[i].start];
  };
  for (const { index: at, 0: found } of findMatches(joined, pattern, Math.max(MAX_MARKS, atLeast))) {
    const range = document.createRange();
    range.setStart(...point(at, false));
    range.setEnd(...point(at + found.length, true));
    ranges.push(range);
  }
  return ranges;
}

/**
 * Spec: INV-80 (4).
 * Summary: The function shall scroll sideways, in each box that scrolls by itself and then in the window, so far that a range out of sight comes to the middle of what is shown, or its start to the left edge when it is wider than that.
 * Why: scrollIntoView takes elements only, and the element that holds a match can be far wider than the window (a chunk of a long line, a whole line without colors).
 * Why: The middle keeps the match clear of the panels at the right edge.
 * @purity non-pure
 */
export function revealSideways(range: Range) {
  /** @purity semi-pure-mutable */
  const distanceFrom = (left: number, right: number): number => {
    const { left: from, right: to } = range.getBoundingClientRect();
    if (from >= left && to <= right) return 0;
    return to - from > right - left ? from - left : (from + to) / 2 - (left + right) / 2;
  };
  for (let box = range.startContainer.parentElement; box && box !== document.body; box = box.parentElement) {
    if (box.scrollWidth <= box.clientWidth || !/auto|scroll/.test(getComputedStyle(box).overflowX)) continue;
    const left = box.getBoundingClientRect().left + box.clientLeft;
    box.scrollLeft += distanceFrom(left, left + box.clientWidth);
  }
  const distance = distanceFrom(0, document.documentElement.clientWidth);
  if (distance !== 0) window.scrollBy(distance, 0);
}

export default class DocumentFind {
  declare el: FindElements;
  declare scrollMemento: ScrollMemento;
  declare documents: FindDocuments;
  declare host: FindHost;
  declare messages: typeof CONFIG.messages.find;
  declare _mode: string;
  declare _codeEditor: FindCodeEditor | null;
  declare _regexTask: Pick<BackgroundTask, "run" | "cancel" | "isBusy">;
  declare _pattern: RegExp | null;
  declare _problem: FindProblem | null;
  declare _searched: FindConditions | null;
  declare _isStale: boolean;
  declare _text: string;
  declare _matches: TextMatch[];
  declare _current: number;
  declare _hit: HTMLElement | null;
  declare _typingTimer: number;
  declare _pendingSteps: number;
  declare _stepsWhileSearching: number;
  declare _isReplacing: boolean;
  declare _stepFrame: number;
  declare _onResize: () => void;

  /**
   * @param elements - button, column, panel, preview, input,
   *   matchCase, regex, count, prev, next, close, replaceRow, replaceInput,
   *   replaceOne, replaceAll
   * @param scrollMemento - where the view is and how it scrolls
   * @param documents - getModel() (MarkdownBlockModel|null), getBody(),
   *   blockElement(blockId), replaceBody(text, offset, newOffset) -> Promise, offsetsToHold(offset)
   * @param host - turn (the page's queue of events), beforeReplace(then, failed): boolean (commits the open
   *   edits first; false: replace nothing), toast(message)
   * @param messages - CONFIG.messages.find
   * @param regexTask - runs the regular expressions (INV-128)
   * @purity non-pure
   */
  constructor(
    elements: FindElements,
    scrollMemento: ScrollMemento,
    documents: FindDocuments,
    host: FindHost,
    messages: typeof CONFIG.messages.find,
    regexTask: Pick<BackgroundTask, "run" | "cancel" | "isBusy">,
  ) {
    this.el = elements;
    this.scrollMemento = scrollMemento;
    this.documents = documents;
    this.host = host;
    this.messages = messages;
    this._mode = "unrendered";
    this._codeEditor = null; // Summary: The field shall hold the code editor while the code view is in edit mode (setCodeEditor).
    this._regexTask = regexTask;
    this._pattern = null; // Summary: The field shall hold the pattern of the matches, or null for none (an empty query, or an invalid one: _problem).
    this._problem = null; // Summary: The field shall hold why the search has no matches to show, or null.
    this._searched = null; // Summary: The field shall hold the conditions of the matches ({query, isRegex, matchesCase}), or null when not searched for this text.
    this._isStale = false; // Summary: The field shall be true when the text changed after a regular expression search, which is not run again by itself (M2).
    this._text = "";
    this._matches = [];
    this._current = -1; // Summary: The field shall hold the index of the match gone to, or -1 for none yet.
    this._hit = null; // Summary: The field shall hold the block or line marked, or null for none.
    this._typingTimer = 0; // Summary: The field shall hold the timer of the move (or the regular expression search) after typing stops, or 0 for none.
    this._pendingSteps = 0; // Summary: The field shall hold the count of the next / previous presses not yet moved to (negative: back).
    this._stepsWhileSearching = 0; // Summary: The field shall hold the count of the steps asked for while the matches were searched.
    this._isReplacing = false; // Summary: The field shall be true from a press that replaces by a regular expression until its work ended or was canceled.
    this._stepFrame = 0; // Summary: The field shall hold the frame that moves (a nextFrame id), or 0 when none is asked for.
    this._onResize = this.host.turn.entry(() => placeSidePanels(this.el.column, this.scrollMemento));
    this._wire();
  }

  /** @purity non-pure */
  _wire() {
    const el = this.el;
    el.button.addEventListener("click", this.host.turn.entry(() => (this.isShown() ? this.hide() : this.open())));
    el.close.addEventListener("click", this.host.turn.entry(() => this.hide()));
    el.prev.addEventListener("click", this.host.turn.entry(() => this._queueStep(-1)));
    el.next.addEventListener("click", this.host.turn.entry(() => this._queueStep(1)));
    el.replaceOne.addEventListener("click", this.host.turn.entry(() => this._replace(false)));
    el.replaceAll.addEventListener("click", this.host.turn.entry(() => this._replace(true)));
    for (const toggle of [el.matchCase, el.regex]) {
      /** @purity non-pure */
      toggle.addEventListener("click", this.host.turn.entry(() => {
        toggle.setAttribute("aria-pressed", String(!this._isTogglePressed(toggle)));
        this._cancelPending();
        this._search();
      }));
    }
    // Why: A key costs only the search (G10); the view moves when typing stops.
    // Why: A regular expression is searched only then (owner ruling S13): a slow
    // one does not block each key typed.
    /** @purity non-pure */
    el.input.addEventListener("input", this.host.turn.entry(() => {
      this._cancelPending();
      this._isStale = false;
      if (this._isTogglePressed(el.regex)) {
        this._showCount();
        this._typingTimer = setTimeout(this.host.turn.entry(() => this._search()), REGEX_TYPING_PAUSE_MS);
        return;
      }
      this._searchDocument();
      this._showCount();
      this._typingTimer = setTimeout(this.host.turn.entry(() => this._step(1)), TYPING_PAUSE_MS);
    }));
    // Why: Down / Up: next / previous (owner ruling S7). Enter does nothing in
    // either field (S7, S12: it is pressed by mistake); Esc closes the panel
    // at once (S11).
    /** @purity non-pure */
    el.panel.addEventListener("keydown", this.host.turn.entry((e: KeyboardEvent) => {
      if (isImeKey(e)) return; // Why: The IME's own keys (choosing, canceling) must not act as panel keys.
      const isStepKey = (e.key === "ArrowDown" || e.key === "ArrowUp") && e.target === el.input;
      if (e.key === "Escape") {
        e.preventDefault();
        this.hide();
      } else if (isStepKey) {
        e.preventDefault();
        this._queueStep(e.key === "ArrowDown" ? 1 : -1);
      }
    }));
  }

  /** @purity semi-pure-mutable */
  isShown() {
    return !this.el.panel.hidden;
  }

  /** @purity non-pure */
  setMode(mode: 'unrendered' | 'markdown' | 'code') {
    this._mode = mode;
    this.el.button.disabled = mode === "unrendered";
    this._showReplaceRow();
    if (mode === "unrendered") this.hide();
    else if (this.isShown()) this.refresh();
  }

  /**
   * Spec: SC-27.
   * Summary: The method shall make the editor's text the one searched, selected in and replaced in (one undo step of the editor), until null brings the code view's lines back.
   * @param editor - CodeEditor: text(), select(start, end),
   *   rangeOf(start, end) -> Range|null, placeOf(offset) -> {element, offset}|null,
   *   setText(text, selStart, selEnd) (one undo step)
   * @purity non-pure
   */
  setCodeEditor(editor: FindCodeEditor | null) {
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
   * @purity non-pure
   */
  setReplaceEnabled(canReplace: boolean) {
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
    if (this.el.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this._cancelPending();
    this._clearHit();
    window.removeEventListener("resize", this._onResize);
    this.el.panel.hidden = true;
    this.el.button.setAttribute("aria-expanded", "false");
  }

  /**
   * Spec: INV-80 (3), INV-128 (4).
   * Summary: After a change of the document, the method shall search a plain query again without scrolling, and for a regular expression drop the matches and let the count say that Down searches again.
   * Why: The same text can be drawn again (late colors, a layer that came back) without its marks, so then only the current match is marked again.
   * Why: A slow regular expression would block the page at each commit (M2).
   * @purity non-pure
   */
  refresh() {
    const searched = this.isShown() && this._problem !== "invalid" ? this._searched : null;
    if (searched === null) return this._showCount();
    if (this._documentText() === this._text) {
      const current = this._matches[this._current];
      if (current) this._mark(current);
      return this._showCount();
    }
    if (searched.isRegex) return this._leaveStale();
    this._searchAgain();
    this._showCount();
  }

  // Section: internals

  /** @purity semi-pure-mutable */
  _isTogglePressed(toggle: HTMLElement): boolean {
    return toggle.getAttribute("aria-pressed") === "true";
  }

  /** @purity semi-pure-mutable */
  _conditions(): FindConditions {
    return { query: this.el.input.value, isRegex: this._isTogglePressed(this.el.regex), matchesCase: this._isTogglePressed(this.el.matchCase) };
  }

  /** @purity pure */
  static _isSameSearch(a: FindConditions, b: FindConditions): boolean {
    return a.query === b.query && a.isRegex === b.isRegex && a.matchesCase === b.matchesCase;
  }

  /**
   * @purity semi-pure-mutable
   */
  _isSearched() {
    return this._searched !== null && DocumentFind._isSameSearch(this._searched, this._conditions());
  }

  /**
   * @purity semi-pure-mutable
   */
  _documentText() {
    if (this._codeEditor) return this._codeEditor.text();
    if (this._mode === "markdown") return this.documents.getBody();
    return Array.from(this._codeLines(), (line) => line.textContent).join("\n");
  }

  /** @purity semi-pure-mutable */
  _codeLines() {
    return this.el.preview.querySelector(":scope > #codeViewBody")?.children ?? [];
  }

  /**
   * Spec: INV-80 (3), INV-128.
   * Summary: The method shall search a plain query here and now, and a regular expression in the background.
   * @param next - called when the search ended (the matches are there, or _problem says why not), and never when it was canceled
   * @returns settles after next, or when the search was canceled
   * @purity non-pure
   */
  _searchDocument(next: () => void | Promise<void> = () => {}): Promise<void> {
    this._clearHit();
    const conditions = this._conditions();
    this._searched = conditions;
    this._isStale = false;
    this._text = this._documentText();
    this._current = -1;
    this._problem = null;
    this._matches = [];
    this._stepsWhileSearching = 0;
    try {
      this._pattern = searchPattern(conditions.query, conditions);
    } catch {
      this._pattern = null;
      this._problem = "invalid";
    }
    if (!this._pattern || !conditions.isRegex) {
      this._regexTask.cancel();
      if (this._pattern) this._matches = findMatches(this._text, this._pattern, MAX_MATCHES);
      return Promise.resolve(next());
    }
    const { source, flags } = this._pattern;
    const task: FindTask = { kind: "find", text: this._text, source, flags, limit: MAX_MATCHES };
    /** @purity non-pure */
    const work = this._inBackground(task, (outcome) => {
      // Why: The code editor tells a change only at the typing pause, so the text typed during the search is seen here first, and its matches would be at wrong places.
      if (this._documentText() !== this._text) return this._leaveStale();
      if (outcome.kind === "done") this._matches = outcome.value;
      else this._problem = outcome.kind === "unavailable" ? "unavailable" : "tooSlow"; // Why: A pattern that throws while it runs asks too much of the browser too (Firefox: too much recursion).
      return next();
    });
    this._showCount();
    return work;
  }

  /**
   * Spec: INV-128.
   * @param ended - not called when the task was canceled
   * @purity non-pure
   */
  _inBackground<T extends WorkerTask>(task: T, ended: (outcome: Outcome<ResultOf<T>>) => void | Promise<void>): Promise<void> {
    return this._regexTask
      .run(task, CONFIG.find.regexLimitMs)
      .then(this.host.turn.entry((outcome) => (outcome.kind === "canceled" ? undefined : ended(outcome))));
  }

  /**
   * Summary: The method shall keep the place of the match gone to.
   * @purity non-pure
   */
  _searchAgain() {
    const current = this._current;
    void this._searchDocument();
    this._current = Math.min(current, this._matches.length - 1);
  }

  /** @purity non-pure */
  _dropMatches() {
    this._regexTask.cancel();
    this._clearHit();
    this._searched = null;
    this._pattern = null;
    this._problem = null;
    this._matches = [];
    this._current = -1;
    this._stepsWhileSearching = 0;
  }

  /**
   * Spec: INV-80 (3).
   * @purity non-pure
   */
  _leaveStale() {
    this._dropMatches();
    this._isStale = true;
    this._showCount();
  }

  /**
   * Spec: INV-80 (4), INV-128 (4).
   * Why: A search can end after the user has gone on to type elsewhere, and a selection or a scroll then would take the place typed at away, with the next key deleting the match.
   * @purity semi-pure-mutable
   */
  _isTypingElsewhere(): boolean {
    const active = document.activeElement;
    return active !== null && active.matches("input, textarea, [contenteditable]") && !this.el.panel.contains(active);
  }

  /**
   * Why: Only the code editor's text changes without a refresh() at once (it comes at the typing pause).
   * @purity semi-pure-mutable
   */
  _isEditedSince(): boolean {
    return this._codeEditor !== null && this._codeEditor.text() !== this._text;
  }

  /** @purity non-pure */
  _search() {
    void this._searchDocument(() => this._step(1));
  }

  /** @purity non-pure */
  _showCount() {
    const total = this._matches.length;
    const count = this.el.count;
    if (!this._isSearched()) count.textContent = this._isStale ? this.messages.stale : "";
    else if (this._problem) count.textContent = this.messages[this._problem];
    else if (this._regexTask.isBusy()) count.textContent = ""; // Why: A count before the search ended would be a partial one.
    else if (!this._pattern) count.textContent = "";
    else if (total === 0) count.textContent = this.messages.none;
    else count.textContent = this.messages.count(this._current + 1, total >= MAX_MATCHES ? `${total}+` : `${total}`) as string;
  }

  /**
   * Why: A held key repeats, so the presses of one frame move the view once (G10).
   * @param direction - 1 or -1
   * @purity non-pure
   */
  _queueStep(direction: number) {
    clearTimeout(this._typingTimer);
    this._pendingSteps += direction;
    if (this._stepFrame) return;
    /** @purity non-pure */
    this._stepFrame = nextFrame(this.host.turn.entry(() => {
      this._stepFrame = 0;
      const steps = this._pendingSteps;
      this._pendingSteps = 0;
      if (steps !== 0) this._step(steps);
    }));
  }

  /**
   * Why: The matches of a search stopped halfway are not there, so the query counts as not searched.
   * @purity non-pure
   */
  _cancelPending() {
    if (this._regexTask.isBusy()) {
      this._regexTask.cancel();
      this._searched = null;
    }
    clearTimeout(this._typingTimer);
    cancelFrame(this._stepFrame);
    this._stepFrame = 0;
    this._pendingSteps = 0;
  }

  /**
   * Summary: When no match is chosen yet, the method shall start at the first going forward and at the last going back, and stay where it is while the user types elsewhere.
   * @purity non-pure
   */
  _step(steps: number): void {
    if (!this._isSearched() || this._isEditedSince()) {
      void this._searchDocument(() => this._step(steps));
      return;
    }
    if (this._regexTask.isBusy()) {
      if (!this._isReplacing) this._stepsWhileSearching += steps; // Why: A replace moves on by itself, and a press kept past it would move the next one too far.
      return;
    }
    const moves = steps + this._stepsWhileSearching;
    this._stepsWhileSearching = 0;
    const total = this._matches.length;
    if (total > 0 && !this._isTypingElsewhere()) {
      const from = this._current >= 0 ? this._current : moves > 0 ? -1 : 0;
      this._current = (((from + moves) % total) + total) % total;
      this._go(this._matches[this._current]);
    }
    this._showCount();
  }

  /**
   * Summary: The method shall mark the match and scroll it to a quarter of the view (a wide table also scrolls sideways), and in the code editor also select it, with the focus left where it is.
   * @purity non-pure
   */
  _go(match: TextMatch) {
    const editor = this._codeEditor;
    editor?.select(match.index, match.index + match[0].length);
    const mark = this._mark(match);
    const shown = window.innerHeight - this.scrollMemento.shownTopEdge();
    const down = Math.max(REVEAL_MIN_PX, REVEAL_RATIO * shown);
    if (editor) {
      // Summary: Sideways, the method shall scroll the colored piece that holds the match (a long line), not a block of lines.
      const piece = mark?.box;
      if (piece?.tagName === "SPAN" && !piece.classList.contains("code-edit-block")) {
        piece.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
      if (mark?.target instanceof Range) revealSideways(mark.target);
      const place = editor.placeOf(match.index);
      if (place) this.scrollMemento.scrollTargetTo(place.element, down - place.offset);
      return;
    }
    if (!mark) return;
    mark.box.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    if (mark.target instanceof Range) revealSideways(mark.target);
    this.scrollMemento.scrollTargetTo(mark.target, down);
    void this._goIntoDiagram(match);
  }

  /**
   * Spec: INV-132 (5).
   * Summary: When the match is in a diagram that still waits, the method shall have it drawn and go to the match again, unless the search went on meanwhile.
   * @purity non-pure
   */
  async _goIntoDiagram(match: TextMatch) {
    const hit = this._hit;
    const isDrawnNow = hit && this._mode === "markdown" && (await this.documents.drawDiagramsIn?.(hit));
    if (!isDrawnNow) return;
    /** @purity non-pure */
    this.host.turn.run(() => {
      if (this._hit === hit && this._matches[this._current] === match) this._go(match);
    });
  }

  /**
   * Why: The match is the n-th place of its text from where the block (or line)
   * starts, so the n-th place in the rendered text is the current one.
   * Summary: The method shall move neither the view nor the selection, and answer the table row or the block as the target when the rendered text does not read the same as the match.
   * @returns target: what to scroll to; box: the element that holds it; null when the screen does not hold the match
   * @purity non-pure
   */
  _mark(match: TextMatch): { target: HTMLElement | Range; box: HTMLElement } | null {
    this._clearHit();
    if (this._codeEditor) {
      const range = this._codeEditor.rangeOf(match.index, match.index + match[0].length);
      if (!range) return null;
      if (typeof Highlight === "function") CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(range));
      return { target: range, box: range.startContainer.parentElement as HTMLElement };
    }
    const place = this._mode === "code" ? this._codePlace(match) : this._blockPlace(match);
    if (!place) return null;
    const { element, start } = place;
    element.classList.add("find-hit");
    this._hit = element;
    const matchesCase = this._isTogglePressed(this.el.matchCase);
    const before = this._text.slice(start, match.index);
    const sameText = searchPattern(match[0], { isRegex: false, matchesCase });
    const nth = sameText ? countMatches(before, sameText) : 0;
    const ranges = textRanges(element, match[0], matchesCase, nth + 1);
    const current = ranges[nth] ?? null;
    if (typeof Highlight === "function") {
      CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges.filter((range) => range !== current)));
      if (current) CSS.highlights.set(HIGHLIGHT_CURRENT, new Highlight(current));
    }
    const target = current ?? this._tableRow(element, before) ?? element;
    return { target, box: (current ? current.startContainer.parentElement : target) as HTMLElement };
  }

  /** @purity semi-pure-mutable */
  _blockPlace(match: TextMatch): { element: HTMLElement; start: number } | null {
    const model = this.documents.getModel();
    const id = model ? model.blockIdAt(match.index) : null;
    const element = id === null ? null : this.documents.blockElement(id);
    return element ? { element, start: (model as MarkdownBlockModel).startOffsetOf(id as number) } : null;
  }

  /** @purity semi-pure-mutable */
  _codePlace(match: TextMatch): { element: HTMLElement; start: number } | null {
    const line = countBefore(this._text, "\n", match.index);
    const element = this._codeLines()[line] as HTMLElement | undefined;
    return element ? { element, start: lineStartIn(this._text, line) } : null;
  }

  /**
   * Summary: The method shall count the first two source lines for the header (the header and the delimiter row), then one a row.
   * @purity semi-pure-mutable
   * @param before - the block's source up to the match
   */
  _tableRow(element: HTMLElement, before: string): HTMLTableRowElement | null {
    const table = element.querySelector("table");
    if (!table) return null;
    const line = countOccurrences(before, "\n");
    return table.rows[line < 2 ? 0 : line - 1] ?? null;
  }

  /** @purity non-pure */
  _clearHit() {
    this._hit?.classList.remove("find-hit");
    this._hit = null;
    if (typeof Highlight === "function") {
      CSS.highlights.delete(HIGHLIGHT);
      CSS.highlights.delete(HIGHLIGHT_CURRENT);
    }
  }

  /**
   * Spec: INV-80 (5), INV-88.
   * Why: The open block editor or cell is committed first, so the replace works on the committed text.
   * Why: A second press while a regular expression replaces would cancel the first one halfway, so it does nothing.
   * @purity non-pure
   */
  _replace(all: boolean) {
    const editor = this._codeEditor;
    const isReplaceOff = (this._mode !== "markdown" && !editor) || this.el.replaceOne.disabled || this._isReplacing;
    if (isReplaceOff) return;
    this._cancelPending();
    const pressed: ReplacePress = { ...this._conditions(), template: this.el.replaceInput.value, editor };
    const current = this._isSearched() ? this._current : -1;
    /** @purity non-pure */
    const replace = () => this._replaceNow(all, pressed, current);
    if (editor) {
      replace();
      return;
    }
    if (this.host.beforeReplace(replace)) return;
    // Why: The press stopped a search, or the wait for one, and without its matches the count would stay empty.
    if (pressed.query !== "" && !this._isSearched()) this._leaveStale();
  }

  /**
   * Spec: INV-80 (5).
   * Summary: The method shall replace in the text as it is once the open edits are in it.
   * @param current - the place gone to at the press
   * @purity non-pure
   */
  _replaceNow(all: boolean, pressed: ReplacePress, current: number) {
    // Why: The commit may have changed the text; a regular expression is then
    // not searched again by itself (M2), so the press searches it.
    this._isReplacing = pressed.isRegex;
    /** @purity non-pure */
    const searchThenReplace = () => {
      this._current = Math.min(current, this._matches.length - 1);
      return this._replaceFound(all, pressed);
    };
    const isFound = this._isSearched() && this._documentText() === this._text;
    const work = isFound ? this._replaceFound(all, pressed) : this._searchDocument(searchThenReplace);
    /** @purity non-pure */
    void work.finally(this.host.turn.entry(() => {
      this._isReplacing = false;
    }));
  }

  /**
   * @param pressed - the conditions and the replacement at the press
   * @purity non-pure
   */
  async _replaceFound(all: boolean, pressed: ReplacePress): Promise<void> {
    const pattern = this._pattern;
    if (!pattern || this._matches.length === 0) return this._showCount();
    if (!all && this._current < 0) return this._step(1);
    const { template, editor } = pressed;
    const match = this._matches[Math.max(this._current, 0)];
    const offset = all && !editor ? this._offsetToHold(match) : match.index;
    const places = all ? this._matches.map((m) => m.index) : [];
    const before = places.filter((index) => index < offset);
    if (!pressed.isRegex) {
      const replaced = all
        ? { ...replaceAll(this._text, pattern, template), moved: before.length * (template.length - match[0].length) } // Why: A plain query has one length at every match.
        : { text: replaceOne(this._text, match, template), count: 1, moved: 0 };
      return this._showReplaced(all, pressed, match, offset, replaced);
    }
    const { source, flags } = pattern;
    // Why: With starts null the search stopped at MAX_MATCHES, so the replace looks for the rest itself.
    const starts = !all ? [match.index] : places.length < MAX_MATCHES ? places.slice(before.length) : null;
    const task: ReplaceTask = { kind: "replace", text: this._text, source, flags, template, starts, before };
    /** @purity non-pure */
    return this._inBackground(task, (outcome) => {
      if (outcome.kind !== "done") {
        this.host.toast(this.messages.replaceStopped);
        return this._showCount();
      }
      // Why: The document stays usable during the work, so the text, the editor or the edit mode may be another now, and the new text would undo what was typed since.
      // Why: beforeReplace closes the open block editor, so for someone who types in it by now the next keys would act as shortcuts.
      // Spec: INV-128 (3).
      const isPlaceChanged = this._isTypingElsewhere() || this.el.replaceOne.disabled || this._codeEditor !== editor;
      if (isPlaceChanged) return this._leaveStale();
      /** @purity non-pure */
      const show = () => (this._documentText() === this._text ? this._showReplaced(all, pressed, match, offset, outcome.value) : this._leaveStale());
      if (editor) return show();
      /** @purity non-pure */
      return new Promise((settle) => {
        /** @purity non-pure */
        const stop = () => settle(this._showCount());
        if (!this.host.beforeReplace(() => settle(show()), stop)) stop();
      });
    });
  }

  /**
   * Spec: INV-46 (20).
   * Why: Past the last match counted, it is not known how far the replacements move a place, and a place inside a match goes with it.
   * @purity semi-pure-mutable
   */
  _offsetToHold(match: TextMatch): number {
    const last = this._matches.length < MAX_MATCHES ? Infinity : this._matches[MAX_MATCHES - 1].index;
    /** @purity pure */
    const isInside = (at: number) => this._matches.some((m) => m.index < at && at < m.index + m[0].length);
    return this.documents.offsetsToHold(match.index).find((at) => at <= last && !isInside(at)) ?? match.index;
  }

  /** @purity non-pure */
  _showReplaced(all: boolean, pressed: FindConditions, match: TextMatch, offset: number, { text, count, moved }: ReplaceResult): Promise<void> {
    if (all) {
      const shown = this._replaceText(text, offset, offset + moved);
      this.host.toast(this.messages.replaced(count));
      return shown;
    }
    // Why: The next match starts after the replacement, because the replacement may match again.
    const after = match.index + text.length - this._text.length + match[0].length;
    /** @purity non-pure */
    return this._replaceText(text, match.index).then(this.host.turn.entry(() => {
      // Why: Closed, or another query since the press: nothing more (review L8).
      if (!this.isShown() || !DocumentFind._isSameSearch(pressed, this._conditions())) return;
      // Why: refresh() (the model changed) has searched a plain query again by now, so _searchDocument() is skipped when the query is searched and the text equals this._text.
      /** @purity non-pure */
      const goOn = () => {
        const next = this._matches.findIndex((m) => m.index >= after);
        this._current = (next < 0 ? 0 : next) - 1;
        this._step(1);
      };
      if (this._isSearched() && this._documentText() === this._text) return goOn();
      return this._searchDocument(goOn);
    }));
  }

  /**
   * Summary: The method shall make the text after a replace the document's (the Markdown body, a full render queued) or the code editor's (one undo step, the caret at newOffset, else at offset).
   * @param offset - where the current match, or the block to keep in place, was
   * @param newOffset - for a replace of all: where it is in text
   * @purity non-pure
   */
  _replaceText(text: string, offset: number, newOffset?: number): Promise<void> {
    if (!this._codeEditor) return this.documents.replaceBody(text, offset, newOffset);
    const caret = newOffset ?? offset;
    this._codeEditor.setText(text, caret, caret);
    return Promise.resolve();
  }
}

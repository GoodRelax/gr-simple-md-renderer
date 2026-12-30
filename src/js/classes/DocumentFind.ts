// Spec: INV-80, INV-48, INV-88, SC-27.
// Why: The owner ruled the search behavior in S1 to S14, 2026-10-25.
// Summary: In the Markdown view the search shall look through the document's source (the model's body) and in the code view through the file's text, and it replaces in the edit modes only.

import { placeSidePanels } from "../sidePanels.ts";
import { searchPattern, findMatches, isSameSearch, MAX_MATCHES } from "../textSearch.ts";
import { nextFrame, cancelFrame } from "../utils.ts";
import type EventTurn from "./EventTurn.ts";
import type ScrollMemento from "./ScrollMemento.ts";
import type MatchHighlight from "./MatchHighlight.ts";
import type { MarkedEditor, MatchPlace } from "./MatchHighlight.ts";
import { CONFIG } from "../config.ts";
import type BackgroundTask from "./BackgroundTask.ts";
import type { FindConditions, FindTask, TextMatch } from "../textSearch.ts";
import { isImeKey } from "../keyInput.ts";
import FindReplacement from "./FindReplacement.ts";
import type { FinishSelection, SearchToReplace } from "./FindReplacement.ts";

type FindElements = {
  button: HTMLButtonElement;
  column: HTMLElement;
  panel: HTMLElement;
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
  getBody: () => string;
  /** Spec: INV-80 (1). */
  readShownCode: () => string;
  replaceBody: (text: string, offset: number, newOffset?: number) => Promise<void>;
  /** Spec: INV-46 (20). */
  offsetsToHold: (offset: number) => number[];
  /** Spec: INV-132 (5). */
  drawDiagramsIn?: (element: Element) => Promise<boolean>;
};
type FindHost = {
  turn: EventTurn;
  beforeReplace: (then: () => void, failed?: () => void) => boolean;
  toast: (message: string) => void;
  documentId?: (isCode: boolean) => number | null;
  selectionForOperation?: () => FinishSelection | null;
};
type FindCodeEditor = MarkedEditor & {
  text: () => string;
  setText: (text: string, selStart: number, selEnd: number) => void;
};
type PendingReveal = { match: TextMatch; editor: FindCodeEditor; documentId: number | null };
/** Spec: INV-80 (2), INV-128. */
type FindProblem = "invalid" | "tooSlow" | "unavailable";

/** Why: Typing moves the view to the first match when it stops for this long (G10: a key costs little). */
export const TYPING_PAUSE_MS = 150;
/** Why: A regular expression is searched when typing stops for this long (owner ruling S13). */
export const REGEX_TYPING_PAUSE_MS = 300;

export default class DocumentFind {
  declare el: FindElements;
  declare scrollMemento: ScrollMemento;
  declare matchHighlight: MatchHighlight;
  declare documents: FindDocuments;
  declare host: FindHost;
  declare messages: typeof CONFIG.messages.find;
  declare _mode: string;
  declare _codeEditor: FindCodeEditor | null;
  declare _regexTask: Pick<BackgroundTask, "run" | "cancel" | "isBusy">;
  declare _query: { pattern: RegExp | null; problem: FindProblem | null; searched: FindConditions | null; isStale: boolean };
  declare _text: string;
  declare _matches: TextMatch[];
  declare _current: number;
  declare _typingTimer: number;
  declare _stepFrame: { steps: number; frame: number };
  declare _pendingReveal: PendingReveal | null;
  declare _stepsWhileSearching: number;
  declare _replacement: FindReplacement;
  declare _onResize: () => void;

  /**
   * @param elements - button, column, panel, input,
   *   matchCase, regex, count, prev, next, close, replaceRow, replaceInput,
   *   replaceOne, replaceAll
   * @param scrollMemento - where the view is
   * @param matchHighlight - shows a match on the screen
   * @param documents - getBody(), readShownCode() (the text of the code view),
   *   replaceBody(text, offset, newOffset) -> Promise, offsetsToHold(offset)
   * @param host - turn (the page's queue of events), beforeReplace(then, failed): boolean (commits the open
   *   edits first; false: replace nothing), toast(message)
   * @param messages - CONFIG.messages.find
   * @param regexTask - runs the regular expressions (INV-128)
   * @purity non-pure
   */
  constructor(
    elements: FindElements,
    scrollMemento: ScrollMemento,
    matchHighlight: MatchHighlight,
    documents: FindDocuments,
    host: FindHost,
    messages: typeof CONFIG.messages.find,
    regexTask: Pick<BackgroundTask, "run" | "cancel" | "isBusy">,
  ) {
    this.el = elements;
    this.scrollMemento = scrollMemento;
    this.matchHighlight = matchHighlight;
    this.documents = documents;
    this.host = host;
    this.messages = messages;
    this._mode = "unrendered";
    this._codeEditor = null; // Summary: The field shall hold the code editor while the code view is in edit mode (setCodeEditor).
    this._regexTask = regexTask;
    this._query = { pattern: null, problem: null, searched: null, isStale: false };
    this._text = "";
    this._matches = [];
    this._current = -1; // Summary: The field shall hold the index of the match gone to, or -1 for none yet.
    this._typingTimer = 0;
    this._stepFrame = { steps: 0, frame: 0 };
    this._pendingReveal = null;
    this._stepsWhileSearching = 0;
    this._replacement = new FindReplacement(this._createSearchToReplace(), this.host, this.messages, this._regexTask);
    this._onResize = this.host.turn.entry(() => placeSidePanels(this.el.column, this.scrollMemento));
    this._wire();
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  isShown() {
    return !this.el.panel.hidden;
  }

  // Section: semi-pure-mutable: internals

  /** @purity semi-pure-mutable */
  _isTogglePressed(toggle: HTMLElement): boolean {
    return toggle.getAttribute("aria-pressed") === "true";
  }

  /** @purity semi-pure-mutable */
  _conditions(): FindConditions {
    return { query: this.el.input.value, isRegex: this._isTogglePressed(this.el.regex), matchesCase: this._isTogglePressed(this.el.matchCase) };
  }

  /**
   * @purity semi-pure-mutable
   */
  _isSearched() {
    return this._query.searched !== null && isSameSearch(this._query.searched, this._conditions());
  }

  /**
   * @purity semi-pure-mutable
   */
  _documentText() {
    if (this._codeEditor) return this._codeEditor.text();
    if (this._mode === "markdown") return this.documents.getBody();
    return this.documents.readShownCode();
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

  /** Spec: INV-80 (5). @purity semi-pure-mutable */
  _canReplace(): boolean {
    return !this.el.replaceOne.disabled && (this._codeEditor !== null || this._mode === "markdown");
  }

  /** Spec: INV-80 (4), INV-148 (1). @purity semi-pure-mutable */
  _canFinishReveal(pending: PendingReveal, current: TextMatch): boolean {
    const isSameMatch = pending.match === current && pending.editor === this._codeEditor;
    const isSameDocument = pending.documentId === (this.host.documentId?.(true) ?? null);
    const canMove = isSameMatch && isSameDocument && this._isSearched() && !this._isTypingElsewhere();
    if (!canMove) return false;
    const input = pending.editor.input;
    if (!input) return true;
    return input.selectionStart === current.index && input.selectionEnd === current.index + current[0].length;
  }

  /** @purity semi-pure-mutable */
  _readMatchPlace(match: TextMatch): MatchPlace {
    const place = { text: this._text, index: match.index, word: match[0], matchesCase: this._isTogglePressed(this.el.matchCase) };
    if (this._codeEditor) return { ...place, kind: "editor", editor: this._codeEditor };
    return { ...place, kind: this._mode === "code" ? "code" : "body" };
  }

  // Section: non-pure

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
    this._pendingReveal = null;
    this._codeEditor = editor;
    this._showReplaceRow();
    if (this.isShown()) this.refresh();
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
    this._replacement.post({ event: "findChanged", press: null });
    this._cancelPending();
    this.matchHighlight.clearMarks();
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
    if (this._replacement.endLost()) return;
    const pending = this._pendingReveal;
    this._pendingReveal = null;
    const searched = this.isShown() && this._query.problem !== "invalid" ? this._query.searched : null;
    if (searched === null) return this._showCount();
    if (this._documentText() === this._text) {
      const current = this._matches[this._current];
      const canFinishReveal = current && pending && this._canFinishReveal(pending, current);
      if (canFinishReveal) {
        if (!this.matchHighlight.revealMatch(this._readMatchPlace(current), { isSelected: true })) this._pendingReveal = pending;
      } else if (current) this.matchHighlight.markMatch(this._readMatchPlace(current));
      return this._showCount();
    }
    if (searched.isRegex) return this._leaveStale();
    const place = this._current;
    void this._searchDocument();
    this._current = Math.min(place, this._matches.length - 1);
    this._showCount();
  }

  /** @purity non-pure */
  _wire() {
    const el = this.el;
    el.button.addEventListener("click", this.host.turn.entry(() => (this.isShown() ? this.hide() : this.open())));
    el.close.addEventListener("click", this.host.turn.entry(() => this.hide()));
    el.prev.addEventListener("click", this.host.turn.entry(() => this._replacement.post({ event: "stepPressed", steps: -1 })));
    el.next.addEventListener("click", this.host.turn.entry(() => this._replacement.post({ event: "stepPressed", steps: 1 })));
    el.replaceOne.addEventListener("click", this.host.turn.entry(() => this._replacement.start(false)));
    el.replaceAll.addEventListener("click", this.host.turn.entry(() => this._replacement.start(true)));
    el.replaceInput.addEventListener("input", this.host.turn.entry(() => this._replacement.post({ event: "findChanged", press: null })));
    for (const toggle of [el.matchCase, el.regex]) {
      /** @purity non-pure */
      toggle.addEventListener("click", this.host.turn.entry(() => {
        toggle.setAttribute("aria-pressed", String(!this._isTogglePressed(toggle)));
        this._replacement.post({ event: "findChanged", press: null }, /** @purity non-pure */ () => {
          this._cancelPending();
          this._search();
        });
      }));
    }
    // Why: A key costs only the search (G10); the view moves when typing stops.
    // Why: A regular expression is searched only then (owner ruling S13): a slow
    // one does not block each key typed.
    el.input.addEventListener("input", this.host.turn.entry(() => this._replacement.post({ event: "findChanged", press: null }, /** @purity non-pure */ () => {
      this._cancelPending();
      this._query.isStale = false;
      const mode = this._mode;
      const documentId = this.host.documentId?.(mode === "code");
      const isRegex = this._isTogglePressed(el.regex);
      if (!isRegex) void this._searchDocument();
      this._showCount();
      /** Spec: INV-80, INV-144. @purity non-pure */
      this._typingTimer = setTimeout(this.host.turn.entry(() => {
        if (mode !== this._mode || documentId !== this.host.documentId?.(mode === "code")) return;
        if (isRegex) this._search();
        else this._step(1);
      }), isRegex ? REGEX_TYPING_PAUSE_MS : TYPING_PAUSE_MS);
    })));
    // Why: Down / Up: next / previous (owner ruling S7). Enter does nothing in
    // either field (S7, S12: it is pressed by mistake); Esc closes the panel
    // at once (S11).
    /** @purity non-pure */
    el.panel.addEventListener("keydown", this.host.turn.entry((e: KeyboardEvent) => {
      if (isImeKey(e)) return; // Why: The IME's own keys (choosing, canceling) must not act as panel keys.
      const hasModifier = e.ctrlKey || e.metaKey || e.altKey;
      const isStepKey = (e.key === "ArrowDown" || e.key === "ArrowUp") && e.target === el.input && !hasModifier;
      if (e.key === "Escape") {
        e.preventDefault();
        if (!e.repeat) this.hide(); // Spec: INV-14 (3), INV-80 (6).
      } else if (isStepKey) {
        e.preventDefault();
        this._replacement.post({ event: "stepPressed", steps: e.key === "ArrowDown" ? 1 : -1 });
      }
    }));
  }

  /**
   * Summary: The method shall show the replace row where replacing can be: the Markdown view and the code editor (its controls are on in edit mode only).
   * @purity non-pure
   */
  _showReplaceRow() {
    this.el.replaceRow.hidden = this._mode !== "markdown" && !this._codeEditor;
  }

  // Section: non-pure: internals

  /**
   * Spec: INV-80 (3), INV-128.
   * Summary: The method shall search a plain query here and now, and a regular expression in the background.
   * @param next - called after a completed search, including an invalid expression
   * @param stopped - called after cancellation or a change of the searched text
   * @purity non-pure
   */
  _searchDocument(next: () => void = () => {}, stopped?: () => void): Promise<void> {
    this._pendingReveal = null;
    this.matchHighlight.clearMarks();
    const conditions = this._conditions();
    this._query = { searched: conditions, isStale: false, pattern: null, problem: null };
    this._text = this._documentText();
    this._current = -1;
    this._matches = [];
    this._stepsWhileSearching = 0;
    try {
      this._query.pattern = searchPattern(conditions.query, conditions);
    } catch {
      this._query.problem = "invalid";
    }
    const pattern = this._query.pattern;
    if (!pattern || !conditions.isRegex) {
      this._regexTask.cancel();
      if (pattern) this._matches = findMatches(this._text, pattern, MAX_MATCHES);
      return Promise.resolve(next());
    }
    const { source, flags } = pattern;
    const task: FindTask = { kind: "find", text: this._text, source, flags, limit: MAX_MATCHES };
    /** @purity non-pure */
    const work = this._regexTask.run(task, CONFIG.find.regexLimitMs).then(this.host.turn.entry((outcome) => {
      if (outcome.kind === "canceled" || conditions !== this._query.searched) return stopped?.();
      // Why: The code editor reports typing only at the pause.
      if (this._documentText() !== task.text) {
        this._leaveStale();
        return stopped?.();
      }
      if (outcome.kind === "done") this._matches = outcome.value;
      else this._query.problem = outcome.kind === "unavailable" ? "unavailable" : "tooSlow";
      next();
    }));
    this._showCount();
    return work;
  }

  /** @purity non-pure */
  _dropMatches() {
    this._pendingReveal = null;
    this._regexTask.cancel();
    this.matchHighlight.clearMarks();
    this._query = { searched: null, pattern: null, problem: null, isStale: false };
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
    this._query.isStale = true;
    this._showCount();
  }

  /** @purity non-pure */
  _search() {
    void this._searchDocument(() => this._step(1));
  }

  /** @purity non-pure */
  _showCount() {
    const total = this._matches.length;
    const count = this.el.count;
    if (!this._isSearched()) count.textContent = this._query.isStale ? this.messages.stale : "";
    else if (this._query.problem) count.textContent = this.messages[this._query.problem];
    else if (this._regexTask.isBusy()) count.textContent = ""; // Why: A count before the search ended would be a partial one.
    else if (!this._query.pattern) count.textContent = "";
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
    const pending = this._stepFrame;
    pending.steps += direction;
    if (pending.frame) return;
    /** @purity non-pure */
    pending.frame = nextFrame(this.host.turn.entry(() => {
      pending.frame = 0;
      const steps = pending.steps;
      pending.steps = 0;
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
      this._query.searched = null;
    }
    clearTimeout(this._typingTimer);
    cancelFrame(this._stepFrame.frame);
    this._stepFrame = { frame: 0, steps: 0 };
    this._pendingReveal = null;
  }

  /** Spec: 11-x, INV-80 (4). @purity non-pure */
  _step(steps: number): void {
    const isSearchStale = !this._isSearched() || this._isEditedSince();
    this._replacement.post({ event: "stepRequested", steps, isSearchStale });
  }

  /** Spec: INV-80 (4), INV-88 (3). @purity non-pure */
  _move(steps: number, finish: FinishSelection | null = null) {
    const moves = steps + this._stepsWhileSearching;
    this._stepsWhileSearching = 0;
    const total = this._matches.length;
    if (total > 0 && !this._isTypingElsewhere()) {
      const from = this._current >= 0 ? this._current : moves > 0 ? -1 : 0;
      this._current = (((from + moves) % total) + total) % total;
      const match = this._matches[this._current];
      this._go(match);
      finish?.(match.index, match.index + match[0].length);
    }
    this._showCount();
  }

  /** @purity non-pure */
  _go(match: TextMatch) {
    const editor = this._codeEditor;
    const shown = this.matchHighlight.revealMatch(this._readMatchPlace(match));
    this._pendingReveal = editor && !shown ? { match, editor, documentId: this.host.documentId?.(true) ?? null } : null;
    void this._goIntoDiagram(match);
  }

  /**
   * Spec: INV-132 (5).
   * Summary: When the match is in a diagram that still waits, the method shall have it drawn and go to the match again, unless the search went on meanwhile.
   * @purity non-pure
   */
  async _goIntoDiagram(match: TextMatch) {
    const hit = this.matchHighlight.markedBlock();
    const isDrawnNow = hit && this._mode === "markdown" && (await this.documents.drawDiagramsIn?.(hit));
    if (!isDrawnNow) return;
    /** @purity non-pure */
    this.host.turn.run(() => {
      if (this.matchHighlight.markedBlock() === hit && this._matches[this._current] === match) this._go(match);
    });
  }

  /** Spec: INV-80 (4), INV-128 (4). @purity non-pure */
  _navigate(steps: number, isSearchStale: boolean) {
    if (isSearchStale) void this._searchDocument(() => this._step(steps));
    else if (this._regexTask.isBusy()) this._stepsWhileSearching += steps;
    else this._move(steps);
  }

  /** Spec: 11-x. @purity non-pure */
  _createSearchToReplace(): SearchToReplace {
    return {
      canReplace: () => this._canReplace(),
      isShown: () => this.isShown(),
      isSearched: () => this._isSearched(),
      isTypingElsewhere: () => this._isTypingElsewhere(),
      readConditions: () => this._conditions(),
      readTemplate: () => this.el.replaceInput.value,
      readTarget: () => ({ editor: this._codeEditor, documentId: this.host.documentId?.(this._codeEditor !== null) ?? null }),
      readText: () => this._documentText(),
      readSearch: () => ({ text: this._text, matches: this._matches, pattern: this._query.pattern, hasProblem: this._query.problem !== null, current: this._current }),
      setCurrent: (index) => void (this._current = index),
      search: (next, stopped) => this._searchDocument(next, stopped),
      cancelPending: () => this._cancelPending(),
      leaveStale: () => this._leaveStale(),
      refresh: () => this.refresh(),
      showCount: () => this._showCount(),
      move: (steps, finish) => this._move(steps, finish),
      queueStep: (steps) => this._queueStep(steps),
      navigate: (steps, isSearchStale) => this._navigate(steps, isSearchStale),
      offsetsToHold: (offset) => this.documents.offsetsToHold(offset),
      replaceText: (text, offset, newOffset) => this._replaceText(text, offset, newOffset),
    };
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

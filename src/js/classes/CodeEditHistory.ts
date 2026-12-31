// Spec: INV-88.
// Summary: The history shall keep the text changes and selections of the code editor.

import type { TextEdit } from "./MarkdownTextOps.ts";
import { textChange } from "../textChanges.ts";

type TextChange = { at: number; removed: string; inserted: string };

type HistoryStep = {
  change?: TextChange;
  beforeText?: string;
  afterText?: string;
  beforeSel: number[];
  afterSel: number[];
};

type OpenStep = { beforeText: string; beforeSel: number[]; lastTime: number; isChanged: boolean | null };

/**
 * Spec: INV-88.
 * Summary: The class shall be the code editor's own undo and redo history, not the browser's (NE-7), with one step for a run of typing and one for each whole operation (NE-18, NE-26).
 * Why: A key costs no work on the whole text (G10, M1): a typing record keeps the text given (no comparison), and a typing step that ends keeps its texts until shrinkClosedSteps() (the typing pause) turns it into the changed part (textChange) and drops it when nothing changed; until then canUndo() is true for a step that may have changed nothing, and shrinkClosedSteps() makes it exact.
 * Why: A key does not read the selection either (WebKit takes time growing with the text for it), so a typing record may leave it unknown (null), and it is read through readSelectionWith's reader when a step needs it.
 */
export default class CodeEditHistory {
  declare _limit: number;
  declare _pauseMs: number;
  declare _now: () => number;
  declare _readSelection: (() => number[]) | null;
  declare _text: string;
  declare _sel: number[] | null;
  declare _undo: HistoryStep[];
  declare _redo: HistoryStep[];
  declare _open: OpenStep | null;

  /**
   * @purity non-pure
   * @param options -
   *   now: the clock in ms (given by the caller); limit: steps kept (30);
   *   pauseMs: a typing pause that ends a step (1000, NE-26)
   */
  constructor(options: { now: () => number; limit?: number; pauseMs?: number }) {
    if (typeof options?.now !== "function") throw new TypeError("CodeEditHistory needs a clock (options.now)");
    this._limit = options.limit ?? 30;
    this._pauseMs = options.pauseMs ?? 1000;
    this._now = options.now;
    this._readSelection = null; // Summary: The field shall hold a function that returns the editor's selection now as [start, end].
    this.reset("", 0, 0);
  }

  // Section: semi-pure-mutable

  /**
   * Why: The selection before the next typing record is wanted only when that record begins a new step (none open, or the pause passed).
   * @purity semi-pure-mutable
   */
  isNextTypingNewStep(): boolean {
    return this._open === null || this._now() - this._open.lastTime >= this._pauseMs;
  }

  /**
   * @purity semi-pure-mutable
   * @returns true when there is a step to undo (exact after shrinkClosedSteps())
   */
  canUndo(): boolean {
    return this._undo.length > 0 || (this._open !== null && this._open.isChanged !== false);
  }

  /**
   * @purity semi-pure-mutable
   * @returns true when there is a step to redo
   */
  canRedo(): boolean {
    return this._redo.length > 0;
  }

  // Section: non-pure

  /**
   * Summary: The method shall set where the selection is read when a typing record left it unknown (null: nowhere; then [0, 0]).
   * @purity non-pure
   */
  readSelectionWith(read: (() => number[]) | null) {
    this._readSelection = read;
  }

  /** @purity non-pure */
  reset(text: string, selStart: number, selEnd: number) {
    this._text = text;
    this._sel = [selStart, selEnd];
    // Summary: The field shall hold the closed steps as {change, beforeSel, afterSel}, or until shrinkClosedSteps() / undo() as {beforeText, afterText, beforeSel, afterSel}.
    this._undo = [];
    this._redo = [];
    // Summary: The field shall hold the open typing step, {beforeText, beforeSel, lastTime, isChanged}, where isChanged is null until shrinkClosedSteps() compares, then true / false.
    this._open = null;
  }

  /**
   * Why: The next typing step begins from this selection (the caret placed when editing starts, a selection made), so the open step is closed first.
   * @purity non-pure
   */
  noteSelection(selStart: number, selEnd: number) {
    this._closeOpen();
    this._sel = [selStart, selEnd];
  }

  /**
   * Summary: The method shall join the record to the open typing step unless pauseMs passed since its last record or the caret moved since (noteCaretMove).
   * Why: An input event changes the text, so the texts are not compared.
   * @purity non-pure
   * @param selStart - null: not known now (read when needed)
   * @param before - the selection just before this input
   *   ([start, end]); a new step begins from it (INV-88 (3)); null: the last known
   */
  recordTyping(text: string, selStart: number | null, selEnd: number | null, before: number[] | null = null) {
    const now = this._now();
    if (this._open && now - this._open.lastTime >= this._pauseMs) this._closeOpen(before);
    // Why: A typing step can still end with its original text, so it cannot evict a change yet.
    if (!this._open) this._open = { beforeText: this._text, beforeSel: before ?? this._selection(), lastTime: now, isChanged: null };
    this._open.lastTime = now;
    this._open.isChanged = null;
    this._text = text;
    this._sel = typeof selStart === "number" && typeof selEnd === "number" ? [selStart, selEnd] : null;
    this._redo = [];
  }

  /**
   * Why: Given its changed part (the editor knows it), the texts are not compared (N1: no work on the whole text); else they are (textChange).
   * @purity non-pure
   * @param text - the text after it
   * @param before - the selection just before it ([start, end]),
   *   which Undo puts back (INV-88 (3)); null: the last known
   * @param change - its
   *   changed part; null: compared here
   */
  recordOperation(
    text: string,
    selStart: number,
    selEnd: number,
    before: number[] | null = null,
    change: { at: number; removed: string; inserted: string } | null = null,
  ) {
    this._closeOpen();
    const step = change ?? (text === this._text ? null : textChange(this._text, text));
    const selection = [selStart, selEnd];
    if (step && step.removed !== step.inserted) {
      this._undo.push({ change: step, beforeSel: before ?? this._selection(), afterSel: selection });
      this._trim(this._limit);
      this._redo = [];
    }
    this._text = text;
    this._sel = selection;
  }

  /**
   * Spec: INV-88 (3), INV-80 (5).
   * Why: Replace selects its next match after recording the text. A no-change operation has its own selection but no step.
   * @returns a receiver for the final selection of this operation alone
   * @purity semi-pure-mutable
   */
  takeSelectionReceiver(): ((start: number, end: number) => void) | null {
    const step = this._undo.at(-1);
    if (!step?.change || step.afterSel !== this._sel) return null;
    const initial = step.afterSel;
    /** Spec: INV-88 (3). @purity non-pure */
    return (start, end) => {
      const isCurrent = !this._open && this._undo.at(-1) === step && step.afterSel === initial;
      if (isCurrent) step.afterSel = [start, end];
    };
  }

  /**
   * @purity non-pure
   */
  noteCaretMove() {
    this._closeOpen();
  }

  /**
   * Why: Comparing the texts is kept off the keys, so it waits for the typing pause: the steps closed since are turned into their changed parts or dropped when nothing changed, and the open step is compared with the text before it.
   * @purity non-pure
   */
  shrinkClosedSteps() {
    this._undo = this._undo.filter((step) => this._shrinkStep(step));
    this._trim(this._limit);
    if (this._open && this._open.isChanged === null) this._open.isChanged = this._open.beforeText !== this._text;
  }

  /**
   * Why: The step's changed part is put back through edit, so only that part is written into the editor's textarea (N1).
   * @purity non-pure
   * @param edit -
   *   the part from at, removed, becomes inserted; null: the edit is made on the text kept here
   * @returns the text and selection before the step
   */
  undo(
    edit: ((at: number, removed: string, inserted: string) => string) | null = null,
  ): TextEdit | null {
    this._closeOpen();
    if (this._undo.length > this._limit) this.shrinkClosedSteps();
    let step = this._undo.pop();
    while (step && !this._shrinkStep(step)) step = this._undo.pop();
    if (!step) return null;
    this._redo.push(step);
    const { at, removed, inserted } = step.change as TextChange;
    this._text = this._replaceTextPart(edit, at, inserted, removed);
    this._sel = step.beforeSel;
    return { text: this._text, selStart: step.beforeSel[0], selEnd: step.beforeSel[1] };
  }

  /**
   * @purity non-pure
   * @returns the text and selection after the step
   */
  redo(
    edit: ((at: number, removed: string, inserted: string) => string) | null = null,
  ): TextEdit | null {
    const step = this._redo.pop();
    if (!step) return null;
    this._undo.push(step);
    const { at, removed, inserted } = step.change as TextChange;
    this._text = this._replaceTextPart(edit, at, removed, inserted);
    this._sel = step.afterSel;
    return { text: this._text, selStart: step.afterSel[0], selEnd: step.afterSel[1] };
  }

  /**
   * @purity non-pure
   * @returns the text after it
   */
  _replaceTextPart(
    edit: ((at: number, removed: string, inserted: string) => string) | null,
    at: number,
    removed: string,
    inserted: string,
  ): string {
    return edit ? edit(at, removed, inserted) : this._text.slice(0, at) + inserted + this._text.slice(at + removed.length);
  }

  /** @purity non-pure */
  _selection(): number[] {
    if (this._sel === null) this._sel = this._readSelection?.() ?? [0, 0];
    return this._sel;
  }

  /**
   * Why: Keep the text snapshots until settlement or Undo, and check for no-op steps when the history reaches its limit.
   * @purity non-pure
   * @param afterSel - the selection after it; null: the last known
   */
  _closeOpen(afterSel: number[] | null = null) {
    if (!this._open) return;
    const open = this._open;
    this._open = null;
    const after = afterSel ?? this._selection();
    if (open.isChanged === false) return;
    this._undo.push({ beforeText: open.beforeText, afterText: this._text, beforeSel: open.beforeSel, afterSel: after });
    this._trim(this._limit);
  }

  /**
   * @purity non-pure
   * @returns false: the step changed nothing
   */
  _shrinkStep(step: HistoryStep): boolean {
    if (step.change) return true;
    if (step.beforeText === step.afterText) return false;
    step.change = textChange(step.beforeText as string, step.afterText as string);
    delete step.beforeText;
    delete step.afterText;
    return true;
  }

  /** Spec: INV-88 (1)(2). @purity non-pure */
  _trim(max: number) {
    if (this._undo.length <= max) return;
    // Why: A step that ended where it started must not evict a real change. Computing the diffs still waits for settlement.
    this._undo = this._undo.filter(/** @purity pure */ (step) => step.change || step.beforeText !== step.afterText);
    if (this._undo.length > max) this._undo.splice(0, this._undo.length - max);
  }
}

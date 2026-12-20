import type { TextEdit } from "./MarkdownTextOps.ts";

// Why: Blocks compared as strings run as native code, so only the last part, up to this many chars, is compared char by char (N1).
const BLOCK_CHARS = 256;

/**
 * Why: Blocks are compared whole, doubling while they match and halving once one does not, so the work is linear in the common part with a small factor (no char loop over it).
 * @purity pure
 */
function commonLength(a: string, b: string, limit: number, atEnd: boolean): number {
  const blockOf = (s: string, from: number, size: number) => (atEnd ? s.slice(s.length - from - size, s.length - from) : s.slice(from, from + size));
  const charOf = (s: string, i: number) => (atEnd ? s.charCodeAt(s.length - 1 - i) : s.charCodeAt(i));
  let n = 0;
  let hi = limit; // Summary: The search shall stop at the longest length that the common part can have.
  let size = BLOCK_CHARS;
  while (hi - n > BLOCK_CHARS) {
    const m = Math.min(size, hi - n);
    if (blockOf(a, n, m) === blockOf(b, n, m)) {
      n += m;
      size = m * 2;
    } else {
      hi = n + m - 1;
      size = Math.ceil(m / 2);
    }
  }
  while (n < hi && charOf(a, n) === charOf(b, n)) n++;
  return n;
}

/**
 * Why: A step stores only the part that changed, so the common prefix and suffix are left out.
 * @purity pure
 */
export function textChange(before: string, after: string): { at: number; removed: string; inserted: string } {
  const limit = Math.min(before.length, after.length);
  const prefix = commonLength(before, after, limit, false);
  const suffix = commonLength(before, after, limit - prefix, true);
  return {
    at: prefix,
    removed: before.slice(prefix, before.length - suffix),
    inserted: after.slice(prefix, after.length - suffix),
  };
}

type TextChange = { at: number; removed: string; inserted: string };

type HistoryStep = {
  change?: TextChange;
  beforeText?: string;
  afterText?: string;
  beforeSel: number[];
  afterSel: number[];
};

type OpenStep = { beforeText: string; beforeSel: number[]; lastTime: number; changed: boolean | null };

/**
 * Spec: INV-88.
 * Summary: The class shall be the code editor's own undo and redo history, not the browser's (NE-7), with one step for a run of typing and one for each whole operation (NE-18, NE-26).
 * Why: A key costs no work on the whole text (G10, M1): a typing record keeps the text given (no comparison), and a typing step that ends keeps its texts until settle() (the typing pause) turns it into the changed part (textChange) and drops it when nothing changed; until then canUndo() is true for a step that may have changed nothing, and settle() makes it exact.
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

  /**
   * Summary: The method shall set where the selection is read when a typing record left it unknown (null: nowhere; then [0, 0]).
   * @purity non-pure
   */
  readSelectionWith(read: (() => number[]) | null) {
    this._readSelection = read;
  }

  /**
   * Why: The selection before the next typing record is wanted only when that record begins a new step (none open, or the pause passed).
   * @purity semi-pure-mutable
   */
  startsStep(): boolean {
    return this._open === null || this._now() - this._open.lastTime >= this._pauseMs;
  }

  /** @purity non-pure */
  reset(text: string, selStart: number, selEnd: number) {
    this._text = text;
    this._sel = [selStart, selEnd];
    // Summary: The field shall hold the closed steps as {change, beforeSel, afterSel}, or until settle() / undo() as {beforeText, afterText, beforeSel, afterSel}.
    this._undo = [];
    this._redo = [];
    // Summary: The field shall hold the open typing step, {beforeText, beforeSel, lastTime, changed}, where changed is null until settle() compares, then true / false.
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
    // Why: The steps are not trimmed here, because the limit is applied when the step closes, and every undo closes it first.
    if (!this._open) this._open = { beforeText: this._text, beforeSel: before ?? this._selection(), lastTime: now, changed: null };
    this._open.lastTime = now;
    this._open.changed = null;
    this._text = text;
    this._sel = selStart === null ? null : ([selStart, selEnd] as number[]);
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
    if (step && step.removed !== step.inserted) {
      this._undo.push({ change: step, beforeSel: before ?? this._selection(), afterSel: [selStart, selEnd] });
      this._trim(this._limit);
      this._redo = [];
    }
    this._text = text;
    this._sel = [selStart, selEnd];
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
  settle() {
    this._undo = this._undo.filter((step) => this._compact(step));
    if (this._open && this._open.changed === null) this._open.changed = this._open.beforeText !== this._text;
  }

  /**
   * @purity semi-pure-mutable
   * @returns true when there is a step to undo (exact after settle())
   */
  canUndo(): boolean {
    return this._undo.length > 0 || (this._open !== null && this._open.changed !== false);
  }

  /**
   * @purity semi-pure-mutable
   * @returns true when there is a step to redo
   */
  canRedo(): boolean {
    return this._redo.length > 0;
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
    let step = this._undo.pop();
    while (step && !this._compact(step)) step = this._undo.pop();
    if (!step) return null;
    this._redo.push(step);
    const { at, removed, inserted } = step.change as TextChange;
    this._text = this._edit(edit, at, inserted, removed);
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
    this._text = this._edit(edit, at, removed, inserted);
    this._sel = step.afterSel;
    return { text: this._text, selStart: step.afterSel[0], selEnd: step.afterSel[1] };
  }

  /**
   * @purity non-pure
   * @returns the text after it
   */
  _edit(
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
   * Why: A key must not compare the texts, so the closed typing step keeps them until settle() or undo().
   * @purity non-pure
   * @param afterSel - the selection after it; null: the last known
   */
  _closeOpen(afterSel: number[] | null = null) {
    if (!this._open) return;
    const open = this._open;
    this._open = null;
    const after = afterSel ?? this._selection();
    if (open.changed === false) return;
    this._undo.push({ beforeText: open.beforeText, afterText: this._text, beforeSel: open.beforeSel, afterSel: after });
    this._trim(this._limit);
  }

  /**
   * @purity non-pure
   * @returns false: the step changed nothing
   */
  _compact(step: HistoryStep): boolean {
    if (step.change) return true;
    if (step.beforeText === step.afterText) return false;
    step.change = textChange(step.beforeText as string, step.afterText as string);
    delete step.beforeText;
    delete step.afterText;
    return true;
  }

  /** @purity non-pure */
  _trim(max: number) {
    if (this._undo.length > max) this._undo.splice(0, this._undo.length - max);
  }
}

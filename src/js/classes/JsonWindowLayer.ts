// Spec: SC-44, INV-148, 5.31.
// Summary: The class shall keep only the lines and long-line pieces near the screen in the code editor's color layer.

import { CONFIG } from "../config.ts";
import { BLOCK_CLASS } from "../codeEditorText.ts";
import { runEditStep } from "../editSteps.ts";
import { splitHighlightedLines } from "../highlightedLines.ts";
import { fillJsonRow, patchJsonRow } from "../jsonRowDom.ts";
import { jsonCommentHeads, jsonPieces } from "../jsonTokens.ts";
import { changedLineStarts, lineAt, lineEnd, lineStarts, nearScreenRange, recordedLinePositions } from "../nearScreenRange.ts";
import { indexRange } from "../ranges.ts";
import { textChange } from "../textChanges.ts";
import type { CodeEditorHost } from "../codeEditPorts.ts";
import type { JsonHeads, JsonPieces } from "../jsonTokens.ts";
import type { LinePositions } from "../nearScreenRange.ts";
import type CaretGapMeter from "./CaretGapMeter.ts";
import type LongLineSyntaxColors from "./LongLineSyntaxColors.ts";

type Parts = {
  root: HTMLElement;
  stack: HTMLElement;
  code: HTMLElement;
  input: HTMLTextAreaElement;
  preview: HTMLElement;
  info: HTMLElement | null;
  colors: LongLineSyntaxColors | null;
  meter: CaretGapMeter;
  host: CodeEditorHost;
  checked: (off: boolean) => void;
  composition: () => void;
};
type Row = { el: HTMLElement; from: number; to: number; first: number; end: number };
type Change = { at: number; removed: string; inserted: string };
type PendingEdit = { change: Change; text: string; starts: number[] };
type View = { top: number; bottom: number; left: number; right: number };
type Work = Generator<void, void>;

const WINDOW_CLASS = "code-edit-json-window";
const WAIT_CLASS = "code-edit-json-pending";
const CHECK_CLASS = "code-edit-json-check";
const TURN_MS = 8;

/** Spec: INV-148. @purity semi-pure-immutable */
function shiftLineEntries<T>(entries: ReadonlyMap<number, T>, first: number, last: number, shift: number): Map<number, T> {
  const next = new Map<number, T>();
  for (const [line, value] of entries) {
    if (line < first) next.set(line, value);
    if (line > last) next.set(line + shift, value);
  }
  return next;
}

/**
 * Spec: INV-148.
 * Why: A single positioned line has no accumulated height error inside its block. The gutter supplies its absolute top.
 */
export default class JsonWindowLayer {
  declare _parts: Parts;
  declare _text: string;
  declare _starts: number[];
  declare _heads: JsonHeads | null;
  declare _lineHeads: Uint8Array | null;
  declare _pieces: Map<number, JsonPieces>;
  declare _saved: Map<string, readonly [string, JsonPieces]>;
  declare _rows: Map<number, Row>;
  declare _positions: LinePositions | null;
  declare _scale: number;
  declare _padding: number;
  declare _work: Work | null;
  declare _timer: number;
  declare _hintTimer: number;
  declare _hint: HTMLElement | null;
  declare _ready: boolean;
  declare _draft: Map<number, string | HTMLElement>;
  declare _edits: PendingEdit[];
  declare _scroll: () => void;

  /** Spec: INV-148. @purity non-pure */
  constructor(parts: Parts) {
    this._parts = parts;
    this._text = "";
    this._starts = [0];
    this._heads = null;
    this._lineHeads = null;
    this._pieces = new Map();
    this._saved = new Map();
    this._rows = new Map();
    this._positions = null;
    this._scale = 1;
    this._padding = 0;
    this._work = null;
    this._timer = 0;
    this._hintTimer = 0;
    this._hint = null;
    this._ready = false;
    this._draft = new Map();
    this._edits = [];
    this._scroll = () => this._onScroll();
    parts.colors?.clear();
    parts.code.replaceChildren();
    parts.code.classList.add(WINDOW_CLASS);
    parts.root.classList.add("code-edit-json");
    document.addEventListener("scroll", this._scroll, { capture: true, passive: true });
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  lineOf(offset: number): number {
    return lineAt(this._starts, offset);
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  startOf(line: number): number {
    return this._starts[line] ?? this._text.length;
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  lineTop(line: number): number | null {
    return this._positions?.top(line) ?? null;
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  visibleLine(offset: number): { el: HTMLElement; start: number } | null {
    const line = this.lineOf(offset);
    const row = this._rows.get(line);
    const available = row && this._ready && this._edits.length === 0;
    if (!available) return null;
    return { el: row.el, start: this._starts[line] + row.from };
  }

  /**
   * Spec: INV-148.
   * Summary: The method shall return the number of lines, reusing the index maintained during typing.
   * @purity non-pure
   */
  index(text: string): number {
    if (text !== this._text) {
      this._starts = this._text === "" ? lineStarts(text) : changedLineStarts(this._starts, textChange(this._text, text));
      this._text = text;
    }
    return this._starts.length;
  }

  /**
   * Spec: INV-148.
   * Why: Selection and scrolling belong to the textarea. A new layout reveals its text until all the sampled positions agree.
   * @purity non-pure
   */
  draw(read: (line: number) => number, height: number, padding: number) {
    this._cancel();
    this._ready = false;
    this._draft.clear();
    this._padding = padding;
    const { root, meter } = this._parts;
    root.classList.add(WAIT_CLASS);
    this._clearRows();
    this._fitWidth();
    this._scale = meter.jsonScale();
    this._positions = recordedLinePositions(this._starts.length, height, this._scale, read);
    const work = this._prepare();
    this._work = work;
    this._timer = window.setTimeout(() => this._advance(work), 0);
  }

  /**
   * Spec: INV-148.
   * Why: A key can patch a complete row in place. Splitting rows or filling in offscreen pieces runs in a separate task.
   * @purity non-pure
   */
  edit(text: string, given: Change | null): boolean {
    const within = text.length > CONFIG.codeEdit.highlightMaxChars && text.length <= CONFIG.codeEdit.jsonColorMaxChars;
    if (!this._ready || !within) {
      this._cancel();
      this.index(text);
      return this._wait();
    }
    if (text === this._text) return true;
    const old = { change: given ?? textChange(this._text, text), text: this._text, starts: this._starts };
    const { change, starts } = old;
    const line = lineAt(starts, change.at);
    const row = this._rows.get(line);
    const local = change.at - starts[line];
    this._starts = changedLineStarts(starts, change);
    this._text = text;
    const oneLine = !change.removed.includes("\n") && !change.inserted.includes("\n");
    const whole = row && row.from === 0 && row.to === lineEnd(starts, line, old.text.length) - starts[line];
    const inPlace = this._edits.length === 0 && oneLine && whole;
    const patched = row && inPlace && patchJsonRow(row.el, local, change, this._parts.colors);
    if (patched) {
      row.to += change.inserted.length - change.removed.length;
      row.first = 0;
      row.end = 1;
      this._pieces.delete(line);
      this._draft.set(line, row.el);
    } else {
      this._edits.push(old);
      if (this._edits.length === 1) this._timer = window.setTimeout(() => this._onScroll(), 0);
    }
    return true;
  }

  /** Spec: INV-148. @purity non-pure */
  invalidateCheck() {
    if (this._work) this._cancel();
  }

  /**
   * Spec: INV-148.
   * Why: A textarea with the stack's old width reports at least that width. The stack keeps its size during the intrinsic measurement.
   * @purity non-pure
   */
  _fitWidth() {
    const { input, stack } = this._parts;
    const width = input.style.width;
    input.style.width = "0px";
    const needed = input.scrollWidth;
    input.style.width = width;
    stack.style.minWidth = `${needed}px`;
  }

  /** Spec: INV-148. @purity non-pure */
  stop() {
    this._cancel();
    this._ready = false;
    document.removeEventListener("scroll", this._scroll, { capture: true });
    this._clearRows();
    const { root, code } = this._parts;
    code.classList.remove(WINDOW_CLASS);
    root.classList.remove(WAIT_CLASS, "code-edit-json");
    root.style.removeProperty("--code-edit-spacing");
    this._saved.clear();
    this._pieces.clear();
  }

  /** Spec: INV-148. @purity non-pure */
  _wait(): false {
    this._ready = false;
    this._parts.root.classList.add(WAIT_CLASS);
    return false;
  }

  /** Spec: INV-148. @purity non-pure */
  _cancel() {
    clearTimeout(this._timer);
    this._work = null;
    this._edits = [];
    this._removeHint();
  }

  /** Spec: INV-148. @purity non-pure */
  _removeHint() {
    clearTimeout(this._hintTimer);
    this._hint?.remove();
    this._hint = null;
  }

  /** Spec: INV-148. @purity non-pure */
  _showHint() {
    const { info, root } = this._parts;
    if (!info || !root.isConnected) return;
    const hint = document.createElement("span");
    hint.className = CHECK_CLASS;
    hint.setAttribute("role", "status");
    hint.textContent = CONFIG.messages.codeEdit.checkingAlignment;
    info.after(hint);
    this._hint = hint;
  }

  /** Spec: INV-148. @purity non-pure */
  _advance(work: Work) {
    if (work !== this._work) return;
    const until = performance.now() + TURN_MS;
    /** Spec: INV-148. @purity non-pure */
    const step = () => {
      let result = work.next();
      while (!result.done && performance.now() < until) result = work.next();
      if (result.done) this._work = null;
      else this._timer = window.setTimeout(() => this._advance(work), 0);
    };
    if (!runEditStep("layer", step)) {
      this._cancel();
      this._wait();
    }
  }

  /** Spec: INV-148. @purity non-pure */
  *_prepare(): Work {
    const { meter, root, checked } = this._parts;
    const { jsonLongLineChars, jsonPieceChars, snapLineChars, showAlignmentCheck, highlightPauseMs } = CONFIG.codeEdit;
    const text = this._text;
    const starts = this._starts;
    const heads = yield* jsonCommentHeads(text, starts, this._heads);
    const saved = new Map<string, readonly [string, JsonPieces]>();
    const pieces = new Map<number, JsonPieces>();
    let checking = false;
    const batchSize = 1024;
    for (const batch of indexRange(0, Math.ceil(starts.length / batchSize))) {
      const from = batch * batchSize;
      for (const line of indexRange(from, Math.min(starts.length, from + batchSize))) {
        const end = lineEnd(starts, line, text.length);
        if (end - starts[line] <= jsonLongLineChars) continue;
        const value = text.slice(starts[line], end);
        const inside = heads.heads?.[line] === 1;
        const key = (inside ? "1" : "0") + value;
        const known = saved.get(key) ?? this._saved.get(key);
        const parts = known?.[1] ?? (yield* jsonPieces(value, inside, jsonPieceChars));
        const isFirstCheckedLine = !checking && !parts.whole && value.length > snapLineChars;
        if (showAlignmentCheck && isFirstCheckedLine) {
          checking = true;
          this._hintTimer = window.setTimeout(() => this._showHint(), highlightPauseMs);
        }
        pieces.set(line, parts);
        saved.set(key, known ?? [value, parts]);
      }
      yield;
    }
    const off = yield* meter.checkJson([...saved.values()], root, this._scale);
    this._removeHint();
    this._heads = heads;
    this._lineHeads = heads.heads;
    this._saved = saved;
    this._pieces = pieces;
    this._fitWidth();
    this._ready = !off;
    checked(off);
    if (!off) {
      this._paint();
      root.classList.remove(WAIT_CLASS);
      this._parts.composition();
    }
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  _view(): View {
    const { input, preview } = this._parts;
    const box = input.getBoundingClientRect();
    const clip = preview.getBoundingClientRect();
    const { horizontal, vertical } = CONFIG.codeEdit.nearScreenPx;
    const top = Math.max(0, clip.top);
    const left = Math.max(0, clip.left);
    const bottom = clip.height > 0 ? Math.min(window.innerHeight, clip.bottom) : window.innerHeight;
    const right = clip.width > 0 ? Math.min(window.innerWidth, clip.right) : window.innerWidth;
    return {
      top: (top - box.top - vertical) / this._scale - this._padding,
      bottom: (bottom - box.top + vertical) / this._scale - this._padding,
      left: (left - box.left - horizontal) / this._scale,
      right: (right - box.left + horizontal) / this._scale,
    };
  }

  /** Spec: INV-148. @purity non-pure */
  _onScroll() {
    if (!this._ready) return;
    /** Spec: INV-148. @purity non-pure */
    const paint = () => {
      if (this._edits.length > 0) {
        clearTimeout(this._timer);
        const edits = this._edits;
        this._edits = [];
        for (const [index, edit] of edits.entries()) {
          this._applyEdit(edit, (edits[index + 1]?.starts ?? this._starts).length);
        }
      }
      this._paint();
    };
    if (!runEditStep("layer", paint)) this._wait();
  }

  /**
   * Spec: INV-148.
   * Why: Only the two edges of a replacement can leave old text in the affected rows.
   * @purity non-pure
   */
  _applyEdit({ change, text, starts }: PendingEdit, count: number) {
    const first = lineAt(starts, change.at);
    const last = lineAt(starts, change.at + change.removed.length);
    const local = change.at - starts[first];
    const before = text.slice(starts[first], lineEnd(starts, first, text.length));
    const el = document.createElement("span");
    el.innerHTML = this._completeHtml(first, before);
    let remove = change.removed.length;
    if (first !== last) {
      const after = text.slice(starts[last], lineEnd(starts, last, text.length));
      el.insertAdjacentHTML("beforeend", this._completeHtml(last, after));
      remove = before.length - local + change.at + change.removed.length - starts[last];
    }
    patchJsonRow(el, local, { ...change, removed: change.removed.slice(0, remove) }, this._parts.colors);

    const shift = count - starts.length;
    for (const [line, row] of this._rows) {
      if (line >= first && line <= last) this._remove(line, row);
    }
    this._rows = shiftLineEntries(this._rows, first, last, shift);
    this._pieces = shiftLineEntries(this._pieces, first, last, shift);
    this._draft = shiftLineEntries(this._draft, first, last, shift);
    const heads = this._lineHeads;
    if (heads && shift !== 0) {
      const moved = new Uint8Array(count);
      moved.set(heads.subarray(0, first + 1));
      moved.set(heads.subarray(last + 1), last + 1 + shift);
      this._lineHeads = moved;
    }
    const { lines } = splitHighlightedLines(el.innerHTML);
    for (const [offset, html] of lines.entries()) this._draft.set(first + offset, html);
  }

  /** Spec: INV-148, INV-19. @purity non-pure */
  _completeHtml(line: number, value: string): string {
    const row = this._rows.get(line);
    const whole = row && row.from === 0 && row.to === value.length;
    if (whole) return row.el.innerHTML;
    const el = document.createElement("span");
    const pieces = this._pieces.get(line);
    this._fillRow(el, line, value, pieces ?? null, 0, pieces ? pieces.cuts.length - 1 : 1);
    return el.innerHTML;
  }

  /** Spec: INV-148. @purity non-pure */
  _paint() {
    const positions = this._positions as LinePositions;
    const view = this._view();
    const count = this._starts.length;
    // Why: While typing, the gutter still has its settled count. The recorded tops extrapolate past it.
    const bounds = positions.top(count) > 0
      ? nearScreenRange(count, positions.top, view.top, view.bottom)
      : { first: 0, end: Math.min(count, CONFIG.codeEdit.layerBlockLines) };
    for (const [line, row] of this._rows) {
      if (line < bounds.first || line >= bounds.end) this._remove(line, row);
    }
    let changed = false;
    for (const line of indexRange(bounds.first, bounds.end)) {
      const pieces = this._pieces.get(line);
      const old = this._rows.get(line);
      const pieceCount = pieces ? pieces.cuts.length - 1 : 1;
      const range = pieces && !pieces.whole
        ? nearScreenRange(pieceCount, (index) => pieces.x[index], view.left, view.right)
        : { first: 0, end: pieceCount };
      const same = old && old.first === range.first && old.end === range.end;
      if (same) {
        old.el.style.top = `${this._padding + positions.top(line)}px`;
        continue;
      }
      if (old) this._remove(line, old);
      if (range.first === range.end) continue;
      this._writeRow(line, range.first, range.end, positions.top(line), pieces ?? null);
      changed = true;
    }
    if (changed) {
      this._parts.colors?.colorAll();
      this._parts.composition();
    }
  }

  /** Spec: INV-148, INV-19. @purity non-pure */
  _writeRow(line: number, first: number, end: number, top: number, pieces: JsonPieces | null) {
    const value = this._text.slice(this._starts[line], lineEnd(this._starts, line, this._text.length));
    const el = document.createElement("span");
    el.className = `${BLOCK_CLASS} code-edit-json-row`;
    el.style.top = `${this._padding + top}px`;
    const from = pieces?.cuts[first] ?? 0;
    const to = pieces?.cuts[end] ?? value.length;
    if (pieces && !pieces.whole) el.style.textIndent = `${pieces.x[first]}px`;
    this._fillRow(el, line, value, pieces, first, end);
    this._rows.set(line, { el, from, to, first, end });
    this._parts.code.append(el);
  }

  /**
   * Spec: INV-148, INV-19.
   * Summary: The method shall pass the row's draft and color state to the DOM writer.
   * @purity non-pure
   */
  _fillRow(el: HTMLElement, line: number, value: string, pieces: JsonPieces | null, first: number, end: number) {
    const draft = this._draft.get(line) ?? null;
    const inside = this._lineHeads?.[line] === 1;
    fillJsonRow(el, value, { draft, pieces, first, end, inside }, this._parts);
  }

  /** Spec: INV-148. @purity non-pure */
  _remove(line: number, row: Row) {
    this._parts.colors?.releaseChunks([row.el]);
    row.el.remove();
    this._rows.delete(line);
  }

  /** Spec: INV-148. @purity non-pure */
  _clearRows() {
    this._parts.colors?.clear();
    for (const row of this._rows.values()) row.el.remove();
    this._rows.clear();
  }
}

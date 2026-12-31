// Spec: SC-44, INV-148, 5.31.
// Summary: The class shall keep only the lines and long-line pieces near the screen in the code editor's color layer.

import { CONFIG } from "../config.ts";
import { BLOCK_CLASS } from "../codeEditorText.ts";
import { runEditStep } from "../editSteps.ts";
import { fillJsonRow, patchJsonRow } from "../jsonRowDom.ts";
import { jsonCommentHeads, jsonEditDraft, jsonPieces } from "../jsonTokens.ts";
import { changedLineStarts, jsonLayerStateMachine, lineAt, lineEnd, lineStarts, nearScreenRange, recordedLinePositions } from "../nearScreenRange.ts";
import { shiftLineEntries } from "../codeLineGeometry.ts";
import { inputOf, selectCell, UNEXPECTED } from "../stateTable.ts";
import EventDispatcher from "./EventDispatcher.ts";
import EventTimer from "./EventTimer.ts";
import EventTurn from "./EventTurn.ts";
import { indexRange } from "../ranges.ts";
import { textChange } from "../textChanges.ts";
import type { CodeEditorHost } from "../codeEditPorts.ts";
import type { JsonHeads, JsonPieces } from "../jsonTokens.ts";
import type { LinePositions } from "../nearScreenRange.ts";
import type CaretGapMeter from "./CaretGapMeter.ts";
import type LongLineSyntaxColors from "./LongLineSyntaxColors.ts";

type Parts = {
  root: HTMLElement;
  fitWidth: () => void;
  code: HTMLElement;
  input: HTMLTextAreaElement;
  preview: HTMLElement;
  info: HTMLElement | null;
  colors: LongLineSyntaxColors | null;
  meter: CaretGapMeter;
  host: CodeEditorHost;
  checked: (reason: "longLine" | "failed" | null) => void;
  composition: () => void;
};
type Row = { el: HTMLElement; from: number; to: number; start: number; end: number };
type Change = { at: number; removed: string; inserted: string };
type PendingEdit = { change: Change | null; text: string };
type Layout = { read: (line: number) => number; heightPx: number; paddingPx: number };
type Prepared = { heads: JsonHeads; pieces: Map<number, JsonPieces>; saved: Map<string, readonly [string, JsonPieces]> };
/**
 * Spec: 11-w.
 * Why: Each event has its own input, so the type check finds an event that is sent without what its actions read.
 */
export type LayerInput =
  | ({ event: "drawRequested" | "layoutChanged" } & Layout)
  | ({ event: "textEdited" } & PendingEdit)
  | ({ event: "alignmentPassed" | "alignmentExceeded" } & Prepared)
  | { event: "hintTimerElapsed" | "paintTimerElapsed" | "viewScrolled" | "stepFailed" | "layerStopped" };
type LayerEvent = LayerInput["event"];
type JsonLayerState = "waitingForDraw" | "checking" | "windowed" | "alignmentOff" | "failed" | "stopped";
type View = { top: number; bottom: number; left: number; right: number };
type Work = Generator<void, void>;

const WINDOW_CLASS = "code-edit-json-window";
const WAIT_CLASS = "code-edit-json-pending";
const CHECK_CLASS = "code-edit-json-check";
const TURN_MS = 8;
const LINES_PER_BATCH = 1024;

/**
 * Spec: INV-148.
 * Why: A single positioned line has no accumulated height error inside its block. The gutter supplies its absolute top.
 */
export default class JsonWindowLayer {
  declare _parts: Parts;
  _text = "";
  _starts = [0];
  _heads: JsonHeads | null = null;
  _lineHeads: Uint8Array | null = null;
  _pieces = new Map<number, JsonPieces>();
  _saved = new Map<string, readonly [string, JsonPieces]>();
  _rows = new Map<number, Row>();
  _positions: LinePositions | null = null;
  _scale = 1;
  _paddingPx = 0;
  _currentJsonLayerState: JsonLayerState = "waitingForDraw";
  _turn = new EventTurn();
  _checkTimer: EventTimer | null = null;
  _hintTimer = new EventTimer(this._turn, () => this._post({ event: "hintTimerElapsed" }));
  _paintTimer = new EventTimer(this._turn, () => this._post({ event: "paintTimerElapsed" }));
  _hint: HTMLElement | null = null;
  declare _post: (input: LayerInput) => void;
  declare _scroll: () => void;

  /** Spec: INV-148, 11-w. @purity non-pure */
  constructor(parts: Parts) {
    this._parts = parts;
    /** @purity non-pure */
    const events = new EventDispatcher<LayerEvent, LayerInput>(this._turn, (_event, input) => {
      if (input && !runEditStep("layer", () => this._step(input))) this._post({ event: "stepFailed" });
    });
    this._post = this._turn.entry((input: LayerInput) => events.post(input.event, input));
    this._scroll = () => this._post({ event: "viewScrolled" });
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

  /** Spec: INV-148. @purity non-pure */
  readLineTop(line: number): number | null {
    return this._positions?.top(line) ?? null;
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  findVisibleLine(offset: number): { el: HTMLElement; start: number } | null {
    const line = this.lineOf(offset);
    const row = this._rows.get(line);
    if (!row || this._currentJsonLayerState !== "windowed") return null;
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

  /** Spec: 11-w. @purity non-pure */
  draw(read: (line: number) => number, heightPx: number, paddingPx: number) {
    this._post({ event: "drawRequested", read, heightPx, paddingPx });
  }

  /** Spec: 11-w. @purity non-pure */
  edit(text: string, given: Change | null): boolean {
    if (text !== this._text) this._post({ event: "textEdited", text, change: given });
    return this._currentJsonLayerState === "windowed";
  }

  /** Spec: 11-w. @purity non-pure */
  invalidateCheck(read: (line: number) => number, heightPx: number, paddingPx: number) {
    this._post({ event: "layoutChanged", read, heightPx, paddingPx });
  }

  /** Spec: 11-w. @purity non-pure */
  stop() {
    this._post({ event: "layerStopped" });
  }

  /** Spec: 11-w. @purity non-pure */
  _step(input: LayerInput) {
    const { event } = input;
    const currentJsonLayerState = this._currentJsonLayerState;
    const patch = input.event === "textEdited" && currentJsonLayerState === "windowed" ? jsonEditDraft(
      { text: this._text, starts: this._starts, pieces: this._pieces, heads: this._lineHeads },
      input.text, input.change, this._parts.meter.jsonCharWidthPx, CONFIG.codeEdit,
    ) : null;
    const entry = jsonLayerStateMachine[event][currentJsonLayerState];
    const next = selectCell(entry, () => patch !== null);
    if (!next) {
      if (entry === UNEXPECTED) console.error(`Unexpected JSON layer event ${event} in ${currentJsonLayerState}`);
      return;
    }
    this._currentJsonLayerState = next.to as JsonLayerState;
    for (const action of next.actions) this._runTransitionAction(action, input, patch);
  }

  /** Spec: 11-w. @purity non-pure */
  _runTransitionAction(action: string, input: LayerInput, patch: ReturnType<typeof jsonEditDraft>) {
    const { root, checked } = this._parts;
    switch (action) {
      case "clearRows":
        this._paintTimer.stop();
        root.classList.add(WAIT_CLASS);
        return this._clearRows();
      case "startCheck":
        this._parts.fitWidth();
        this._renewPositions(inputOf(input, "drawRequested"));
        return this._startCheck();
      case "cancelCheck": return this._cancel();
      case "indexLines": return this.index(inputOf(input, "textEdited").text);
      case "patchRows": return this._applyEdit(patch!);
      case "schedulePaint": return this._paintTimer.start(0);
      case "removeHint": return this._removeHint();
      case "showHint": return this._showHint();
      case "keepPieces": {
        const { heads, pieces, saved } = inputOf(input, "alignmentPassed", "alignmentExceeded");
        this._heads = heads;
        this._lineHeads = heads.heads;
        this._pieces = pieces;
        this._saved = saved;
        return;
      }
      case "renewPositions": return this._renewPositions(inputOf(input, "layoutChanged"));
      case "paintRows": return this._paint();
      case "showPlainText": return root.classList.add(WAIT_CLASS);
      case "showColors": return root.classList.remove(WAIT_CLASS);
      case "dropLayer": return this._dropLayer();
      case "tellColorsShown":
        checked(null);
        return this._parts.composition();
      case "tellColorsOff": return checked("longLine");
      case "tellColorsFailed": return checked("failed");
      default: throw new Error(action);
    }
  }

  /** Spec: INV-148. @purity non-pure */
  _dropLayer() {
    this._paintTimer.stop();
    document.removeEventListener("scroll", this._scroll, { capture: true });
    this._clearRows();
    const { root, code } = this._parts;
    code.classList.remove(WINDOW_CLASS);
    root.classList.remove(WAIT_CLASS, "code-edit-json");
    root.style.removeProperty("--code-edit-spacing");
    this._saved.clear();
    this._pieces.clear();
  }

  /** Spec: 11-w. @purity non-pure */
  _renewPositions({ read, heightPx, paddingPx }: Layout) {
    this._paddingPx = paddingPx;
    this._scale = this._parts.meter.measureJsonScale();
    this._positions = recordedLinePositions(this._starts.length, heightPx, this._scale, read);
  }

  /** Spec: 11-w. @purity non-pure */
  _startCheck() {
    const work = this._prepare();
    this._checkTimer = new EventTimer(this._turn, () => this._turn.add(() => this._advance(work)));
    this._checkTimer.start(0);
  }

  /** Spec: INV-148. @purity non-pure */
  _cancel() {
    this._checkTimer?.stop();
    this._checkTimer = null;
    this._removeHint();
  }

  /** Spec: INV-148. @purity non-pure */
  _removeHint() {
    this._hintTimer.stop();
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
    /** Spec: INV-148. @purity non-pure */
    const step = () => {
      const until = performance.now() + TURN_MS;
      let result = work.next();
      while (!result.done && performance.now() < until) result = work.next();
      if (result.done) this._checkTimer = null;
      else this._checkTimer?.start(0);
    };
    if (!runEditStep("layer", step)) this._post({ event: "stepFailed" });
  }

  /** Spec: INV-148. @purity non-pure */
  *_prepare(): Work {
    const { meter, root } = this._parts;
    const { jsonLongLineChars, jsonPieceChars, snapLineChars, isAlignmentCheckShown, highlightPauseMs } = CONFIG.codeEdit;
    const text = this._text;
    const starts = this._starts;
    const heads = yield* jsonCommentHeads(text, starts, this._heads);
    const saved = new Map<string, readonly [string, JsonPieces]>();
    const pieces = new Map<number, JsonPieces>();
    let isChecking = false;
    for (const batch of indexRange(0, Math.ceil(starts.length / LINES_PER_BATCH))) {
      const from = batch * LINES_PER_BATCH;
      for (const line of indexRange(from, Math.min(starts.length, from + LINES_PER_BATCH))) {
        const end = lineEnd(starts, line, text.length);
        if (end - starts[line] <= jsonLongLineChars) continue;
        const value = text.slice(starts[line], end);
        const isInComment = heads.heads?.[line] === 1;
        const key = (isInComment ? "1" : "0") + value;
        const known = saved.get(key) ?? this._saved.get(key);
        const previous = this._pieces.get(line)?.draft?.base ?? null;
        const parts = known?.[1] ?? (yield* jsonPieces(value, isInComment, jsonPieceChars, previous, snapLineChars));
        const isFirstCheckedLine = !isChecking && !parts.isWhole && value.length > snapLineChars;
        if (isAlignmentCheckShown && isFirstCheckedLine) {
          isChecking = true;
          this._hintTimer.start(highlightPauseMs);
        }
        pieces.set(line, parts);
        saved.set(key, known ?? [value, parts]);
      }
      yield;
    }
    const isOff = yield* meter.checkJson([...saved.values()], root, this._scale);
    this._parts.fitWidth();
    this._post({ event: isOff ? "alignmentExceeded" : "alignmentPassed", heads, pieces, saved });
  }

  /** Spec: INV-148. @purity semi-pure-mutable */
  _measureView(): View {
    const { input, preview } = this._parts;
    const box = input.getBoundingClientRect();
    const clip = preview.getBoundingClientRect();
    const { horizontal: horizontalScreenPx, vertical: verticalScreenPx } = CONFIG.codeEdit.nearScreenPx;
    const topScreenPx = Math.max(0, clip.top);
    const leftScreenPx = Math.max(0, clip.left);
    const bottomScreenPx = clip.height > 0 ? Math.min(window.innerHeight, clip.bottom) : window.innerHeight;
    const rightScreenPx = clip.width > 0 ? Math.min(window.innerWidth, clip.right) : window.innerWidth;
    return {
      top: (topScreenPx - box.top - verticalScreenPx) / this._scale - this._paddingPx,
      bottom: (bottomScreenPx - box.top + verticalScreenPx) / this._scale - this._paddingPx,
      left: (leftScreenPx - box.left - horizontalScreenPx) / this._scale,
      right: (rightScreenPx - box.left + horizontalScreenPx) / this._scale,
    };
  }

  /** Spec: INV-148, 11-w. @purity non-pure */
  _applyEdit({ text, starts, change, first, last, shift, prefix, drafts }: NonNullable<ReturnType<typeof jsonEditDraft>>) {
    this._starts = starts;
    this._text = text;
    const isSingle = first === last && shift === 0;
    const row = this._rows.get(first);
    if (!isSingle) this._shiftRows(first, last, shift);
    for (const [line, parts] of drafts) this._pieces.set(line, parts);
    if (!isSingle || !row) return;
    const parts = drafts.get(first)!;
    const delta = change.inserted.length - change.removed.length;
    const isCovered = prefix >= row.from && prefix + change.removed.length <= row.to;
    const hasSameCuts = parts.cuts[row.start] === row.from && parts.cuts[row.end] === row.to + delta;
    const isPatched = isCovered && hasSameCuts && patchJsonRow(row.el, prefix - row.from, change, this._parts.colors);
    if (isPatched) row.to += delta;
    else this._remove(first, row);
  }

  /** Spec: INV-148. @purity non-pure */
  _shiftRows(first: number, last: number, shift: number) {
    for (const [line, row] of this._rows) {
      if (line >= first && line <= last) this._remove(line, row);
    }
    this._rows = shiftLineEntries(this._rows, first, last, shift);
    this._pieces = shiftLineEntries(this._pieces, first, last, shift);
    const heads = this._lineHeads;
    if (heads && shift !== 0) {
      const moved = new Uint8Array(this._starts.length);
      moved.set(heads.subarray(0, first + 1));
      moved.set(heads.subarray(last + 1), last + 1 + shift);
      this._lineHeads = moved;
    }
  }

  /** Spec: INV-148. @purity non-pure */
  _paint() {
    const positions = this._positions as LinePositions;
    const view = this._measureView();
    const count = this._starts.length;
    // Why: While typing, the gutter still has its settled count. The recorded tops extrapolate past it.
    const bounds = positions.top(count) > 0
      ? nearScreenRange(count, positions.top, view.top, view.bottom)
      : { start: 0, end: Math.min(count, CONFIG.codeEdit.layerBlockLines) };
    for (const [line, row] of this._rows) {
      if (line < bounds.start || line >= bounds.end) this._remove(line, row);
    }
    let isChanged = false;
    for (const line of indexRange(bounds.start, bounds.end)) {
      const pieces = this._pieces.get(line);
      const old = this._rows.get(line);
      const pieceCount = pieces ? pieces.cuts.length - 1 : 1;
      const range = pieces && !pieces.isWhole
        ? nearScreenRange(pieceCount, (index) => pieces.xPx[index], view.left, view.right)
        : { start: 0, end: pieceCount };
      const isSame = old && old.start === range.start && old.end === range.end;
      if (isSame) {
        old.el.style.top = `${this._paddingPx + positions.top(line)}px`;
        continue;
      }
      if (old) this._remove(line, old);
      if (range.start === range.end) continue;
      this._writeRow(line, range.start, range.end, positions.top(line), pieces ?? null);
      isChanged = true;
    }
    if (isChanged) {
      this._parts.colors?.colorAll();
      this._parts.composition();
    }
  }

  /** Spec: INV-148, INV-19. @purity non-pure */
  _writeRow(line: number, start: number, end: number, topPx: number, pieces: JsonPieces | null) {
    const value = this._text.slice(this._starts[line], lineEnd(this._starts, line, this._text.length));
    const el = document.createElement("span");
    el.className = `${BLOCK_CLASS} code-edit-json-row`;
    el.style.top = `${this._paddingPx + topPx}px`;
    const from = pieces?.cuts[start] ?? 0;
    const to = pieces?.cuts[end] ?? value.length;
    if (pieces && !pieces.isWhole) el.style.textIndent = `${pieces.xPx[start]}px`;
    const isInComment = this._lineHeads?.[line] === 1;
    fillJsonRow(el, value, { pieces, start, end, isInComment }, this._parts);
    this._rows.set(line, { el, from, to, start, end });
    this._parts.code.append(el);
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

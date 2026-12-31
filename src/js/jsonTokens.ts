// Spec: SC-44, INV-148, 5.31.
// Summary: The module shall read JSON and JSON with comments from a recorded lexical state, without a page or a color library.

import { firstIndexIn, indexRange, walkBackWhile, walkWhile } from "./ranges.ts";
import { changedLineStarts, lineAt, lineEnd } from "./nearScreenRange.ts";
import { textChange } from "./textChanges.ts";
import { escapeHtml } from "./textTransforms.ts";
import { draftPieceEnd, hasBidirectionalText } from "./codeLineGeometry.ts";

type Kind = "attr" | "string" | "number" | "literal" | "comment" | "punctuation";
export type JsonToken = { kind: Kind; start: number; end: number; isDoctag?: true };
// Summary: The state shall record a same-line end offset or a negative offset for a block comment carried from the preceding line.
export type JsonState = { kind: Kind; end: number; isOpen: boolean } | null;
export type JsonHeads = { text: string; starts: readonly number[]; heads: Uint8Array | null };
type ColorRun = { start: number; end: number; source: JsonPieces | null; offset: number; color: JsonToken | null };
type Draft = { base: JsonPieces | null; runs: ColorRun[] };
export type JsonPieces = {
  value: string;
  cuts: number[];
  states: JsonState[];
  xPx: number[];
  isWhole: boolean;
  draft?: Draft;
};

const BLOCK: JsonState = { kind: "comment", end: -1, isOpen: true };
const SCAN_LINES = 512;
const COMMENT_DOCTAG = /(?:TODO|FIXME|NOTE|BUG|OPTIMIZE|HACK|XXX):/g;
const DOCTAG_OVERLAP = "OPTIMIZE".length;

/**
 * Spec: INV-148.
 * Why: A quote after an even number of backslashes ends a string. The key's colon can be in a later piece.
 * @purity pure
 */
function stringToken(line: string, start: number): NonNullable<JsonState> {
  const delimiter = line[start];
  let isClosed = false;
  /** Spec: INV-148. @purity non-pure */
  const end = walkWhile(start + 1, line.length, (at) => {
    if (isClosed) return at;
    const quote = line.indexOf(delimiter, at);
    if (quote < 0) return line.length;
    const slash = walkBackWhile(at, quote, (before) => line[before - 1] === "\\" ? before - 1 : before);
    isClosed = (quote - slash) % 2 === 0;
    return quote + 1;
  });
  const next = isClosed ? firstIndexIn(end, line.length, (at) => !/\s/.test(line[at])) : line.length;
  return { kind: line[next] === ":" ? "attr" : "string", end, isOpen: false };
}

/** Spec: INV-148. @purity pure */
function blockToken(line: string, from: number): NonNullable<JsonState> {
  const close = line.indexOf("*/", from);
  return { kind: "comment", end: close < 0 ? line.length : close + 2, isOpen: close < 0 };
}

/**
 * Spec: INV-148.
 * Why: Looking across each cut by at most one partial doctag keeps the nested range when a piece starts or ends inside the tag.
 * @purity pure
 */
function commentTokens(line: string, start: number, end: number, commentEnd: number): JsonToken[] {
  const tokens: JsonToken[] = [];
  const base = Math.max(0, start - DOCTAG_OVERLAP);
  const windowEnd = Math.min(commentEnd, end + DOCTAG_OVERLAP);
  let at = start;
  for (const match of line.slice(base, windowEnd).matchAll(COMMENT_DOCTAG)) {
    const first = Math.max(start, base + match.index);
    const last = Math.min(end, base + match.index + match[0].length);
    if (first >= last) continue;
    if (at < first) tokens.push({ kind: "comment", start: at, end: first });
    tokens.push({ kind: "comment", start: first, end: last, isDoctag: true });
    at = last;
  }
  if (at < end) tokens.push({ kind: "comment", start: at, end });
  return tokens;
}

/**
 * Spec: INV-148.
 * Summary: The function shall read one line's piece and carry the kind and known end of a split token to the next piece.
 * Why: The number pattern follows the bundled JSON grammar, including its extensions to C numbers.
 * @purity pure
 */
export function jsonTokens(line: string, start = 0, end = line.length, initial: JsonState = null, isCollecting = true): { tokens: JsonToken[]; state: JsonState } {
  const tokens: JsonToken[] = [];
  const number = /[-+]?(?:\b0[xX][a-fA-F0-9]+|(?:\b\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)|NaN|[-+]?Infinity/y;
  const literal = /\b(?:true|false|null)\b(?!\.)/y;
  let state: JsonState = initial?.end === -1 ? blockToken(line, start) : initial;
  /** Spec: INV-148. @purity non-pure */
  walkWhile(start, end, (at) => {
    if (!state) {
      const ch = line[at];
      if (ch === '"' || ch === "'") state = stringToken(line, at);
      else if (line.startsWith("//", at)) state = { kind: "comment", end: line.length, isOpen: false };
      else if (line.startsWith("/*", at)) state = blockToken(line, at + 2);
      else if ("{}[],:".includes(ch)) state = { kind: "punctuation", end: at + 1, isOpen: false };
      else {
        number.lastIndex = at;
        literal.lastIndex = at;
        if (number.test(line)) state = { kind: "number", end: number.lastIndex, isOpen: false };
        else if (line[at - 1] !== "." && literal.test(line)) state = { kind: "literal", end: literal.lastIndex, isOpen: false };
        else return at + 1;
      }
    }
    const stop = Math.min(end, state.end);
    if (isCollecting) {
      if (state.kind === "comment") {
        for (const token of commentTokens(line, at, stop, state.end)) tokens.push(token);
      } else tokens.push({ kind: state.kind, start: at, end: stop });
    }
    if (stop === state.end) state = state.isOpen ? BLOCK : null;
    return stop;
  });
  if (end === line.length && state?.isOpen) return { tokens, state: BLOCK };
  return { tokens, state };
}

/** Spec: INV-148, INV-19. @purity pure */
export function jsonTokenHtml(line: string, token: JsonToken): string {
  const content = escapeHtml(line.slice(token.start, token.end));
  // Why: The bundled grammar nests keywords inside literals and doctags inside comments.
  const inner = token.isDoctag ? "doctag" : token.kind === "literal" ? "keyword" : null;
  const colored = inner ? `<span class="hljs-${inner}">${content}</span>` : content;
  return `<span class="hljs-${token.kind}">${colored}</span>`;
}

/**
 * Spec: INV-148, INV-19.
 * Summary: The function shall return only escaped text and spans whose classes come from the tokenizer.
 * @purity pure
 */
export function jsonHtml(line: string, start = 0, end = line.length, initial: JsonState = null): string {
  return tokensHtml(line, start, end, jsonTokens(line, start, end, initial).tokens);
}

/** Spec: INV-148, INV-19. @purity pure */
function tokensHtml(line: string, start: number, end: number, tokens: JsonToken[]): string {
  const html: string[] = [];
  let at = start;
  for (const token of tokens) {
    if (token.start > at) html.push(escapeHtml(line.slice(at, token.start)));
    html.push(jsonTokenHtml(line, token));
    at = token.end;
  }
  if (at < end) html.push(escapeHtml(line.slice(at, end)));
  return html.join("");
}

/**
 * Spec: INV-148.
 * Why: A draft refers directly to the last colored text. Another key clips these references without copying the old text or nesting drafts.
 * @purity pure
 */
function colorRuns(parts: JsonPieces, start: number, end: number, shift: number): ColorRun[] {
  if (start >= end) return [];
  if (!parts.draft) return [{ start: start + shift, end: end + shift, source: parts, offset: -shift, color: null }];
  const runs: ColorRun[] = [];
  for (const run of parts.draft.runs) {
    const from = Math.max(start, run.start);
    const to = Math.min(end, run.end);
    if (from < to) runs.push({ ...run, start: from + shift, end: to + shift, offset: run.offset - shift });
  }
  return runs;
}

/** Spec: INV-148. @purity pure */
function inheritedTokens(parts: JsonPieces, start: number, end: number): JsonToken[] {
  const tokens: JsonToken[] = [];
  for (const run of colorRuns(parts, start, end, 0)) {
    const { source, offset, color } = run;
    if (!source) {
      if (color) tokens.push({ ...color, start: run.start, end: run.end });
      continue;
    }
    const index = lineAt(source.cuts, run.start + offset);
    const found = jsonTokens(source.value, source.cuts[index], run.end + offset, source.states[index]);
    for (const token of found.tokens) {
      const from = Math.max(run.start, token.start - offset);
      const to = Math.min(run.end, token.end - offset);
      if (from < to) tokens.push({ ...token, start: from, end: to });
    }
  }
  return tokens;
}

/** Spec: INV-148, INV-19. @purity pure */
export function jsonPieceHtml(parts: JsonPieces, index: number): string {
  const start = parts.cuts[index];
  const end = parts.cuts[index + 1];
  if (!parts.draft) return jsonHtml(parts.value, start, end, parts.states[index]);
  return tokensHtml(parts.value, start, end, inheritedTokens(parts, start, end));
}

/**
 * Spec: INV-148.
 * Why: Only the pieces touching the replacement need new cuts. The following pieces keep their measured widths until the next check.
 * @purity semi-pure-immutable
 */
export function jsonDraft(
  value: string, left: JsonPieces | null, right: JsonPieces | null,
  prefix: number, suffix: number, size: number, widthPx: number,
): JsonPieces {
  const resume = (right?.value.length ?? 0) - suffix;
  const tail = value.length - suffix;
  const runs = left ? colorRuns(left, 0, prefix, 0) : [];
  if (prefix < tail) {
    const before = left && prefix > 0 ? inheritedTokens(left, prefix - 1, prefix)[0] : null;
    const after = right && suffix > 0 ? inheritedTokens(right, resume, resume + 1)[0] : null;
    runs.push({ start: prefix, end: tail, source: null, offset: 0, color: before ?? after ?? null });
  }
  if (right) runs.push(...colorRuns(right, resume, right.value.length, tail - resume));
  const base = left && left === right ? (left.draft ? left.draft.base : left) : null;
  const isWhole = hasBidirectionalText(value);
  const draft = { base, runs };
  if (isWhole || !value.length) return { value, cuts: [0, value.length], states: [], xPx: [0, value.length * widthPx], isWhole, draft };

  const segments = /[^\x00-\x7f]/.test(value) && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(value)
    : null;
  // Why: Whole bidi rows have no measured cuts. A new grapheme can also cross either edge of the edit.
  const canReuseLeftCuts = left && !segments && !left.isWhole && left.xPx.length === left.cuts.length;
  const canReuseRightCuts = right && !segments && !right.isWhole && right.xPx.length === right.cuts.length;
  const before = canReuseLeftCuts ? left : null;
  const after = canReuseRightCuts ? right : null;
  const first = before ? Math.min(before.cuts.length - 2, lineAt(before.cuts, prefix)) : 0;
  const last = after ? Math.min(after.cuts.length - 1, lineAt(after.cuts, resume) + 1) : 0;
  const cuts = before ? before.cuts.slice(0, first + 1) : [0];
  const xPx = before ? before.xPx.slice(0, first + 1) : [0];
  const end = after ? tail + after.cuts[last] - resume : value.length;
  /** Spec: INV-148. @purity non-pure */
  walkWhile(cuts[first], end, (at) => {
    const wanted = end - at < 2 * size ? end : at + size;
    const cluster = segments?.containing(wanted - 1);
    const cut = cluster ? cluster.index + cluster.segment.length : wanted;
    cuts.push(cut);
    xPx.push(draftPieceEnd(value.slice(at, cut), xPx[xPx.length - 1], widthPx));
    return cut;
  });
  if (after) {
    const shiftedPx = xPx[xPx.length - 1] - after.xPx[last];
    const hasTabsInSuffix = value.indexOf("\t", end) >= 0;
    for (const index of indexRange(last + 1, after.cuts.length)) {
      const cut = after.cuts[index] + tail - resume;
      const at = cuts[cuts.length - 1];
      if (cut <= at) continue;
      cuts.push(cut);
      xPx.push(hasTabsInSuffix ? draftPieceEnd(value.slice(at, cut), xPx[xPx.length - 1], widthPx) : after.xPx[index] + shiftedPx);
    }
  }
  return { value, cuts, states: [], xPx, isWhole, draft };
}

/**
 * Spec: INV-148, 11-w.
 * Why: A bidirectional row can rule out the entire edit, so no draft may replace a mounted row before the last one passes.
 * @purity semi-pure-immutable
 */
export function jsonEditDraft(
  old: { text: string; starts: number[]; pieces: Map<number, JsonPieces>; heads: Uint8Array | null },
  text: string, given: { at: number; removed: string; inserted: string } | null, widthPx: number,
  settings: { highlightMaxChars: number; jsonColorMaxChars: number; jsonPieceChars: number; jsonLongLineChars: number; snapLineChars: number },
) {
  const { highlightMaxChars, jsonColorMaxChars, jsonPieceChars, jsonLongLineChars, snapLineChars } = settings;
  const isWithin = text.length > highlightMaxChars && text.length <= jsonColorMaxChars;
  if (!isWithin) return null;
  const change = given ?? textChange(old.text, text);
  const starts = changedLineStarts(old.starts, change);
  const first = lineAt(old.starts, change.at);
  const removedEnd = change.at + change.removed.length;
  const last = lineAt(old.starts, removedEnd);
  /** @purity pure */
  const source = (line: number): JsonPieces => {
    const known = old.pieces.get(line);
    if (known) return known;
    const value = old.text.slice(old.starts[line], lineEnd(old.starts, line, old.text.length));
    const states = [jsonHead(old.heads?.[line] === 1)];
    return { value, cuts: [0, value.length], states, xPx: [0, value.length * widthPx], isWhole: false };
  };
  const left = source(first);
  const right = first === last ? left : source(last);
  const prefix = change.at - old.starts[first];
  const suffix = right.value.length - (removedEnd - old.starts[last]);
  const shift = starts.length - old.starts.length;
  const final = last + shift;
  const drafts = new Map<number, JsonPieces>();
  for (const line of indexRange(first, final + 1)) {
    const start = starts[line];
    const end = lineEnd(starts, line, text.length);
    const isInterior = line !== first && line !== final;
    if (isInterior && end - start <= jsonLongLineChars) continue;
    const value = text.slice(start, end);
    const size = value.length <= jsonLongLineChars ? Math.max(jsonPieceChars, value.length) : jsonPieceChars;
    const parts = jsonDraft(
      value, line === first ? left : null, line === final ? right : null,
      line === first ? prefix : 0, line === final ? suffix : 0, size, widthPx,
    );
    if (parts.isWhole && value.length > snapLineChars) return null;
    drafts.set(line, parts);
  }
  return { text, starts, change, first, last, shift, prefix, drafts };
}

/**
 * Spec: INV-148.
 * Why: Only comments cross line feeds. A line comment ends the scan of its line, and quoted delimiters have no effect.
 * @purity pure
 */
function isCommentAfter(line: string, isInComment: boolean): boolean {
  let isInBlockComment = isInComment;
  const delimiter = /["'/]/g;
  /** Spec: INV-148. @purity non-pure */
  walkWhile(0, line.length, (at) => {
    if (isInBlockComment) {
      const close = line.indexOf("*/", at);
      if (close < 0) return line.length;
      isInBlockComment = false;
      return close + 2;
    }
    delimiter.lastIndex = at;
    const next = delimiter.exec(line);
    if (!next) return line.length;
    const place = next.index;
    if (next[0] !== "/") return stringToken(line, place).end;
    if (line[place + 1] === "/") return line.length;
    isInBlockComment = line[place + 1] === "*";
    return place + (isInBlockComment ? 2 : 1);
  });
  return isInBlockComment;
}

/**
 * Spec: INV-148.
 * Summary: The function shall scan each affected line once, stopping when the unchanged suffix has its old state again.
 * Why: A null table means that the text has no opening delimiter and no line was scanned for comments.
 * @purity pure
 */
export function* jsonCommentHeads(text: string, starts: readonly number[], previous: JsonHeads | null = null): Generator<void, JsonHeads> {
  if (!text.includes("/*")) return { text, starts, heads: null };
  if (previous?.text === text) return previous;
  const heads = new Uint8Array(starts.length);
  const change = previous ? textChange(previous.text, text) : null;
  const first = change ? lineAt(starts, change.at) : 0;
  const suffix = change ? lineAt(starts, change.at + change.inserted.length) + 1 : starts.length;
  const shift = (previous?.starts.length ?? 0) - starts.length;
  if (previous?.heads) heads.set(previous.heads.subarray(0, first + 1));
  let isInComment = heads[first] === 1;
  const batches = Math.ceil((starts.length - first) / SCAN_LINES);
  for (const batch of indexRange(0, batches)) {
    const from = first + batch * SCAN_LINES;
    const to = Math.min(starts.length, from + SCAN_LINES);
    for (const line of indexRange(from, to)) {
      const old = line + shift;
      const isSameState = previous && line >= suffix && Number(isInComment) === (previous.heads?.[old] ?? 0);
      if (isSameState) {
        heads.set(previous.heads?.subarray(old) ?? [], line);
        return { text, starts, heads };
      }
      heads[line] = Number(isInComment);
      if (line + 1 === starts.length) continue;
      const value = text.slice(starts[line], lineEnd(starts, line, text.length));
      if (value.length <= SCAN_LINES) {
        isInComment = isCommentAfter(value, isInComment);
        continue;
      }
      let state = jsonHead(isInComment);
      for (const piece of indexRange(0, Math.ceil(value.length / SCAN_LINES))) {
        const at = piece * SCAN_LINES;
        state = jsonTokens(value, at, Math.min(value.length, at + SCAN_LINES), state, false).state;
        yield;
      }
      isInComment = state?.isOpen === true;
    }
    yield;
  }
  return { text, starts, heads };
}

/** Spec: INV-148. @purity pure */
export function jsonHead(isInComment: boolean): JsonState {
  return isInComment ? BLOCK : null;
}

/** Spec: INV-148. @purity pure */
function hasSameState(a: JsonState, b: JsonState): boolean {
  return a?.kind === b?.kind && a?.end === b?.end && a?.isOpen === b?.isOpen;
}

/**
 * Spec: INV-148.
 * Why: A colon can change the color of a preceding quoted key across whitespace. A split token must be read again from its opening piece.
 * @purity pure
 */
function restartPiece(old: JsonPieces, at: number): number {
  const before = walkBackWhile(0, at, (i) => /\s/.test(old.value[i - 1]) ? i - 1 : i);
  const probe = Math.max(0, before - "Infinity".length - 1);
  const index = lineAt(old.cuts, probe);
  const split = old.states[index];
  if (!split || split.end < probe) return index;
  return walkBackWhile(0, index, (i) => old.states[i]?.end === split.end ? i - 1 : i);
}

/**
 * Spec: INV-148.
 * Why: Once the state agrees at an unchanged cut, the remaining states need only their token ends shifted.
 * @purity pure
 */
function* changedPieces(line: string, old: JsonPieces, size: number): Generator<void, JsonPieces | null> {
  const change = textChange(old.value, line);
  const delta = line.length - old.value.length;
  const index = Math.min(old.cuts.length - 2, lineAt(old.cuts, change.at));
  const end = old.cuts[index + 1];
  const length = end + delta - old.cuts[index];
  const isResizeDue = Math.abs(delta) > 1 && Math.ceil(line.length / size) !== Math.ceil(old.value.length / size);
  const isRecutDue = isResizeDue || length <= 0 || length >= 2 * size || change.at + change.removed.length > end;
  if (isRecutDue) return null;
  const cuts = old.cuts.map((cut, i) => i <= index ? cut : cut + delta);
  const states = old.states.map((state) => state && state.end > change.at ? { ...state, end: state.end + delta } : state);
  const first = restartPiece(old, change.at);
  let state = old.states[first];
  for (const i of indexRange(first, states.length)) {
    if (i > index && hasSameState(state, states[i])) break;
    states[i] = state;
    state = jsonTokens(line, cuts[i], cuts[i + 1], state, false).state;
    yield;
  }
  return { value: line, cuts, states, xPx: [], isWhole: false };
}

/**
 * Spec: INV-148.
 * Why: The segment containing a proposed cut can extend past a flag, a skin tone or a sequence joined by zero-width joiners.
 * @purity semi-pure-immutable
 */
export function* jsonPieces(
  line: string, isInComment: boolean, size: number, previous: JsonPieces | null = null, snap = Infinity,
): Generator<void, JsonPieces> {
  const isWhole = hasBidirectionalText(line);
  const head = jsonHead(isInComment);
  if (isWhole && line.length > snap) return { value: line, cuts: [0, line.length], states: [head], xPx: [], isWhole };
  const unicode = /[^\x00-\x7f]/.test(line);
  const canReuse = previous && !previous.isWhole && !previous.draft && !unicode && previous.states[0] === head;
  if (canReuse) {
    const changed = yield* changedPieces(line, previous, size);
    if (changed) return changed;
  }
  const cuts = [0];
  const states: JsonState[] = [];
  const segments = unicode && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(line)
    : null;
  let state = head;
  for (const index of indexRange(0, Math.ceil(line.length / size))) {
    const at = cuts[index];
    if (at >= line.length) break;
    const wanted = Math.min(line.length, at + size);
    const cluster = segments?.containing(wanted - 1);
    const end = cluster ? cluster.index + cluster.segment.length : wanted;
    cuts.push(end);
    states.push(state);
    state = jsonTokens(line, at, end, state, false).state;
    yield;
  }
  return { value: line, cuts, states, xPx: [], isWhole };
}

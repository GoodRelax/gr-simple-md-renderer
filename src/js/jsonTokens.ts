// Spec: SC-44, INV-148, 5.31.
// Summary: The module shall read JSON and JSON with comments from a recorded lexical state, without a page or a color library.

import { firstIndexIn, indexRange, walkBackWhile, walkWhile } from "./ranges.ts";
import { lineAt, lineEnd } from "./nearScreenRange.ts";
import { textChange } from "./textChanges.ts";
import { escapeHtml } from "./textTransforms.ts";

type Kind = "attr" | "string" | "number" | "literal" | "comment" | "punctuation";
export type JsonToken = { kind: Kind; start: number; end: number; doctag?: true };
// Summary: The state shall record a same-line end offset or a negative offset for a block comment carried from the preceding line.
export type JsonState = { kind: Kind; end: number; open: boolean } | null;
export type JsonHeads = { text: string; starts: readonly number[]; heads: Uint8Array | null };
export type JsonPieces = { cuts: number[]; states: JsonState[]; x: number[]; whole: boolean };

const BLOCK: JsonState = { kind: "comment", end: -1, open: true };
const SCAN_LINES = 512;
// Why: These ranges conservatively include strong right-to-left characters and explicit bidi controls.
const BIDI = /[\u0590-\u08ff\u200f\u202a-\u202e\u2066-\u2069\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
const COMMENT_DOCTAG = /(?:TODO|FIXME|NOTE|BUG|OPTIMIZE|HACK|XXX):/g;
const DOCTAG_OVERLAP = "OPTIMIZE".length;

/**
 * Spec: INV-148.
 * Why: A quote after an even number of backslashes ends a string. The key's colon can be in a later piece.
 * @purity pure
 */
function stringToken(line: string, start: number): NonNullable<JsonState> {
  const delimiter = line[start];
  let closed = false;
  /** Spec: INV-148. @purity non-pure */
  const end = walkWhile(start + 1, line.length, (at) => {
    if (closed) return at;
    const quote = line.indexOf(delimiter, at);
    if (quote < 0) return line.length;
    const slash = walkBackWhile(at, quote, (before) => line[before - 1] === "\\" ? before - 1 : before);
    closed = (quote - slash) % 2 === 0;
    return quote + 1;
  });
  const next = closed ? firstIndexIn(end, line.length, (at) => !/\s/.test(line[at])) : line.length;
  return { kind: line[next] === ":" ? "attr" : "string", end, open: false };
}

/** Spec: INV-148. @purity pure */
function blockToken(line: string, from: number): NonNullable<JsonState> {
  const close = line.indexOf("*/", from);
  return { kind: "comment", end: close < 0 ? line.length : close + 2, open: close < 0 };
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
    tokens.push({ kind: "comment", start: first, end: last, doctag: true });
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
export function jsonTokens(line: string, start = 0, end = line.length, initial: JsonState = null, collect = true): { tokens: JsonToken[]; state: JsonState } {
  const tokens: JsonToken[] = [];
  const number = /[-+]?(?:\b0[xX][a-fA-F0-9]+|(?:\b\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?)|NaN|[-+]?Infinity/y;
  const literal = /\b(?:true|false|null)\b(?!\.)/y;
  let state: JsonState = initial?.end === -1 ? blockToken(line, start) : initial;
  /** Spec: INV-148. @purity non-pure */
  walkWhile(start, end, (at) => {
    if (!state) {
      const ch = line[at];
      if (ch === '"' || ch === "'") state = stringToken(line, at);
      else if (line.startsWith("//", at)) state = { kind: "comment", end: line.length, open: false };
      else if (line.startsWith("/*", at)) state = blockToken(line, at + 2);
      else if ("{}[],:".includes(ch)) state = { kind: "punctuation", end: at + 1, open: false };
      else {
        number.lastIndex = at;
        literal.lastIndex = at;
        if (number.test(line)) state = { kind: "number", end: number.lastIndex, open: false };
        else if (line[at - 1] !== "." && literal.test(line)) state = { kind: "literal", end: literal.lastIndex, open: false };
        else return at + 1;
      }
    }
    const stop = Math.min(end, state.end);
    if (collect) {
      if (state.kind === "comment") {
        for (const token of commentTokens(line, at, stop, state.end)) tokens.push(token);
      } else tokens.push({ kind: state.kind, start: at, end: stop });
    }
    if (stop === state.end) state = state.open ? BLOCK : null;
    return stop;
  });
  if (end === line.length && state?.open) return { tokens, state: BLOCK };
  return { tokens, state };
}

/** Spec: INV-148, INV-19. @purity pure */
export function jsonTokenHtml(line: string, token: JsonToken): string {
  const content = escapeHtml(line.slice(token.start, token.end));
  // Why: The bundled grammar nests keywords inside literals and doctags inside comments.
  const inner = token.doctag ? "doctag" : token.kind === "literal" ? "keyword" : null;
  const colored = inner ? `<span class="hljs-${inner}">${content}</span>` : content;
  return `<span class="hljs-${token.kind}">${colored}</span>`;
}

/**
 * Spec: INV-148, INV-19.
 * Summary: The function shall return only escaped text and spans whose classes come from the tokenizer.
 * @purity pure
 */
export function jsonHtml(line: string, start = 0, end = line.length, initial: JsonState = null): string {
  const { tokens } = jsonTokens(line, start, end, initial);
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
 * Why: Only comments cross line feeds. A line comment ends the scan of its line, and quoted delimiters have no effect.
 * @purity pure
 */
function commentAfter(line: string, inside: boolean): boolean {
  let block = inside;
  const delimiter = /["'/]/g;
  /** Spec: INV-148. @purity non-pure */
  walkWhile(0, line.length, (at) => {
    if (block) {
      const close = line.indexOf("*/", at);
      if (close < 0) return line.length;
      block = false;
      return close + 2;
    }
    delimiter.lastIndex = at;
    const next = delimiter.exec(line);
    if (!next) return line.length;
    const place = next.index;
    if (next[0] !== "/") return stringToken(line, place).end;
    if (line[place + 1] === "/") return line.length;
    block = line[place + 1] === "*";
    return place + (block ? 2 : 1);
  });
  return block;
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
  let inside = heads[first] === 1;
  const batches = Math.ceil((starts.length - first) / SCAN_LINES);
  for (const batch of indexRange(0, batches)) {
    const from = first + batch * SCAN_LINES;
    const to = Math.min(starts.length, from + SCAN_LINES);
    for (const line of indexRange(from, to)) {
      const old = line + shift;
      const agrees = previous && line >= suffix && Number(inside) === (previous.heads?.[old] ?? 0);
      if (agrees) {
        heads.set(previous.heads?.subarray(old) ?? [], line);
        return { text, starts, heads };
      }
      heads[line] = Number(inside);
      inside = commentAfter(text.slice(starts[line], lineEnd(starts, line, text.length)), inside);
    }
    yield;
  }
  return { text, starts, heads };
}

/** Spec: INV-148. @purity pure */
export function jsonHead(inside: boolean): JsonState {
  return inside ? BLOCK : null;
}

/**
 * Spec: INV-148.
 * Why: The segment containing a proposed cut can extend past a flag, a skin tone or a sequence joined by zero-width joiners.
 * @purity semi-pure-immutable
 */
export function* jsonPieces(line: string, inside: boolean, size: number): Generator<void, JsonPieces> {
  const cuts = [0];
  const states: JsonState[] = [];
  const segments = /[^\x00-\x7f]/.test(line) && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(line)
    : null;
  /** Spec: INV-148. @purity non-pure */
  walkWhile(0, line.length, (at) => {
    const wanted = Math.min(line.length, at + size);
    const cluster = segments?.containing(wanted - 1);
    const end = cluster ? cluster.index + cluster.segment.length : wanted;
    cuts.push(end);
    return end;
  });
  let state = jsonHead(inside);
  for (const index of indexRange(0, cuts.length - 1)) {
    states.push(state);
    state = jsonTokens(line, cuts[index], cuts[index + 1], state, false).state;
    yield;
  }
  return { cuts, states, x: [], whole: BIDI.test(line) };
}

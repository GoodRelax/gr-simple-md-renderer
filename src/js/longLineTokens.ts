import { CONFIG } from "./config.ts";
import { ZWJ, isLowSurrogate } from "./hiddenChars.ts";
import { endOfRun, firstIndexIn, forEachIndex, placesOf, walkWhile } from "./ranges.ts";
import { escapeHtml } from "./textTransforms.ts";

// Spec: INV-86 (e).
// Summary: The module shall be the pure core of a long line's colors, apart from the DOM and the ranges of LongLineSyntaxColors (spec 5.16).

export const CHUNK_CLASS = "code-edit-chunk";
export const TOKENS_ATTRIBUTE = "data-tokens";

// Why: a CSS highlight paints one color, so the classes that share a color share a group
export const COLOR_GROUPS: [string, string[]][] = [
  ["keyword", ["hljs-doctag", "hljs-keyword", "hljs-template-tag", "hljs-template-variable", "hljs-type", "language_"]],
  ["title", ["hljs-title"]],
  ["attr", ["hljs-attr", "hljs-attribute", "hljs-literal", "hljs-meta", "hljs-number", "hljs-operator", "hljs-variable", "hljs-selector-attr", "hljs-selector-class", "hljs-selector-id"]],
  ["string", ["hljs-regexp", "hljs-string"]],
  ["built-in", ["hljs-built_in", "hljs-symbol"]],
  ["comment", ["hljs-comment", "hljs-code", "hljs-formula"]],
  ["name", ["hljs-name", "hljs-quote", "hljs-selector-tag", "hljs-selector-pseudo"]],
  ["subst", ["hljs-subst"]],
  ["section", ["hljs-section"]],
  ["bullet", ["hljs-bullet"]],
  ["emphasis", ["hljs-emphasis"]],
  ["strong", ["hljs-strong"]],
  ["addition", ["hljs-addition"]],
  ["deletion", ["hljs-deletion"]],
];
const GROUP_OF_CLASS = new Map(COLOR_GROUPS.flatMap(([, classes], group) => classes.map((name) => [name, group])));

const MARKUP = /<span class="([^"]*)">|<\/span>|&(amp|lt|gt|quot|#x27|#39);/g;
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'" };

// Spec: INV-86 (e).
const CHUNK_CUT_LOOKAHEAD_CHARS = 64;
// Why: two of these in a row are a flag, paired from the first of their run, so a cut reads the whole run
const REGIONAL_INDICATOR_FIRST = 0x1f1e6;
const REGIONAL_INDICATOR_LAST = 0x1f1ff;
const REGIONAL_INDICATOR_UNITS = 2;

// Section: pure

/**
 * @purity pure
 * @param openGroups - the color groups of the spans open, innermost last; null: no color
 * @returns null: no color
 */
function innermostGroup(openGroups: (number | null)[]): number | null {
  return openGroups.findLast((entry) => entry !== null) ?? null;
}

/**
 * Why: the margin keeps a rounding of the sum from stepping over the step
 * @purity pure
 * @param widthPx - a character's width
 * @returns px
 */
export function charSpacingPx(widthPx: number, stepPx: number, marginPx: number): number {
  return Math.ceil(widthPx / stepPx) * stepPx - marginPx - widthPx;
}

/**
 * @purity pure
 * @returns the lines longer than length, in order
 */
export function linesOver(text: string, length: number): string[] {
  const lines = [];
  let start = 0;
  for (const end of placesOf(text, "\n")) {
    if (end - start > length) lines.push(text.slice(start, end));
    start = end + 1;
  }
  if (text.length - start > length) lines.push(text.slice(start));
  return lines;
}

/**
 * @purity pure
 * @param isTokenEnd - an offset just at the place stays there
 */
function offsetAfterEdit(
  offset: number,
  { at, removed, inserted }: { at: number; removed: number; inserted: number },
  isTokenEnd: boolean,
): number {
  const isTokenEndAtEdit = isTokenEnd && offset === at;
  if (offset < at || isTokenEndAtEdit) return offset;
  return offset >= at + removed ? offset + inserted - removed : at;
}

/**
 * Summary: The function shall give a character typed in a token that token's color.
 * @purity pure
 * @param tokens - [group, start, end]
 * @param at - the edit's place
 * @param removed - characters removed there
 * @param inserted - characters inserted there
 */
export function editedTokens(tokens: number[][], at: number, removed: number, inserted: number): number[][] {
  const change = { at, removed, inserted };
  return tokens.map(([group, start, end]) => [group, offsetAfterEdit(start, change, false), offsetAfterEdit(end, change, true)]).filter(([, start, end]) => start < end);
}

/**
 * Spec: INV-86 (e).
 * @purity pure
 * @param tokens - [group, start, end], in order
 * @param starts - each line's offset in the text, in order
 * @param ends - each line's end (its line feed's offset, or the text's end)
 * @returns the tokens of each line
 */
export function tokensByLine(tokens: number[][], starts: number[], ends: number[]): number[][][] {
  const lines: number[][][] = starts.map(() => []);
  let lineIndex = 0;
  for (const [group, start, end] of tokens) {
    lineIndex = firstIndexIn(lineIndex, ends.length - 1, (at) => ends[at] > start);
    const linesEnd = endOfRun(starts, lineIndex, (lineStart) => lineStart < end);
    /** @purity non-pure */
    forEachIndex(lineIndex, linesEnd, (at) => {
      const from = Math.max(start, starts[at]);
      const to = Math.min(end, ends[at]);
      if (from < to) lines[at].push([group, from - starts[at], to - starts[at]]);
    });
  }
  return lines;
}

/**
 * @purity pure
 * @param value - a chunk's data-tokens; null: the chunk has no such attribute
 * @returns [group, start, end]; empty for null
 */
export function tokensFromJson(value: string | null): number[][] {
  return value ? JSON.parse(value) : [];
}

/**
 * @purity pure
 * @param tokens - [group, start, end]
 * @returns a chunk's data-tokens: numbers only, so it needs no escaping
 */
export function tokensJson(tokens: number[][]): string {
  return JSON.stringify(tokens);
}

// Section: semi-pure-immutable

/**
 * Spec: INV-86 (e).
 * @purity semi-pure-immutable
 * @param from - the place
 * @param floor - the chunk's start, a grapheme boundary
 */
function graphemeReadStart(text: string, from: number, floor: number): number {
  const at = from > floor && isLowSurrogate(text.charCodeAt(from)) ? from - 1 : from;
  /** @purity semi-pure-immutable */
  const unitsBefore = (count: number) => at - count * REGIONAL_INDICATOR_UNITS;
  const mostBefore = Math.floor((at - floor) / REGIONAL_INDICATOR_UNITS);
  /** @purity semi-pure-immutable */
  const indicators = firstIndexIn(0, mostBefore, (count) => {
    const before = text.codePointAt(unitsBefore(count + 1)) as number;
    return before < REGIONAL_INDICATOR_FIRST || before > REGIONAL_INDICATOR_LAST;
  });
  return unitsBefore(indicators);
}

/**
 * Spec: INV-86 (e).
 * Why: a cluster cut in two is drawn as two (an emoji with its skin tone, a flag, a letter with its marks)
 * @purity semi-pure-immutable
 * @param start - the chunk's start
 * @param end - the place
 */
function chunkEnd(text: string, start: number, end: number, graphemes: Intl.Segmenter): number {
  if (end >= text.length) return text.length;
  const from = graphemeReadStart(text, Math.max(start, end - CHUNK_CUT_LOOKAHEAD_CHARS), start);
  for (const { index } of graphemes.segment(text.slice(from, end + CHUNK_CUT_LOOKAHEAD_CHARS))) {
    const at = from + index;
    if (at >= end && text.charCodeAt(at - 1) !== ZWJ) return at;
  }
  return end;
}

/**
 * Why: "language_" goes first, because the rule for .hljs-variable.language_ is the keyword's.
 * @purity semi-pure-immutable
 * @param classes - the span's class attribute
 * @returns null: no color
 */
function colorGroup(classes: string): number | null {
  const names = classes.split(" ");
  if (names.includes("language_")) return GROUP_OF_CLASS.get("language_") as number;
  const known = names.find((name) => GROUP_OF_CLASS.has(name));
  return known === undefined ? null : (GROUP_OF_CLASS.get(known) as number);
}

/**
 * @purity semi-pure-immutable
 * @param html - a line's highlight.js HTML
 * @returns its text in runs, each with the color of its innermost colored span; null: no color
 */
function textRuns(html: string): { part: string; group: number | null }[] {
  const runs = [];
  const openGroups = [];
  let at = 0;
  for (const match of html.matchAll(MARKUP)) {
    if (match.index > at) runs.push({ part: html.slice(at, match.index), group: innermostGroup(openGroups) });
    at = match.index + match[0].length;
    if (match[1] !== undefined) openGroups.push(colorGroup(match[1]));
    else if (match[2] !== undefined) runs.push({ part: ENTITIES[match[2] as keyof typeof ENTITIES], group: innermostGroup(openGroups) });
    else openGroups.pop();
  }
  if (at < html.length) runs.push({ part: html.slice(at), group: innermostGroup(openGroups) });
  return runs;
}

/**
 * Spec: INV-86 (e).
 * @purity semi-pure-immutable
 * @returns tokens: [group, start, end]
 */
export function lineTokens(html: string): { text: string; tokens: number[][] } {
  const runs = textRuns(html);
  const tokens: number[][] = [];
  let length = 0;
  for (const { part, group } of runs) {
    const end = length + part.length;
    const last = tokens.at(-1);
    if (group !== null) {
      const isLastTokenContinued = last && last[0] === group && last[2] === length;
      if (isLastTokenContinued) last[2] = end;
      else tokens.push([group, length, end]);
    }
    length = end;
  }
  return { text: runs.map(({ part }) => part).join(""), tokens };
}

/**
 * Spec: INV-86 (e).
 * @purity semi-pure-immutable
 * @param tokens - [group, start, end], in order
 * @returns HTML
 */
function chunksHtml(text: string, tokens: number[][], graphemes: Intl.Segmenter): string {
  let html = "";
  let next = 0;
  /** @purity semi-pure-immutable */
  walkWhile(0, text.length, (start) => {
    const end = chunkEnd(text, start, start + CONFIG.codeEdit.lineChunkChars, graphemes);
    const tokensEnd = endOfRun(tokens, next, ([, from]) => from < end);
    const ownTokens = tokens.slice(next, tokensEnd).map(([group, from, to]) => [group, Math.max(from, start) - start, Math.min(to, end) - start]);
    // Why: The tokens do not overlap, so only the last one can go on in the next chunk.
    next = endOfRun(tokens, next, ([, , to]) => to <= end);
    html += `<span class="${CHUNK_CLASS}" ${TOKENS_ATTRIBUTE}="${tokensJson(ownTokens)}">${escapeHtml(text.slice(start, end))}</span>`;
    return end;
  });
  return html;
}

/**
 * Spec: INV-86 (e), INV-130 (7).
 * Why: A line with no colors is one text box, which stands off the caret as far along as a colored one does, and the chunks put it there; it has no token spans, so a shorter one needs none.
 * @purity semi-pure-immutable
 * @param html - the line's highlight.js HTML, or its escaped text
 */
export function layerLineHtml(html: string, graphemes: Intl.Segmenter): string {
  const { longLineChars, snapLineChars } = CONFIG.codeEdit;
  const limit = html.includes("<span") ? longLineChars : snapLineChars;
  if (html.length <= limit) return html;
  const { text, tokens } = lineTokens(html);
  return text.length > limit ? chunksHtml(text, tokens, graphemes) : html;
}

/** @purity semi-pure-immutable */
export function isChunkedLine(html: string): boolean {
  return html.startsWith(`<span class="${CHUNK_CLASS}"`);
}

/**
 * Spec: INV-86 (e).
 * Why: a block of 64 chunked lines would make 3,200 ranges on every key
 * @purity semi-pure-immutable
 * @param lines - the lines' HTML
 */
export function blockCounts(lines: string[], size: number): number[] {
  const counts = [];
  let run = 0;
  for (const line of lines) {
    if (isChunkedLine(line)) {
      if (run > 0) counts.push(run);
      counts.push(1);
      run = 0;
    } else if (++run === size) {
      counts.push(run);
      run = 0;
    }
  }
  if (run > 0) counts.push(run);
  return counts;
}

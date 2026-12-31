// Spec: INV-84.
// Summary: The module shall match the rendered text of a block to its source character by character, whitespace left out, passing over what the markup adds and leaving unmatched (-1) a rendered character with no match nearby (an entity, math drawn by KaTeX).
// Why: It is a heuristic: a link destination or a tag it does not see as one can take a few characters, so
// the caret lands a few characters off, never outside the block.
// Why: The module imports only pure helpers and reads no global state, so reading the rendered text and measuring it
// on screen stay in BlockCaretMap.

import { countBefore, firstIndexIn, forEachIndex, walkWhile, lastIndexIn } from "./ranges.ts";

// Summary: The constant shall hold how far past the last match a rendered character is looked for.
const SEARCH_WINDOW = 64;
// Summary: The pattern shall match what starts a line of the source and is not rendered as text (indent, quote markers, a list marker, a task box, heading marks).
const LINE_PREFIX = /^[ \t>]*(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+)?(?:\[[ xX]\][ \t]+)?(?:#{1,6}(?:[ \t]+|$))?/;
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})[^\n]*(?:\n|$)/;
// Summary: The pattern shall match a link's destination (from its "(" to its ")", with one pair of parentheses inside it and a quoted title) and an HTML tag, but not an autolink, whose text is shown.
// Why: A nested quantifier could backtrack without bound, so the pattern has none (AT-STA-18).
const HIDDEN_PARTS = /\]\([^()\s]*(?:\([^()]*\)[^()\s]*)?(?:\s+(?:"[^"]*"|'[^']*'))?\)|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;

/**
 * Summary: The function shall return the first index of [from, limit) in source that holds the character code, past the prefix of each line and outside the hidden parts, or -1 when there is none.
 * @purity pure
 * @param hidden - null: a code block, whose lines have no prefix and which hides nothing
 */
function matchIn(source: string, code: number, from: number, limit: number, hidden: Uint8Array | null): number {
  /** @purity pure */
  const found = walkWhile(from, limit, (at) => {
    const sourceCode = source.charCodeAt(at);
    if (sourceCode === 10 && hidden) return skipPrefix(source, at + 1);
    return sourceCode === code && !hidden?.[at] ? at : at + 1;
  });
  return found < limit ? found : -1;
}

/**
 * Summary: The function shall return, for each non-whitespace character of rendered, the index of the source character it matches or -1, stopping after maxCount characters or at the first match at or past stopAt (included).
 * @purity pure
 * @param source - the block's source (as the editor shows it)
 * @param rendered - the block's rendered text
 * @param type - the block's type ("code": its fence line is
 *   passed over, and its lines have no markers)
 */
export function align(
  source: string,
  rendered: string,
  type: string | null,
  maxCount: number = Infinity,
  stopAt: number = Infinity,
): number[] {
  const code = type === "code";
  const hidden = code ? null : hiddenMask(source);
  const out: number[] = [];
  let from = code ? afterFence(source) : skipPrefix(source, 0);
  // Why: The walk reads each character when it comes to it, because a click needs only the first few of a block that can hold 1 MB.
  /** @purity non-pure */
  firstIndexIn(0, rendered.length, (index) => {
    if (out.length >= maxCount) return true;
    const character = rendered.charCodeAt(index);
    if (isSpace(character)) return false;
    const found = matchIn(source, character, from, Math.min(source.length, from + SEARCH_WINDOW), hidden);
    out.push(found);
    if (found < 0) return false;
    from = found + 1;
    return found >= stopAt;
  });
  return out;
}

/**
 * Summary: The function shall return the source offset for a caret with count non-whitespace characters before it, placed before the next character when isAfterSpace is true, else right after the one before (outside the markup between them).
 * @purity pure
 * @param index - the caret's index in rendered: a code block
 *   shows its source as it is, so the source offset is found at once when
 *   the text before the caret is the same in both
 */
export function sourceOffsetFor(
  source: string,
  rendered: string,
  type: string | null,
  count: number,
  isAfterSpace: boolean,
  index: number = -1,
): number {
  if (type === "code" && index >= 0) {
    const start = afterFence(source);
    if (source.startsWith(rendered.slice(0, index), start)) return start + index;
  }
  // Why: The characters up to the caret and a few after it are enough to find the next match, so the walk stops there.
  const matches = align(source, rendered, type, count + SEARCH_WINDOW);
  if (isAfterSpace || count === 0) {
    const next = matches.slice(count).find((match) => match >= 0);
    if (next !== undefined) return next;
  }
  const last = matches.slice(0, count).findLast((match) => match >= 0);
  if (last !== undefined) return last + 1;
  return type === "code" ? afterFence(source) : skipPrefix(source, 0);
}

/**
 * Summary: The function shall return how many non-whitespace rendered characters come before the offset, and isAfterSpace true when the offset is not right after a matched character.
 * @purity pure
 */
export function renderedPlaceFor(
  source: string,
  rendered: string,
  type: string | null,
  offset: number,
): { count: number; isAfterSpace: boolean } {
  if (type === "code") {
    const start = afterFence(source);
    const index = offset - start;
    const isRenderedAsWritten = index >= 0 && index <= rendered.length && source.startsWith(rendered.slice(0, index), start);
    if (isRenderedAsWritten) {
      return { count: countText(rendered, index), isAfterSpace: index === 0 || isSpace(rendered.charCodeAt(index - 1)) };
    }
  }
  const matches = align(source, rendered, type, Infinity, offset);
  const before = matches.slice(0, firstIndexIn(0, matches.length, (index) => matches[index] >= offset));
  const lastIndex = before.findLastIndex((match) => match >= 0);
  return { count: lastIndex + 1, isAfterSpace: lastIndex < 0 || before[lastIndex] + 1 !== offset };
}

/**
 * Why: Testing the code instead of a pattern keeps long texts fast; the characters are those of /\s/.
 * @purity pure
 */
export function isSpace(code: number): boolean {
  if (code <= 32) return code === 32 || (code >= 9 && code <= 13);
  if (code < 160) return false;
  return code === 160 || code === 0x1680 || (code >= 0x2000 && code <= 0x200a) || code === 0x2028 || code === 0x2029 || code === 0x202f || code === 0x205f || code === 0x3000 || code === 0xfeff;
}

/**
 * @purity pure
 * @returns the characters before end that are not whitespace
 */
export function countText(text: string, end: number): number {
  let count = 0;
  /** @purity non-pure */
  forEachIndex(0, end, (index) => {
    if (!isSpace(text.charCodeAt(index))) count++;
  });
  return count;
}

/**
 * @purity pure
 * @returns the lines of text before end (1 when there is no line break)
 */
export function countLines(text: string, end: number): number {
  return countBefore(text, "\n", end) + 1;
}

/**
 * @purity pure
 * @returns the line feeds in the text
 */
export function lineFeedsIn(text: string): number {
  return countLines(text, text.length) - 1;
}

/**
 * @purity pure
 * @returns 1 where a character is in a link destination or a tag
 */
function hiddenMask(source: string): Uint8Array {
  const mask = new Uint8Array(source.length);
  for (const m of source.matchAll(HIDDEN_PARTS)) {
    // Why: A link's "]" is the end of the shown text, so only the part from its "(" on is hidden.
    const start = m[0][0] === "]" ? m.index + 1 : m.index;
    mask.fill(1, start, m.index + m[0].length);
  }
  return mask;
}

/**
 * @purity pure
 * @param at - the start of a line
 * @returns past the line's prefix
 */
function skipPrefix(source: string, at: number): number {
  const m = LINE_PREFIX.exec(source.slice(at, at + 64));
  return at + (m ? m[0].length : 0);
}

/**
 * @purity pure
 * @returns past the opening fence line, or 0 (an indented block)
 */
function afterFence(source: string): number {
  const m = FENCE_LINE.exec(source);
  return m ? m[0].length : 0;
}

/**
 * Summary: The function shall return the index of the character whose line is the caret's (see caretTextLineTopIn): the one before the caret when it is not whitespace, else the next non-whitespace one, else the last one, or -1 when there is none.
 * @purity pure
 */
export function lineCharIn(value: string, offset: number): number {
  if (offset > 0 && !isSpace(value.charCodeAt(offset - 1))) return offset - 1;
  const next = nextCharIn(value, offset);
  return next >= 0 ? next : lastCharIn(value, 0, offset);
}

/**
 * @purity pure
 * @returns the index of the first character from start on that is not whitespace, or -1
 */
export function nextCharIn(text: string, start: number, end: number = text.length): number {
  const at = firstIndexIn(start, end, (index) => !isSpace(text.charCodeAt(index)));
  return at < end ? at : -1;
}

/**
 * @purity pure
 * @returns the index of the last character of [start, end) that is not whitespace, or -1
 */
export function lastCharIn(text: string, start: number, end: number): number {
  const at = lastIndexIn(start, end, (index) => !isSpace(text.charCodeAt(index)));
  return at >= start ? at : -1;
}

/**
 * Summary: The function shall return the index of a character on the caret's own line: the one before the caret when it is not whitespace, else the next non-whitespace one before the line feed, else the last one after the line feed before the caret, or -1 when the line is blank.
 * @purity pure
 */
export function ownLineCharIn(value: string, offset: number): number {
  if (offset > 0 && !isSpace(value.charCodeAt(offset - 1))) return offset - 1;
  const lineStart = offset > 0 ? value.lastIndexOf("\n", offset - 1) + 1 : 0;
  const lineFeed = value.indexOf("\n", offset);
  const next = nextCharIn(value, offset, lineFeed < 0 ? value.length : lineFeed);
  return next >= 0 ? next : lastCharIn(value, lineStart, offset);
}

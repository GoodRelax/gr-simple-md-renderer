// Spec: INV-84.
// Summary: The module shall match the rendered text of a block to its source character by character, whitespace left out, passing over what the markup adds and leaving unmatched (-1) a rendered character with no match nearby (an entity, math drawn by KaTeX).
// Why: It is a heuristic: a link destination or a tag it does not see as one can take a few characters, so
// the caret lands a few characters off, never outside the block.
// Why: The module imports nothing and reads no global state, so reading the rendered text and measuring it
// on screen stay in BlockCaretMap.

// Summary: The constant shall hold how far past the last match a rendered character is looked for.
const SEARCH_WINDOW = 64;
// Summary: The pattern shall match what starts a line of the source and is not rendered as text (indent, quote markers, a list marker, a task box, heading marks).
const LINE_PREFIX = /^[ \t>]*(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+)?(?:\[[ xX]\][ \t]+)?(?:#{1,6}(?:[ \t]+|$))?/;
const FENCE_LINE = /^ {0,3}(?:`{3,}|~{3,})[^\n]*(?:\n|$)/;
// Summary: The pattern shall match a link's destination (from its "(" to its ")", with one pair of parentheses inside it and a quoted title) and an HTML tag, but not an autolink, whose text is shown.
// Why: A nested quantifier could backtrack without bound, so the pattern has none (AT-STA-18).
const HIDDEN_PARTS = /\]\([^()\s]*(?:\([^()]*\)[^()\s]*)?(?:\s+(?:"[^"]*"|'[^']*'))?\)|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/g;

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
  const out = [];
  let from = code ? afterFence(source) : skipPrefix(source, 0);
  for (let i = 0; i < rendered.length && out.length < maxCount; i++) {
    const ch = rendered.charCodeAt(i);
    if (isSpace(ch)) continue;
    const limit = Math.min(source.length, from + SEARCH_WINDOW);
    let found = -1;
    for (let k = from; k < limit; k++) {
      const at = source.charCodeAt(k);
      if (at === 10 && !code) {
        k = skipPrefix(source, k + 1) - 1;
        continue;
      }
      const isRenderedChar = at === ch && !(hidden && hidden[k]);
      if (isRenderedChar) {
        found = k;
        break;
      }
    }
    out.push(found);
    if (found >= 0) {
      from = found + 1;
      if (found >= stopAt) break;
    }
  }
  return out;
}

/**
 * Summary: The function shall return the source offset for a caret with count non-whitespace characters before it, placed before the next character when afterSpace is true, else right after the one before (outside the markup between them).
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
  afterSpace: boolean,
  index: number = -1,
): number {
  if (type === "code" && index >= 0) {
    const start = afterFence(source);
    if (source.startsWith(rendered.slice(0, index), start)) return start + index;
  }
  // Why: The characters up to the caret and a few after it are enough to find the next match, so the walk stops there.
  const matches = align(source, rendered, type, count + SEARCH_WINDOW);
  if (afterSpace || count === 0) {
    for (let i = count; i < matches.length; i++) if (matches[i] >= 0) return matches[i];
  }
  for (let i = Math.min(count, matches.length) - 1; i >= 0; i--) if (matches[i] >= 0) return matches[i] + 1;
  return type === "code" ? afterFence(source) : skipPrefix(source, 0);
}

/**
 * Summary: The function shall return how many non-whitespace rendered characters come before the offset, and afterSpace true when the offset is not right after a matched character.
 * @purity pure
 */
export function renderedPlaceFor(
  source: string,
  rendered: string,
  type: string | null,
  offset: number,
): { count: number; afterSpace: boolean } {
  if (type === "code") {
    const start = afterFence(source);
    const index = offset - start;
    const isRenderedAsWritten = index >= 0 && index <= rendered.length && source.startsWith(rendered.slice(0, index), start);
    if (isRenderedAsWritten) {
      return { count: countText(rendered, index), afterSpace: index === 0 || isSpace(rendered.charCodeAt(index - 1)) };
    }
  }
  const matches = align(source, rendered, type, Infinity, offset);
  let count = 0;
  let last = -1;
  for (let i = 0; i < matches.length; i++) {
    if (matches[i] < 0) continue;
    if (matches[i] >= offset) break;
    count = i + 1;
    last = matches[i];
  }
  return { count, afterSpace: last < 0 || last + 1 !== offset };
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
  for (let i = 0; i < end; i++) if (!isSpace(text.charCodeAt(i))) count++;
  return count;
}

/**
 * @purity pure
 * @returns the lines of text before end (1 when there is no line break)
 */
export function countLines(text: string, end: number): number {
  let lines = 1;
  for (let i = text.indexOf("\n"); i >= 0 && i < end; i = text.indexOf("\n", i + 1)) lines++;
  return lines;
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

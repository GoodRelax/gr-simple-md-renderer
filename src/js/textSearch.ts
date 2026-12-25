import { countBefore } from "./ranges.ts";

// Why: Owner ruling 2026-10-25 wants a plain search or a JavaScript regular expression with ^ and $ at each line.

/** Summary: The type shall be what the search reads of a match, which the worker can send (a RegExpExecArray is one too). */
export type TextMatch = { index: number; 0: string };

// Summary: The constant shall hold the expression that fails between the two halves of a character outside the BMP (an emoji).
const NOT_INSIDE_CHARACTER = "(?!(?<=[\\uD800-\\uDBFF])[\\uDC00-\\uDFFF])";

/**
 * @purity pure
 * @returns null when the browser cannot make the expression
 */
function regexOrNull(source: string, flags: string): RegExp | null {
  try {
    return new RegExp(source, flags);
  } catch {
    return null;
  }
}

/**
 * Spec: INV-80 (2).
 * Summary: The function shall return the expression with the u flag, and without it only when the expression is an error with it (such as \- or a { alone).
 * Why: Without the flag a class with one emoji is a class of its two halves, so a replace would take the first half of other emojis away and leave a character that no file can hold.
 * Why: The expression without the flag takes no match that starts or ends inside a character, and this stands in the source, so the worker and the browser's own replace keep to it too.
 * Why: The expression is made alone first, because the group around it would turn an error such as "a)|(b" into another expression.
 * Why: Safari before 16.4 has no lookbehind, and there the expression goes as it is.
 * @purity pure
 * @param flags - without u
 */
function regexOf(query: string, flags: string): RegExp {
  const withFlag = regexOrNull(query, `${flags}u`);
  if (withFlag) return withFlag;
  const { source } = new RegExp(query, flags);
  return regexOrNull(`${NOT_INSIDE_CHARACTER}(?:${source})${NOT_INSIDE_CHARACTER}`, flags) ?? new RegExp(source, flags);
}

/**
 * Summary: The function shall return null for an empty query and throw a SyntaxError for an invalid regular expression.
 * @purity pure
 */
export function searchPattern(query: string, { isRegex, matchesCase }: { isRegex: boolean; matchesCase: boolean }): RegExp | null {
  if (query === "") return null;
  const flags = matchesCase ? "gm" : "gim";
  return isRegex ? regexOf(query, flags) : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
}

/**
 * Summary: The function shall return where to search on after an empty match, one character further, as String.prototype.replace does.
 * Why: With the u flag a place between the two halves of a character stands for the character's start, so a step of one half would find the same empty match without end.
 * @purity pure
 */
function placeAfterEmpty(text: string, { lastIndex, unicode }: RegExp): number {
  const isPair = unicode && (text.codePointAt(lastIndex) ?? 0) > 0xffff;
  return lastIndex + (isPair ? 2 : 1);
}

/**
 * Summary: The function shall return at most limit matches in order, counting an empty match (e.g. ^ at each line) and moving on by one.
 * @purity pure
 * @param pattern - global
 * @param exec - runs the expression once
 */
export function findMatches(
  text: string,
  pattern: RegExp,
  limit: number,
  exec: (re: RegExp) => RegExpExecArray | null = (re) => re.exec(text),
): RegExpExecArray[] {
  const re = new RegExp(pattern.source, pattern.flags);
  const matches = [];
  let m;
  while (matches.length < limit && (m = exec(re)) !== null) {
    matches.push(m);
    if (m[0] === "") re.lastIndex = placeAfterEmpty(text, re);
  }
  return matches;
}

/**
 * Spec: INV-128 (3).
 * Summary: The function shall count the matches with none of them kept, as there can be millions.
 * @purity pure
 * @param pattern - global
 */
export function countMatches(text: string, pattern: RegExp): number {
  const walk = new RegExp(pattern.source, pattern.flags);
  let count = 0;
  for (let match = walk.exec(text); match !== null; match = walk.exec(text)) {
    count++;
    if (match[0] === "") walk.lastIndex = placeAfterEmpty(text, walk);
  }
  return count;
}

/**
 * Summary: The function shall count the places of the exact text, each found place skipped as a whole.
 * @purity pure
 */
export function countOccurrences(hay: string, needle: string): number {
  return countBefore(hay, needle);
}

/**
 * Spec: INV-80 (5).
 * Summary: The function shall put the replacement of a plain search in the place of the match, with no form of it expanded.
 * @purity pure
 */
export function replaceOne(text: string, match: TextMatch, replacement: string): string {
  return text.slice(0, match.index) + replacement + text.slice(match.index + match[0].length);
}

/**
 * Spec: INV-80 (5).
 * Summary: The function shall replace every match of a plain search, with no form of the replacement expanded.
 * @purity pure
 * @param pattern - global
 */
export function replaceAll(text: string, pattern: RegExp, replacement: string): { text: string; count: number } {
  let count = 0;
  /** @purity non-pure */
  const replaced = text.replace(pattern, () => {
    count++;
    return replacement;
  });
  return { text: replaced, count };
}

export type FindConditions = { query: string; isRegex: boolean; matchesCase: boolean };

/** @purity pure */
export function isSameSearch(a: FindConditions, b: FindConditions): boolean {
  return a.query === b.query && a.isRegex === b.isRegex && a.matchesCase === b.matchesCase;
}

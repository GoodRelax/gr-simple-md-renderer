import { countBefore } from "./ranges.ts";

// Why: Owner ruling 2026-10-25 wants a plain search or a JavaScript regular expression with ^ and $ at each line.

/** Summary: The type shall be what the search reads of a match, which the worker can send (a RegExpExecArray is one too). */
export type TextMatch = { index: number; 0: string };

/**
 * Summary: The function shall return null for an empty query and throw a SyntaxError for an invalid regular expression.
 * @purity pure
 */
export function searchPattern(query: string, { isRegex, matchesCase }: { isRegex: boolean; matchesCase: boolean }): RegExp | null {
  if (query === "") return null;
  const source = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(source, matchesCase ? "gm" : "gim");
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
    if (m[0] === "") re.lastIndex++;
  }
  return matches;
}

/**
 * Why: The count of the n-th place skips a found place as a whole, as the search of the rendered text (occurrences, in DocumentFind) does, so the two agree.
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

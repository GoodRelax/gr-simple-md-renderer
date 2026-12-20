// Why: Owner ruling 2026-10-25 wants a plain search or a JavaScript regular expression with ^ and $ at each line.

/** Summary: The type shall be what the search reads of a match, which the worker can send (a RegExpExecArray is one too). */
export type TextMatch = { index: number; 0: string };

/**
 * Summary: The function shall return null for an empty query and throw a SyntaxError for an invalid regular expression.
 * @purity pure
 */
export function searchPattern(query: string, { isRegex, matchCase }: { isRegex: boolean; matchCase: boolean }): RegExp | null {
  if (query === "") return null;
  const source = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(source, matchCase ? "gm" : "gim");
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
 * Why: One walk serves both the count of the n-th place (countOccurrences) and the search of the rendered text (DocumentSearch), so the two agree.
 * @purity pure
 * @param needle - not empty
 */
export function* occurrences(hay: string, needle: string): Generator<number> {
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) yield at;
}

/** @purity pure */
export function countOccurrences(hay: string, needle: string): number {
  if (needle === "") return 0;
  let count = 0;
  for (const _at of occurrences(hay, needle)) count++;
  return count;
}

/**
 * Summary: The function shall take the template as it is for a plain search and expand it by String.prototype.replace for a regular expression.
 * Why: The expansion runs on the same expression sticky from the match index, so ^, $ and look-behinds see the text around it.
 * @purity pure
 * @param pattern - the pattern of the match
 */
export function replaceOne(text: string, match: TextMatch, pattern: RegExp, template: string, isRegex: boolean): string {
  if (!isRegex) return text.slice(0, match.index) + template + text.slice(match.index + match[0].length);
  const at = new RegExp(pattern.source, pattern.flags.replace("g", "") + "y");
  at.lastIndex = match.index;
  return text.replace(at, template);
}

/**
 * Summary: The function shall expand a regular expression's template with String.prototype.replace, and take a plain one as it is.
 * @purity pure
 * Why: String.prototype.replace takes each match from the expression's own exec, so one walk gives the text and the count, and the caller can give matches it already has.
 * @param pattern - global
 * @param exec - returns the next match of a regular expression, or null after the last
 */
export function replaceAll(
  text: string,
  pattern: RegExp,
  template: string,
  isRegex: boolean,
  exec: (re: RegExp) => RegExpExecArray | null = (re) => RegExp.prototype.exec.call(re, text),
): { text: string; count: number } {
  const re = new RegExp(pattern.source, pattern.flags);
  let count = 0;
  if (isRegex) {
    /** @purity non-pure */
    re.exec = () => {
      const match = exec(re);
      if (match) count++;
      return match;
    };
    const replaced = text.replace(re, template);
    return { text: replaced, count };
  }
  /** @purity non-pure */
  const replaced = text.replace(re, () => {
    count++;
    return template;
  });
  return { text: replaced, count };
}

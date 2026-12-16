// Why: Owner ruling 2026-10-25 wants a plain search or a JavaScript regular expression with ^ and $ at each line.
// Why: It is a pure module that imports nothing and reads no global state.

/**
 * Summary: The function shall return null for an empty query and throw a SyntaxError for an invalid regular expression.
 * @purity pure
 * @param {string} query
 * @param {{isRegex: boolean, matchCase: boolean}} options
 * @returns {RegExp|null}
 */
export function searchPattern(query, { isRegex, matchCase }) {
  if (query === "") return null;
  const source = isRegex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(source, matchCase ? "gm" : "gim");
}

/**
 * Summary: The function shall return at most limit matches in order, counting an empty match (e.g. ^ at each line) and moving on by one.
 * @purity pure
 * @param {string} text
 * @param {RegExp} pattern - global
 * @param {number} limit
 * @returns {RegExpExecArray[]}
 */
export function findMatches(text, pattern, limit) {
  const re = new RegExp(pattern.source, pattern.flags);
  const matches = [];
  let m;
  while (matches.length < limit && (m = re.exec(text)) !== null) {
    matches.push(m);
    if (m[0] === "") re.lastIndex++;
  }
  return matches;
}

/**
 * Why: One walk serves both the count of the n-th place (countOccurrences) and the search of the rendered text (DocumentSearch), so the two agree.
 * @purity pure
 * @param {string} hay
 * @param {string} needle - not empty
 * @returns {Generator<number>}
 */
export function* occurrences(hay, needle) {
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + needle.length)) yield at;
}

/**
 * @purity pure
 * @param {string} hay
 * @param {string} needle
 * @returns {number}
 */
export function countOccurrences(hay, needle) {
  if (needle === "") return 0;
  let count = 0;
  for (const _at of occurrences(hay, needle)) count++;
  return count;
}

/**
 * Summary: The function shall take the template as it is for a plain search and expand it by String.prototype.replace for a regular expression.
 * Why: The expansion runs on the same expression sticky from the match index, so ^, $ and look-behinds see the text around it.
 * @purity pure
 * @param {string} text
 * @param {RegExpExecArray} match
 * @param {RegExp} pattern - the pattern of the match
 * @param {string} template
 * @param {boolean} isRegex
 * @returns {string}
 */
export function replaceOne(text, match, pattern, template, isRegex) {
  if (!isRegex) return text.slice(0, match.index) + template + text.slice(match.index + match[0].length);
  const at = new RegExp(pattern.source, pattern.flags.replace("g", "") + "y");
  at.lastIndex = match.index;
  return text.replace(at, template);
}

/**
 * Summary: A regular expression's template is expanded by String.prototype.replace, a plain one is taken as it is.
 * @purity pure
 * @param {string} text
 * @param {RegExp} pattern - global
 * @param {string} template
 * @param {boolean} isRegex
 * @returns {{text: string, count: number}}
 */
export function replaceAll(text, pattern, template, isRegex) {
  const re = new RegExp(pattern.source, pattern.flags);
  if (isRegex) return { text: text.replace(re, template), count: findMatches(text, pattern, Infinity).length };
  let count = 0;
  /** @purity non-pure */
  const replaced = text.replace(re, () => {
    count++;
    return template;
  });
  return { text: replaced, count };
}

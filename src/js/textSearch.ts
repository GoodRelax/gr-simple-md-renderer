import { countBefore, firstInOrder } from "./ranges.ts";

// Why: Owner ruling 2026-10-25 wants a plain search or a JavaScript regular expression with ^ and $ at each line.

/** Summary: The type shall be what the search reads of a match, which the worker can send (a RegExpExecArray is one too). */
export type TextMatch = { index: number; 0: string };
export type SearchPart = Readonly<{ start: number; text: string }>;
export type FindTask = { kind: "find"; text: string; source: string; flags: string; limit: number; parts?: readonly SearchPart[] };
/**
 * Summary: The starts shall be the places of the matches to replace, or null for every match when the search did not count them all.
 * Summary: The before shall be the places of the matches to replace that come before the place to keep; starts does not list them again.
 */
export type ReplaceTask = { kind: "replace"; text: string; source: string; flags: string; template: string; starts: number[] | null; before?: number[]; parts?: readonly SearchPart[] };
type ReplacedText = { text: string; count: number };
/** Summary: The moved shall say how far the replacements in before moved the place to keep. */
export type ReplaceResult = ReplacedText & { moved: number; parts?: string[] };
/** Summary: The function shall run an expression once, from its lastIndex on. */
export type RunExpression = (re: RegExp) => RegExpExecArray | null;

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
  exec: RunExpression = (re) => re.exec(text),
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

/** Spec: INV-80, INV-151. @purity pure */
export function findInParts(parts: readonly SearchPart[], pattern: RegExp, limit: number, watch: (text: string) => RunExpression | null = () => null): TextMatch[] {
  const matches: TextMatch[] = [];
  for (const { start, text } of parts) {
    const left = limit - matches.length;
    if (left <= 0) break;
    for (const match of findMatches(text, pattern, left, watch(text) ?? undefined)) {
      matches.push({ index: start + match.index, 0: match[0] });
    }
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
export function replaceAll(text: string, pattern: RegExp, replacement: string): ReplacedText {
  let count = 0;
  /** @purity non-pure */
  const replaced = text.replace(pattern, () => {
    count++;
    return replacement;
  });
  return { text: replaced, count };
}

/**
 * Spec: INV-128 (3).
 * Why: The search has found these places already, so the expression runs at them only, and a replace never takes longer than the search before it.
 * Why: String.prototype.replace takes each match from the expression's own exec, so the browser still expands the template.
 * @purity pure
 */
function replaceAt(text: string, pattern: RegExp, template: string, starts: number[]): string {
  const at = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}y`);
  const found = new RegExp(pattern.source, pattern.flags);
  const places = starts.values();
  /** @purity non-pure */
  found.exec = () => {
    const next = places.next();
    if (next.done) return null;
    at.lastIndex = next.value;
    const match = at.exec(text);
    if (!match) throw new Error("a match is not there any more");
    return match;
  };
  return text.replace(found, template);
}

/**
 * Spec: INV-128 (2)(3).
 * Summary: The function shall replace in one walk that takes each match from exec, which can throw.
 * Why: The browser's own replace tells nobody that its engine gave up, so a text replaced only up to that place would go into the document with a count that looks complete.
 * @purity pure
 */
function replaceAllChecked(text: string, pattern: RegExp, template: string, exec: RunExpression): ReplacedText {
  const watched = new RegExp(pattern.source, pattern.flags);
  let count = 0;
  /** @purity non-pure */
  watched.exec = () => {
    const match = exec(watched);
    if (match) count++;
    return match;
  };
  const replaced = text.replace(watched, template);
  return { text: replaced, count };
}

/**
 * Spec: INV-80 (5), INV-128 (2)(3).
 * Summary: The function shall replace the matches of a regular expression that the task names, with the forms of the template expanded.
 * Why: With no places there are 10,000 matches or more, and an own exec makes the browser's replace up to three times as slow in millions of them (measured 2026-12-21), so without watchedExec one walk counts and the browser's replace runs as it is.
 * Why: The matches in before and the rest are replaced in two walks and put together, so the new offset of the place to keep is known and the expression still runs once at each match.
 * @purity pure
 * @param watchedExec - runs the expression once and throws when the engine gave up; null: the engine tells by itself
 */
export function replaceFound({ text, source, flags, template, starts, before = [] }: ReplaceTask, watchedExec: RunExpression | null): ReplaceResult {
  const pattern = new RegExp(source, flags);
  const head = before.length > 0 ? replaceAt(text, pattern, template, before) : text;
  const moved = head.length - text.length;
  if (starts) {
    const at = starts[0] ?? text.length;
    return { text: head.slice(0, at + moved) + replaceAt(text, pattern, template, starts).slice(at), count: before.length + starts.length, moved };
  }
  if (watchedExec) return { ...replaceAllChecked(text, pattern, template, watchedExec), moved };
  return { text: text.replace(pattern, template), count: countMatches(text, pattern), moved };
}

/** @purity pure */
function placesInPart(places: readonly number[], start: number, end: number): number[] {
  const first = firstInOrder(0, places.length, (index) => places[index] >= start);
  const after = firstInOrder(first, places.length, (index) => places[index] > end);
  return places.slice(first, after).map((place) => place - start);
}

/** Spec: INV-80, INV-151. @purity pure */
export function replaceInParts(
  parts: readonly SearchPart[],
  starts: readonly number[] | null,
  before: readonly number[],
  replace: (text: string, starts: number[] | null, before: number[]) => ReplaceResult,
): ReplaceResult {
  const texts: string[] = [];
  let count = 0;
  let moved = 0;
  for (const { start, text } of parts) {
    const end = start + text.length;
    const result = replace(text, starts === null ? null : placesInPart(starts, start, end), placesInPart(before, start, end));
    texts.push(result.text);
    count += result.count;
    moved += result.moved;
  }
  return { text: "", parts: texts, count, moved };
}

/** Spec: INV-80, INV-151. @purity pure */
export function joinReplacedParts(original: string, parts: readonly SearchPart[], texts: readonly string[]): string {
  let at = 0;
  const pieces: string[] = [];
  for (const [index, part] of parts.entries()) {
    pieces.push(original.slice(at, part.start), texts[index]);
    at = part.start + part.text.length;
  }
  pieces.push(original.slice(at));
  return pieces.join("");
}

/** Summary: The constant shall hold the most matches counted and visited, while Replace all replaces every one. */
export const MAX_MATCHES = 10000;

export type FindConditions = { query: string; isRegex: boolean; matchesCase: boolean };

/** @purity pure */
export function isSameSearch(a: FindConditions, b: FindConditions): boolean {
  return a.query === b.query && a.isRegex === b.isRegex && a.matchesCase === b.matchesCase;
}

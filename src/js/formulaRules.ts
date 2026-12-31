// Spec: SC-04, 5.13.6.
// Summary: The module shall tell what in a text is a formula: $...$ and $$...$$ inside a line, and a block between two lines of only "$$" (or "$").
// Why: The lexer, the commands of the editor and the labels of a diagram ask the same questions, so each rule stands here once.
// Why: Every search ends at the end of its line or at the next blank line, or tells the caller what it found for the rest of the text, so a text of very many "$" is read in one pass.

import { marksOf, nextMarkIn, occurrences, walkBackWhile, walkWhile } from "./ranges.ts";
import type { DocumentToken } from "./documentTokens.ts";

/** Summary: The type shall be a formula as written, its TeX without the delimiters, and whether it is drawn on a line of its own. */
export type Formula = { raw: string; tex: string; isDisplay: boolean };

// Section: a formula inside a line

const WORD = /^[A-Za-z0-9]$/;
const DIGIT = /^[0-9]$/;
const SPACE = /^\s$/;
const NAME_START = /^[A-Za-z_{(]$/;
const FORMULA_END = /^[A-Za-z0-9\u0370-\u03ff)\]}!]$/;
const SURE_FOLLOW = /^[\s?!.,:\uff1f\uff01\u3002\uff0c\uff1a]?$/;
const PRICE = /^\s*[0-9]/;
const COMMAND = /\\[A-Za-z]+(?: *\{[^{}]*\})?/g;
const WORD_IN_TEXT = /\p{L}{2}|[\u3040-\u30ff\u4e00-\u9fff]/u;
const PROGRAM_START = /^[a-z_][A-Za-z0-9_]{2,} [*/%] /;
const MARKS = marksOf("\\$\n`{}");
const DISPLAY_MARKS = marksOf("\\$\n");
const TEXT_COMMAND = /\\(?:text(?:bf|it|md|normal|rm|sf|tt|up)?|[fhm]box) *\{/y;
const MOST_TEXT = 1000; // Why: Without a limit, each "$" of a line full of open \text{ would read the rest of the line.

/**
 * Summary: The function shall return where the "$$" stands that ends the formula whose TeX begins at start, or -1 when the line ends before: the first "$$" that no backslash escapes, behind one character or more.
 * @purity pure
 */
function displayEnd(text: string, start: number, limit = text.length): number {
  const end = walkWhile(start, limit, /** @purity pure */ (at) => {
    const mark = nextMarkIn(text, at, DISPLAY_MARKS);
    if (text[mark] === "\\") return mark + 2;
    const isEnd = text[mark] === "\n" || (mark > start && text.startsWith("$$", mark));
    return isEnd || mark === text.length ? mark : mark + 1;
  });
  return text.startsWith("$$", end) ? end : -1;
}

/** Summary: The type shall be a formula between two "$$" of a line: as written, its TeX, and where it begins. */
export type LineFormula = { source: string; tex: string; at: number };

/**
 * Spec: 5.13.6, 5.28.6.
 * Summary: The function shall return the formulas between two "$$" of a line in order.
 * @purity pure
 * @param mostLength - how long the TeX may be; a longer formula is text
 */
export function displayFormulasIn(line: string, mostLength: number): LineFormula[] {
  const formulas: LineFormula[] = [];
  /** @purity non-pure */
  walkWhile(0, line.length, (from) => {
    const at = line.indexOf("$$", from);
    if (at < 0) return from;
    const end = displayEnd(line, at + 2, Math.min(line.length, at + 3 + mostLength));
    if (end < 0 || end - at - 2 > mostLength) return at + 1;
    formulas.push({ source: line.slice(at, end + 2), tex: line.slice(at + 2, end), at });
    return end + 2;
  });
  return formulas;
}

/**
 * Summary: The function shall return the end of a group that the brace right before start opened, or -1 when it does not end in this line.
 * @purity pure
 */
function groupEnd(text: string, start: number): number {
  let depth = 1;
  const limit = Math.min(text.length, start + MOST_TEXT);
  /** @purity non-pure */
  const end = walkWhile(start, limit, (at) => {
    const mark = nextMarkIn(text, at, MARKS);
    const character = text[mark];
    const isLineEnd = character === undefined || character === "\n";
    if (depth === 0 || isLineEnd) return at;
    if (character === "\\") return mark + 2;
    if (character === "{") depth++;
    if (character === "}") depth--;
    return mark + 1;
  });
  const isCut = end === limit && limit < text.length;
  return depth === 0 && !isCut ? end : -1;
}

/**
 * Summary: The function shall return where the next "$" stands that can end the formula of one "$", or -1 when the line or a code span comes first.
 * Why: \text{...} may hold formulas of its own. Behind a brace that nothing opened, the text began inside such a group, and there the next "$" counts.
 * @purity pure
 */
function dollarAfter(text: string, start: number): number {
  let depth = 0;
  let isInsideGroup = false;
  /** @purity non-pure */
  const end = walkWhile(start, text.length, (at) => {
    const mark = nextMarkIn(text, at, MARKS);
    const character = text[mark];
    if (character === "{") depth++;
    if (character === "}") depth--;
    if (depth < 0) isInsideGroup = true;
    if (character === "{" || character === "}") return mark + 1;
    if (character !== "\\") return mark;
    TEXT_COMMAND.lastIndex = mark;
    const isGroup = !isInsideGroup && TEXT_COMMAND.test(text);
    return Math.max(mark + 2, isGroup ? groupEnd(text, TEXT_COMMAND.lastIndex) : 0);
  });
  return text[end] === "$" ? end : -1;
}

/**
 * Summary: The function shall tell whether a formula can begin right behind a character ("" for the start of the text): not in a word or a number ("US$5"), and not at the second "$" of two.
 * @purity pure
 */
export const canOpenAfter = (before: string): boolean => !WORD.test(before) && before !== "$";

/**
 * Summary: The function shall tell whether a character ("" for the end of the text) can stand right behind a formula of one "$" without a doubt: neither a digit, as in a price, nor a letter.
 * Why: The lexer takes a letter too; the editor puts a space there, because people write one.
 * @purity pure
 */
export const isClearAfter = (after: string): boolean => !WORD.test(after);

/**
 * Summary: The function shall tell whether the "$" at close starts a name of its own ("$HOME/$USER", "$a.$b", "${A}${B}"): a name follows, and what stands before is no end of a formula.
 * @purity pure
 */
function isNextName(text: string, at: number, close: number): boolean {
  const after = text[close + 1] ?? "";
  if (!NAME_START.test(after)) return false;
  const isSameBracket = after === text[at + 1] && !WORD.test(after);
  return isSameBracket || !FORMULA_END.test(text[close - 1]);
}

/**
 * Summary: The function shall return the character before the text that marked reads next, or "" when nothing before it can keep a formula from beginning there: the start of the text, an escaped character, or another formula.
 * @purity pure
 * @param tokens - what was read of the line so far
 */
export function characterBefore(tokens: DocumentToken[]): string {
  const last = tokens.at(-1);
  const isWhole = last?.type === "escape" || last?.type === "inlineKatex";
  return isWhole ? "" : (last?.raw.at(-1) ?? "");
}

/**
 * Summary: The function shall tell whether the text between two "$", which begins with a space ("$ x $", "$ x$"), is a formula: a space or a mark of a sentence follows, and it is no price ("$ 5 and $ 10", "$ 5 - $ 10").
 * Why: Pandoc reads none of them, but documents hold such formulas, and GRSMD always drew them.
 * @purity pure
 * @param rest - the text behind the second "$"
 */
function isSpacedFormula(tex: string, rest: string): boolean {
  if (tex.trim() === "" || !SURE_FOLLOW.test(rest.slice(0, 1))) return false;
  const isPrice = PRICE.test(rest) || WORD_IN_TEXT.test(tex.replace(COMMAND, " "));
  return !(PRICE.test(tex) && isPrice);
}

/**
 * Summary: The function shall tell whether the text between the "$" at two indexes, which begins with no space, is a formula: no space before the second one, and no digit and no name behind it.
 * @purity pure
 */
function isCloseFormula(text: string, at: number, close: number): boolean {
  const after = text[close + 1] ?? "";
  const isAfterSpace = SPACE.test(text[close - 1]) && !isEscaped(text, close - 1);
  const isPrice = isAfterSpace || DIGIT.test(after);
  if (isPrice || isNextName(text, at, close)) return false;
  // Why: "($max / 2$)" is a line of a program; TeX has \\frac and \\cdot for it.
  return SURE_FOLLOW.test(after) || !PROGRAM_START.test(text.slice(at + 1, close));
}

/**
 * Spec: 5.13.6.
 * Summary: The function shall return the formula that begins with the "$" at an index of a line, or null.
 * @purity pure
 * @param before - the character before it, "" when it begins the text
 */
export function formulaAt(text: string, at: number, before: string): Formula | null {
  if (text[at] !== "$" || !canOpenAfter(before)) return null;
  if (text[at + 1] === "$") {
    const end = text[at + 2] === "$" ? -1 : displayEnd(text, at + 2);
    // Why: "$$" also stands for other things (the number of a shell, the quotes of SQL), so more is asked of what follows it.
    if (end < 0 || !SURE_FOLLOW.test(text[end + 2] ?? "")) return null;
    return { raw: text.slice(at, end + 2), tex: text.slice(at + 2, end).trim(), isDisplay: true };
  }
  const close = dollarAfter(text, at + 1);
  if (close < 0) return null;
  const tex = text.slice(at + 1, close);
  const isRead = SPACE.test(tex[0] ?? "") ? isSpacedFormula(tex, text.slice(close + 1, close + 3)) : isCloseFormula(text, at, close);
  if (!isRead) return null;
  return { raw: text.slice(at, close + 1), tex: tex.trim(), isDisplay: false };
}

/**
 * Summary: The function shall tell whether an odd number of backslashes stands right before an index.
 * @purity pure
 */
function isEscaped(text: string, index: number): boolean {
  const start = walkBackWhile(0, index, (at) => (text[at - 1] === "\\" ? at - 1 : at));
  return (index - start) % 2 === 1;
}

/**
 * Spec: 5.13.6.
 * Summary: The function shall return where the first formula of a text begins, or -1.
 * Why: What stands before the text is not known here, and a backslash before a "$" is not looked at, so the answer is a "maybe": marked reads escaped characters itself, and the caller asks formulaAt again with the character before the place.
 * @purity pure
 */
export function firstFormulaIn(text: string): number {
  for (const at of occurrences(text, "$")) {
    if (formulaAt(text, at, text[at - 1] ?? "")) return at;
  }
  return -1;
}

// Section: a block of its own

const BLOCK_OPEN = /(\$\$?)\n/y;
const PARAGRAPH_STOP = /\n(?:[ \t]*(?:\n|$)|\$\$\n)/;
const FENCE_LINE = /^[ \t]*(\$\$?)[ \t]*$/;

/**
 * Summary: The function shall return the delimiter of the block formula that a line at an index would open, or "".
 * @purity pure
 */
export function blockDelimiterAt(text: string, at: number): string {
  BLOCK_OPEN.lastIndex = at;
  return BLOCK_OPEN.exec(text)?.[1] ?? "";
}

/**
 * Spec: 5.13.6.
 * Summary: The function shall return the formula between a line of only "$$" (or "$") at an index and the next such line, or null.
 * Why: A line with spaces beside the "$$" is none of the two, because the clean-up of line breaks keeps those spaces for a reason (INV-71 (6)).
 * Why: A backslash at the end of a line takes the line break with it, as in TeX, so the line behind it does not end the formula.
 * @purity pure
 */
export function blockFormulaAt(text: string, at: number): Formula | null {
  const delimiter = blockDelimiterAt(text, at);
  if (!delimiter) return null;
  const start = at + delimiter.length + 1;
  for (const lineBreak of occurrences(text, `\n${delimiter}`, start + 1)) {
    const end = lineBreak + 1 + delimiter.length;
    const isWholeLine = end === text.length || text[end] === "\n";
    if (!isWholeLine || isEscaped(text, lineBreak)) continue;
    return { raw: text.slice(at, end + 1), tex: text.slice(start, lineBreak).trim(), isDisplay: delimiter === "$$" };
  }
  return null;
}

/**
 * Summary: The function shall return the length of the first paragraph of a text up to a blank line or up to a line of only "$$" below its first line.
 * @purity pure
 */
export function paragraphStop(text: string): number {
  const stop = text.search(PARAGRAPH_STOP);
  return stop < 0 ? text.length : stop + 1;
}

/**
 * Spec: INV-71 (1)(6).
 * Summary: The function shall return the delimiter that a line holds with nothing else but spaces around it, or "".
 * Why: Such a line opens or closes a block as soon as its spaces go.
 * @purity pure
 * @param line - without the marks of a list or a quote
 */
export const fenceOf = (line: string): string => FENCE_LINE.exec(line)?.[1] ?? "";

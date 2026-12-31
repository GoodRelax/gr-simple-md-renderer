// Spec: INV-138.
// Summary: The module shall measure the HTML of a formula and compare it with the limits: the elements that the page gets, in all and inside each other.
// Why: The limits grow with the formula and not over the document, because the HTML of a block may depend on its own text only (5.14.3).

import { countBefore, occurrences } from "./ranges.ts";

/**
 * Summary: The constants shall hold how many elements a formula may give the page: an amount for any formula and one for each character.
 * Why: The smaller of the two sums counts. The second one lets a short command for a matrix be used often (one of 3 x 3 eight times); the first one keeps a page full of very short formulas from getting that amount for each of them.
 * Why: Of 1,148 formulas in real documents none gives more than 18 elements and 4 for each character.
 */
const ELEMENTS_SHORT = { always: 100, perCharacter: 30 };

const ELEMENTS_LONG = { always: 1300, perCharacter: 10 };

/**
 * Summary: The constant shall be how many elements a bracket of \left, \middle or \right counts.
 * Why: KaTeX moves each to its height by its position, and WebKit needs 0.05 to 0.2 ms to paint one, ten times the time of another element.
 */
const ELEMENTS_PER_BRACKET = 10;

const BRACKET_CLASS = "delimcenter";

/**
 * Summary: The constant shall be how many elements of a formula may stand inside each other.
 * Why: Browsers use their stack for each level. Of the real formulas none has more than 28 levels; a continued fraction has 7 for each of its fractions.
 */
export const MOST_LEVELS = 300;

/**
 * Summary: The constants shall be how large the hidden MathML of a formula may be: its elements, how many of them stand inside each other, and how many fractions do as numerators.
 * Why: The browsers lay the MathML out although nobody sees it, and can take far longer for it than for the visible formula: WebKit twice the time for each more numerator (20 take 5 seconds), Chrome a time that grows with a power of the depth, and Firefox much time for each root and each pair of brackets. The real formulas have about one element for each character, 10 levels and 1 numerator at most.
 */
const MATHML_ELEMENTS = { always: 100, perCharacter: 2 };

export const MOST_MATHML_LEVELS = 18;

export const MOST_NUMERATORS = 8;

/** Summary: The type shall hold how much the HTML of a formula is: its elements, how many of them are brackets, how many stand inside each other, and how many numerators do. */
type FormulaSize = { elements: number; brackets: number; levels: number; numerators: number };

/** Summary: The type shall be an element that the scan is inside of. */
type OpenElement = { isFraction: boolean; partCount: number; numerators: number };

/** @purity pure */
const isEmptyElement = (html: string, at: number) => html[html.indexOf(">", at) - 1] === "/";

/**
 * Summary: The function shall measure the HTML of KaTeX by its tags.
 * Why: KaTeX writes every element with an end tag or as an empty one, and a "<" or ">" of a text as an entity.
 * @purity pure
 */
export function sizeOf(html: string): FormulaSize {
  const size = { elements: 0, brackets: countBefore(html, BRACKET_CLASS), levels: 0, numerators: 0 };
  const open: OpenElement[] = [{ isFraction: false, partCount: 0, numerators: 0 }];
  for (const at of occurrences(html, "<")) {
    if (html[at + 1] === "/") {
      open.pop();
      continue;
    }
    const parent = open.at(-1) as OpenElement;
    const isNumerator = parent.isFraction && parent.partCount === 0;
    const isFraction = html.startsWith("mfrac", at + 1);
    const numerators = parent.numerators + Number(isNumerator);
    parent.partCount++;
    size.elements++;
    if (isFraction) size.numerators = Math.max(size.numerators, numerators + 1);
    size.levels = Math.max(size.levels, open.length); // Why: The list starts with one entry for what is around the HTML.
    if (!isEmptyElement(html, at)) open.push({ isFraction, partCount: 0, numerators });
  }
  return size;
}

/** @purity pure */
const amountOf = ({ always, perCharacter }: { always: number; perCharacter: number }, formulaLength: number) => always + perCharacter * formulaLength;

const MATHML_START = "<semantics>";

const MATHML_END = "<annotation";

/**
 * Spec: INV-138 (4).
 * Summary: The function shall return the HTML of KaTeX with the source of the formula in place of a MathML that is too large or too deep, for a screen reader to read.
 * Why: The formula looks the same, so it need not be refused.
 * @purity pure
 */
export function withLightMathMl(html: string, formulaLength: number): string {
  const start = html.indexOf(MATHML_START) + MATHML_START.length;
  const end = html.indexOf(MATHML_END);
  const { elements, levels, numerators } = sizeOf(html.slice(start, end));
  const isLight = elements <= amountOf(MATHML_ELEMENTS, formulaLength) && levels <= MOST_MATHML_LEVELS && numerators <= MOST_NUMERATORS;
  if (end < 0 || isLight) return html;
  const source = html.slice(html.indexOf(">", end) + 1, html.indexOf("</annotation>", end));
  return `${html.slice(0, start)}<mtext>${source}</mtext>${html.slice(end)}`;
}

/** @purity pure */
const mostElements = (formulaLength: number) => Math.min(...[ELEMENTS_SHORT, ELEMENTS_LONG].map((amount) => amountOf(amount, formulaLength)));

/**
 * Spec: INV-138 (2)(3).
 * Summary: The function shall tell which limit the HTML of a formula is over: its depth, its number of elements, or none (null).
 * @purity pure
 */
export function excessOf({ elements, brackets, levels }: FormulaSize, formulaLength: number): "tooDeep" | "tooLarge" | null {
  if (levels > MOST_LEVELS) return "tooDeep";
  return elements + brackets * (ELEMENTS_PER_BRACKET - 1) > mostElements(formulaLength) ? "tooLarge" : null;
}

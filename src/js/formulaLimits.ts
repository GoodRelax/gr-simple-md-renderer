// Spec: INV-138, 5.13.5.
// Summary: The module shall bound what one formula makes: the text that its own commands (\def, \newcommand, \gdef, ...) put in their place, and the elements that the page gets, in all and inside each other.
// Why: KaTeX's own limit (maxExpand, 1000) counts each use of a command as one, whatever it makes, so a formula of 180 characters could hold the page for more than 10 seconds.
// Why: The bounds grow with the formula and not over the document, because the HTML of a block may depend on its own text only (5.14.3).

import { countBefore, occurrences } from "./ranges.ts";

/** Summary: The constant shall be how many pieces the commands of any formula may add (a letter, a brace and a command are one piece each). */
export const PIECES_ALWAYS = 1000;
/** Summary: The constant shall be how many pieces more they may add for each character of the formula. */
export const PIECES_PER_CHARACTER = 10;
/**
 * Summary: The constant shall be how many pieces the mark of a cell or of a row counts.
 * Why: KaTeX walks all rows for each column, so the time of a table grows with the product of both.
 */
export const PIECES_PER_CELL = 10;
const COPIES_PER_PIECE = 10; // Why: KaTeX puts the arguments into the text of a command before it hands the pieces on, so a long argument that a command uses very often is refused before that.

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

const CELL_MARKS = ["&", "\\\\", "\\cr"];

type Piece = { text: string };
/** Summary: The type shall be what the bound uses of the inside of KaTeX (MacroExpander.ts). */
type Expander = { stack: unknown[]; pushTokens: (tokens: Piece[]) => void; countExpansion: (amount: number) => void };
type OwnCommand = { tokens: Piece[]; numArgs: number; unexpandable?: boolean };
/** Summary: The type shall hold what the commands of one formula have added and may add, and the command that KaTeX is about to put in place. */
type Count = { added: number; mostPieces: number; running: { waitingBefore: number; copiesArguments: boolean } | null };

const countsByExpander = new WeakMap<Expander, Count>();

/** @purity pure */
const cellPieces = (pieces: Piece[]) => pieces.filter(({ text }) => CELL_MARKS.includes(text)).length * (PIECES_PER_CELL - 1);

/**
 * Summary: The function shall make the expander count what the commands of its formula add, from the first command on, and return that count.
 * Why: Only what a command adds is counted: the text around it and its arguments are in the formula already, and KaTeX hands back the arguments of its own commands in the same way.
 * @purity non-pure
 */
function installPieceCounter(expander: Expander, formulaLength: number): Count {
  const known = countsByExpander.get(expander);
  if (known) return known;
  const count: Count = { added: 0, mostPieces: PIECES_ALWAYS + PIECES_PER_CHARACTER * formulaLength, running: null };
  countsByExpander.set(expander, count);
  const push = expander.pushTokens;
  /** @purity non-pure */
  expander.pushTokens = function pushCounted(pieces) {
    const { running } = count;
    count.running = null;
    if (running) {
      count.added += Math.max(0, this.stack.length + pieces.length - running.waitingBefore);
      if (running.copiesArguments) count.added += cellPieces(pieces);
    }
    if (count.added > count.mostPieces) this.countExpansion(Infinity);
    push.call(this, pieces);
  };
  return count;
}

/**
 * Summary: The function shall note that a command of the formula is used, and end the formula as KaTeX ends one with too many commands when the command could copy its arguments too often.
 * Why: The length of the arguments is not known here: KaTeX takes them out of what waits in the stack and then out of the formula.
 * @purity non-pure
 */
function noteUse(expander: Expander, { tokens, numArgs }: OwnCommand, formulaLength: number) {
  const count = installPieceCounter(expander, formulaLength);
  const uses = tokens.filter(({ text }) => text === "#").length;
  const waitingBefore = expander.stack.length;
  if (uses * (waitingBefore + formulaLength) > count.mostPieces * COPIES_PER_PIECE) expander.countExpansion(Infinity);
  const copiesArguments = uses > numArgs;
  if (!copiesArguments) count.added += cellPieces(tokens);
  count.running = { waitingBefore, copiesArguments };
}

/** @purity pure */
const isOwnCommand = (value: unknown): value is OwnCommand => typeof value === "object" && value !== null && "tokens" in value && !(value as OwnCommand).unexpandable;

/**
 * Spec: INV-138 (1).
 * Summary: The function shall return a copy of the option "macros" of KaTeX for one formula, in which the commands that the formula defines count what they add.
 * Why: KaTeX keeps each definition in this object and takes a function there too; the function gives the same definition back, so a command works as before.
 * @param formulaLength - the number of characters of the formula
 * @purity pure
 */
export function limitedMacros(macros: object, formulaLength: number): object {
  return new Proxy({ ...macros }, {
    /** @purity non-pure */
    set(kept, name, value: unknown) {
      if (!isOwnCommand(value)) return Reflect.set(kept, name, value);
      /** @purity non-pure */
      const countedCommand = (expander: Expander) => {
        noteUse(expander, value, formulaLength);
        return value;
      };
      return Reflect.set(kept, name, countedCommand);
    },
  });
}

/** Summary: The type shall hold how much the HTML of a formula is: its elements, how many of them are brackets, how many stand inside each other, and how many numerators do. */
export type FormulaSize = { elements: number; brackets: number; levels: number; numerators: number };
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

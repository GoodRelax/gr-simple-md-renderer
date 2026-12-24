// Spec: INV-138, 5.13.5.
// Summary: The module shall bound what one formula makes: the text that its own commands (\def, \newcommand, \gdef, ...) put in their place, and the elements that the page gets.
// Why: KaTeX's own limit (maxExpand, 1000) counts each use of a command as one, whatever it makes, so a formula of 180 characters could hold the page for more than 10 seconds.
// Why: Both bounds grow with the formula and not over the document, because the HTML of a block may depend on its own text only (5.14.3).

import { countBefore } from "./ranges.ts";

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
 * Summary: The constant shall be how many elements any formula may give the page.
 * Why: A command for a matrix is short and gives many elements, and a formula may use one of 3 x 3 eight times.
 */
export const ELEMENTS_ALWAYS = 1300;
/**
 * Summary: The constant shall be how many elements more it may give for each character.
 * Why: Of 1,148 formulas in real documents none gives more than 18 elements and 4 for each character; 163,000 elements, which 5,000 characters of formulas can give with this bound, take a browser about 3 seconds.
 */
export const ELEMENTS_PER_CHARACTER = 10;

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

/**
 * Spec: INV-138 (2).
 * Summary: The function shall tell whether a formula gives more elements than its length allows.
 * @purity pure
 */
export function isTooLarge(elementCount: number, formulaLength: number): boolean {
  return elementCount > ELEMENTS_ALWAYS + ELEMENTS_PER_CHARACTER * formulaLength;
}

/**
 * Summary: The function shall count the elements in the HTML of KaTeX, by their ends.
 * Why: KaTeX writes every element with an end tag or as an empty one, and a "<" or ">" of a text as an entity.
 * @purity pure
 */
export function countElements(html: string): number {
  return countBefore(html, "</") + countBefore(html, "/>");
}

// Spec: INV-138, 5.13.5.
// Summary: The module shall stop a formula whose own commands (\def, \newcommand, \gdef, ...) make far more than was written.
// Why: KaTeX's own limit (maxExpand, 1000) counts each use of a command as one, whatever it makes, so a formula of 180 characters could hold the page for more than 10 seconds.

/** Summary: The constant shall be how many pieces the commands of any formula may make (a letter, a brace and a command are one piece each). */
export const PIECES_ALWAYS = 1000;
/**
 * Summary: The constant shall be how many pieces more they may make for each character of the formula.
 * Why: The limit grows with the formula and not over the document, because the HTML of a block may depend on its own text only (5.14.3).
 */
export const PIECES_PER_CHARACTER = 10;
const COPIES_PER_PIECE = 10; // Why: KaTeX puts the arguments into the text of a command before it hands the pieces on, so a long argument that a command uses very often is refused before that.

/** Summary: The type shall be what the limit uses of the inside of KaTeX (MacroExpander.ts). */
type Expander = { stack: unknown[]; pushTokens: (tokens: unknown[]) => void; countExpansion: (amount: number) => void };
type OwnCommand = { tokens: { text: string }[]; numArgs: number; unexpandable?: boolean };

const countedExpanders = new WeakSet<Expander>();

/**
 * Summary: The function shall make the expander of one formula count the pieces that take the place of commands, and end the formula as KaTeX ends one with too many commands.
 * Why: The arguments of the command are not known here; they are a part of what waits in the stack.
 * @purity non-pure
 */
function countPieces(expander: Expander, { tokens }: OwnCommand, mostPieces: number) {
  const uses = tokens.filter(({ text }) => text === "#").length;
  if (uses * expander.stack.length > mostPieces * COPIES_PER_PIECE) expander.countExpansion(Infinity);
  if (countedExpanders.has(expander)) return;
  countedExpanders.add(expander);
  const push = expander.pushTokens;
  let made = 0;
  /** @purity non-pure */
  expander.pushTokens = function pushCounted(pieces) {
    made += pieces.length;
    if (made > mostPieces) this.countExpansion(Infinity);
    push.call(this, pieces);
  };
}

/** @purity pure */
const isOwnCommand = (value: unknown): value is OwnCommand => typeof value === "object" && value !== null && "tokens" in value && !(value as OwnCommand).unexpandable;

/**
 * Spec: INV-138.
 * Summary: The function shall return a copy of the option "macros" of KaTeX for one formula, in which the commands that the formula defines count what they make.
 * Why: KaTeX keeps each definition in this object and takes a function there too; the function gives the same definition back, so a command works as before.
 * @param formulaLength - the number of characters of the formula
 * @purity pure
 */
export function limitedMacros(macros: object, formulaLength: number): object {
  const mostPieces = PIECES_ALWAYS + PIECES_PER_CHARACTER * formulaLength;
  return new Proxy({ ...macros }, {
    /** @purity non-pure */
    set(kept, name, value: unknown) {
      if (!isOwnCommand(value)) return Reflect.set(kept, name, value);
      /** @purity non-pure */
      const countedCommand = (expander: Expander) => {
        countPieces(expander, value, mostPieces);
        return value;
      };
      return Reflect.set(kept, name, countedCommand);
    },
  });
}

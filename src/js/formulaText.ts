// Spec: SC-04.
// Summary: The module shall find the formulas of a text.

import { occurrences } from "./ranges.ts";

/**
 * Summary: The function shall tell whether the text between two "$" looks like two amounts of money: a character right after the first "$" and a space before the second one ("$90 a year, $ only").
 * @purity pure
 */
function looksLikeMoney(raw: string): boolean {
  return /^\$+[^$\s]/.test(raw) && /\s\$+$/.test(raw);
}

/** Summary: The type shall hold where a text's first formula is, where the last "$" before it ends, and where the last line that starts with "$" before it begins (its line break); 0 for none. */
export type FormulaPlace = { at: number; dollarEnd: number; line: number };

/**
 * Spec: INV-81 (3).
 * Summary: The function shall find the first formula of a text: at its start, after a space, or at the start of a line when it does not look like money.
 * @param formulaAt - returns the source of the formula at the start of a text, or null
 * @purity pure
 */
export function firstFormula(src: string, formulaAt: (text: string) => string | null): FormulaPlace | null {
  let dollarEnd = 0;
  let line = 0;
  for (const at of occurrences(src, "$")) {
    const before = src[at - 1];
    const canStartHere = at === 0 || before === " " || before === "\n";
    if (canStartHere) {
      const formula = formulaAt(src.slice(at));
      const isFormula = formula !== null && (before !== "\n" || !looksLikeMoney(formula));
      if (isFormula) return { at, dollarEnd, line };
    }
    dollarEnd = at + 1;
    if (before === "\n") line = at - 1;
  }
  return null;
}

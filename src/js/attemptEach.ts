import { errorNameForLog } from "./textTransforms.ts";

/**
 * Summary: The function shall run each step, also after one that threw, and return the errors in their order.
 * Why: Where the steps keep the user's text, the document and the screen in one piece, a mistake in one of them must not stop the rest.
 * @purity non-pure
 */
export function attemptEach(steps: ReadonlyArray<() => void>): unknown[] {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      step();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}

/**
 * Spec: CON-03.
 * Summary: When there are errors, the function shall write the names of all but the first to the console and throw the first.
 * Why: Only one error can be thrown, and the others would be lost without a word.
 * @param where - what the errors came from, a fixed text of the program
 * @purity non-pure
 */
export function throwFirst(errors: readonly unknown[], where: string) {
  const count = errors.length;
  if (count === 0) return;
  for (const [index, error] of errors.slice(1).entries()) {
    const number = index + 2; // Why: The first error is the one that is thrown.
    console.error(`Error ${number} of ${count} in ${where}:`, errorNameForLog(error));
  }
  throw errors[0];
}

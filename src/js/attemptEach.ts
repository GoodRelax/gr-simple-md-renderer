/**
 * Summary: The function shall run each step, also after one that threw, and return the errors in their order.
 * Why: Where the steps keep the user's text, the document and the screen in one piece, a mistake in one of them must not stop the rest; the caller throws the first error when all is done.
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

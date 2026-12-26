// Spec: PRT-U25, 5.14.3.
// Summary: The measure shall run from the start of a commit to the DOM swap of its partial render, with only the last one kept and nothing leaving the page.
const COMMIT_MARK = "grsmd-commit-start";
const COMMIT_MEASURE = "grsmd-commit";

/**
 * @purity semi-pure-mutable
 * @returns the User Timing API is there
 */
function canMeasure(): boolean {
  return typeof performance !== "undefined" && typeof performance.mark === "function" && typeof performance.measure === "function";
}

// Section: non-pure

/**
 * Summary: The function shall start (or restart) the commit mark, so that at most one mark exists.
 * @purity non-pure
 */
export function markCommitStart() {
  if (!canMeasure()) return;
  performance.clearMarks(COMMIT_MARK);
  performance.mark(COMMIT_MARK);
}

/**
 * @purity non-pure
 */
export function clearCommitMark() {
  if (canMeasure()) performance.clearMarks(COMMIT_MARK);
}

/**
 * @purity non-pure
 */
export function measureCommit() {
  if (!canMeasure() || performance.getEntriesByName(COMMIT_MARK, "mark").length === 0) return;
  performance.clearMeasures(COMMIT_MEASURE);
  performance.measure(COMMIT_MEASURE, COMMIT_MARK);
  performance.clearMarks(COMMIT_MARK);
}

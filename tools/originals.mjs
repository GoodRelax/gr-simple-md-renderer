// Spec: 5.2.1, 11-b, AT-MRO-13.
// Summary: The module shall tell whether every original of spec/data is sound and every output made from it is up to date, for the build to stop when one is not.
// Why: A build from an original that was changed without npm run generate would ship the old words, or leave the spec wrong without a sign.

import { checkOutputs as fileTypeProblems } from "./fileTypes.mjs";
import { run as checkLauncherTables } from "./launcherTables.mjs";
import { run as checkSpecTables } from "./specTables.mjs";
import { outputProblems } from "./uiTexts.mjs";

/**
 * Summary: The function shall return the problems of the originals and of their outputs, or an empty array.
 * @param {string} root the repository folder
 * @returns {string[]}
 * @purity non-pure
 */
export function originalProblems(root) {
  return [
    ...fileTypeProblems(root).map(({ path, problem }) => `${path}: ${problem}`),
    ...outputProblems(root),
    ...checkSpecTables(root, ["--check"]).lines,
    ...checkLauncherTables(root, ["--check"]).lines,
  ];
}

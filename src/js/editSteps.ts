import { errorNameForLog } from "./textTransforms.ts";

/**
 * Spec: INV-137 (2).
 * Summary: The function shall run one step that follows a change of the code editor's text, and only log its error.
 * Why: The text has changed already, so a step that fails must not keep the later ones from running, and the console must not get the error's message, which can hold text of the document (CON-03).
 * @purity non-pure
 * @param step - the name of the step for the console, a fixed text
 * @returns false when the step threw
 */
export function runEditStep(step: string, work: () => void): boolean {
  try {
    work();
    return true;
  } catch (error) {
    console.error(`Step "${step}" of an edit in the code editor failed:`, errorNameForLog(error));
    return false;
  }
}

/**
 * Spec: INV-21 (16), INV-89 (3).
 * Summary: CodeFileDialog.askOpen shall reject the question of a file with it when the question of another file takes the dialog.
 * Why: The user did not cancel that question, so its file is asked about again when the other one does not open.
 */
export default class QuestionReplaced extends Error {}

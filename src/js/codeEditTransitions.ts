// Spec: 11-h, INV-85.
// Summary: The module shall hold the state machine of the edit mode of the code view as data: which state each event leads to, and what is done on the way.
import { cell, choice, row } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";

/** Summary: The type shall name the four inputs that the table of the inputs (5.11) hands to the code edit mode. */
export type CodeEditInputKind = "undoRequested" | "redoRequested" | "findKeyPressed" | "reloadArrived";
/** Summary: The type shall name what can happen in the code edit mode (11-h). */
export type CodeEditModeEventKind = "editToggled" | "codePaletteShowFailed" | "reloadStarted" | "codeDocumentReplaced" | CodeEditInputKind;

export const VIEWING = "viewing";
export const EDITING = "editing";
const MODE_STATES = [VIEWING, EDITING];
/** @purity pure */
const codeEditModeTransitions = (...cells: (TableEntry | null)[]) => row(MODE_STATES, cells);

/**
 * Spec: 11-h, INV-85.
 * Why: The state is not stored: it is "editing" while the CodeEditor is active (its DOM is in the preview), else "viewing".
 */
export const codeEditModeStateMachine = Object.freeze({
  editToggled: codeEditModeTransitions(
    choice(cell(EDITING, ["dropViewFolds", "startEditor", "showCodePalette"], "canEdit")),
    cell(VIEWING, ["keepEditedText", "stopEditor", "drawView", "hideCodePalette"]),
  ),
  // Spec: 11-f.
  // Why: A palette that cannot show leaves the code as it was before [Edit].
  codePaletteShowFailed: codeEditModeTransitions(null, cell(VIEWING, ["keepEditedText", "stopEditor", "drawView", "hideCodePalette"])),
  // Spec: 5.11, INV-88, INV-80.
  undoRequested: codeEditModeTransitions(null, cell(EDITING, ["undoStep"])),
  redoRequested: codeEditModeTransitions(null, cell(EDITING, ["redoStep"])),
  findKeyPressed: codeEditModeTransitions(null, cell(EDITING, ["openFind"])),
  // Spec: INV-21.
  // Why: The reload draws the view itself, after its questions (L5), so this event draws nothing.
  reloadStarted: codeEditModeTransitions(null, cell(VIEWING, ["keepEditedText", "stopEditor", "hideCodePalette"])),
  // Spec: 5.14.11, INV-21.
  // Summary: The event shall come when the text of a reload is ready to take the place of the document.
  // Why: Who started to edit while it waited for its colors would lose the text typed, or an editor whose keys go nowhere would stay, so the reload gives way.
  reloadArrived: codeEditModeTransitions(cell(VIEWING, []), null),
  // Spec: 5.14.11.
  // Summary: The event shall come when a new document, or none, has taken the place of the one that the editor still shows.
  codeDocumentReplaced: codeEditModeTransitions(null, cell(VIEWING, ["stopEditor", "hideCodePalette"])),
});

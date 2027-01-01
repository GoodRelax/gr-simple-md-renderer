// Spec: 11-i, 5.11.
// Summary: The module shall hold the state machine of the kind of view as data: which view each event leads to, and what each input means in each view.
// Why: The names of the meanings are words for UIController, which does what they say, so the table imports no part of the screen.
import { cell, row } from "./stateTable.ts";
import type { StateTable } from "./stateTable.ts";

/** Summary: The type shall name the inputs whose meaning depends on the kind of view (11-i). */
export type ViewInputName = "scrollKeyPressed" | "renderRequested" | "editRequested" | "fileSaveRequested" | "reloadRequested" | "textPasted" | "picturePastedOutsideBlock" | "pagePressed" | "pageDoubleClicked";
/** Summary: The type shall name what an input means in the kind of view that takes it. */
export type ViewInputAction =
  | "startScroll"
  | "startDocumentFromTopEditor"
  | "renderTopEditor"
  | "changeCodeTheme"
  | "startEditing"
  | "toggleEditMode"
  | "toggleCodeEditMode"
  | "saveMarkdown"
  | "saveCode"
  | "reloadMarkdownFile"
  | "reloadCodeFile"
  | "startPastedDocument"
  | "sendPictureGuidanceRequest"
  | "focusTopEditor"
  | "startEmptyDocument"
  | "openDoubleClicked";

export const UNRENDERED = "unrendered";
export const MARKDOWN = "markdown";
export const CODE = "code";
const VIEW_STATES = [UNRENDERED, MARKDOWN, CODE];
/**
 * Why: The next kind of view depends on the event only.
 * @purity pure
 */
const view = (to: string, actions: string[]) => row(VIEW_STATES, VIEW_STATES.map(() => cell(to, actions)));
/**
 * Why: An input changes no kind of view by itself; what it starts sends the events that do.
 * @purity pure
 * @param actions - what the input means in each state, or null when it means nothing there
 */
const viewInput = (...actions: (ViewInputAction | null)[]) => row(VIEW_STATES, VIEW_STATES.map((state, i) => (actions[i] ? cell(state, [actions[i]]) : null)));

/** Spec: 11-i. */
export const viewStateMachine: StateTable = Object.freeze({
  markdownLoadRequested: view(MARKDOWN, ["setReloadMark", "keepTextAndTheme", "renderAll"]),
  emptyDocumentRequested: view(MARKDOWN, ["clearReloadMark", "keepEmptyText", "renderAll"]),
  codeViewRequested: view(CODE, ["clearReloadMark", "clearDocument", "applyCodeTheme", "renderCodeFile", "settleCodeView"]),
  viewClearRequested: view(UNRENDERED, ["clearDocument", "resetImageConsent", "clearReloadMark", "destroyCodeView"]),
  // Spec: 5.11.
  scrollKeyPressed: viewInput(null, "startScroll", "startScroll"),
  renderRequested: viewInput("startDocumentFromTopEditor", "renderTopEditor", "changeCodeTheme"),
  editRequested: viewInput("startEditing", "toggleEditMode", "toggleCodeEditMode"),
  fileSaveRequested: viewInput(null, "saveMarkdown", "saveCode"),
  reloadRequested: viewInput(null, "reloadMarkdownFile", "reloadCodeFile"),
  textPasted: viewInput("startPastedDocument", null, null),
  picturePastedOutsideBlock: viewInput(null, "sendPictureGuidanceRequest", null),
  pagePressed: viewInput("focusTopEditor", null, null),
  pageDoubleClicked: viewInput("startEmptyDocument", "openDoubleClicked", null),
});

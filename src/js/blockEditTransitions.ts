// Spec: 11-c, 5.11.
// Summary: The module shall hold the state machine of the block editor as data: its states, its events, and what each event does in each state.
// Why: The actions and the guards are names, which the part that runs the machine turns into work, so the table imports no part of the screen.
import { cell, row, choice } from "./stateTable.ts";
import type { TableEntry, Transition } from "./stateTable.ts";

/** Summary: The type shall name the inputs that the block editor takes (5.11). */
export type BlockEditInputKind =
  | "commitRequested"
  | "escapePressed"
  | "findKeyPressed"
  | "undoRequested"
  | "redoRequested"
  | "undoKeyPressedInEditor"
  | "formatKeyPressed"
  | "cellBelowRequested"
  | "tableOperationRequested"
  | "deleteBlockRequested"
  | "blockRangeCopyRequested"
  | "blockRangeCutRequested"
  | "blockRangeDeleteRequested"
  | "editorFocused"
  | "inputBesideEditCame";

export const BROWSING = "browsingPreview";
export const IDLE = "editModeIdle";
export const EDITING = "editingBlock";
export const CELL = "editingCell";
// Spec: INV-45, 11-c.
// Summary: The two states shall stand for BROWSING and IDLE while #editor holds text of the user that is not rendered yet.
export const BROWSING_UNRENDERED = "browsingWithUnrenderedEditor";
export const IDLE_UNRENDERED = "editModeIdleWithUnrenderedEditor";
export const BROWSING_STATES = new Set([BROWSING, BROWSING_UNRENDERED]);
export const IDLE_STATES = new Set([IDLE, IDLE_UNRENDERED]);

const STATES = [BROWSING, IDLE, EDITING, CELL, BROWSING_UNRENDERED, IDLE_UNRENDERED];
/** @purity pure */
const transitions = (...cells: (TableEntry | null)[]) => row(STATES, cells);
const COMMIT_CELLS = transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"]), null, null);

// Spec: 11-c, 11-k.
// Summary: The map shall give for each guard that is the opposite of another the guard it is the opposite of.
// Why: The alternatives of one pair (a state and an event) must not overlap, so each names its whole condition and none relies on the order.
export const OPPOSITE_GUARDS: Readonly<Record<string, string>> = Object.freeze({
  isSourceOnlyTable: "isCellEditableTable",
  isInOtherTable: "isInSessionTable",
  isTableIdLost: "canKeepTableId",
  isAwaitedBlockGone: "isAwaitedBlockCurrent",
  isNoEditorAwaited: "isEditorAwaited",
  hasNoChange: "hasUncommittedChange",
  isInLastSourceRow: "hasSourceRowBelow",
  hasNoBlockRange: "hasBlockRange",
});

/**
 * Spec: 11-c, INV-45.
 * Why: With text in #editor that is not rendered yet, a press that would open or change a block renders that text first; the two states ...WithUnrenderedEditor hold that, so no guard asks TopEditor.
 * Why: The caller (TopEditor) does "enqueueFullRender" after dispatch returns and "showToast" is part of host.renderFromEditor(), so _performTransition() does nothing for these two actions.
 * Why: "showPalette", "hidePalette", "renderFromEditor" and "sendTargetTapped" move a state machine (11-f, 11-c), so they are queued and run in their order after the transition (3.3).
 */
export const blockEditStateMachine: Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>> = Object.freeze({
  // Spec: 5.11, INV-32.
  editModeToggled: transitions(
    cell(IDLE, ["showPalette"]),
    cell(BROWSING, ["hidePalette"]),
    cell(BROWSING, ["commitBlock", "hidePalette"]),
    cell(BROWSING, ["commitCell", "endTableSession", "hidePalette"]),
    cell(IDLE_UNRENDERED, ["showPalette"]),
    cell(BROWSING_UNRENDERED, ["hidePalette"]),
  ),
  // Spec: INV-31.
  // Why: The document that [Edit] in the initial state began may not be there (its question was answered with Cancel).
  editModeRequested: transitions(
    cell(IDLE, ["showPalette"], "hasDocument"),
    null,
    null,
    null,
    cell(IDLE_UNRENDERED, ["showPalette"], "hasDocument"),
    null,
  ),
  // Spec: 11-f.
  // Why: The palette is moved after the transition, so a failure there comes back as an event, and the edit mode fits what is on screen again.
  paletteShowFailed: transitions(null, cell(BROWSING, []), null, null, null, cell(BROWSING_UNRENDERED, [])),
  paletteHideFailed: transitions(cell(IDLE, []), null, null, null, cell(IDLE_UNRENDERED, []), null),
  emptyDocumentStarted: transitions(
    cell(IDLE, ["startEmptyDocument", "showPalette"]),
    cell(IDLE, ["startEmptyDocument"]),
    null,
    null,
    cell(IDLE_UNRENDERED, ["startEmptyDocument", "showPalette"]),
    cell(IDLE_UNRENDERED, ["startEmptyDocument"]),
  ),
  // Spec: INV-31, 11-k.
  // Why: The empty first block exists only after the full render.
  // Why: Text typed into #editor since then is what the user does now, so nothing takes the focus from it.
  emptyBlockRendered: transitions(null, cell(EDITING, ["openBlockEditor"]), null, null, null, null),
  blockTapped: transitions(null, cell(EDITING, ["openBlockEditor"]), null, null, null, cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"])),
  otherBlockTapped: transitions(
    null,
    null,
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
    null,
    null,
  ),
  cellTapped: transitions(
    null,
    choice(
      cell(CELL, ["startTableSession", "openCell"], "isCellEditableTable"),
      cell(EDITING, ["openTableSourceWithToast"]),
    ),
    choice(
      cell(CELL, ["commitBlock", "resolveBlockById", "startTableSession", "openCell"], "isCellEditableTable"),
      cell(EDITING, ["commitBlock", "resolveBlockById", "openTableSourceWithToast"]),
    ),
    choice(
      cell(CELL, ["commitCell", "openCell"], "isInSessionTable&&canKeepTableId"),
      cell(IDLE, ["commitCell", "endTableSession", "showTableEditEndedToast"], "isInSessionTable&&isTableIdLost"),
      cell(CELL, ["commitCell", "endTableSession", "resolveBlockById", "startTableSession", "openCell"], "isInOtherTable&&isCellEditableTable"),
      cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openTableSourceWithToast"]),
    ),
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  tableSourceTapped: transitions(
    null,
    cell(EDITING, ["openBlockEditor"]),
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  nextCellRequested: transitions(null, null, null, moveCellTransition("hasNextCell"), null, null),
  previousCellRequested: transitions(null, null, null, moveCellTransition("hasPreviousCell"), null, null),
  // Spec: INV-64, INV-118 (6).
  // Why: In a table's source the key does what it does in the cells: it goes down, and ends the editing on the last row.
  cellBelowRequested: transitions(
    null,
    null,
    choice(cell(EDITING, ["moveCaretToCellBelow"], "isTableSource&&hasSourceRowBelow"), cell(IDLE, ["commitBlock"], "isTableSource&&isInLastSourceRow")),
    choice(...moveCellTransition("hasCellBelow"), cell(IDLE, ["commitCell", "endTableSession"])),
    null,
    null,
  ),
  tableOperationRequested: transitions(
    null,
    null,
    null,
    choice(
      cell(CELL, ["commitCell", "applyTableOperation", "openCell"], "canApplyTableOperation&&canKeepTableId"),
      cell(IDLE, ["commitCell", "applyTableOperation", "endTableSession", "showTableEditEndedToast"], "canApplyTableOperation&&isTableIdLost"),
    ),
    null,
    null,
  ),
  // Spec: INV-146.
  deleteBlockRequested: transitions(
    null,
    null,
    choice(
      cell(IDLE, ["commitBlock", "deleteCommittedBlock"], "canDeleteOpenBlock&&hasUncommittedChange"),
      cell(IDLE, ["deleteOpenBlock"], "canDeleteOpenBlock&&hasNoChange"),
    ),
    choice(
      cell(IDLE, ["commitCell", "endTableSession", "deleteCommittedBlock"], "canDeleteOpenBlock&&hasUncommittedChange"),
      cell(IDLE, ["deleteOpenBlock"], "canDeleteOpenBlock&&hasNoChange"),
    ),
    null,
    null,
  ),
  // Spec: INV-151 (3).
  embeddedImagePrepared: transitions(
    null, null,
    choice(cell(IDLE, ["finishEmbeddedImage"], "canApplyEmbeddedImage"), cell(EDITING, ["finishEmbeddedImage"])),
    null, null, null,
  ),
  embeddedImagePreparationFailed: transitions(
    null, null,
    choice(cell(EDITING, ["showPictureReadFailure"], "isCurrentPictureTarget"), cell(EDITING, ["showPictureTargetChanged"])),
    null, null, null,
  ),
  pictureGuidanceRequested: transitions(
    null,
    cell(IDLE, ["showPictureGuidance"]),
    cell(EDITING, ["showPictureGuidance"]),
    cell(CELL, ["showPictureGuidance"]),
    null,
    cell(IDLE_UNRENDERED, ["showPictureGuidance"]),
  ),
  pointerPressedOutside: COMMIT_CELLS,
  // Spec: INV-28, INV-74, INV-145.
  // Why: Esc applies and closes (owner ruling D1) and Ctrl+Z then takes it back; a block range is taken away first (owner ruling D14).
  escapePressed: transitions(
    null,
    choice(
      cell(IDLE, ["clearBlockRange"], "hasBlockRange"),
      cell(IDLE, [], "hasNoBlockRange&&hasOpenSubPalette"),
      cell(BROWSING, ["hidePalette"]),
    ),
    // Why: An Esc that ends a conversion is taken too, so that it closes no window of the page.
    choice(cell(IDLE, ["commitBlock"], "isImeIdle"), cell(EDITING, [])),
    choice(cell(IDLE, ["commitCell", "endTableSession"], "isImeIdle"), cell(CELL, [])),
    null,
    choice(
      cell(IDLE_UNRENDERED, ["clearBlockRange"], "hasBlockRange"),
      cell(IDLE_UNRENDERED, [], "hasNoBlockRange&&hasOpenSubPalette"),
      cell(BROWSING_UNRENDERED, ["hidePalette"]),
    ),
  ),
  // Spec: INV-48 (1).
  // Summary: On an undo request, the machine shall apply a changed editor or cell and undo that unit (Redo brings it back), and undo nothing when the commit made no unit (R1).
  undoRequested: transitions(
    null,
    cell(IDLE, ["undoLastUnit"]),
    choice(cell(IDLE, ["commitBlock", "undoJustCommitted"], "hasUncommittedChange"), cell(IDLE, ["commitBlock", "undoLastUnit"])),
    choice(
      cell(IDLE, ["commitCell", "endTableSession", "undoJustCommitted"], "hasUncommittedChange"),
      cell(IDLE, ["commitCell", "endTableSession", "undoLastUnit"]),
    ),
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  // Spec: INV-59 (a).
  // Why: In the block editor Undo is the browser's while its text is changed, because the typing an Undo took back can come again (ruling M5, 2026-10-24).
  undoKeyPressedInEditor: transitions(null, null, cell(IDLE, ["commitBlock", "undoLastUnit"], "hasNoChange"), null, null, null),
  // Spec: INV-80.
  // Why: Owner ruling S6: in edit mode the primary + F opens Find, also from the block editor, and elsewhere the browser's find stays.
  findKeyPressed: transitions(null, cell(IDLE, ["openFind"]), cell(EDITING, ["openFind"]), cell(CELL, ["openFind"]), null, cell(IDLE_UNRENDERED, ["openFind"])),
  // Spec: INV-60.
  formatKeyPressed: transitions(null, null, cell(EDITING, ["runFormat"]), cell(CELL, ["runFormat"]), null, null),
  // Spec: INV-48, INV-59.
  // Why: A changed editor or cell has nothing to redo (R2), so it stays open and the redo record is kept; text in #editor is rendered as on an Undo (R3).
  redoRequested: transitions(
    null,
    cell(IDLE, ["redoLastUnit"]),
    choice(cell(EDITING, [], "hasUncommittedChange"), cell(IDLE, ["commitBlock", "redoLastUnit"])),
    choice(cell(CELL, [], "hasUncommittedChange"), cell(IDLE, ["commitCell", "endTableSession", "redoLastUnit"])),
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  // Spec: INV-33, INV-80, INV-113, INV-144, 5.11.
  commitRequested: COMMIT_CELLS,
  // Spec: 11-k.
  // Why: The document is left in every state, so a render of it that something waits for opens nothing any more.
  documentReplaced: transitions(
    cell(BROWSING, ["sendDocumentLeft"]),
    cell(IDLE, ["sendDocumentLeft"]),
    cell(IDLE, ["sendDocumentLeft", "discardBlockEditor"]),
    cell(IDLE, ["sendDocumentLeft", "discardCell", "endTableSession"]),
    cell(BROWSING_UNRENDERED, ["sendDocumentLeft"]),
    cell(IDLE_UNRENDERED, ["sendDocumentLeft"]),
  ),
  documentCleared: transitions(
    cell(BROWSING, ["sendDocumentLeft"]),
    cell(BROWSING, ["sendDocumentLeft", "hidePalette"]),
    cell(BROWSING, ["sendDocumentLeft", "discardBlockEditor", "hidePalette"]),
    cell(BROWSING, ["sendDocumentLeft", "discardCell", "endTableSession", "hidePalette"]),
    cell(BROWSING_UNRENDERED, ["sendDocumentLeft"]),
    cell(BROWSING_UNRENDERED, ["sendDocumentLeft", "hidePalette"]),
  ),
  viewSwitchedToCode: transitions(
    cell(BROWSING, ["sendDocumentLeft"]),
    cell(BROWSING, ["sendDocumentLeft", "hidePalette"]),
    cell(BROWSING, ["sendDocumentLeft", "discardBlockEditor", "hidePalette"]),
    cell(BROWSING, ["sendDocumentLeft", "discardCell", "endTableSession", "hidePalette"]),
    cell(BROWSING_UNRENDERED, ["sendDocumentLeft"]),
    cell(BROWSING_UNRENDERED, ["sendDocumentLeft", "hidePalette"]),
  ),
  fullRenderRequested: transitions(
    cell(BROWSING, ["enqueueFullRender"]),
    cell(IDLE, ["enqueueFullRender"]),
    cell(IDLE, ["commitBlock", "enqueueFullRender"]),
    cell(IDLE, ["commitCell", "endTableSession", "enqueueFullRender"]),
    cell(BROWSING_UNRENDERED, ["enqueueFullRender"]),
    cell(IDLE_UNRENDERED, ["enqueueFullRender"]),
  ),
  editorFocused: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"]), null, null),
  // Spec: 5.7 (5), INV-30, 11-l.
  // Why: The commit before it failed, so what is typed into #editor would take the place of the open text.
  inputBesideEditCame: transitions(null, null, cell(EDITING, ["focusOpenEdit"]), cell(CELL, ["focusOpenEdit"]), null, null),
  previewDoubleClicked: transitions(
    // Why: With the palette shown, the double click opens what a tap there opens, also a table not editable by cell (owner ruling Q-c).
    cell(IDLE, ["clearSelection", "showPalette", "sendTargetTapped"]),
    null,
    null,
    null,
    // Why: Wherever the double click is, on a blank area too.
    cell(IDLE_UNRENDERED, ["clearSelection", "showPalette", "renderFromEditor", "showToast"]),
    null,
  ),
  // Spec: INV-52.
  // Summary: While editing, the machine shall commit the editor first as a change of its own and then put the block in where planned, and a place that refuses keeps the editor open and tells why.
  blockInsertRequested: transitions(
    null,
    cell(IDLE, ["insertBlock"]),
    choice(cell(IDLE, ["commitBlock", "insertBlock"], "canInsertBlock"), cell(EDITING, ["showInsertRefusedToast"])),
    null,
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  // Spec: INV-73.
  // Why: Owner ruling B1: an open editor or cell is committed first as a change of its own, then an empty editor opens in that gap; what is typed goes in as a new block when it is committed, and an empty one changes nothing.
  gapInsertRequested: transitions(
    null,
    cell(EDITING, ["resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  // Spec: INV-74, INV-45.
  // Why: Owner rulings D1 to D14: the blocks a selection touches in the preview are deleted, cut or copied as a whole; a delete or a cut is one unit, and with an unrendered #editor nothing happens but the full render.
  // Why: A copy changes nothing, so it copies what is on screen.
  blockRangeDeleteRequested: transitions(
    null,
    cell(IDLE, ["deleteBlockRange"]),
    null,
    null,
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  blockRangeCutRequested: transitions(
    null,
    cell(IDLE, ["cutBlockRange"]),
    null,
    null,
    null,
    cell(IDLE_UNRENDERED, ["renderFromEditor", "showToast"]),
  ),
  blockRangeCopyRequested: transitions(null, cell(IDLE, ["copyBlockRange"]), null, null, null, cell(IDLE_UNRENDERED, ["copyBlockRange"])),
  // Spec: INV-52, 11-k.
  // Why: Text typed into #editor since the insert is what the user does now, so nothing opens over it.
  // Why: The math boxes open nothing so that they are seen drawn, and only get the least scroll that shows the first inserted block.
  insertedBlockRendered: transitions(
    null,
    choice(
      cell(IDLE, ["revealInsertedBlock"], "isShowOnlyTarget"),
      cell(CELL, ["startTableSession", "openCell", "revealOpened"], "isCellTarget&&isCellEditableTable"),
      cell(EDITING, ["openTableSourceWithToast", "revealOpened"], "isCellTarget&&isSourceOnlyTable"),
      cell(EDITING, ["openBlockEditor", "revealOpened"]),
    ),
    null,
    null,
    null,
    null,
  ),
  // Spec: INV-45, 11-l.
  // Why: The focus into #editor closes an open editor or cell first (editorFocused), so one is open here only when a program puts text into #editor before its focus.
  topEditorChanged: transitions(
    cell(BROWSING_UNRENDERED, []),
    cell(IDLE_UNRENDERED, []),
    cell(IDLE_UNRENDERED, ["commitBlock"]),
    cell(IDLE_UNRENDERED, ["commitCell", "endTableSession"]),
    null,
    null,
  ),
  topEditorMatched: transitions(null, null, null, null, cell(BROWSING, []), cell(IDLE, [])),
});

/**
 * Spec: INV-64, 11-c.
 * @purity pure
 * @param guard - hasNextCell, hasPreviousCell or hasCellBelow
 */
function moveCellTransition(guard: string): ReadonlyArray<Transition> {
  return choice(
    cell(CELL, ["commitCell", "moveToCell", "openCell"], `${guard}&&canKeepTableId`),
    cell(IDLE, ["commitCell", "endTableSession", "showTableEditEndedToast"], `${guard}&&isTableIdLost`),
  );
}

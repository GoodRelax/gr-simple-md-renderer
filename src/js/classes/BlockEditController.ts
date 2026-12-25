import { isTextOfDocument } from "../textOwner.ts";
import { CONFIG } from "../config.ts";
import MarkdownBlockModel from "./MarkdownBlockModel.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import InvisibleCharOverlay from "./InvisibleCharOverlay.ts";
import EventTimer from "./EventTimer.ts";
import TableCellEditor from "./TableCellEditor.ts";
import ClipboardLink from "./ClipboardLink.ts";
import BlockGapInsert from "./BlockGapInsert.ts";
import BlockRangeSelection from "./BlockRangeSelection.ts";
import BlockCaretMap from "./BlockCaretMap.ts";
import { sourceOffsetFor } from "../caretMatching.ts";
import { EDITOR_PADDING_PROPS, EDITOR_TEXT_PROPS } from "../editorTextStyle.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { cell, row, choice, selectCell } from "../stateTable.ts";
import { isImeKey, isBeyondDragThreshold, isPointerlessClick } from "../utils.ts";
import { spellWordsOf } from "../spellWords.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { keepTextFromBrowser } from "../unkeptText.ts";
import type { InlineLink, InlineOp } from "./InlineRuns.ts";
import EventDispatcher from "./EventDispatcher.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press, WorkFailed } from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";
import type { CapturedAnchor } from "./RendererOrchestrator.ts";
import type { TableEntry, Transition } from "../stateTable.ts";
import type MarkdownRenderer from "./MarkdownRenderer.ts";
import type ScrollMemento from "./ScrollMemento.ts";
import type { BlockGapHost, GapTarget } from "./BlockGapInsert.ts";
import type { BlockRange, BlockRangeHost } from "./BlockRangeSelection.ts";
import type { LeafTableReader, Lexer, TextEdit } from "./MarkdownTextOps.ts";
import type { TableOperation } from "./TableCellEditor.ts";
import type { DocumentToken } from "../documentTokens.ts";

type PlaceAnchor = { offsetTop: number } | null;

type TappedPlace = { wrapper: Element; anchor: PlaceAnchor };

type TextPlace = { count: number; isAfterSpace: boolean; lineOffset: number; index: number; text: string };

type EmptyTarget = { kind: "empty"; id?: undefined };

type NoneTarget = { kind: "none"; id?: undefined };

type BlockTarget = {
  kind: "block";
  id: number;
  textPlace?: TextPlace | null;
  place?: TappedPlace | null;
  /** Summary: The caret shall go to the end of the first caretAfterLines lines. */
  caretAfterLines?: number;
};

type CellTarget = {
  kind: "cell";
  id: number;
  row: number;
  col: number;
  caret?: { x: number; y: number; top?: number | null } | null;
  selectsAll?: boolean;
  place?: TappedPlace | null;
};

type TableSourceTarget = { kind: "tableSource"; id: number; place?: TappedPlace | null };

type TableMarginTarget = { kind: "tableMargin"; id: number };

type InsertTarget = { kind: "insert"; raw: string; opens: "cell" | "source" | "none"; id?: undefined };

/** Summary: The target shall be an inserted block that opens nothing and is only brought into view. */
type ShowOnlyTarget = { kind: "showOnly"; id: number };

/** Summary: The target shall carry the copy event when the browser started the copy, so that the source goes into it. */
type RangeTarget = BlockRange & { id?: undefined; copyEvent?: ClipboardEvent };

type TableOperationTarget = { op: TableOperation; kind?: undefined; id?: undefined };

type FormatTarget = { kind: "format"; command: "bold" | "italic"; id?: undefined };

/** Summary: The type shall name the inputs that the block editor takes (5.11). */
export type BlockEditInputEvent =
  | "escapePressed"
  | "findKeyPressed"
  | "undoRequested"
  | "redoRequested"
  | "undoKeyPressedInEditor"
  | "formatKeyPressed"
  | "cellBelowRequested"
  | "tableOperationRequested"
  | "blockRangeCopyRequested"
  | "blockRangeCutRequested"
  | "blockRangeDeleteRequested"
  | "editorFocused"
  | "inputBesideEditCame";

export type BlockEditTarget =
  | EmptyTarget
  | NoneTarget
  | BlockTarget
  | CellTarget
  | TableSourceTarget
  | TableMarginTarget
  | GapTarget & { id?: undefined }
  | InsertTarget
  | ShowOnlyTarget
  | RangeTarget
  | FormatTarget
  | TableOperationTarget;

type BlockIdTarget = BlockTarget | CellTarget | TableSourceTarget | TableMarginTarget;

type PlacedTarget = BlockTarget | CellTarget | TableSourceTarget;

type BlockLinkTarget = { kind: "block"; blockId: number | null; generation: number; start: number; end: number };

/** Summary: The type shall hold what opens once a render is done, an inserted block or the empty first block, and the model it is in. */
type RenderWait =
  | { kind: "insertedBlock"; blockId: number; model: MarkdownBlockModel; target: InsertTarget }
  | { kind: "emptyBlock"; model: MarkdownBlockModel };

type OpenEditor = {
  documentId: number | null;
  textarea: HTMLTextAreaElement;
  wrapper: Element;
  blockId: number | null;
  blockType: string | null;
  original: string;
  savedNodes: ChildNode[];
  overlay: InvisibleCharOverlay | null;
  gap: { afterBlockId: number | null } | null;
  isStyleMatched: boolean;
  scrolls: { last: () => number; stop: () => void } | null;
  fitted: string | null;
  fittedWidth: number | null;
};

/**
 * Spec: 11-c.
 * Summary: The type shall hold what the actions of one transition share: what the event brought, what was so before the first action, and what one action leaves for the next.
 */
type Crossing = {
  readonly next: Transition;
  readonly target: BlockEditTarget | null;
  resolved: BlockEditTarget | null;
  readonly move: CellTarget | null;
  readonly modelBefore: MarkdownBlockModel | null;
  readonly tapped: TappedPlace | null;
  committed: ReturnType<BlockEditController["_commitBlock"]>;
};

type ActionRun = (crossing: Crossing) => void;

type BlockEditSpelling = {
  peek: () => { isKnown: (word: string, ignored?: ReadonlySet<string>) => boolean } | null;
  load: () => Promise<unknown>;
  lex: (text: string) => DocumentToken[];
  ignored: ReadonlySet<string>;
};

type BlockEditHost = {
  turn: EventTurn;
  showPalette: (failed: () => void) => void;
  hidePalette: (failed: () => void) => void;
  isPaletteNode: (node: EventTarget | null) => boolean;
  renderFromEditor: () => void;
  onEditorInput: () => void;
  onEditStateChanged: () => void;
  onCommitFailed: () => void;
  showToast: (message: string) => void;
  openFind: () => void;
  runFormat: (command: "bold" | "italic") => void;
  writeClipboardNow: (text: string, copyEvent?: ClipboardEvent | null) => boolean;
  writeClipboardAsync: (text: string) => Promise<boolean>;
  isApple?: boolean;
  spelling?: BlockEditSpelling | null;
};

/**
 * Spec: INV-114 (3).
 * Summary: In the set, null shall stand for an editor with no type (a gap, an empty document).
 */
const SPELL_BLOCK_TYPES = new Set([null, "paragraph", "heading", "list", "blockquote", "table"]);

const BROWSING = "browsingPreview";
const IDLE = "editModeIdle";
const EDITING = "editingBlock";
const CELL = "editingCell";
// Spec: INV-45, 11-c.
// Summary: The two states shall stand for BROWSING and IDLE while #editor holds text of the user that is not rendered yet.
const BROWSING_UNRENDERED = "browsingWithUnrenderedEditor";
const IDLE_UNRENDERED = "editModeIdleWithUnrenderedEditor";
const BROWSING_STATES = new Set([BROWSING, BROWSING_UNRENDERED]);
const IDLE_STATES = new Set([IDLE, IDLE_UNRENDERED]);

// Spec: INV-64.
// Summary: The map shall turn each INV-64 event into the direction that TableCellEditor.neighbour() takes.
const MOVE_EVENTS: Readonly<Record<string, "next" | "previous" | "below" | undefined>> = { nextCellRequested: "next", previousCellRequested: "previous", cellBelowRequested: "below" };
// Spec: INV-46.
// Summary: PLACED_KINDS shall list the taps whose block keeps its place on screen when an editor above it closes first, and OPENING_ACTIONS the actions that open that block or its table.
const PLACED_KINDS: Set<string | undefined> = new Set(["block", "cell", "tableSource"]);
const OPENING_ACTIONS = new Set(["openBlockEditor", "startTableSession", "openTableSourceWithToast", "sendTargetTapped"]);
// Spec: INV-57.
// Summary: The map shall give the event that opens what was double-clicked, by the kind of the target; a kind that is not here opens nothing.
const TAP_EVENTS: Readonly<Record<string, string | undefined>> = { cell: "cellTapped", block: "blockTapped", empty: "blockTapped" };
const CELL_ACTIONS = new Set(["openCell", "commitCell", "discardCell", "endTableSession"]);
// Spec: INV-74.
const RANGE_MESSAGES = CONFIG.messages.blockRange;
const RANGE_EVENTS: Record<string, string> = { delete: "blockRangeDeleteRequested", cut: "blockRangeCutRequested", copy: "blockRangeCopyRequested" };
// Spec: INV-40.
// Summary: The constant shall be a line height of "normal" as a multiple of the font size, about what browsers use.
const NORMAL_LINE_HEIGHT = 1.2;

// Spec: INV-29.
// Why: The list is kept as written in the spec, because user HTML may contain the same classes and roles, and they stay excluded; the editor and the palette are recognized by reference.
// Why: A text field works by the press (it takes the focus), the others by the click that follows it (INV-30).
const CLICK_CONTROL_SELECTOR = ["a", "button", "summary", "[role=button]", ".external-image-placeholder", ".plantuml-pending", ".diagram-copy-btn"].join(", ");
const OPEN_EXCLUDED_SELECTOR = `${CLICK_CONTROL_SELECTOR}, input, textarea, select`;

/**
 * Spec: INV-30.
 * Summary: The function shall return true when the control is the pressed one, or the one a redraw during the press made in its place: a link with the same address, or an equal element.
 * Why: A pressed control that is still on the page is known by itself, so another link with its address does not stand in for it.
 * @purity semi-pure-mutable
 */
function isPressedElement(control: Element, pressed: Element | null): boolean {
  if (control === pressed) return true;
  if (!pressed || pressed.isConnected) return false;
  const address = linkAddressOf(control);
  return address === null ? control.isEqualNode(pressed) : address === linkAddressOf(pressed);
}

/**
 * Why: A link in a diagram is drawn with ids of its own each time, so the address, not the element, tells it.
 * @purity semi-pure-mutable
 */
function linkAddressOf(control: Element): string | null {
  return control.getAttribute("href") ?? control.getAttribute("xlink:href");
}

// Why: A press of the middle button ends in auxclick.
const CLICK_TYPES = ["click", "auxclick"];

// Why: When the browser starts to drag a pressed link, Chromium and Firefox send pointercancel, and WebKit sends dragstart and no pointer event after it.
const PRESS_LOST_TYPES = ["pointercancel", "dragstart"];

// Spec: INV-83, 5.14.13.
// Summary: Each entry shall name the selectors of the rendered element a block editor takes its text style from (the first that matches), the element whose margins it takes, and whether it takes its padding too (a code block's).
// Summary: A block type that is not here (a table's source, math, a diagram, HTML) shall keep the monospace.
const MATCHED_TEXT: Record<string, { text: string[]; box: string; padding?: boolean }> = {
  paragraph: { text: ["p"], box: "p" },
  heading: { text: ["h1, h2, h3, h4, h5, h6"], box: "h1, h2, h3, h4, h5, h6" },
  list: { text: ["li"], box: "ul, ol" },
  blockquote: { text: ["blockquote p", "blockquote"], box: "blockquote" },
  code: { text: ["pre code", "pre"], box: "pre", padding: true },
};

// Spec: INV-57.
// Why: A double click here keeps its own meaning, the zoom reset of a diagram.
const DIAGRAM_SELECTOR = [".mermaid", ".plantuml-wrapper", ".plantuml-diagram", ".plantuml-pending"].join(", ");

const STATES = [BROWSING, IDLE, EDITING, CELL, BROWSING_UNRENDERED, IDLE_UNRENDERED];
/** @purity pure */
const transitions = (...cells: (TableEntry | null)[]) => row(STATES, cells);

// Spec: 11-c, 11-k.
// Summary: The map shall give for each guard that is the opposite of another the guard it is the opposite of.
// Why: The alternatives of one pair (a state and an event) must not overlap, so each names its whole condition and none relies on the order.
const OPPOSITE_GUARDS: Readonly<Record<string, string>> = Object.freeze({
  isSourceOnlyTable: "isCellEditableTable",
  isInOtherTable: "isInSessionTable",
  isTableIdLost: "canKeepTableId",
  isAwaitedBlockGone: "isAwaitedBlockCurrent",
  hasNoChange: "hasUncommittedChange",
  isInLastSourceRow: "hasSourceRowBelow",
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
  // Why: The document that [Edit] on the start screen began may not be there (its question was answered with Cancel).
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
  pointerPressedOutside: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"]), null, null),
  // Spec: INV-28, INV-74.
  // Why: Esc applies and closes (owner ruling D1) and Ctrl+Z then takes it back; a block range is taken away first (owner ruling D14).
  escapePressed: transitions(
    null,
    choice(cell(IDLE, ["clearBlockRange"], "hasBlockRange"), cell(BROWSING, ["hidePalette"])),
    // Why: An Esc that ends a conversion is taken too, so that it closes no window of the page.
    choice(cell(IDLE, ["commitBlock"], "isImeIdle"), cell(EDITING, [])),
    choice(cell(IDLE, ["commitCell", "endTableSession"], "isImeIdle"), cell(CELL, [])),
    null,
    choice(cell(IDLE_UNRENDERED, ["clearBlockRange"], "hasBlockRange"), cell(BROWSING_UNRENDERED, ["hidePalette"])),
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
  // Spec: INV-33, INV-80, INV-113.
  // Why: A save, a replace of Find and a suggestion of Spelling read the document right after it.
  commitRequested: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"]), null, null),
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

const NOT_WAITING = "notWaiting";
const WAITING_FOR_INSERTED = "waitingForInsertedBlock";
const WAITING_FOR_EMPTY = "waitingForEmptyBlock";
const WAIT_STATES = [NOT_WAITING, WAITING_FOR_INSERTED, WAITING_FOR_EMPTY];
/** @purity pure */
const waitTransitions = (...cells: (TableEntry | null)[]) => row(WAIT_STATES, cells);

/**
 * Spec: 11-k, INV-52, INV-31.
 * Why: What opens after an insert or in a new empty document is on the page only after the render, and only the latest of them opens.
 * Why: No event stands for a failed render, because the render queue of RendererOrchestrator settles all the same (INV-121).
 */
export const renderWaitStateMachine: Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>> = Object.freeze({
  insertRenderStarted: waitTransitions(
    cell(WAITING_FOR_INSERTED, ["keepWait"]),
    cell(WAITING_FOR_INSERTED, ["keepWait"]),
    cell(WAITING_FOR_INSERTED, ["keepWait"]),
  ),
  emptyRenderStarted: waitTransitions(
    cell(WAITING_FOR_EMPTY, ["keepWait"]),
    cell(WAITING_FOR_EMPTY, ["keepWait"]),
    cell(WAITING_FOR_EMPTY, ["keepWait"]),
  ),
  renderFinished: waitTransitions(
    null,
    choice(
      cell(NOT_WAITING, ["dropWait", "sendInsertedBlockRendered"], "isLatestWait&&isAwaitedBlockCurrent"),
      cell(NOT_WAITING, ["dropWait"], "isLatestWait&&isAwaitedBlockGone"),
    ),
    choice(
      cell(NOT_WAITING, ["dropWait", "sendEmptyBlockRendered"], "isLatestWait&&isAwaitedBlockCurrent"),
      cell(NOT_WAITING, ["dropWait"], "isLatestWait&&isAwaitedBlockGone"),
    ),
  ),
  // Why: The old render can take seconds, and the one-key shortcuts must not wait for it.
  documentLeft: waitTransitions(null, cell(NOT_WAITING, ["dropWait"]), cell(NOT_WAITING, ["dropWait"])),
  // Spec: INV-52, 5.11.
  // Why: The cell, the source or the empty block opens only after the render, so a letter typed for it before that must not run a one-key shortcut of the page (owner ruling D5).
  // Why: Outside edit mode nothing opens; the wait itself stays, because [Edit] can come back before the render ends.
  oneKeyPressed: waitTransitions(null, cell(WAITING_FOR_INSERTED, [], "isInEditMode"), cell(WAITING_FOR_EMPTY, [], "isInEditMode")),
});

/**
 * Spec: 5.14.6, 11-c, INV-45, INV-74 (4), INV-62, INV-65.
 * Why: The editor element never leaves this class; text and selection go through getSelectionRange() and applyTextEdit() (LoD).
 */
export default class BlockEditController {
  declare preview: HTMLElement;
  declare orchestrator: RendererOrchestrator;
  declare blockLocator: MarkdownRenderer;
  declare scrollMemento: ScrollMemento;
  declare host: BlockEditHost;
  declare createOverlay: (textarea: HTMLTextAreaElement, options: ConstructorParameters<typeof InvisibleCharOverlay>[1]) => InvisibleCharOverlay;
  declare _currentBlockEditState: string;
  declare _editor: OpenEditor | null;
  declare _lexers: (ReturnType<RendererOrchestrator["textLexers"]> & { leafTableOf: LeafTableReader }) | null;
  declare _press: {
    pointerId: number;
    x: number;
    y: number;
    pointerType: string;
    outside: boolean;
    target: BlockEditTarget | null;
  } | null;
  declare _pressedControl: Element | null;
  declare _isCommitDueAtClick: boolean;
  declare _onClick: (e: MouseEvent) => void;
  declare _isComposing: boolean;
  declare _spellTimer: EventTimer;
  declare _lastOpenedBlockId: number | null;
  declare _editEvents: EventDispatcher<string, BlockEditTarget>;
  declare _waitEvents: EventDispatcher<string, RenderWait>;
  declare _insertPlans: WeakMap<object, ReturnType<typeof MarkdownTextOps.planBlockInsert>>;
  declare _currentRenderWaitState: string;
  declare _latestWait: RenderWait | null;
  declare editGeneration: number;
  declare _onPointerDown: (e: PointerEvent) => void;
  declare _onPointerUp: (e: PointerEvent) => void;
  declare _onPointerCancel: () => void;
  declare _onMouseDown: (e: MouseEvent) => void;
  declare _isOpenedByTap: boolean;
  declare _onKeyDown: (e: KeyboardEvent) => void;
  declare _onInput: () => void;
  declare _onPaste: (e: ClipboardEvent) => void;
  declare _onCompositionStart: () => void;
  declare _onCompositionEnd: () => void;
  declare _cells: TableCellEditor;
  declare _gaps: BlockGapInsert;
  declare _ranges: BlockRangeSelection;
  declare _actionRuns: Map<string, ActionRun>;
  declare _laterRuns: Map<string, ActionRun>;

  /**
   * @param orchestrator - model and commits
   * @param blockLocator - block wrappers by reference
   * @param scrollMemento - anchor on open (INV-46)
   * @param createOverlay - INV-70
   * @param createGaps - INV-73
   * @param createRanges - INV-74
   * @purity non-pure
   */
  constructor(
    preview: HTMLElement,
    orchestrator: RendererOrchestrator,
    blockLocator: MarkdownRenderer,
    scrollMemento: ScrollMemento,
    host: BlockEditHost,
    createOverlay: (textarea: HTMLTextAreaElement, options: ConstructorParameters<typeof InvisibleCharOverlay>[1]) => InvisibleCharOverlay = (textarea, options) => new InvisibleCharOverlay(textarea, options),
    createGaps: (gapHost: BlockGapHost) => BlockGapInsert = (gapHost) => new BlockGapInsert(preview, blockLocator, gapHost),
    createRanges: (rangeHost: BlockRangeHost) => BlockRangeSelection = (rangeHost) => new BlockRangeSelection(preview, blockLocator, rangeHost, { isApple: Boolean(host.isApple) }),
  ) {
    this.preview = preview;
    this.orchestrator = orchestrator;
    this.blockLocator = blockLocator;
    this.scrollMemento = scrollMemento;
    this.host = host;
    this.createOverlay = createOverlay;
    this._currentBlockEditState = BROWSING;
    this._editor = null;
    this._lexers = null;
    this._press = null;
    this._isComposing = false;
    // Spec: INV-114 (1).
    // Summary: The field shall start the check of the spelling after a typing pause.
    // Why: The check is no transition of a state machine, so it is work of its own in the queue.
    /** @purity non-pure */
    this._spellTimer = new EventTimer(this.host.turn, () => this.host.turn.add(() => this.refreshSpelling()));
    this._lastOpenedBlockId = null;
    this._editEvents = new EventDispatcher(host.turn, (event: string, target: BlockEditTarget | null) => this._step(event, target)); // Spec: 11-c.
    this._waitEvents = new EventDispatcher(host.turn, (event: string, wait: RenderWait | null) => this._stepRenderWait(event, wait)); // Spec: 11-k.
    this._insertPlans = new WeakMap(); // Spec: INV-52.
    this._currentRenderWaitState = NOT_WAITING; // Spec: 11-k.
    this._latestWait = null; // Summary: The field shall hold what the latest render opens, or null when none is waited for.
    this.editGeneration = 0; // Spec: INV-69.
    this._isOpenedByTap = false; // Spec: INV-131.
    this._pressedControl = null; // Summary: The field shall hold what the last press was on, when it works by a click (CLICK_CONTROL_SELECTOR), or null.
    this._isCommitDueAtClick = false; // Summary: The field shall be true while a press on such a control waits for its click to commit the open editor or cell (INV-30).
    this._actionRuns = new Map(Object.entries(this._createActionRuns()));
    this._laterRuns = new Map(Object.entries(this._createLaterRuns()));
    this._makeListeners();
    this._cells = new TableCellEditor(
      orchestrator,
      blockLocator,
      { turn: host.turn, dispatch: (event) => this.dispatch(event), onCellInput: () => this.host.onEditorInput() },
      { isApple: Boolean(host.isApple) },
    );
    this._gaps = createGaps(this._createGapHost());
    this._ranges = createRanges(this._createRangeHost());
  }

  /** @purity non-pure */
  _makeListeners() {
    /** @purity non-pure */
    this._onPointerDown = this.host.turn.entry((e: PointerEvent) => this._handlePointerDown(e));
    /** @purity non-pure */
    this._onPointerUp = this.host.turn.entry((e: PointerEvent) => this._handlePointerUp(e));
    this._onPointerCancel = this.host.turn.entry(() => this._forgetPress());
    this._onMouseDown = this.host.turn.entry((e: MouseEvent) => this._handleMouseDown(e));
    this._onClick = this.host.turn.entry((e: MouseEvent) => this._handleClick(e));
    /** @purity non-pure */
    this._onKeyDown = this.host.turn.entry((e: KeyboardEvent) => this._handleKeyDown(e));
    this._onInput = this.host.turn.entry(() => this._handleInput());
    /** @purity non-pure */
    this._onPaste = this.host.turn.entry((e: ClipboardEvent) => this._handlePaste(e));
    this._onCompositionStart = this.host.turn.entry(() => this._setComposing(true));
    this._onCompositionEnd = this.host.turn.entry(() => this._handleCompositionEnd());
  }

  /** @purity non-pure */
  _createGapHost(): BlockGapHost {
    return {
      turn: this.host.turn,
      /** @purity non-pure */
      onGapChosen: (target: GapTarget) => this.dispatch("gapInsertRequested", target),
      isSuppressed: () => this._ranges.hasRange(), // Spec: INV-74.
    };
  }

  /** @purity non-pure */
  _createRangeHost(): BlockRangeHost {
    return {
      turn: this.host.turn,
      canSelect: () => IDLE_STATES.has(this._currentBlockEditState) && !this.isEditing(),
      /** @purity non-pure */
      isPaletteNode: (node: Node) => this.host.isPaletteNode(node),
      /** @purity non-pure */
      onRangeChanged: (range: BlockRange | null) => {
        if (range) this._gaps.hide();
      },
      /** @purity non-pure */
      onActionRequested: (kind: string, range: BlockRange) => this.dispatch(RANGE_EVENTS[kind], range),
    };
  }

  // Section: state machine (11-c)

  /**
   * Spec: 11-c, 3.3.
   * Summary: The method shall queue the event and return at once.
   * @purity non-pure
   * @param target - the tapped block
   * @param then - runs when the event and all that came from it are done; what reads the committed text belongs here
   * @param failed - runs once when any of them, or then, threw
   */
  dispatch(event: string, target: BlockEditTarget | null = null, then?: () => void, failed?: WorkFailed) {
    if (!blockEditStateMachine[event]) throw new Error(`Unknown block edit event: ${event}`);
    this._editEvents.post(event, target, then, failed);
  }

  /**
   * Summary: The method shall handle one 11-c event, and change nothing for a "-" cell.
   * @purity non-pure
   */
  _step(event: string, target: BlockEditTarget | null) {
    this._workOf(event, target)?.();
  }

  /**
   * Summary: The method shall return the work of the cell for the event, or null when the state now has none.
   * @purity non-pure
   */
  _workOf(event: string, target: BlockEditTarget | null): (() => void) | null {
    // Why: The guards work the commit out already, so it can throw there too.
    const next = this._tellWhenKept(() => this._nextTransition(event, target));
    return next && (() => this._tellWhenKept(() => this._cross(next, target, event)));
  }

  /**
   * Spec: 11-c, 5.11.
   * Summary: The method shall take an input that means something in the state now.
   * @purity non-pure
   * @returns true when the input was taken
   */
  take(event: BlockEditInputEvent, target: BlockEditTarget | null = null, press: Press = {}): boolean {
    return this.host.turn.take(() => this._workOf(event, target), press);
  }

  /**
   * Spec: 11-k, INV-52.
   * Summary: The method shall take a one-key shortcut, and do nothing for it, while a block is about to open.
   * @purity non-pure
   * @returns true when the key was taken
   */
  takeOneKey(press: Press = {}): boolean {
    /** @purity non-pure */
    const find = () => this._nextWait("oneKeyPressed", null) && (() => {});
    return this.host.turn.take(find, press);
  }

  /**
   * Summary: The method shall return what the event does in the current state, or null when it changes nothing.
   * @purity non-pure
   */
  _nextTransition(event: string, target: BlockEditTarget | null): Transition | null {
    return selectCell(blockEditStateMachine[event][this._currentBlockEditState], this._createGuardEvaluator(target));
  }

  /**
   * Spec: 11-c, 11-l, INV-45.
   * Why: The text is in #editor even when the commit before it fails, so the state follows it all the same, unless the editor or the cell is still open (_enterReachedState); else a later commit would write over that text without a word.
   * Why: A commit whose new model cannot be made leaves the editor open, so the user keeps the text and can try again, or leaves it with Clear, Reload or another document, which ask first (INV-21).
   * Why: After any other error the state follows the screen, because a state that says something else refuses an insert from the palette or drops it.
   * Why: A table session with no open cell ends, because it holds the table back from every later render.
   * Why: An editor or a cell of a document that is not there any more goes, with the state that the event asked for, because its text belongs nowhere.
   * @purity non-pure
   */
  _cross(next: Transition, target: BlockEditTarget | null, event: string) {
    try {
      this._performTransition(next, target, event);
    } catch (error) {
      const isLeft = this._isEditorLeft() || this._cells.isLeft();
      if (isLeft) attemptEach([() => this._discardEditor(), () => this._cells.endSession()]);
      const isTextKept = event === "topEditorChanged";
      try {
        this._enterReachedState(isTextKept || isLeft ? next.to : this._shownState());
        if (!this.isEditing()) this._cells.endSession();
        this.host.onEditStateChanged(); // Why: The text may be in the document by now, or still in the editor, and the unsaved mark follows it.
      } catch {
        // Why: The caller gets the first error, not one of its repair.
      }
      throw error;
    }
  }

  /**
   * Spec: INV-55 (6).
   * Summary: The method shall tell whether the open editor is of a document that is not there any more.
   * @purity semi-pure-mutable
   */
  _isEditorLeft(): boolean {
    return this._editor !== null && this._editor.documentId !== this.orchestrator.getDocumentId();
  }

  /**
   * Spec: 11-c.
   * Summary: The method shall return the state that fits what is on screen after a failed transition: the open editor or cell, else in or out of the edit mode, and with the text of #editor, as before the transition.
   * Why: The palette moves after the transition only, so it is as it was.
   * @purity semi-pure-mutable
   */
  _shownState(): string {
    if (this._editor) return EDITING;
    if (this._cells.isOpen()) return CELL;
    const isUnrendered = [BROWSING_UNRENDERED, IDLE_UNRENDERED].includes(this._currentBlockEditState);
    if (BROWSING_STATES.has(this._currentBlockEditState)) return isUnrendered ? BROWSING_UNRENDERED : BROWSING;
    return isUnrendered ? IDLE_UNRENDERED : IDLE;
  }

  /**
   * Spec: INV-57, INV-29.
   * Summary: The method shall return null on the scroll bar, inside the INV-29 exclusions and the diagrams (nothing happens), and {kind: "none"} on a margin, also a table's (edit mode only).
   * @purity semi-pure-mutable
   * @param e - the dblclick (of the mouse, 5.14.6; owner ruling AQ13)
   */
  doubleClickTarget(e: MouseEvent): BlockEditTarget | null {
    const node = e.target;
    if (!(node instanceof Element) || !this.preview.contains(node)) return null;
    if (this._isScrollbarPress(e)) return null;
    if (node.closest(OPEN_EXCLUDED_SELECTOR) || node.closest(DIAGRAM_SELECTOR)) return null;
    const model = this.orchestrator.getModel();
    if (model && model.getBlocks().length === 0) return { kind: "empty" };
    const target = this._targetAt(node);
    if (target?.kind === "cell") return { ...target, caret: this._readPressPoint(target, e) };
    if (target?.kind === "block") return { ...target, textPlace: this._textPlaceOf(target, e) };
    const isOpenable = target && target.kind !== "tableSource" && target.kind !== "tableMargin";
    return isOpenable ? target : { kind: "none" };
  }

  /**
   * Spec: 5.7 (5), 11-c.
   * Summary: The method shall put the focus into the open editor or cell, and bring it into view.
   * Why: Its text could not go into the document, so the user goes on there.
   * @purity non-pure
   */
  focusOpenEdit() {
    (this._editor?.textarea ?? this._cells.openCellElement())?.focus();
  }

  /**
   * Spec: INV-59 (b).
   * @purity semi-pure-mutable
   */
  isEditorElement(node: Node | null): boolean {
    return this._editor !== null && node === this._editor.textarea;
  }

  /**
   * Spec: INV-59 (c).
   * @purity semi-pure-mutable
   */
  isCellElement(node: Node | null): boolean {
    return this._cells.isInOpenCell(node);
  }

  /**
   * Spec: INV-74.
   * Summary: The method shall read now the block range the selection makes in edit mode, {kind: "blockRange", firstId, lastId}, or null (none, not editModeIdle, or the focus in a text entry), and show nothing.
   * @purity semi-pure-mutable
   */
  readSelectedBlockRange(): BlockRange | null {
    return this._ranges.readRange();
  }

  /** @purity semi-pure-mutable */
  isEditing(): boolean {
    // Why: The editor itself decides, so a commit's onModelChanged (inside the transition) already sees the editor closed; a cell closes before its commit too.
    return this._editor !== null || this._cells.isOpen();
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   */
  cellState(): { row: number; col: number; columns: number; alignment: string; kind: string } | null {
    return this._cells.cellState();
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   */
  isEditingTable(): boolean {
    return this._editor !== null && this._editor.blockType === "table";
  }

  /**
   * Spec: INV-52.
   * @purity semi-pure-mutable
   */
  getLastOpenedBlockId(): number | null {
    return this._lastOpenedBlockId;
  }

  /**
   * Spec: INV-21.
   * @purity semi-pure-mutable
   */
  hasUncommittedChange(): boolean {
    if (this._cells.isOpen()) return this._cells.hasUncommittedChange();
    return this._editor !== null && !this._isEditorLeft() && this._editor.textarea.value !== this._editor.original;
  }

  /**
   * Spec: INV-44 (8).
   * Summary: The method shall return the text of the open editor or cell, or null when none is open.
   * @purity semi-pure-mutable
   */
  openText(): string | null {
    return this._cells.openCellElement()?.textContent ?? this._editor?.textarea.value ?? null;
  }

  /** @purity semi-pure-mutable */
  getSelectionRange(): TextEdit | null {
    if (!this._editor) return null;
    const { textarea } = this._editor as OpenEditor;
    return { text: textarea.value, selStart: textarea.selectionStart, selEnd: textarea.selectionEnd };
  }

  /**
   * Spec: 5.15.5, INV-67 (6).
   * @purity semi-pure-mutable
   */
  canFormatSelection(): boolean {
    if (this._cells.isOpen()) return this._cells.canFormatSelection();
    const range = this.getSelectionRange();
    if (!range || range.selStart === range.selEnd) return false;
    // Why: In a huge block (isHugeBlock) any selection counts, so no lexing runs here and the format checks when pressed.
    if (this._isHugeBlock()) return true;
    const { lexBlocks, leafTableOf } = this._textLexers();
    return MarkdownTextOps.canFormatRange(range.text, range.selStart, range.selEnd, lexBlocks, leafTableOf);
  }

  /**
   * Spec: INV-66, INV-67.
   * @purity non-pure
   * @returns true when the text changed
   */
  formatSelection(op: { kind: "strong" | "em" | "color"; value?: string | null }): boolean {
    if (this._cells.isOpen()) return this._cells.applyFormat(op);
    const range = this.getSelectionRange();
    if (!range) return false;
    const edit = MarkdownTextOps.formatRange(range.text, range.selStart, range.selEnd, op, this._formatContext());
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall return the link target of the open editor or cell, which the button compares by value once the clipboard has been read, or null when none is open.
   * @purity semi-pure-mutable
   */
  linkPasteTarget(): BlockLinkTarget | ReturnType<TableCellEditor["linkPasteTarget"]> {
    if (this._cells.isOpen()) return this._cells.linkPasteTarget();
    if (!this._editor) return null;
    const { textarea, blockId } = this._editor;
    return { kind: "block", blockId, generation: this.editGeneration, start: textarea.selectionStart, end: textarea.selectionEnd };
  }

  /**
   * Spec: 5.15.5, INV-67 (6).
   * Why: Owner ruling F-R1 allows a caret where a link can go in.
   * @purity semi-pure-mutable
   */
  canPasteLink(): boolean {
    if (this._cells.isOpen()) return this._cells.canPasteLink();
    const range = this.getSelectionRange();
    if (!range) return false;
    if (range.selStart !== range.selEnd) return this.canFormatSelection();
    if (this._isHugeBlock()) return false; // Why: With a caret in a huge block the place is not lexed, so the answer is false without lexing.
    return MarkdownTextOps.canInsertLink(range.text, range.selStart, this._formatContext());
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   */
  canRemoveLink(): boolean {
    if (this._cells.isOpen()) return this._cells.canRemoveLink();
    const range = this.getSelectionRange();
    if (!range) return false;
    if (this._isHugeBlock()) return range.selStart !== range.selEnd;
    return MarkdownTextOps.canRemoveLink(range.text, range.selStart, range.selEnd, this._formatContext());
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall turn the selection into a link to url, or with no selection put a link in at the caret with its text label (the clipboard's link text) or else url, selected, as an editor change (not a commit).
   * @purity non-pure
   * @returns true when the text changed
   */
  pasteLink(url: string, label: string | null): boolean {
    if (this._cells.isOpen()) return this._cells.pasteLink(url, label);
    const range = this.getSelectionRange();
    if (!range) return false;
    const op = ClipboardLink.linkOp(url) as { kind: "link"; link: InlineLink; url: string; hasStrictEnds: boolean };
    const context = this._formatContext();
    const edit =
      range.selStart === range.selEnd
        ? // Summary: The link shall take the clipboard's text, or the URL when that text cannot go in as written.
          (MarkdownTextOps.insertLink(range.text, range.selStart, label || op.url, op.link, context) ??
          (label && label !== op.url ? MarkdownTextOps.insertLink(range.text, range.selStart, op.url, op.link, context) : null))
        : MarkdownTextOps.formatRange(range.text, range.selStart, range.selEnd, op, context);
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * Spec: INV-69.
   * @purity non-pure
   * @returns true when the text changed
   */
  removeLink(): boolean {
    if (this._cells.isOpen()) return this._cells.removeLink();
    const range = this.getSelectionRange();
    if (!range) return false;
    const edit = MarkdownTextOps.removeLink(range.text, range.selStart, range.selEnd, this._formatContext());
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * Spec: 5.15.5, INV-51, INV-71.
   * Why: Only the place is checked with one inline lexing, and a huge block is not lexed.
   * @purity semi-pure-mutable
   */
  canInsertInlineMath(): boolean {
    if (this._cells.isOpen() || this._isHugeBlock()) return false;
    const range = this.getSelectionRange();
    if (!range) return false;
    return MarkdownTextOps.canInsertInlineMath(range.text, range.selEnd, this._formatContext());
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   * @param math - the "$...$" template
   * @returns true when the text changed
   */
  insertInlineMath(math: string): boolean {
    if (this._cells.isOpen() || this._isHugeBlock()) return false;
    const range = this.getSelectionRange();
    if (!range) return false;
    const edit = MarkdownTextOps.insertInlineMath(range.text, range.selEnd, math, this._formatContext());
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * Spec: INV-52, OS-18.
   * @purity non-pure
   */
  applyTextEdit(edit: TextEdit) {
    if (!this._editor) return;
    // Why: a value assigned without the browser fires no input event, so no wavy-line check would follow (INV-114 (1)).
    if (!this._replaceText(edit)) this._scheduleSpellCheck(CONFIG.spell.squigglePauseMs);
    this._fitHeight();
  }

  // Section: internals: guards and actions

  /**
   * Spec: INV-70.
   * Summary: The method shall return true when the open block editor holds more than CONFIG.edit.invisibleMarkMaxChars characters (owner ruling 2026-10-23).
   * Why: Its whole text is not lexed on each key or frame, so Enter is the browser's newline, and the format and link buttons are on for a selection and check when pressed.
   * @purity semi-pure-mutable
   */
  _isHugeBlock(): boolean {
    return this._editor !== null && this._editor.textarea.value.length > CONFIG.edit.invisibleMarkMaxChars;
  }

  /**
   * Why: The format buttons of a huge block (_isHugeBlock) are on without checking, so a format that cannot go in is told (owner ruling Q-f).
   * @purity semi-pure-mutable
   */
  isHugeBlock(): boolean {
    return this._isHugeBlock();
  }

  /** @purity non-pure */
  _formatContext(): { lexBlocks: Lexer; lexInline: Lexer; leafTableOf: LeafTableReader; colors: string[] } {
    const { lexBlocks, lexInline, leafTableOf } = this._textLexers();
    return { lexBlocks, lexInline, leafTableOf, colors: Object.values(CONFIG.edit.textColors).map((c) => c.light) };
  }

  /**
   * Spec: INV-51.
   * Why: The block lexing of the last text is kept, because the button states ask once per frame.
   * @purity non-pure
   */
  _textLexers() {
    if (this._lexers) return this._lexers;
    const lexers = this.orchestrator.textLexers();
    // Spec: INV-69, INV-51.
    // Why: The cache holds the last two texts, so the editor's text and a rewrite of it checked in the same frame (a link on an empty line) do not push each other out; the inline lexing works the same way, so the button states of one frame lex the inline range once and work the leaf table out once; the tokens and the tables are only read.
    /** @purity non-pure */
    const cached = <T>(lex: (src: string) => T): (src: string) => T => {
      let cache: Array<{ src: string; tokens: T }> = [];
      /** @purity non-pure */
      return (src: string) => {
        const hit = cache.find((c) => c.src === src);
        if (hit) return hit.tokens;
        const tokens = lex(src);
        cache = [{ src, tokens }, ...cache].slice(0, 2);
        return tokens;
      };
    };
    const lexBlocks = cached(lexers.lexBlocks);
    const leafTableOf = cached((src: string) => MarkdownTextOps.leafTable(src, lexBlocks(src)));
    this._lexers = { ...lexers, lexBlocks, lexInline: cached(lexers.lexInline), leafTableOf };
    return this._lexers;
  }

  /**
   * Spec: 11-c.
   * Summary: The method shall return the function that tells whether a guard of the table ("A", or "A&&B" for both) is true for this event.
   * Why: Each guard is read once per event, because canKeepTableId plans the commit (it lexes the text) and more than one alternative asks for it.
   * @purity pure
   */
  _createGuardEvaluator(target: BlockEditTarget | null): (guard: string) => boolean {
    const read: Map<string, boolean> = new Map();
    /** @purity non-pure */
    const isTrue = (name: string): boolean => {
      if (name in OPPOSITE_GUARDS) return !isTrue(OPPOSITE_GUARDS[name]);
      const value = read.get(name) ?? this._isGuardTrue(name, target);
      read.set(name, value);
      return value;
    };
    return (guard) => guard.split("&&").every(isTrue);
  }

  /**
   * Spec: 11-c.
   * @purity non-pure
   */
  _isGuardTrue(guard: string, target: BlockEditTarget | null): boolean {
    switch (guard) {
      case "isImeIdle":
        return !this._isComposing && !this._cells.isComposing();
      case "hasUncommittedChange":
        return this.hasUncommittedChange();
      case "hasDocument":
        return this.orchestrator.getModel() !== null;
      case "isCellTarget":
        return target?.kind === "cell";
      case "isShowOnlyTarget":
        return target?.kind === "showOnly";
      case "isCellEditableTable":
        return target?.kind === "cell" && this._cells.isCellEditableTable(target.id);
      case "isInSessionTable":
        return target?.kind === "cell" && target.id === this._cells.sessionBlockId();
      case "canKeepTableId":
        return this._cells.canKeepTableId((target as TableOperationTarget | null)?.op ?? null);
      case "hasNextCell":
        return this._cells.neighbour("next") !== null;
      case "hasPreviousCell":
        return this._cells.neighbour("previous") !== null;
      case "hasCellBelow":
        return this._cells.neighbour("below") !== null;
      case "isTableSource":
        return this._editor?.blockType === "table";
      case "hasSourceRowBelow":
        return this._cellBelowOffset() !== null;
      case "canApplyTableOperation":
        return Boolean((target as TableOperationTarget | null)?.op) && this._cells.canApplyOperation((target as TableOperationTarget).op);
      case "canInsertBlock":
        return this._insertPlan(target as InsertTarget).kind !== "refuse";
      case "hasBlockRange":
        return this._ranges.readRange() !== null;
      default:
        throw new Error(`Unknown block edit guard: ${guard}`);
    }
  }

  /**
   * Spec: INV-134 (4).
   * Summary: When a part of an event throws, the method shall throw the error on, and tell the host when the block or the cell that was open is open still, with a text that did not go into the document.
   * Why: Once the document has the text the operation is done, and the user sees that.
   * @purity non-pure
   */
  _tellWhenKept<Result>(part: () => Result): Result {
    const model = this.orchestrator.getModel();
    const open = this._editor ?? this._cells.openCellElement();
    try {
      return part();
    } catch (error) {
      const isStillOpen = open !== null && open === (this._editor ?? this._cells.openCellElement());
      const isLeft = this._isEditorLeft() || this._cells.isLeft(); // Why: After [Clear] or another document the user has let the text go.
      const isTextWaiting = isStillOpen && !isLeft && this.orchestrator.getModel() === model;
      if (isTextWaiting) this.host.onCommitFailed();
      throw error;
    }
  }

  /** @purity non-pure */
  _performTransition(next: Transition, target: BlockEditTarget | null, event: string) {
    const crossing = this._startCrossing(next, target, event);
    const following: (() => void)[] = []; // Why: They are queued at the end, so a transition that fails moves no other state machine.
    for (const action of next.actions) {
      if (this._laterRuns.has(action)) following.push(() => this._laterRuns.get(action)?.(crossing));
      // Why: showToast and enqueueFullRender have no run, because renderFromEditor and the caller do them.
      else this._actionRuns.get(action)?.(crossing);
    }
    // Spec: 11-c.
    // Summary: The controller shall tell the host that a cell opened or closed before the state moves on.
    if (next.actions.some((a) => CELL_ACTIONS.has(a))) this.host.onEditStateChanged();
    // Why: The state is the new one also when a part of the edit mode could not follow it, so the palette moves all the same.
    throwFirst(attemptEach([() => this._enterReachedState(next.to), () => this._queueInOrder(following)]), "the end of a transition");
  }

  /**
   * Summary: The method shall note what must be read before the first action of a transition changes the document or the layout.
   * @purity semi-pure-mutable
   */
  _startCrossing(next: Transition, target: BlockEditTarget | null, event: string): Crossing {
    const direction = MOVE_EVENTS[event];
    return {
      next,
      target,
      resolved: target,
      // Spec: INV-64.
      // Why: The next cell is found before the open cell closes, because neighbour() starts from the open cell.
      move: direction ? this._cellTarget(this._cells.neighbour(direction)) : null,
      modelBefore: this.orchestrator.getModel(),
      tapped: this._tappedPlace(next, target), // Spec: INV-46, PRT-U07.
      committed: null,
    };
  }

  /**
   * Spec: 11-c.
   * Summary: The method shall return what each action of a transition runs at once, by its name.
   * @purity non-pure
   */
  _createActionRuns(): Record<string, ActionRun> {
    return {
      /** @purity non-pure */
      commitBlock: (crossing) => {
        crossing.committed = this._commitBlock();
      },
      discardBlockEditor: () => this._discardEditor(),
      sendDocumentLeft: () => this._waitEvents.post("documentLeft"),
      /** @purity non-pure */
      resolveBlockById: (crossing) => {
        crossing.resolved = this._resolve(crossing.resolved);
      },
      openBlockEditor: ({ resolved, tapped }) => this._openBlockEditor(resolved, tapped),
      clearSelection: () => window.getSelection()?.removeAllRanges(), // Spec: INV-57.
      undoLastUnit: () => void this.orchestrator.undoLastCommit(), // Spec: INV-48 (2).
      undoJustCommitted: (crossing) => this._undoJustCommitted(crossing),
      redoLastUnit: () => void this.orchestrator.redoLastCommit(),
      startTableSession: (crossing) => this._startTableSession(crossing),
      endTableSession: () => this._cells.endSession(),
      openCell: (crossing) => this._openCell(crossing),
      commitCell: () => void this._cells.commitCell(),
      discardCell: () => this._cells.discardCell(),
      /** @purity non-pure */
      moveToCell: (crossing) => {
        crossing.resolved = crossing.move;
      },
      moveCaretToCellBelow: () => this._moveCaretToCellBelow(),
      /** @purity non-pure */
      applyTableOperation: (crossing) => {
        crossing.resolved = this._cellTarget(this._cells.applyTableOperation((crossing.target as TableOperationTarget).op));
      },
      openTableSourceWithToast: (crossing) => this._openTableSource(crossing),
      showTableEditEndedToast: () => this.host.showToast(CONFIG.messages.edit.tableEditEnded),
      insertBlock: ({ target, committed }) => this._insertBlock(target as InsertTarget, committed),
      revealInsertedBlock: ({ target }) => this.scrollMemento.reveal(this.blockLocator.getBlockElement((target as ShowOnlyTarget).id)),
      revealOpened: () => this.scrollMemento.reveal(this._editor?.textarea ?? this._cells.openCellElement()),
      showInsertRefusedToast: () => this.host.showToast(CONFIG.messages.edit.insertNotPossible),
      clearBlockRange: () => this._ranges.clearSelection(),
      copyBlockRange: ({ target }) => this._copyBlockRange(target),
      cutBlockRange: ({ target }) => this._cutBlockRange(target),
      deleteBlockRange: ({ target }) => this._deleteBlockRange(target),
    };
  }

  /**
   * Spec: 11-c, 3.3.
   * Summary: The method shall return what each action that moves another state machine runs, by its name, in the queue after the transition.
   * @purity non-pure
   */
  _createLaterRuns(): Record<string, ActionRun> {
    return {
      showPalette: () => this.host.showPalette(() => this.dispatch("paletteShowFailed")),
      hidePalette: () => this.host.hidePalette(() => this.dispatch("paletteHideFailed")),
      startEmptyDocument: ({ next }) => this._queueEmptyDocument(next),
      renderFromEditor: () => this.host.renderFromEditor(),
      sendTargetTapped: ({ target, tapped }) => this._sendTargetTapped(target, tapped),
      openFind: () => this.host.openFind(),
      runFormat: ({ target }) => this.host.runFormat((target as FormatTarget).command),
      focusOpenEdit: () => this.focusOpenEdit(),
    };
  }

  /**
   * Spec: INV-48 (1).
   * Why: Only the unit the commit of this crossing made is undone (R1).
   * @purity non-pure
   */
  _undoJustCommitted({ modelBefore }: Crossing) {
    if (this.orchestrator.getModel() !== modelBefore) this.orchestrator.undoLastCommit();
  }

  /**
   * Why: When the tapped table is gone because the commit before changed it, nothing opens.
   * @purity non-pure
   */
  _startTableSession({ resolved, tapped }: Crossing) {
    if (!resolved) return;
    const blockId = resolved.id as number;
    this._cells.startSession(blockId);
    this._lastOpenedBlockId = blockId;
    this._keepTappedPlace(tapped, blockId);
  }

  /** @purity non-pure */
  _openCell({ resolved }: Crossing) {
    if (resolved?.kind !== "cell" || this._cells.sessionBlockId() !== resolved.id) return;
    this._cells.openCell(resolved.row, resolved.col, resolved.caret ?? null, resolved.selectsAll === true);
  }

  /**
   * Why: The toast shows only when the source did open, because the table may be gone.
   * @purity non-pure
   */
  _openTableSource({ resolved, tapped }: Crossing) {
    this._openBlockEditor(resolved, tapped);
    if (this._editor) this.host.showToast(CONFIG.messages.edit.tableNotCellEditable);
  }

  /**
   * Spec: 11-c, 3.3.
   * Summary: The method shall queue the works one after another, and drop the rest after one that threw.
   * Why: Nothing opens and nothing is rendered when the palette before it could not show.
   * @purity non-pure
   */
  _queueInOrder([work, ...rest]: ReadonlyArray<() => void>) {
    if (work) this.host.turn.add(work, () => this._queueInOrder(rest));
  }

  /**
   * Spec: INV-57, INV-46.
   * Summary: The method shall send the event that opens the target, with its place on screen from before the palette showed.
   * @purity non-pure
   */
  _sendTargetTapped(target: BlockEditTarget | null, tapped: TappedPlace | null) {
    const event = TAP_EVENTS[target?.kind ?? ""];
    if (!event) return;
    this.dispatch(event, tapped ? ({ ...target, place: tapped } as BlockEditTarget) : target);
  }

  // Section: state machine (11-k)

  /**
   * Spec: INV-31, 3.3.
   * Summary: The method shall queue the start of an empty document, and go back out of the edit mode when that throws before the palette showed.
   * Why: The start is a transition of 11-i, which must not run in the middle of this one.
   * @purity non-pure
   */
  _queueEmptyDocument(transition: Transition) {
    const isEntering = transition.actions.includes("showPalette");
    this.host.turn.add(() => this._startEmptyDocument(), undefined, isEntering ? () => this.dispatch("paletteShowFailed") : undefined);
  }

  /**
   * Spec: INV-31, 11-k.
   * @purity non-pure
   */
  _startEmptyDocument() {
    const rendering = this.orchestrator.startEmptyDocument();
    this._waitForRender("emptyRenderStarted", rendering, { kind: "emptyBlock", model: this.orchestrator.getModel() as MarkdownBlockModel });
  }

  /**
   * Spec: 11-k.
   * Summary: The method shall send the start of a render that something opens after, and its end when it is done.
   * @purity non-pure
   */
  _waitForRender(started: "insertRenderStarted" | "emptyRenderStarted", rendering: Promise<void>, wait: RenderWait) {
    this._waitEvents.post(started, wait);
    const opened = wait.kind === "insertedBlock" ? "inserted" : "empty";
    rendering
      .then(this.host.turn.entry(() => this._waitEvents.post("renderFinished", wait)))
      .catch(this.host.turn.entry((error) => console.error(`Opening the ${opened} block failed:`, errorNameForLog(error)))); // Spec: CON-03.
  }

  /**
   * Spec: 11-k.
   * Why: The state moves before the actions run, so that a failed opening ends the wait too.
   * @purity non-pure
   * @param wait - what the render of this event opens; null: the event is of no render
   */
  _stepRenderWait(event: string, wait: RenderWait | null) {
    const next = this._nextWait(event, wait);
    if (!next) return;
    this._currentRenderWaitState = next.to;
    for (const action of next.actions) {
      switch (action) {
        case "keepWait":
          this._latestWait = wait;
          break;
        case "dropWait":
          this._latestWait = null; // Why: The wait holds a model, which the page would keep in memory.
          break;
        case "sendInsertedBlockRendered":
          if (wait?.kind === "insertedBlock") this.dispatch("insertedBlockRendered", BlockEditController._insertedTarget(wait.blockId, wait.target.opens));
          break;
        case "sendEmptyBlockRendered":
          this.dispatch("emptyBlockRendered", { kind: "empty" });
          break;
      }
    }
  }

  /**
   * Spec: 11-k.
   * Summary: The method shall return what the event does in the current state, or null when it changes nothing.
   * @purity semi-pure-mutable
   */
  _nextWait(event: string, wait: RenderWait | null): Transition | null {
    /** @purity semi-pure-mutable */
    const isTrue = (name: string): boolean => {
      if (name in OPPOSITE_GUARDS) return !isTrue(OPPOSITE_GUARDS[name]);
      if (name === "isInEditMode") return !BROWSING_STATES.has(this._currentBlockEditState);
      return name === "isLatestWait" ? wait === this._latestWait : this._isAwaitedBlockCurrent(wait);
    };
    return selectCell(renderWaitStateMachine[event][this._currentRenderWaitState], (guard) => guard.split("&&").every(isTrue));
  }

  /**
   * Spec: INV-52, 11-k.
   * Summary: The method shall return true when the model is the one the wait began with, and an inserted block is of the inserted kind (a whole document that could not be split is not).
   * @purity semi-pure-mutable
   */
  _isAwaitedBlockCurrent(wait: RenderWait | null): boolean {
    if (!wait || this.orchestrator.getModel() !== wait.model) return false;
    if (wait.kind === "emptyBlock") return true;
    const { opens } = wait.target;
    if (opens === "none") return true;
    const block = wait.model.getBlocks()[wait.model.findIndexById(wait.blockId)];
    return block?.type === (opens === "cell" ? "table" : "code");
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall return the target of insertedBlockRendered: the first cell with its text selected, the source with the caret at the end of its second line, or a block that is only shown.
   * @purity pure
   */
  static _insertedTarget(id: number, opens: InsertTarget["opens"]): BlockEditTarget {
    if (opens === "none") return { kind: "showOnly", id };
    return opens === "cell" ? { kind: "cell", id, row: 0, col: 0, caret: null, selectsAll: true } : { kind: "block", id, caretAfterLines: 2 };
  }

  // Section: internals: the block range (INV-74)

  /**
   * Spec: INV-74 (4).
   * Summary: The method shall give the source of the range to the host to write to the clipboard, now or else a little later through navigator.clipboard, show a check on the Copy button once written (U3) or a toast when it failed, and do nothing for ids no longer in the model.
   * @purity non-pure
   */
  _copyBlockRange(target: BlockEditTarget | null) {
    const text = this._readRangeSource(target);
    if (text === null) return;
    if (this.host.writeClipboardNow(text, target?.kind === "blockRange" ? target.copyEvent : null)) {
      this._ranges.showCopied();
      return;
    }
    /** @purity non-pure */
    void this.host.writeClipboardAsync(text).then(this.host.turn.entry((isWritten) => {
      if (isWritten) this._ranges.showCopied();
      else this.host.showToast(RANGE_MESSAGES.copyFailed);
    }));
  }

  /**
   * Spec: INV-74 (4).
   * Why: A cut deletes only when its source was written now; else its blocks stay, nothing is written later, and a toast says so (coordinator ruling 2026-10-24).
   * @purity non-pure
   */
  _cutBlockRange(target: BlockEditTarget | null) {
    const text = this._readRangeSource(target);
    if (text === null) return;
    if (this.host.writeClipboardNow(text)) this._deleteBlockRange(target);
    else this.host.showToast(RANGE_MESSAGES.cutFailed);
  }

  /**
   * Spec: INV-74 (3), INV-51.
   * Why: The scroll anchor is taken first, while the layout is clean, because taking the frame off first would lay the preview out again.
   * @purity non-pure
   */
  _deleteBlockRange(target: BlockEditTarget | null) {
    if (target?.kind === "blockRange") void this.orchestrator.deleteBlocks(target.firstId, target.lastId);
    this._ranges.clearSelection();
  }

  /** @purity semi-pure-mutable */
  _readRangeSource(target: BlockEditTarget | null): string | null {
    if (target?.kind !== "blockRange") return null;
    return this.orchestrator.readBlocksSource(target.firstId, target.lastId);
  }

  // Section: internals: insert (INV-52)

  /**
   * Spec: INV-52.
   * Why: The plan is worked out once per press (the guard, then insertBlock after the commit) and kept per target, so the guard and insertBlock share it.
   * @purity non-pure
   * @param target - the blockInsertRequested target
   */
  _insertPlan(target: InsertTarget): ReturnType<typeof MarkdownTextOps.planBlockInsert> {
    let plan = this._insertPlans.get(target);
    if (!plan) {
      let range = this.getSelectionRange();
      if (range && (this._editor as OpenEditor).gap) {
        // Spec: INV-73.
        // Why: The insert is planned on the text that the gap editor commits, which has no leading blank lines.
        const { text, lead } = BlockEditController._gapText(range.text);
        range = { text, selEnd: Math.min(Math.max(range.selEnd - lead, 0), text.length) } as TextEdit;
      }
      plan = range
        ? MarkdownTextOps.planBlockInsert(range.text, range.selEnd, (this._editor as OpenEditor).blockType, {
            ...this._textLexers(),
            maxInlineChars: CONFIG.edit.invisibleMarkMaxChars, // Spec: INV-71.
          })
        : { kind: "refuse" };
      this._insertPlans.set(target, plan);
    }
    return plan;
  }

  /**
   * Spec: INV-52, INV-46.
   * Summary: The method shall put target.raw in as one change of its own, where the plan puts it in the committed text after a commit, else after the last opened block or at the end, make the inserted block (the last one when raw has more blocks) the last opened one, and wait for its render (11-k), or do nothing without a model.
   * Summary: After a commit the plan shall cut that block in two and drop the line end spaces that no longer break a line.
   * Summary: The block at the committed block's start shall keep its place: its upper part, or the inserted block when it went above.
   * @purity non-pure
   */
  _insertBlock(
    target: InsertTarget,
    committed: { start: number; text: string; anchor: CapturedAnchor | null } | null,
  ) {
    const plan = this._insertPlans.get(target);
    let at: Parameters<RendererOrchestrator["insertBlock"]>[1] = { afterBlockId: this._lastOpenedBlockId };
    if (committed && plan) {
      const { lexBlocks } = this.orchestrator.textLexers(); // Why: The editor is closed, so its kept lexing (_textLexers) would hold a text that nobody asks for again.
      at = {
        offset: committed.start + MarkdownTextOps.insertOffset(committed.text, plan as { kind: string; line: number }),
        removeBefore: MarkdownTextOps.lineEndBreakLength(committed.text, plan as { kind: string; line: number }, lexBlocks),
        scroll: committed.anchor,
        anchorOffset: committed.start,
      };
    }
    const { rendering, blockId, lastBlockId } = this.orchestrator.insertBlock(target.raw, at);
    if (blockId === null) return;
    this._lastOpenedBlockId = lastBlockId; // Why: The next insert goes after this block, so its id is kept (review L5).
    this._waitForRender("insertRenderStarted", rendering, {
      kind: "insertedBlock",
      blockId,
      model: this.orchestrator.getModel() as MarkdownBlockModel,
      target,
    });
  }

  /**
   * Spec: 11-c, INV-134.
   * Summary: The method shall move to the state that fits what is on screen, and let the parts of the edit mode follow it, each also after one that threw.
   * Why: The state is set before the parts, so a part that stayed behind would never be tried again.
   * @purity non-pure
   */
  _enterReachedState(to: string) {
    const errors: unknown[] = [];
    const isTableLeft = to === CELL && !this._cells.isOpen() && this._cells.sessionBlockId() !== null;
    if (isTableLeft) {
      errors.push(...attemptEach([() => this._cells.endSession(), () => this.host.onEditStateChanged()])); // Spec: 11-c.
    }
    // Spec: 11-c.
    // Why: An open editor or cell is the state, whatever the event was, because in any other state its text would leave the screen with the next render.
    let next = to === EDITING || to === CELL ? IDLE : to;
    if (this._cells.isOpen()) next = CELL;
    if (this._editor) next = EDITING;
    const wasBrowsing = BROWSING_STATES.has(this._currentBlockEditState);
    const isBrowsing = BROWSING_STATES.has(next);
    this._currentBlockEditState = next;
    if (wasBrowsing && !isBrowsing) {
      // Why: The block ranges listen before the block editor does, so that a press ends the range first.
      errors.push(...attemptEach([() => this._gaps.enable(), () => this._ranges.enable(), () => this._listenToPresses(true)]));
    } else if (!wasBrowsing && isBrowsing) {
      errors.push(...attemptEach([() => this._gaps.disable(), () => this._ranges.disable(), () => this._listenToPresses(false)]));
      this._press = null;
      this._isOpenedByTap = false;
    }
    // Spec: INV-74.
    // Why: A block range exists only in editModeIdle, so an editor or a cell takes it away.
    if (next === EDITING || next === CELL) errors.push(...attemptEach([() => this._ranges.reset()]));
    throwFirst(errors, "the change of the edit state");
  }

  /** @purity non-pure */
  _listenToPresses(isOn: boolean) {
    const listen = isOn ? document.addEventListener.bind(document) : document.removeEventListener.bind(document);
    listen("pointerdown", this._onPointerDown as EventListener, true);
    listen("pointerup", this._onPointerUp as EventListener, true);
    listen("mousedown", this._onMouseDown as EventListener, true);
    for (const type of PRESS_LOST_TYPES) listen(type, this._onPointerCancel as EventListener, true);
    for (const type of CLICK_TYPES) listen(type, this._onClick as EventListener, true);
  }

  /**
   * Spec: INV-30.
   * Summary: The method shall return the tapped block's element and its place on screen before anything of the tap changed the layout, taken at pointerdown (a mouse press outside commits there) or else before the actions of the cell run, or null when the cell opens no block.
   * @purity semi-pure-mutable
   */
  _tappedPlace(next: Transition, target: BlockEditTarget | null): TappedPlace | null {
    if (!target || !PLACED_KINDS.has(target.kind)) return null;
    if (!next.actions.some((a) => OPENING_ACTIONS.has(a))) return null;
    return (target as PlacedTarget).place ?? this._placeOf((target as PlacedTarget).id);
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   * @param blockId - the table block
   */
  _keepTappedPlace(tapped: TappedPlace | null, blockId: number) {
    const wrapper = this.blockLocator.getBlockElement(blockId);
    if (!tapped || tapped.wrapper !== wrapper) return;
    this.scrollMemento.restoreAnchor(tapped.anchor, wrapper);
    this.orchestrator.retargetPendingAnchor(blockId);
  }

  /** @purity semi-pure-mutable */
  _placeOf(blockId: number): TappedPlace | null {
    const wrapper = this.blockLocator.getBlockElement(blockId);
    return wrapper ? { wrapper, anchor: this.scrollMemento.captureAnchor(wrapper) } : null;
  }

  /**
   * Spec: INV-30.
   * @purity semi-pure-mutable
   */
  _resolve(target: BlockEditTarget | null): BlockEditTarget | null {
    if (target?.kind === "gap") return this._resolveGap(target);
    if (!target || target.id === undefined) return target;
    const model = this.orchestrator.getModel();
    return model && model.findIndexById(target.id) >= 0 ? target : null;
  }

  /**
   * Spec: INV-73.
   * Summary: The method shall return the gap of a gapInsertRequested on the current model, as the block it comes after (null: before the first block) and the block after it, or null when it is gone.
   * Why: The start and the end of the document always stay; another gap follows its upper block, or else its lower one, because a commit before it may have changed either.
   * @purity semi-pure-mutable
   */
  _resolveGap(target: GapTarget): GapTarget | null {
    const model = this.orchestrator.getModel();
    const blocks = model ? model.getBlocks() : [];
    if (blocks.length === 0) return null;
    /** @purity semi-pure-mutable */
    const gap = (index: number): GapTarget => ({ kind: "gap", afterBlockId: index < 0 ? null : blocks[index].id, beforeBlockId: blocks[index + 1]?.id ?? null });
    if (target.afterBlockId === null) return gap(-1);
    const after = (model as MarkdownBlockModel).findIndexById(target.afterBlockId);
    if (after >= 0) return gap(after);
    if (target.beforeBlockId === null) return gap(blocks.length - 1);
    const before = (model as MarkdownBlockModel).findIndexById(target.beforeBlockId);
    return before >= 0 ? gap(before - 1) : null;
  }

  /**
   * Spec: INV-57, INV-62.
   * Why: The cell can move before it opens (the palette's edit-mode layout, a commit above or in the same table), and the caret point follows it.
   * @purity semi-pure-mutable
   */
  _readPressPoint(target: CellTarget, e: MouseEvent | PointerEvent): { x: number; y: number; top: number | null } {
    const cell = this.blockLocator.getTableElement(target.id)?.rows[target.row]?.cells[target.col];
    return { x: e.clientX, y: e.clientY, top: cell ? cell.getBoundingClientRect().top : null };
  }

  /**
   * Spec: INV-84.
   * Why: It is taken at the press, because the block can move before it opens, and its text is matched to the source when it opens.
   * @purity semi-pure-mutable
   */
  _textPlaceOf(target: BlockIdTarget, e: MouseEvent | PointerEvent): TextPlace | null {
    const element = this.blockLocator.getBlockElement(target.id);
    return element ? BlockCaretMap.textPlaceAtPoint(element, e.clientX, e.clientY) : null;
  }

  /**
   * Spec: INV-83.
   * Summary: The method shall return the text style (font, size, weight, line height, margins, and a code block's padding) a block editor takes from the rendered block (the body text's for a new block: an empty document, a gap), or null so that the editor keeps its monospace (style.css).
   * Why: The style comes from the rendered block, so it is read before the block's content is taken out.
   * @purity semi-pure-mutable
   */
  _matchedTextStyle(wrapper: Element, blockType: string | null, isNew: boolean): Record<string, string> | null {
    if (isNew) return BlockEditController._pickStyleProps(getComputedStyle(this.preview), EDITOR_TEXT_PROPS);
    const spec = MATCHED_TEXT[blockType as string];
    if (!spec) return null;
    let text = null;
    for (const selector of spec.text) {
      text = wrapper.querySelector(selector);
      if (text) break;
    }
    if (!text) return null;
    const box = getComputedStyle(wrapper.querySelector(spec.box) ?? text);
    return {
      ...BlockEditController._pickStyleProps(getComputedStyle(text), EDITOR_TEXT_PROPS),
      ...BlockEditController._pickStyleProps(box, ["marginTop", "marginBottom", ...(spec.padding ? EDITOR_PADDING_PROPS : [])]),
    };
  }

  /** @purity pure */
  static _pickStyleProps(style: CSSStyleDeclaration, props: ReadonlyArray<string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const prop of props) out[prop] = (style as unknown as Record<string, string>)[prop];
    return out;
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall return the top of the caret's line from the wrapper's top, or null for a long wrapping text (CONFIG.edit.caretLineMaxChars).
   * Why: caretTextLineTopIn adds a measuring copy to the page and removes it, so the method is non-pure.
   * @purity non-pure
   */
  _editorLineOffset(editor: { textarea: HTMLTextAreaElement; wrapper: Element }, offset: number): number | null {
    const { textarea, wrapper } = editor;
    const top = BlockCaretMap.caretTextLineTopIn(textarea, offset, CONFIG.edit.caretLineMaxChars);
    return top === null ? null : top + textarea.getBoundingClientRect().top - wrapper.getBoundingClientRect().top;
  }

  /** @purity semi-pure-mutable */
  _cellTarget(at: { row: number; col: number } | null): CellTarget | null {
    const id = this._cells.sessionBlockId();
    return at && id !== null ? { kind: "cell", id, row: at.row, col: at.col } : null;
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  _openBlockEditor(target: BlockEditTarget | null, tapped: TappedPlace | null = null) {
    if (!target || this._editor) return;
    const place = this._editorPlaceOf(target);
    if (!place) return;
    const { wrapper, blockId, blockType, original } = place;
    const anchor = tapped && tapped.wrapper === wrapper ? tapped.anchor : this.scrollMemento.captureAnchor(wrapper);
    // Spec: INV-83, INV-84.
    const textStyle = this._matchedTextStyle(wrapper, blockType, blockId === null);
    const textarea = BlockEditController._makeTextarea(original, textStyle);
    const savedNodes = [...wrapper.childNodes];
    wrapper.replaceChildren(textarea);
    wrapper.classList.add("md-block-editing");
    const gap = target.kind === "gap" ? { afterBlockId: target.afterBlockId } : null;
    this._editor = { ...place, documentId: this.orchestrator.getDocumentId(), textarea, savedNodes, overlay: null, gap, isStyleMatched: textStyle !== null, scrolls: null, fitted: null, fittedWidth: null };
    this._gaps.hide();
    this._isComposing = false;
    this.editGeneration++;
    if (blockId !== null) {
      this.orchestrator.holdBlock(blockId); // Why: The block of an open editor is not drawn again until it closes (ruling Q-d1).
      this._lastOpenedBlockId = blockId;
    }

    this._listenTo(textarea);
    this._fitHeight();
    this._attachOverlay(textarea, blockType);
    textarea.focus({ preventScroll: true });
    this.scrollMemento.restoreAnchor(this._placeOpeningCaret(this._editor, target, anchor), wrapper);
    // Spec: INV-40.
    // Why: This runs after the anchor, so the view is where it stays while typing.
    this._editor.scrolls = this.scrollMemento.noteScrolls();
    if (blockId !== null) this.orchestrator.retargetPendingAnchor(blockId);
    this.host.onEditStateChanged();
  }

  /**
   * Spec: INV-46, INV-73.
   * Summary: The method shall return the element an editor opens in with the block and the text it edits (no block: an empty document, a gap), after putting a gap's element on the page, or null when the target is gone.
   * @purity non-pure
   */
  _editorPlaceOf(target: BlockEditTarget): Pick<OpenEditor, "wrapper" | "blockId" | "blockType" | "original"> | null {
    if (target.kind === "empty") {
      const wrapper = this.blockLocator.getEmptyBlockElement();
      return wrapper && { wrapper, blockId: null, blockType: null, original: "" };
    }
    if (target.kind === "gap") {
      const wrapper = document.createElement("div");
      wrapper.className = "md-block md-block-gap";
      this.blockLocator.placeGapEditor(wrapper, target.afterBlockId, target.beforeBlockId);
      return { wrapper, blockId: null, blockType: null, original: "" };
    }
    const model = this.orchestrator.getModel();
    const index = model ? model.findIndexById(target.id as number) : -1;
    if (index < 0) return null;
    const block = (model as MarkdownBlockModel).getBlocks()[index];
    const wrapper = this.blockLocator.getBlockElement(block.id);
    return wrapper && { wrapper, blockId: block.id, blockType: block.type, original: MarkdownBlockModel.toEditableText(block.raw) };
  }

  /**
   * @purity non-pure
   * @param textStyle - _matchedTextStyle
   */
  static _makeTextarea(text: string, textStyle: Record<string, string> | null): HTMLTextAreaElement {
    const textarea = document.createElement("textarea");
    textarea.className = "md-block-editor";
    keepTextFromBrowser(textarea);
    textarea.spellcheck = false;
    textarea.rows = 1;
    textarea.value = text;
    textarea.style.overflowY = "hidden"; // Spec: INV-40.
    if (textStyle) Object.assign(textarea.style, textStyle);
    return textarea;
  }

  /** @purity non-pure */
  _listenTo(textarea: HTMLTextAreaElement) {
    textarea.addEventListener("keydown", this._onKeyDown);
    textarea.addEventListener("input", this._onInput);
    textarea.addEventListener("paste", this._onPaste);
    textarea.addEventListener("compositionstart", this._onCompositionStart);
    textarea.addEventListener("compositionend", this._onCompositionEnd);
  }

  /**
   * Spec: INV-52, INV-84.
   * Summary: The method shall put the caret of an editor just opened where the target wants it (after its first lines, or at the pressed place of the rendered text), and return the anchor that keeps the pressed line, or else the block, in its place on screen.
   * @purity non-pure
   * @param anchor - the block's place before it opened
   */
  _placeOpeningCaret(editor: OpenEditor, target: BlockEditTarget, anchor: PlaceAnchor): PlaceAnchor {
    const { textarea, original, blockId, blockType, isStyleMatched } = editor;
    const { caretAfterLines, textPlace } = target as BlockTarget;
    if (caretAfterLines !== undefined) {
      const end = original.split("\n").slice(0, caretAfterLines).join("\n").length;
      textarea.setSelectionRange(end, end);
      return anchor;
    }
    const canFindPressedText = textPlace && blockId !== null && isStyleMatched;
    if (!canFindPressedText) return anchor;
    // Why: The block's text is as it was at the press, the same unless a commit at that press changed this block too, and then the caret is a little off.
    const offset = sourceOffsetFor(original, textPlace.text, blockType, textPlace.count, textPlace.isAfterSpace, textPlace.index);
    textarea.setSelectionRange(offset, offset);
    const line = anchor ? this._editorLineOffset(editor, offset) : null;
    return anchor && line !== null ? { offsetTop: anchor.offsetTop + textPlace.lineOffset - line } : anchor;
  }

  /**
   * Spec: 11-c.
   * Summary: The method shall close the open editor without a commit, through each step also after one that threw.
   * @purity non-pure
   * @returns the errors of the steps
   */
  _closeEditor(): unknown[] {
    const open = this._editor;
    if (!open) return [];
    const { textarea } = open;
    this._editor = null;
    this._isComposing = false;
    this.editGeneration++;
    this._lexers = null; // Why: The kept block lexing belongs to the editor, so it is dropped when the editor closes.
    textarea.removeEventListener("keydown", this._onKeyDown);
    textarea.removeEventListener("input", this._onInput);
    textarea.removeEventListener("paste", this._onPaste);
    textarea.removeEventListener("compositionstart", this._onCompositionStart);
    textarea.removeEventListener("compositionend", this._onCompositionEnd);
    return attemptEach([
      () => this.host.turn.run(() => this._spellTimer.stop()),
      () => open.overlay?.detach(),
      () => open.scrolls?.stop(),
      () => open.wrapper.replaceChildren(...open.savedNodes),
      () => open.wrapper.classList.remove("md-block-editing"),
      () => open.gap && this.blockLocator.removeGapEditor(), // Why: Its text is in the document, so a gap editor that stayed would show it twice.
      () => this.orchestrator.releaseBlock(),
      () => this.host.onEditStateChanged(),
    ]);
  }

  /**
   * Spec: INV-21, 11-c.
   * @purity non-pure
   */
  _discardEditor() {
    throwFirst(this._closeEditor(), "the closing of the block editor");
  }

  /**
   * Spec: INV-52, 11-c.
   * Summary: The method shall close the editor, update the model, and return where the block's text is in the body now (start, and the text committed or kept) and the anchor taken, for an insert that follows, or null when no editor was open.
   * Why: The new model is made, and the body takes it, before the editor closes, so when that fails the editor stays open with what the user typed; a later error is thrown only after the rest of the commit.
   * @purity non-pure
   */
  _commitBlock(): { start: number; text: string; anchor: CapturedAnchor | null } | null {
    const open = this._editor;
    if (!open) return null;
    if (!isTextOfDocument("the block editor", open.documentId, this.orchestrator.getDocumentId())) {
      this._discardEditor();
      return null;
    }
    const { anchor, line } = this._placeOfOpen(open);
    const planned = this._planCommit(open);
    let committed = { start: planned.start, text: open.blockId === null ? "" : open.original, anchor: anchor ?? null };
    if (planned.text !== null) this.orchestrator.takePreparedBody();
    const errors: unknown[] = [];
    /** @purity non-pure */
    const takeText = () => {
      if (planned.text !== null) committed = { ...committed, ...this._applyCommit(open, planned.start, planned.text, line && anchor ? { ...anchor, line } : anchor) };
      else if (line && anchor) this._keepCaretLine(open, line, anchor);
    };
    // Why: The end of the editor is one of the steps, so when it throws the undo record is still written.
    errors.push(...attemptEach([() => void errors.push(...this._closeEditor()), takeText, () => this.orchestrator.finishTakenBody()]));
    throwFirst(errors, "the commit of a block");
    return committed;
  }

  /**
   * Spec: INV-46, INV-84.
   * Summary: The method shall return the place on screen of the open editor and of its caret's line, to be kept over the commit.
   * Why: The anchor is taken while the editor is still open and the layout is still clean, because taking it after closing forced a layout of the whole preview (~20 ms on a 1 MB document); the block's top does not move when its own content changes.
   * Why: A place that cannot be measured is left out, because the text must get into the document all the same.
   * @purity non-pure
   */
  _placeOfOpen(open: OpenEditor): { anchor: CapturedAnchor | null | undefined; line: { offset: number; sourceOffset: number } | null } {
    if (open.blockId === null && !open.gap) return { anchor: undefined, line: null };
    try {
      const anchor = this.scrollMemento.captureAnchor(open.wrapper);
      const canMeasureLine = anchor && open.blockId !== null && open.isStyleMatched;
      return { anchor, line: canMeasureLine ? this._caretLine(open) : null };
    } catch (error) {
      const { blockId } = open;
      console.error(`Measuring the place of the open editor of block ${blockId} failed:`, errorNameForLog(error)); // Spec: CON-03.
      return { anchor: null, line: null };
    }
  }

  /**
   * Spec: INV-31, INV-49, INV-73, 11-c.
   * Summary: The method shall work out where the open editor's text goes in the body and what text is committed (null: nothing changes), and have the new model made.
   * @purity non-pure
   */
  _planCommit(open: OpenEditor): { start: number; text: string | null } {
    const model = this.orchestrator.getModel();
    const typed = open.textarea.value;
    if (open.gap) {
      const start = model ? model.gapOffset(open.gap.afterBlockId) : 0;
      const text = this._textToCommit({ blockType: null, text: BlockEditController._gapText(typed).text });
      if (!model || text === "") return { start, text: null };
      this.orchestrator.prepareInsert(text, { offset: start });
      return { start, text };
    }
    const start = !model ? 0 : open.blockId === null ? this.orchestrator.getBody().length : model.startOffsetOf(open.blockId);
    const text = typed === open.original ? typed : this._textToCommit({ blockType: open.blockType, text: typed });
    const isUnchanged = text === open.original || (open.blockId === null && text.trim() === "");
    if (isUnchanged) return { start, text: null };
    if (open.blockId === null) this.orchestrator.prepareInsert(text, { afterBlockId: null });
    else this.orchestrator.prepareBlock(open.blockId, text);
    return { start, text };
  }

  /**
   * Spec: INV-31, INV-46, INV-49, INV-73.
   * @purity non-pure
   * @param start - from _planCommit
   * @returns where the text is in the body now
   */
  _applyCommit(open: OpenEditor, start: number, text: string, anchor: CapturedAnchor | null | undefined): { start: number; text: string } {
    if (open.gap) {
      const { blockId } = this.orchestrator.insertBlock(text, { offset: start, scroll: anchor ?? null });
      if (blockId === null) return { start, text: "" };
      this._lastOpenedBlockId = blockId; // Spec: INV-52.
      // Why: The text went in as typed, after the blank lines the gap needed, which are only newlines, so indexOf finds its start.
      return { start: this.orchestrator.getBody().indexOf(text, start), text };
    }
    if (open.blockId === null) {
      void this.orchestrator.insertAfter(null, text);
      return { start: this.orchestrator.getBody().length - text.length, text };
    }
    void this.orchestrator.commitBlock(open.blockId, text, anchor);
    return { start, text };
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall keep the caret's line where it was when the editor closes without a change.
   * @purity non-pure
   */
  _keepCaretLine(open: OpenEditor, line: { offset: number; sourceOffset: number }, anchor: CapturedAnchor) {
    const place = BlockCaretMap.placeOfLine(line, open.wrapper, open.original, open.blockType);
    this.scrollMemento.restoreAnchor(BlockCaretMap.anchorMovedToCaretLine({ ...anchor, line } as CapturedAnchor, open.wrapper, place), open.wrapper);
  }

  /**
   * Spec: INV-84.
   * @purity non-pure
   */
  _caretLine(editor: { textarea: HTMLTextAreaElement; wrapper: Element }): { offset: number; sourceOffset: number } | null {
    const sourceOffset = editor.textarea.selectionStart;
    const offset = this._editorLineOffset(editor, sourceOffset);
    return offset === null ? null : { offset, sourceOffset };
  }

  /**
   * Spec: INV-73.
   * Summary: The method shall return value without the leading blank lines and trailing white space of a gap editor, which belong to the gap and not to the block, and lead, the length taken off the start.
   * @purity pure
   */
  static _gapText(value: string): { text: string; lead: number } {
    const lead = (/^(?:[ \t]*\n)*/.exec(value) as RegExpExecArray)[0].length;
    return { text: value.slice(lead).trimEnd(), lead };
  }

  /**
   * Spec: INV-61, INV-71 (6), INV-73 (5).
   * Summary: The method shall return the text a changed block is committed with: a table is aligned, and in a paragraph, list or quote, or in an editor with no type (a gap editor, the empty block), line ends of spaces that make no line break go.
   * @purity semi-pure-mutable
   */
  _textToCommit(closed: { blockType: string | null; text: string }): string {
    if (closed.blockType === "table") return this.orchestrator.formatTableText(closed.text);
    if (!MarkdownTextOps.canHoldHardBreaks(closed.blockType)) return closed.text;
    // Why: The editor closes right after this, so its kept lexing (_textLexers) is not used for a text of one commit.
    const { lexFull, walkTokens, lexBlocks } = this.orchestrator.textLexers();
    return MarkdownTextOps.stripMeaninglessHardBreaks(closed.text, lexFull, walkTokens, lexBlocks);
  }

  /**
   * Spec: INV-70, INV-71.
   * @purity non-pure
   */
  _attachOverlay(textarea: HTMLTextAreaElement, blockType: string | null) {
    /** @purity non-pure */
    const lineEndMarks = (value: string) => {
      const { lexBlocks, leafTableOf } = this._textLexers();
      return MarkdownTextOps.hardBreakLines(value, lexBlocks, leafTableOf);
    };
    const overlay = this.createOverlay(textarea, {
      maxChars: CONFIG.edit.invisibleMarkMaxChars,
      maxMarks: CONFIG.edit.invisibleMarkMaxMarks,
      lineEndMarks: MarkdownTextOps.canHoldHardBreaks(blockType) ? lineEndMarks : null,
    });
    (this._editor as OpenEditor).overlay = overlay;
    overlay.attach();
    this._scheduleSpellCheck(0);
  }

  // Section: internals: pointer (INV-29, INV-30)

  /** @purity non-pure */
  _handlePointerDown(e: PointerEvent) {
    this._isOpenedByTap = false;
    const node = e.target as Node | null;
    const onGapLine = this._gaps.isLineNode(node);
    if (!onGapLine) this._gaps.hide(); // Why: A touch shows the line until the next press, so this press hides it.
    const inEditor = this._isInEditor(node) || this._cells.isInOpenCell(node);
    const inPalette = this.host.isPaletteNode(node);
    const onScrollbar = this._isScrollbarPress(e);
    // Spec: INV-30.
    // Why: While a cell is open, its table is not outside, so a press on another of its cells is a cell tap at pointerup.
    const inSessionTable = !inEditor && this._cells.isInSessionTable(node);
    const outside = !inEditor && !inPalette && !onScrollbar && !inSessionTable;
    // Spec: INV-73.
    // Summary: A touch on a gap between blocks, in the preview and not on the top bar over it, shall show its line at pointerup and open no block.
    const onPreview = node instanceof Node && this.preview.contains(node);
    const isGapTouch = outside && onPreview && !onGapLine && e.pointerType !== "mouse" && e.button === 0;
    const gap = isGapTouch ? this._gaps.gapAt(e.clientX, e.clientY) : null;
    const isMainPressOnPage = (outside || inSessionTable) && e.button === 0;
    // Why: The block id (and the cell) and its place on screen are taken now, because the layout may move before pointerup (a mouse press commits an open editor at the end of this method).
    const target = (gap ?? (isMainPressOnPage ? this._targetAt(node) : null)) as BlockEditTarget | null;
    if (target?.kind === "cell") target.caret = this._readPressPoint(target, e);
    if (target?.kind === "block") target.textPlace = this._textPlaceOf(target, e);
    // Spec: INV-46.
    const isOpen = this._editor !== null || this._cells.isOpen();
    const hasPlaceToKeep = target && outside && isOpen && PLACED_KINDS.has(target.kind);
    if (hasPlaceToKeep) (target as PlacedTarget).place = this._placeOf((target as PlacedTarget).id);
    this._press = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      pointerType: e.pointerType,
      outside,
      target,
    };
    // Spec: INV-30.
    // Why: The commit can move the control from under the pointer, and then no click comes, so the commit waits for the click; the menu button makes no click of its own.
    this._pressedControl = onPreview ? (node as Element).closest(CLICK_CONTROL_SELECTOR) : null;
    this._isCommitDueAtClick = outside && isOpen && !target && this._pressedControl !== null && e.button < 2;
    const isCommitAtPress = outside && e.pointerType === "mouse" && !this._isCommitDueAtClick;
    if (isCommitAtPress) this.dispatch("pointerPressedOutside");
  }

  /** @purity non-pure */
  _handlePointerUp(e: PointerEvent) {
    const press = this._press;
    this._press = null;
    if (!press || press.pointerId !== e.pointerId) return;
    if (this._isCommitDueAtClick) {
      // Why: The click comes before a timer. A press dragged off the control makes none, and a mouse press outside commits all the same; a finger that moved was a scroll, which commits nothing.
      /** @purity non-pure */
      if (press.pointerType === "mouse") setTimeout(this.host.turn.entry(() => this._commitAtClick()), 0);
      else if (isBeyondDragThreshold(press, { x: e.clientX, y: e.clientY })) this._isCommitDueAtClick = false;
      return;
    }
    if (isBeyondDragThreshold(press, { x: e.clientX, y: e.clientY })) return; // Why: A drag is judged at the release only.
    const isTap = press.target !== null && this._isSelectionEmpty();
    const target = press.target?.kind === "cell" ? { ...press.target, caret: { ...press.target.caret, x: e.clientX, y: e.clientY } } : press.target;
    const isEditing = this._currentBlockEditState === EDITING || this._currentBlockEditState === CELL;
    if (target?.kind === "gap") {
      // Spec: INV-73.
      // Why: An open editor or cell is committed as outside first, so the line shows where the gap is afterwards.
      /** @purity non-pure */
      const showGap = () => {
        const gap = isTap ? this._gaps.gapAt(e.clientX, e.clientY) : null;
        if (gap) this._gaps.show(gap);
      };
      if (isEditing) this.dispatch("pointerPressedOutside", null, showGap);
      else showGap();
      return;
    }
    const isOutsideTouch = isEditing && press.outside && press.pointerType !== "mouse";
    if (!isTap && !isOutsideTouch) return;
    const event = isTap ? this._eventNameForTarget(target as BlockEditTarget, isOutsideTouch) : "pointerPressedOutside";
    if (!event) return;
    /** @purity non-pure */
    const noteOpened = () => {
      this._isOpenedByTap = isTap && press.pointerType !== "mouse" && (this._editor !== null || this._cells.isOpen());
    };
    this.dispatch(event, target, noteOpened);
  }

  /**
   * Spec: INV-131.
   * Why: After a tap the browser sends a mousedown to the same point; the opened editor changed the layout, so it can land beside the editor and would take the focus away.
   * Why: Only the mousedown is stopped, not the touchend, as the click that lands in an editor is what can show the on-screen keyboard of an iPad.
   * @purity non-pure
   */
  _handleMouseDown(e: MouseEvent) {
    if (!this._isOpenedByTap) return;
    this._isOpenedByTap = false;
    const node = e.target as Node | null;
    const isBesideEditing = !this._isInEditor(node) && !this._cells.isInOpenCell(node) && !this.host.isPaletteNode(node);
    if (isBesideEditing) e.preventDefault();
  }

  /**
   * Spec: INV-30.
   * Summary: whileEditing shall name a touch tap outside the open editor or cell, which commits there.
   * @purity semi-pure-mutable
   */
  _eventNameForTarget(target: BlockEditTarget, whileEditing: boolean): string | null {
    switch (target.kind) {
      case "cell":
        return "cellTapped";
      case "tableSource":
        return "tableSourceTapped";
      case "tableMargin":
        return whileEditing ? "pointerPressedOutside" : null; // Why: Rulings W6 / M1 decided that a table's margin opens nothing.
      default:
        return whileEditing ? "otherBlockTapped" : "blockTapped";
    }
  }

  /**
   * Spec: INV-30.
   * @purity non-pure
   */
  _commitAtClick() {
    if (!this._isCommitDueAtClick) return;
    this._isCommitDueAtClick = false;
    this.dispatch("pointerPressedOutside");
  }

  /**
   * Spec: INV-30.
   * Summary: The method shall commit what waited for this click, and stop a click on a control of the preview that was not pressed.
   * Why: After a tap the browser looks up again what is under the finger, and an editor that opened or closed by the tap has moved the layout, so the click can land on a link or a button the user did not touch.
   * Why: Enter or Space on a control is a click without a press, and leaves the open editor open (INV-126 (5)).
   * @purity non-pure
   */
  _handleClick(e: MouseEvent) {
    if (isPointerlessClick(e)) return;
    this._commitAtClick();
    const node = e.target;
    if (!(node instanceof Element) || !this.preview.contains(node)) return;
    if (this._isInEditor(node) || this._cells.isInOpenCell(node)) return;
    const control = node.closest(CLICK_CONTROL_SELECTOR);
    if (!control || isPressedElement(control, this._pressedControl)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  /**
   * Why: A mouse press ends so when the browser starts to drag the link itself. The commit waits for a timer, because Chromium hangs or ends the drag when dragstart changes the page.
   * @purity non-pure
   */
  _forgetPress() {
    /** @purity non-pure */
    if (this._press?.pointerType === "mouse") setTimeout(this.host.turn.entry(() => this._commitAtClick()), 0);
    this._press = null;
  }

  /**
   * Spec: INV-29.
   * @purity semi-pure-mutable
   */
  _targetAt(node: EventTarget | null): BlockEditTarget | null {
    const isInsidePreview = node instanceof Element && this.preview.contains(node) && node !== this.preview;
    if (!isInsidePreview) return null;
    if (node.closest(OPEN_EXCLUDED_SELECTOR)) return null;
    const empty = this.blockLocator.getEmptyBlockElement();
    if (empty && empty.contains(node)) return { kind: "empty" };
    const id = this.blockLocator.findBlockIdAt(node);
    if (id === null) return null;
    const table = this.blockLocator.getTableElement(id);
    if (!table) return { kind: "block", id };
    // Spec: INV-29 (a), INV-29 (b), INV-29 (c).
    if (this.blockLocator.isTableTab(node)) return { kind: "tableSource", id };
    const at = TableCellEditor.cellPositionOf(table, node);
    return at ? { kind: "cell", id, row: at.row, col: at.col } : { kind: "tableMargin", id };
  }

  /** @purity semi-pure-mutable */
  _isInEditor(node: EventTarget | null): boolean {
    const openEditor = this._editor;
    return openEditor !== null && (node === openEditor.wrapper || openEditor.textarea.contains(node as Node | null));
  }

  /**
   * Summary: A press on the scroll bar of the preview or of the page shall be neither "outside" nor a double click on the preview.
   * @purity semi-pure-mutable
   */
  _isScrollbarPress(e: MouseEvent): boolean {
    return this.scrollMemento.isScrollbarPress(e);
  }

  /**
   * @purity semi-pure-mutable
   */
  _isSelectionEmpty() {
    const selection = window.getSelection();
    return !selection || selection.isCollapsed;
  }

  // Section: internals: editor keys and size

  /**
   * Spec: INV-28, INV-27, INV-71, INV-73 (5), INV-53.
   * Why: Nothing is done during IME composition, because the composition owns the keys.
   * @purity non-pure
   */
  _handleKeyDown(e: KeyboardEvent) {
    if (isImeKey(e) || this._isComposing) return;
    // Why: Enter with the primary modifier goes on to the page (INPUT_ROUTES), and with any other modifier it is the browser's (owner ruling Q-b).
    const isEnter = e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!e.repeat) this.dispatch("escapePressed"); // Why: A held Esc acts once (ruling Q-a).
    } else if (isEnter) {
      // Spec: INV-27, INV-71, INV-118.
      if ((this._editor as OpenEditor).blockType === "table") {
        if (!e.shiftKey) return; // Why: Enter in a table is the browser's newline (owner ruling B2).
        e.preventDefault();
        this._insertTableLineBreak();
      } else if (MarkdownTextOps.canHoldHardBreaks((this._editor as OpenEditor).blockType)) {
        this._insertBreak(e);
      }
    }
  }

  /**
   * Spec: INV-71, INV-118.
   * Summary: The method shall break the line for the preview too (Enter), or in the source only (Shift+Enter).
   * Why: A line that is not paragraph text keeps the browser's newline.
   * @purity non-pure
   */
  _insertBreak(e: KeyboardEvent) {
    if (this._isHugeBlock()) return; // Why: A huge block keeps the browser's newline (owner ruling 2026-10-23).
    const { textarea } = this._editor as OpenEditor;
    const { value, selectionStart, selectionEnd } = textarea;
    const lexers = this._textLexers();
    const edit = e.shiftKey ? MarkdownTextOps.insertSoftBreak(value, selectionStart, selectionEnd, lexers) : MarkdownTextOps.insertHardBreak(value, selectionStart, selectionEnd, lexers);
    if (!edit) return;
    e.preventDefault();
    if (!this._replaceText(edit)) this._handleInput();
  }

  /**
   * @purity non-pure
   */
  _insertTableLineBreak() {
    const { textarea } = this._editor as OpenEditor;
    const start = textarea.selectionStart;
    const text = textarea.value.slice(0, start) + textarea.value.slice(textarea.selectionEnd);
    if (!this._replaceText(MarkdownTextOps.insertTextAt(text, start, CONFIG.edit.tableLineBreak))) this._handleInput();
  }

  /**
   * Spec: INV-118 (6).
   * @purity semi-pure-mutable
   */
  _cellBelowOffset(): number | null {
    const { textarea } = this._editor as OpenEditor;
    return MarkdownTextOps.cellBelowInSource(textarea.value, textarea.selectionEnd);
  }

  /**
   * Spec: INV-118 (6), INV-40.
   * @purity non-pure
   */
  _moveCaretToCellBelow() {
    const below = this._cellBelowOffset();
    if (below === null) return;
    (this._editor as OpenEditor).textarea.setSelectionRange(below, below);
    this._fitKeepingView(true); // Why: A caret that a program moves does not take the view with it.
  }

  /**
   * Spec: INV-52, OS-18.
   * Why: Only the changed range is selected and inserted with execCommand("insertText"), because the browser puts that on the editor's own undo history; where that is refused or missing, the value is assigned instead.
   * @purity non-pure
   * @returns true when the browser inserted it (its input event has run)
   */
  _replaceText(edit: TextEdit): boolean {
    const { textarea } = this._editor as OpenEditor;
    let byBrowser = false;
    if (textarea.value !== edit.text) {
      const range = MarkdownTextOps.changedRange(textarea.value, edit.text);
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(range.start, range.end);
      let inserted = false;
      try {
        inserted = typeof document.execCommand === "function" && document.execCommand("insertText", false, range.text);
      } catch {
        inserted = false;
      }
      byBrowser = inserted && textarea.value === edit.text;
      if (!byBrowser) textarea.value = edit.text;
      this.editGeneration++; // Why: An assigned value fires no input event, so the generation moves here too.
    }
    const insertedEnd = textarea.selectionEnd;
    textarea.setSelectionRange(edit.selStart, edit.selEnd);
    textarea.focus({ preventScroll: true });
    (this._editor as OpenEditor).overlay?.refresh(); // Why: An assigned value fires no input event, so the overlay is refreshed by hand.
    // Spec: INV-40.
    // Why: The browser's input event ran with the caret after the changed range; a second Enter changes the marks of the line above, so its caret goes a line further down only here.
    const isCaretMovedOn = byBrowser && edit.selStart === edit.selEnd && insertedEnd !== edit.selEnd;
    if (isCaretMovedOn) this._fitKeepingView(true);
    return byBrowser;
  }

  /**
   * Spec: INV-50.
   * Why: The text is in the editor by now, so the unsaved mark comes also when the view could not be fitted to it.
   * @purity non-pure
   */
  _handleInput() {
    this.editGeneration++;
    const errors = attemptEach([
      () => this._fitKeepingView(),
      () => this.host.onEditorInput(),
      () => this._scheduleSpellCheck(CONFIG.spell.squigglePauseMs),
    ]);
    throwFirst(errors, "an input in a block");
  }

  /**
   * Spec: INV-114 (1).
   * Why: A key only sets the timer again, so the check runs after a pause.
   * @param pauseMs - 0: the first idle turn after the editor opened
   * @purity non-pure
   */
  _scheduleSpellCheck(pauseMs: number) {
    const spelling = this.host.spelling;
    const canCheckSpelling = spelling && this._editor && SPELL_BLOCK_TYPES.has(this._editor.blockType);
    if (!canCheckSpelling) return;
    this.host.turn.run(() => this._spellTimer.start(pauseMs)); // Why: A caller may come outside a turn (applyTextEdit after a wait).
  }

  /**
   * Spec: INV-114 (1), INV-114 (4).
   * Why: Nothing runs while an IME composes, because its end checks again.
   * Why: The dictionary runs here the first time, never in the task that opens the editor.
   * @purity non-pure
   */
  refreshSpelling() {
    const spelling = this.host.spelling;
    const editor = this._editor;
    const overlay = editor?.overlay;
    const canCheckSpelling = spelling && editor && overlay && !this._isComposing && SPELL_BLOCK_TYPES.has(editor.blockType);
    if (!canCheckSpelling) return;
    const dictionary = spelling.peek();
    if (!dictionary) {
      /** @purity non-pure */
      const again = this.host.turn.entry(() => {
        if (this._editor === editor) this.refreshSpelling();
      });
      // Spec: INV-115 (2).
      // Why: A dictionary that cannot run draws no wavy lines, and there is nothing to tell here.
      /** @purity pure */
      const noLines = () => {};
      spelling.load().then(again, noLines);
      return;
    }
    const text = editor.textarea.value;
    if (text.length > CONFIG.edit.invisibleMarkMaxChars) return;
    const ranges = spellWordsOf(text, spelling.lex)
      .filter(({ word }) => !dictionary.isKnown(word, spelling.ignored))
      .map(({ start, length }) => ({ start, length }));
    overlay.setSpellMarks(text, ranges);
  }

  /**
   * Spec: INV-40.
   * @param isCaretPlaced - the caret was put elsewhere after the input, maybe on another line
   * @purity non-pure
   */
  _fitKeepingView(isCaretPlaced: boolean = false) {
    const { scrolls } = this._editor as OpenEditor;
    // Why: The view before this input is where it was at its last scroll, because reading it now would lay out the document once more (G10).
    const before = scrolls ? scrolls.last() : null;
    const now = this._fitHeight(before);
    if (now) this._keepViewAcrossInput(before as number, { ...now, caretLineMoved: now.caretLineMoved || isCaretPlaced });
  }

  /**
   * Spec: INV-40.
   * Summary: The method shall put the view back where it was before the input and from there scroll the least that shows the caret's line, none when the line is in view.
   * Why: WebKit can move the view far off at an insert, even past the caret (the iPad, beta2: to the start of the block, and back at the next key), and Chromium's scroll anchoring moves it a line at a hard break.
   * Why: A browser can leave the view where it is at an Enter on the last line shown of a long paragraph, so the caret's line is looked for too after an input that can put the caret on another line (_fitHeight).
   * Why: A caret too far into a wrapping text to be measured keeps the browser's move, except for a view pulled back to the end, because measuring it costs a layout; layout happens only after a move or such an input.
   * @purity non-pure
   * @param before - the view's position before the input
   * @param now - its position after it,
   *   whether the browser pulled it back to its end while the editor was
   *   short (both read in the layout of the measure), and whether the
   *   input can have put the caret on another line
   */
  _keepViewAcrossInput(before: number, now: { at: number; pulled: boolean; caretLineMoved: boolean }) {
    if (Math.abs(now.at - before) < 1 && !now.caretLineMoved) return;
    const { textarea } = this._editor as OpenEditor;
    // Why: The view is read again with the new height, in the layout the caret's line is read in: when an editor made short to be measured grows again, Chromium's scroll anchoring can move the view by that height.
    const at = this.scrollMemento.readScrollTop();
    const moved = at - before;
    const isCaretInView = Math.abs(moved) < 1 && !(now.caretLineMoved && this._isPartlyOutOfView(textarea));
    if (isCaretInView) return;
    const lineTop = BlockCaretMap.caretLineTopIn(textarea, textarea.selectionEnd, CONFIG.edit.caretLineMaxChars);
    if (lineTop === null) {
      // Why: When the caret's line cannot be measured, only a view pulled back to the end is put back (ESF-1, ESF-8) and another move is the browser's.
      if (now.pulled) this.scrollMemento.restore(before);
      return;
    }
    const style = getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * NORMAL_LINE_HEIGHT;
    const top = textarea.getBoundingClientRect().top + lineTop + moved;
    const shownTop = this.scrollMemento.shownTopEdge();
    const shownBottom = this.scrollMemento.shownBottomEdge();
    let target = before;
    if (top < shownTop) target += top - shownTop;
    else if (top + lineHeight > shownBottom) target += Math.min(top + lineHeight - shownBottom, top - shownTop);
    if (Math.abs(target - at) >= 1) this.scrollMemento.restore(target);
  }

  /**
   * Spec: INV-40.
   * Why: In an editor that is in view as a whole the caret is in view too, so its line need not be measured (G10).
   * @purity semi-pure-mutable
   */
  _isPartlyOutOfView(textarea: HTMLTextAreaElement): boolean {
    const { top, bottom } = textarea.getBoundingClientRect();
    return top < this.scrollMemento.shownTopEdge() || bottom > this.scrollMemento.shownBottomEdge();
  }

  /**
   * Spec: INV-69.
   * Why: The URL is read synchronously, so no permission is needed.
   * @purity non-pure
   */
  _handlePaste(e: ClipboardEvent) {
    if (!this._editor || this._isComposing) return;
    const { textarea } = this._editor as OpenEditor;
    const { selectionStart: start, selectionEnd: end } = textarea;
    if (start === end) return;
    const options = ClipboardLink.urlOptions();
    const url = ClipboardLink.urlFromPasteEvent(e, options);
    if (!url || ClipboardLink.isLinkableUrl(textarea.value.slice(start, end), options.schemes, options.maxLength)) return;
    const edit = MarkdownTextOps.formatRange(textarea.value, start, end, ClipboardLink.linkOp(url, true) as InlineOp, this._formatContext());
    if (!edit) return;
    e.preventDefault();
    if (!this._replaceText(edit)) this._handleInput();
  }

  /** @purity non-pure */
  _setComposing(isComposing: boolean) {
    this._isComposing = isComposing;
  }

  /**
   * Spec: INV-40.
   * Why: The composed text can be shorter than what was being composed, so the height is fitted to it in full.
   * @purity non-pure
   */
  _handleCompositionEnd() {
    this._setComposing(false);
    if (!this._editor) return;
    this._editor.fitted = null;
    this._fitKeepingView();
    this._scheduleSpellCheck(CONFIG.spell.squigglePauseMs);
  }

  /**
   * Spec: INV-40.
   * Why: An input that only added text (or one during an IME composition, or no change) cannot make the editor shorter while its width stays, so its own scrollHeight shows how much it grew and it is not made short to be measured; made short, WebKit can move the view to the start of the block (the iPad, beta2).
   * Why: When the editor opens, after an input that took text away (a deletion, a replacement, an undo), and when the editor got wider (fewer lines wrap), the height is set to auto, because a shorter text can only be measured so; _keepViewAcrossInput puts back a view the browser moves then.
   * @purity non-pure
   * @param before - the view's position before the input:
   *   the view is then read too
   * @returns the view's position,
   *   whether it was pulled back to its end from before (both read in the layout
   *   of the measure, before the new height) and whether the input can have put
   *   the caret on another line, or null when not asked
   */
  _fitHeight(before: number | null = null): { at: number; pulled: boolean; caretLineMoved: boolean } | null {
    const editor = this._editor as OpenEditor;
    const { textarea } = editor;
    const oldHeight = textarea.style.height;
    const text = textarea.value;
    const prev = editor.fitted;
    const grew = prev !== null && (text === prev || this._isComposing || BlockEditController._isOnlyInsertion(prev, text, textarea.selectionEnd));
    editor.fitted = text;
    // Why: style.css sets box-sizing: border-box, so the height includes the borders.
    const measure = () => textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight;
    let height = grew ? measure() : null;
    // Why: The width is read in the layout that measure() just made, and an editor whose width changed is measured short.
    if (height !== null && textarea.clientWidth !== editor.fittedWidth) height = null;
    const shortened = height === null;
    if (height === null) {
      textarea.style.height = "auto";
      height = measure();
    }
    editor.fittedWidth = textarea.clientWidth;
    let view = null;
    if (before !== null) {
      const at = this.scrollMemento.readScrollTop();
      // Why: An Enter where a line wraps and a deletion can move the caret a line with the height unchanged; a typed letter has none of the three, so it is not measured (G10).
      const caretLineMoved = `${height}px` !== oldHeight || shortened || text[textarea.selectionEnd - 1] === "\n";
      view = { at, pulled: at < before && this.scrollMemento.isPulledBackFrom(before), caretLineMoved };
    }
    textarea.style.height = `${height}px`;
    return view;
  }

  /**
   * Summary: The method shall return true when after is before with text inserted just before end (the caret after typing or a paste) and nothing taken away.
   * @purity pure
   */
  static _isOnlyInsertion(before: string, after: string, end: number): boolean {
    const start = end - (after.length - before.length);
    return start >= 0 && start < end && after.slice(0, start) === before.slice(0, start) && after.slice(end) === before.slice(start);
  }
}

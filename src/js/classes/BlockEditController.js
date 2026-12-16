import { CONFIG } from "../config.js";
import MarkdownBlockModel from "./MarkdownBlockModel.js";
import MarkdownTextOps from "./MarkdownTextOps.js";
import InvisibleCharOverlay from "./InvisibleCharOverlay.js";
import TableCellEditor from "./TableCellEditor.js";
import ClipboardLink from "./ClipboardLink.js";
import BlockGapInsert from "./BlockGapInsert.js";
import BlockRangeSelection from "./BlockRangeSelection.js";
import BlockCaretMap from "./BlockCaretMap.js";
import { sourceOffsetFor } from "../caretMatching.js";
import { EDITOR_PADDING_PROPS, EDITOR_TEXT_PROPS } from "../editorTextStyle.js";
import { cell, row, choice, selectCell } from "../stateTable.js";
import { isPastActivation } from "../utils.js";
import { spellWordsOf } from "../spellWords.js";
import { errorNameForLog } from "../textTransforms.js";

/**
 * @typedef {{offsetTop: number}|null} PlaceAnchor
 * The scroll anchor of a block (ScrollMemento.captureAnchor).
 */

/**
 * @typedef {{wrapper: Element, anchor: PlaceAnchor}} TappedPlace
 * A block's element and where its top was on screen.
 */

/**
 * @typedef {{count: number, afterSpace: boolean, lineOffset: number, index: number, text: string}} TextPlace
 * Where a press on a block's text was (BlockCaretMap.pointAt).
 */

/**
 * @typedef {{kind: "empty", id?: undefined}} EmptyTarget
 * The empty document's placeholder block.
 */

/**
 * @typedef {{kind: "none", id?: undefined}} NoneTarget
 * A margin: nothing to open.
 */

/**
 * @typedef {{kind: "block", id: number, textPlace?: TextPlace|null, place?: TappedPlace|null, caretLineEnd?: number}} BlockTarget
 * A tapped block (not a table).
 */

/**
 * @typedef {{kind: "cell", id: number, row: number, col: number, caret?: {x: number, y: number, top?: number|null}|null, selectAll?: boolean, place?: TappedPlace|null}} CellTarget
 * A tapped table cell.
 */

/**
 * @typedef {{kind: "tableSource", id: number, place?: TappedPlace|null}} TableSourceTarget
 * A table's source tab.
 */

/**
 * @typedef {{kind: "tableMargin", id: number}} TableMarginTarget
 * A table's margin: opens nothing.
 */

/**
 * @typedef {{kind: "insert", raw: string, opens: "cell"|"source"|"none", id?: undefined}} InsertTarget
 * A blockInsertRequested payload.
 */

/**
 * @typedef {import("./BlockRangeSelection.js").BlockRange & {id?: undefined}} RangeTarget
 * A block range payload.
 */

/**
 * @typedef {{op: import("./TableCellEditor.js").TableOperation, kind?: undefined, id?: undefined}} TableOperationTarget
 * A tableOperationRequested payload (it has no kind).
 */

/**
 * @typedef {EmptyTarget|NoneTarget|BlockTarget|CellTarget|TableSourceTarget|TableMarginTarget|import("./BlockGapInsert.js").GapTarget & {id?: undefined}|InsertTarget|RangeTarget|TableOperationTarget} BlockEditTarget
 * What an 11-c event is about: a tapped block, cell or gap, a block range,
 * a table operation or an insert (kind tells which fields are there).
 */

/**
 * @typedef {BlockTarget|CellTarget|TableSourceTarget|TableMarginTarget} BlockIdTarget
 * A target that names a block.
 */

/**
 * @typedef {BlockTarget|CellTarget|TableSourceTarget} PlacedTarget
 * A target whose block place is taken at the press.
 */

/**
 * @typedef {{kind: "block", blockId: number|null, generation: number, start: number, end: number}} BlockLinkTarget
 * What Paste link acts on in a block editor.
 */

/**
 * @typedef {{textarea: HTMLTextAreaElement, wrapper: Element, blockId: number|null, blockType: string|null, original: string, savedNodes: ChildNode[], overlay: InvisibleCharOverlay|null, gap: {afterBlockId: number|null}|null, matched: boolean, scrolls: {last: () => number, stop: () => void}|null, fitted: string|null, fittedWidth: number|null}} OpenEditor
 * The open block editor.
 */

/**
 * @typedef {{peek: () => {isKnown: (word: string, ignored?: Set<string>) => boolean}|null, load: () => Promise<unknown>, lex: (text: string) => import("marked").Token[], ignored: Set<string>}} BlockEditSpelling
 * The spell check of the host (INV-114).
 */

/**
 * @typedef {{showPalette: () => void, hidePalette: () => void, isPaletteNode: (node: EventTarget|null) => boolean, isEditorChangedSinceRender: () => boolean, renderFromEditor: () => void, onEditorInput: () => void, onEditStateChanged: () => void, onTransitionEnded?: () => void, showToast: (message: string) => void, writeClipboardNow: (text: string) => boolean, writeClipboardLater: (text: string) => Promise<boolean>, isApple?: boolean, spelling?: BlockEditSpelling|null}} BlockEditHost
 * What the controller asks of the application (implemented by UIController).
 */

/** Spec: INV-114 (3). The block editors that get wavy lines: the prose blocks, and those with no type (a gap, an empty document). */
const SPELL_BLOCK_TYPES = new Set([null, "paragraph", "heading", "list", "blockquote", "table"]);

const BROWSING = "browsingPreview";
const IDLE = "editModeIdle";
const EDITING = "editingBlock";
const CELL = "editingCell";

// The INV-64 moves: to the cell, or (the id not kept) out of the table session.
/** @type {Record<string, string>} */
const MOVE_EVENTS = { nextCellRequested: "next", previousCellRequested: "previous", cellBelowRequested: "below" };
// Taps whose block keeps its place on screen when an editor above it closes
// first (INV-46), and the actions that open that block or its table.
/** @type {Set<string|undefined>} */
const PLACED_KINDS = new Set(["block", "cell", "tableSource"]);
const OPENING_ACTIONS = new Set(["openBlockEditor", "startTableSession", "openTableSourceWithToast"]);
// Actions that open or close a cell: the host refreshes the palette after them.
const CELL_ACTIONS = new Set(["openCell", "commitCell", "discardCell", "endTableSession"]);
// The toasts of a block range (config.js) and the 11-c event of each
// button of its bar (INV-74).
const RANGE_MESSAGES = CONFIG.messages.blockRange;
/** @type {Record<string, string>} */
const RANGE_EVENTS = { delete: "blockRangeDeleteRequested", cut: "blockRangeCutRequested", copy: "blockRangeCopyRequested" };
// INV-40: a line height of "normal" as a multiple of the font size (about what browsers use)
const NORMAL_LINE_HEIGHT = 1.2;

// Targets a tap never opens (INV-29). The list is kept as written in the
// spec: user HTML may contain the same classes and roles, and they stay
// excluded (ruling T2). Editor and palette are recognized by reference.
const OPEN_EXCLUDED_SELECTOR = [
  "a",
  "button",
  "input",
  "textarea",
  "select",
  "summary",
  "[role=button]",
  ".external-image-placeholder",
  ".plantuml-pending",
  ".diagram-copy-btn",
].join(", ");

// INV-83: the rendered element a block editor takes its text style from
// (the first selector that matches), the element whose margins it takes,
// and whether it takes its padding too (a code block's). Other types (a
// table's source, math, a diagram, HTML) keep the monospace (5.14.13).
/** @type {Record<string, {text: string[], box: string, padding?: boolean}>} */
const MATCHED_TEXT = {
  paragraph: { text: ["p"], box: "p" },
  heading: { text: ["h1, h2, h3, h4, h5, h6"], box: "h1, h2, h3, h4, h5, h6" },
  list: { text: ["li"], box: "ul, ol" },
  blockquote: { text: ["blockquote p", "blockquote"], box: "blockquote" },
  code: { text: ["pre code", "pre"], box: "pre", padding: true },
};

// A double click here keeps its own meaning (zoom reset of a diagram, INV-57).
const DIAGRAM_SELECTOR = [".mermaid", ".plantuml-wrapper", ".plantuml-diagram", ".plantuml-pending"].join(", ");

const STATES = [BROWSING, IDLE, EDITING, CELL];
/**
 * @purity pure
 * @param {...(import("../stateTable.js").TableEntry|null)} cells
 */
const transitions = (...cells) => row(STATES, cells);

/**
 * The two cells of an INV-64 move in editingCell (11-c).
 * @purity pure
 * @param {string} guard - hasNextCell, hasPreviousCell or hasCellBelow
 * @returns {ReadonlyArray<import("../stateTable.js").Transition>}
 */
function moveCells(guard) {
  return choice(
    cell(CELL, ["commitCell", "moveToCell", "openCell"], `${guard}&&canKeepTableId`),
    cell(IDLE, ["commitCell", "endTableSession", "showTableEditEndedToast"], guard),
  );
}

/**
 * Spec 11-c: event -> current state -> cell (or guarded alternatives, tried
 * in order; "a&&b" is both guards). "enqueueFullRender" is done by the
 * caller (UIController) after dispatch returns; "showToast" is part of
 * host.renderFromEditor() (INV-45).
 * @type {Readonly<Record<string, Readonly<Record<string, import("../stateTable.js").TableEntry|null>>>>}
 */
export const blockEditStateMachine = Object.freeze({
  paletteShown: transitions(cell(IDLE, []), null, null, null),
  paletteHidden: transitions(
    null,
    cell(BROWSING, []),
    cell(BROWSING, ["commitBlock"]),
    cell(BROWSING, ["commitCell", "endTableSession"]),
  ),
  emptyDocumentStarted: transitions(
    cell(EDITING, ["startEmptyDocument", "showPalette", "openBlockEditor"]),
    cell(EDITING, ["startEmptyDocument", "openBlockEditor"]),
    null,
    null,
  ),
  blockTapped: transitions(null, cell(EDITING, ["openBlockEditor"]), null, null),
  blockTappedWithUnrenderedEditor: transitions(null, cell(IDLE, ["renderFromEditor", "showToast"]), null, null),
  otherBlockTapped: transitions(
    null,
    null,
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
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
      cell(IDLE, ["commitCell", "endTableSession", "showTableEditEndedToast"], "isInSessionTable"),
      cell(CELL, ["commitCell", "endTableSession", "resolveBlockById", "startTableSession", "openCell"], "isCellEditableTable"),
      cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openTableSourceWithToast"]),
    ),
  ),
  cellTappedWithUnrenderedEditor: transitions(null, cell(IDLE, ["renderFromEditor", "showToast"]), null, null),
  tableSourceTapped: transitions(
    null,
    cell(EDITING, ["openBlockEditor"]),
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
  ),
  tableSourceTappedWithUnrenderedEditor: transitions(null, cell(IDLE, ["renderFromEditor", "showToast"]), null, null),
  nextCellRequested: transitions(null, null, null, moveCells("hasNextCell")),
  previousCellRequested: transitions(null, null, null, moveCells("hasPreviousCell")),
  cellBelowRequested: transitions(
    null,
    null,
    null,
    choice(...moveCells("hasCellBelow"), cell(IDLE, ["commitCell", "endTableSession"])),
  ),
  tableOperationRequested: transitions(
    null,
    null,
    null,
    choice(
      cell(CELL, ["commitCell", "applyTableOperation", "openCell"], "canApplyTableOperation&&canKeepTableId"),
      cell(IDLE, ["commitCell", "applyTableOperation", "endTableSession", "showTableEditEndedToast"], "canApplyTableOperation"),
    ),
  ),
  pointerPressedOutside: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  // Esc applies and closes (INV-28, owner ruling D1); Ctrl+Z then takes it back.
  // A block range is taken away first (INV-74, owner ruling D14).
  escapePressed: transitions(
    null,
    choice(cell(IDLE, ["clearBlockRange"], "hasBlockRange"), cell(BROWSING, ["hidePalette"])),
    cell(IDLE, ["commitBlock"], "isImeIdle"),
    cell(IDLE, ["commitCell", "endTableSession"], "isImeIdle"),
  ),
  // INV-48 (1): a changed editor or cell is applied, and that unit undone
  // (Redo brings it back); a commit that made no unit undoes nothing (R1).
  undoRequested: transitions(
    null,
    cell(IDLE, ["undoLastUnit"]),
    choice(cell(IDLE, ["commitBlock", "undoJustCommitted"], "hasUncommittedChange"), cell(IDLE, ["commitBlock", "undoLastUnit"])),
    choice(
      cell(IDLE, ["commitCell", "endTableSession", "undoJustCommitted"], "hasUncommittedChange"),
      cell(IDLE, ["commitCell", "endTableSession", "undoLastUnit"]),
    ),
  ),
  // INV-48 / INV-59: a changed editor or cell has nothing to redo (R2): it
  // stays open and the redo record is kept.
  redoRequested: transitions(
    null,
    cell(IDLE, ["redoLastUnit"]),
    choice(cell(EDITING, [], "hasUncommittedChange"), cell(IDLE, ["commitBlock", "redoLastUnit"])),
    choice(cell(CELL, [], "hasUncommittedChange"), cell(IDLE, ["commitCell", "endTableSession", "redoLastUnit"])),
  ),
  saveRequested: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  saveAsRequested: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  // INV-80: a replace (Search) applies the open editor or cell first
  searchReplaceRequested: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  documentReplaced: transitions(null, null, cell(IDLE, ["discardBlockEditor"]), cell(IDLE, ["discardCell", "endTableSession"])),
  documentCleared: transitions(
    null,
    cell(BROWSING, ["hidePalette"]),
    cell(BROWSING, ["discardBlockEditor", "hidePalette"]),
    cell(BROWSING, ["discardCell", "endTableSession", "hidePalette"]),
  ),
  viewSwitchedToCode: transitions(
    null,
    cell(BROWSING, ["hidePalette"]),
    cell(BROWSING, ["discardBlockEditor", "hidePalette"]),
    cell(BROWSING, ["discardCell", "endTableSession", "hidePalette"]),
  ),
  fullRenderRequested: transitions(
    cell(BROWSING, ["enqueueFullRender"]),
    cell(IDLE, ["enqueueFullRender"]),
    cell(IDLE, ["commitBlock", "enqueueFullRender"]),
    cell(IDLE, ["commitCell", "endTableSession", "enqueueFullRender"]),
  ),
  editorFocused: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  previewDoubleClicked: transitions(
    choice(
      cell(IDLE, ["clearSelection", "showPalette", "renderFromEditor", "showToast"], "hasUnrenderedEditor"),
      cell(CELL, ["clearSelection", "showPalette", "startTableSession", "openCell"], "isCellTarget&&isCellEditableTable"),
      // a table not editable by cell: as a click there (owner ruling Q-c, INV-62 (1))
      cell(EDITING, ["clearSelection", "showPalette", "openTableSourceWithToast"], "isCellTarget"),
      cell(EDITING, ["clearSelection", "showPalette", "openBlockEditor"], "isEmptyDocument"),
      cell(EDITING, ["clearSelection", "showPalette", "openBlockEditor"], "isBlockTarget"),
      cell(IDLE, ["clearSelection", "showPalette"]),
    ),
    null,
    null,
    null,
  ),
  // INV-52: Insert table / Mermaid / math boxes. While editing, the editor is committed
  // first (a change of its own), then the block goes in where planned; a
  // place that refuses keeps the editor open and tells why.
  blockInsertRequested: transitions(
    null,
    cell(IDLE, ["insertBlock"]),
    choice(cell(IDLE, ["commitBlock", "insertBlock"], "canInsertBlock"), cell(EDITING, ["showInsertRefusedToast"])),
    null,
  ),
  // INV-73 (owner ruling B1): the line in a gap between blocks was clicked.
  // An open editor or cell is committed first (a change of its own), then an
  // empty editor opens in that gap; what is typed goes in as a new block
  // when it is committed, and an empty one changes nothing.
  gapInsertRequested: transitions(
    null,
    choice(
      cell(IDLE, ["renderFromEditor", "showToast"], "hasUnrenderedEditor"),
      cell(EDITING, ["resolveBlockById", "openBlockEditor"]),
    ),
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
  ),
  // INV-74 (owner rulings D1 to D14): the blocks a selection touches in the
  // preview are deleted (Delete, Backspace, the bar), cut (Ctrl+X) or
  // copied (Ctrl+C) as a whole. A delete or a cut is one unit; with an
  // unrendered #editor change nothing happens but the full render (INV-45).
  // A copy changes nothing, so it copies what is on screen.
  blockRangeDeleteRequested: transitions(
    null,
    choice(cell(IDLE, ["renderFromEditor", "showToast"], "hasUnrenderedEditor"), cell(IDLE, ["deleteBlockRange"])),
    null,
    null,
  ),
  blockRangeCutRequested: transitions(
    null,
    choice(cell(IDLE, ["renderFromEditor", "showToast"], "hasUnrenderedEditor"), cell(IDLE, ["cutBlockRange"])),
    null,
    null,
  ),
  blockRangeCopyRequested: transitions(null, cell(IDLE, ["copyBlockRange"]), null, null),
  // INV-52: the inserted block has been drawn and nothing else happened
  // meanwhile: a table opens its first cell, a Mermaid block its source
  // (the math boxes open nothing: this event is not dispatched for them).
  insertedBlockRendered: transitions(
    null,
    choice(
      cell(CELL, ["startTableSession", "openCell"], "isCellEditableTable"),
      cell(EDITING, ["openTableSourceWithToast"], "isCellTarget"),
      cell(EDITING, ["openBlockEditor"]),
    ),
    null,
    null,
  ),
});

/**
 * In-place block editing (spec 5.14.6, 11-c): the start gesture, the
 * "outside" commit, and the block editor's keys. The editor element never
 * leaves this class; text and selection go through getSelectionRange() and
 * applyTextEdit() (LoD).
 *
 * host (BlockEditHost, implemented by UIController):
 *   showPalette(), hidePalette(), isPaletteNode(node) (palette and popovers,
 *   by reference), isEditorChangedSinceRender(),
 *   renderFromEditor() (full render from #editor and the toast, INV-45),
 *   onEditorInput() (refresh the unsaved mark), onEditStateChanged() (an
 *   editor or a cell opened or closed: unsaved mark and palette buttons),
 *   onTransitionEnded() (an 11-c crossing ended: the deferred button states),
 *   showToast(message) (the table toasts of 11-c),
 *   writeClipboardNow(text) (a block range's source to the clipboard inside
 *   the key or button handler, INV-74 (4): true when written) and
 *   writeClipboardLater(text) (the same through navigator.clipboard: a
 *   promise of whether it was written).
 * Table cells (editingCell, INV-62 to INV-65) are edited by a
 * TableCellEditor that this class owns and drives through 11-c.
 */
export default class BlockEditController {
  /**
   * @param {HTMLElement} preview
   * @param {import("./RendererOrchestrator.js").default} orchestrator - model and commits
   * @param {import("./MarkdownRenderer.js").default} blockLocator - block wrappers by reference
   * @param {import("./ScrollMemento.js").default} scrollMemento - anchor on open (INV-46)
   * @param {BlockEditHost} host
   * @param {(textarea: HTMLTextAreaElement, options: ConstructorParameters<typeof InvisibleCharOverlay>[1]) => InvisibleCharOverlay} [createOverlay] - INV-70
   * @param {(gapHost: {onGapChosen: (target: import("./BlockGapInsert.js").GapTarget) => void, isSuppressed: () => boolean}) => BlockGapInsert} [createGaps] - INV-73
   * @param {(rangeHost: import("./BlockRangeSelection.js").BlockRangeHost) => BlockRangeSelection} [createRanges] - INV-74
   * @purity non-pure
   */
  constructor(
    preview,
    orchestrator,
    blockLocator,
    scrollMemento,
    host,
    createOverlay = (textarea, options) => new InvisibleCharOverlay(textarea, options),
    createGaps = (gapHost) => new BlockGapInsert(preview, blockLocator, gapHost),
    createRanges = (rangeHost) => new BlockRangeSelection(preview, blockLocator, rangeHost, { isApple: Boolean(host.isApple) }),
  ) {
    this.preview = preview;
    this.orchestrator = orchestrator;
    this.blockLocator = blockLocator;
    this.scrollMemento = scrollMemento;
    this.host = host;
    this.createOverlay = createOverlay;
    this._currentBlockEditState = BROWSING;
    /** @type {OpenEditor|null} */
    this._editor = null; // { textarea, wrapper, blockId, blockType, original, savedNodes, overlay, gap, matched, scrolls, fitted, fittedWidth }
    /** @type {ReturnType<import("./RendererOrchestrator.js").default["textLexers"]>|null} */
    this._lexers = null; // the orchestrator's text lexers, block lexing cached per text
    /** @type {{pointerId: number, x: number, y: number, pointerType: string, outside: boolean, target: BlockEditTarget|null}|null} */
    this._press = null; // the pointerdown being followed
    this._composing = false;
    this._spellTimer = 0; // Spec: INV-114 (1). The check after a typing pause (a timeout id), or 0: none.
    /** @type {number|null} */
    this._lastOpenedBlockId = null;
    this._transitionDepth = 0; // 11-c crossings running (nested: INV-45)
    /** @type {WeakMap<object, ReturnType<typeof MarkdownTextOps.planBlockInsert>>} */
    this._insertPlans = new WeakMap(); // blockInsertRequested target -> its plan (INV-52)
    this._insertsPending = 0; // inserts whose opening after the render has not run (owner ruling D5)
    this.editGeneration = 0; // INV-69: the editor opened, closed or changed
    /**
     * @purity non-pure
     * @param {PointerEvent} e
     */
    this._onPointerDown = (e) => this._handlePointerDown(e);
    /**
     * @purity non-pure
     * @param {PointerEvent} e
     */
    this._onPointerUp = (e) => this._handlePointerUp(e);
    this._onPointerCancel = () => this._forgetPress();
    /**
     * @purity non-pure
     * @param {KeyboardEvent} e
     */
    this._onKeyDown = (e) => this._handleKeyDown(e);
    this._onInput = () => this._handleInput();
    /**
     * @purity non-pure
     * @param {ClipboardEvent} e
     */
    this._onPaste = (e) => this._handlePaste(e);
    this._onCompositionStart = () => this._setComposing(true);
    this._onCompositionEnd = () => this._handleCompositionEnd();
    this._cells = new TableCellEditor(
      orchestrator,
      blockLocator,
      { dispatch: (event) => this.dispatch(event), onCellInput: () => this.host.onEditorInput() },
      { isApple: Boolean(host.isApple) },
    );
    this._gaps = createGaps({
      /**
       * @purity non-pure
       * @param {import("./BlockGapInsert.js").GapTarget} target
       */
      onGapChosen: (target) => this.dispatch("gapInsertRequested", target),
      isSuppressed: () => this._ranges.hasRange(), // no "+" while blocks are selected (INV-74)
    });
    this._ranges = createRanges({
      canSelect: () => this._currentBlockEditState === IDLE && !this.isEditing(),
      /**
       * @purity non-pure
       * @param {Node} node
       */
      isPaletteNode: (node) => this.host.isPaletteNode(node),
      /**
       * @purity non-pure
       * @param {import("./BlockRangeSelection.js").BlockRange|null} range
       */
      onRangeChanged: (range) => {
        if (range) this._gaps.hide();
      },
      /**
       * @purity non-pure
       * @param {string} kind
       * @param {import("./BlockRangeSelection.js").BlockRange} range
       */
      onActionRequested: (kind, range) => this.dispatch(RANGE_EVENTS[kind], range),
    });
  }

  // ---- state machine (11-c) ----

  /**
   * Handle one 11-c event. A "-" cell changes nothing. Returns a Promise
   * only for emptyDocumentStarted and blockInsertRequested (an editor or a
   * cell opens after the render).
   * @purity non-pure
   * @param {string} event
   * @param {BlockEditTarget|null} [target] - the tapped block
   * @returns {Promise<void>|undefined}
   */
  dispatch(event, target = null) {
    const cells = blockEditStateMachine[event];
    if (!cells) throw new Error(`Unknown block edit event: ${event}`);
    /**
     * @purity non-pure
     * @param {string} guard
     */
    const isTrue = (guard) => guard.split("&&").every((g) => this._isGuardTrue(g, target));
    const next = selectCell(cells[this._currentBlockEditState], isTrue);
    if (!next) return undefined;
    // The host defers the palette's button states while a crossing runs (a
    // cell closes before the next one opens, K-1), and gets them once at the
    // end of the outermost one (a crossing can dispatch another, INV-45).
    this._transitionDepth++;
    try {
      return this._run(next, target, event);
    } finally {
      this._transitionDepth--;
      if (this._transitionDepth === 0) this.host.onTransitionEnded?.();
    }
  }

  /**
   * An insert's block is not drawn yet: its cell or source opens after the
   * render (INV-52). The page's one-key shortcuts wait meanwhile (owner
   * ruling D5).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isInsertPending() {
    return this._insertsPending > 0;
  }

  /**
   * An 11-c crossing is running (its actions have not all been done).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isInTransition() {
    return this._transitionDepth > 0;
  }

  /**
   * What a double click opens (INV-57), for previewDoubleClicked: null on
   * the scroll bar, inside the INV-29 exclusions and the diagrams (nothing
   * happens); {kind: "empty"} when the document has no block;
   * {kind: "block", id}; {kind: "cell", id, row, col, caret}; or
   * {kind: "none"} (a margin, also a table's: edit mode only).
   * @purity semi-pure-mutable
   * @param {MouseEvent} e - the dblclick (of the mouse, 5.14.6; owner ruling AQ13)
   * @returns {BlockEditTarget|null}
   */
  doubleClickTarget(e) {
    const node = e.target;
    if (!(node instanceof Element) || !this.preview.contains(node)) return null;
    if (this._isScrollbarPress(e)) return null;
    if (node.closest(OPEN_EXCLUDED_SELECTOR) || node.closest(DIAGRAM_SELECTOR)) return null;
    const model = this.orchestrator.getModel();
    if (model && model.getBlocks().length === 0) return { kind: "empty" };
    const target = this._targetAt(node);
    if (target?.kind === "cell") return { ...target, caret: this._caretOf(target, e) };
    if (target?.kind === "block") return { ...target, textPlace: this._textPlaceOf(target, e) };
    return target && target.kind !== "tableSource" && target.kind !== "tableMargin" ? target : { kind: "none" };
  }

  /**
   * The node is the open block editor's textarea (INV-59 (b), by reference).
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isEditorElement(node) {
    return this._editor !== null && node === this._editor.textarea;
  }

  /**
   * The node is in the open cell (INV-59 (c), by reference).
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isCellElement(node) {
    return this._cells.containsNode(node);
  }

  /**
   * The block range the selection makes in edit mode (INV-74), read now:
   * {kind: "blockRange", firstId, lastId}, or null (none, not editModeIdle,
   * or the focus in a text entry). Shows nothing.
   * @purity semi-pure-mutable
   * @returns {import("./BlockRangeSelection.js").BlockRange|null}
   */
  readBlockRange() {
    return this._ranges.readRange();
  }

  /**
   * A block editor or a cell is open.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditing() {
    // The editor itself, so a commit's onModelChanged (inside the transition)
    // already sees the editor closed (a cell closes before its commit too).
    return this._editor !== null || this._cells.isOpen();
  }

  /**
   * A cell is open (editingCell).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditingCell() {
    return this._cells.isOpen();
  }

  /**
   * Where the open cell is (5.15.5: row and column buttons, alignment), or null.
   * @purity semi-pure-mutable
   * @returns {{row: number, col: number, columns: number, alignment: string, kind: string}|null}
   */
  cellState() {
    return this._cells.cellState();
  }

  /**
   * The open block is a table (Insert row / column, 5.15.5).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditingTable() {
    return this._editor !== null && this._editor.blockType === "table";
  }

  /**
   * The last block an editor was opened on (INV-52: insert after it), or null.
   * @purity semi-pure-mutable
   * @returns {number|null}
   */
  getLastOpenedBlockId() {
    return this._lastOpenedBlockId;
  }

  /**
   * The open editor differs from the raw it was opened with (INV-21 b).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  hasUncommittedChange() {
    if (this._cells.isOpen()) return this._cells.hasUncommittedChange();
    return this._editor !== null && this._editor.textarea.value !== this._editor.original;
  }

  /**
   * @purity semi-pure-mutable
   * @returns {{text: string, selStart: number, selEnd: number}|null}
   */
  getSelectionRange() {
    if (!this._editor) return null;
    const { textarea } = /** @type {OpenEditor} */ (this._editor);
    return { text: textarea.value, selStart: textarea.selectionStart, selEnd: textarea.selectionEnd };
  }

  /**
   * The selection is in one inline range of the open editor (5.15.5: Bold /
   * Italic / colors; INV-67 (6)).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canFormatSelection() {
    if (this._cells.isOpen()) return this._cells.canFormatSelection();
    const range = this.getSelectionRange();
    if (!range || range.selStart === range.selEnd) return false;
    // a huge block: any selection; the format checks when pressed (isHugeBlock)
    if (this._isHugeBlock()) return true;
    return MarkdownTextOps.canFormatRange(range.text, range.selStart, range.selEnd, this._textLexers().lexBlocks);
  }

  /**
   * Bold / Italic / text color on the editor's selection (INV-66, INV-67):
   * an editor change (not a commit), one undoable step of the editor.
   * @purity non-pure
   * @param {{kind: "strong"|"em"|"color", value?: string|null}} op
   * @returns {boolean} true when the text changed
   */
  formatSelection(op) {
    if (this._cells.isOpen()) return this._cells.applyFormat(op);
    const range = this.getSelectionRange();
    if (!range) return false;
    const edit = MarkdownTextOps.formatRange(range.text, range.selStart, range.selEnd, op, this._formatContext());
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * What the palette's Paste link acts on (INV-69, the wait for the
   * clipboard): the open editor (its block id) or cell (TableCellEditor),
   * the selection and the edit generation; null when none is open. The
   * button compares it by value when the clipboard has been read.
   * @purity semi-pure-mutable
   * @returns {BlockLinkTarget|ReturnType<import("./TableCellEditor.js").default["linkTarget"]>}
   */
  linkTarget() {
    if (this._cells.isOpen()) return this._cells.linkTarget();
    if (!this._editor) return null;
    const { textarea, blockId } = this._editor;
    return { kind: "block", blockId, generation: this.editGeneration, start: textarea.selectionStart, end: textarea.selectionEnd };
  }

  /**
   * 5.15.5 Paste link: editing, with a selection in one inline range
   * (INV-67 (6)), or a caret where a link can go in (owner ruling F-R1).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canPasteLink() {
    if (this._cells.isOpen()) return this._cells.canPasteLink();
    const range = this.getSelectionRange();
    if (!range) return false;
    if (range.selStart !== range.selEnd) return this.canFormatSelection();
    if (this._isHugeBlock()) return false; // a caret: the place is not lexed
    return MarkdownTextOps.canInsertLink(range.text, range.selStart, this._formatContext());
  }

  /**
   * 5.15.5 Remove link: the caret or the selection is on a link.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canRemoveLink() {
    if (this._cells.isOpen()) return this._cells.canRemoveLink();
    const range = this.getSelectionRange();
    if (!range) return false;
    if (this._isHugeBlock()) return range.selStart !== range.selEnd;
    return MarkdownTextOps.canRemoveLink(range.text, range.selStart, range.selEnd, this._formatContext());
  }

  /**
   * The palette's Paste link with the clipboard's URL (INV-69): the
   * selection becomes a link to url; with no selection a link goes in at
   * the caret, its text label (the clipboard's link text) or else url, and
   * that text is selected. An editor change (not a commit).
   * @purity non-pure
   * @param {string} url
   * @param {string|null} label
   * @returns {boolean} true when the text changed
   */
  pasteLink(url, label) {
    if (this._cells.isOpen()) return this._cells.pasteLink(url, label);
    const range = this.getSelectionRange();
    if (!range) return false;
    const op = /** @type {{kind: "link", link: import("./InlineRuns.js").InlineLink, url: string, strictEnds: boolean}} */ (ClipboardLink.linkOp(url));
    const context = this._formatContext();
    const edit =
      range.selStart === range.selEnd
        ? // the clipboard's link text, or the URL when that text cannot go in as written
          (MarkdownTextOps.insertLink(range.text, range.selStart, label || op.url, op.link, context) ??
          (label && label !== op.url ? MarkdownTextOps.insertLink(range.text, range.selStart, op.url, op.link, context) : null))
        : MarkdownTextOps.formatRange(range.text, range.selStart, range.selEnd, op, context);
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * The palette's Remove link (INV-69): the link at the caret, or every
   * link the selection touches, comes off. An editor change (not a commit).
   * @purity non-pure
   * @returns {boolean} true when the text changed
   */
  removeLink() {
    if (this._cells.isOpen()) return this._cells.removeLink();
    const range = this.getSelectionRange();
    if (!range) return false;
    const edit = MarkdownTextOps.removeLink(range.text, range.selStart, range.selEnd, this._formatContext());
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * 5.15.5 Insert inline math: a block editor (not a cell: owner ruling
   * 2026-10-25) whose caret (the selection end) is where inline math can go
   * (only the place is checked, one inline lexing: INV-51). Off in a huge
   * block (not lexed, as INV-71).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canInsertInlineMath() {
    if (this._cells.isOpen() || this._isHugeBlock()) return false;
    const range = this.getSelectionRange();
    if (!range) return false;
    return MarkdownTextOps.canInsertInlineMath(range.text, range.selEnd, this._formatContext());
  }

  /**
   * The palette's inline math (INV-52): math goes in at the caret (the
   * selection end; the selected text stays), with a space before or after
   * where marked needs one. An editor change (not a commit), one undoable
   * step of the editor.
   * @purity non-pure
   * @param {string} math - the "$...$" template
   * @returns {boolean} true when the text changed
   */
  insertInlineMath(math) {
    if (this._cells.isOpen() || this._isHugeBlock()) return false;
    const range = this.getSelectionRange();
    if (!range) return false;
    const edit = MarkdownTextOps.insertInlineMath(range.text, range.selEnd, math, this._formatContext());
    if (!edit) return false;
    this.applyTextEdit(edit);
    return true;
  }

  /**
   * Put text and selection into the editor; focus stays, nothing is committed.
   * The change goes in as one undoable step of the editor (INV-52, OS-18).
   * @purity non-pure
   * @param {{text: string, selStart: number, selEnd: number}} edit
   */
  applyTextEdit(edit) {
    if (!this._editor) return;
    // Why: a value assigned without the browser fires no input event, so no wavy-line check would follow (INV-114 (1)).
    if (!this._replaceText(edit)) this._scheduleSpellCheck(CONFIG.spell.squigglePauseMs);
    this._fitHeight();
  }

  // ---- internals: guards and actions ----

  /**
   * The open block editor holds more than CONFIG.edit.invisibleMarkMaxChars
   * characters (owner ruling 2026-10-23, as INV-70): its whole text is not
   * lexed on each key or frame. Enter is the browser's newline, and the
   * format and link buttons are on for a selection and check when pressed.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  _isHugeBlock() {
    return this._editor !== null && this._editor.textarea.value.length > CONFIG.edit.invisibleMarkMaxChars;
  }

  /**
   * The open block editor is a huge block (_isHugeBlock): its format buttons
   * are on without checking, so a format that cannot go in is told (owner
   * ruling Q-f).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isHugeBlock() {
    return this._isHugeBlock();
  }

  /**
   * The lexers and palette colors of formatRange and the link operations.
   * @purity non-pure
   * @returns {{lexBlocks: import("./MarkdownTextOps.js").Lexer, lexInline: import("./MarkdownTextOps.js").Lexer, colors: string[]}}
   */
  _formatContext() {
    const { lexBlocks, lexInline } = this._textLexers();
    return { lexBlocks, lexInline, colors: Object.values(CONFIG.edit.textColors).map((c) => c.light) };
  }

  /**
   * The orchestrator's lexers; the block lexing of the last text is kept
   * (the button states ask once per frame, INV-51).
   * @purity non-pure
   */
  _textLexers() {
    if (this._lexers) return this._lexers;
    const lexers = this.orchestrator.textLexers();
    // the last two texts: the editor's, and a rewrite of it checked in the
    // same frame (a link on an empty line, INV-69) does not push it out.
    // The inline lexing the same way: the button states of one frame lex
    // the inline range once (INV-51). The tokens are only read.
    /**
     * @purity non-pure
     * @template T
     * @param {(src: string) => T} lex
     * @returns {(src: string) => T}
     */
    const cached = (lex) => {
      /** @type {Array<{src: string, tokens: T}>} */
      let cache = [];
      /**
       * @purity non-pure
       * @param {string} src
       */
      return (src) => {
        const hit = cache.find((c) => c.src === src);
        if (hit) return hit.tokens;
        const tokens = lex(src);
        cache = [{ src, tokens }, ...cache].slice(0, 2);
        return tokens;
      };
    };
    this._lexers = { ...lexers, lexBlocks: cached(lexers.lexBlocks), lexInline: cached(lexers.lexInline) };
    return this._lexers;
  }

  /**
   * The 11-c guards.
   * @purity semi-pure-mutable
   * @param {string} guard
   * @param {BlockEditTarget|null} target
   * @returns {boolean}
   */
  _isGuardTrue(guard, target) {
    switch (guard) {
      case "isImeIdle":
        return !this._composing && !this._cells.isComposing();
      case "hasUncommittedChange":
        return this.hasUncommittedChange();
      case "hasUnrenderedEditor":
        return this.host.isEditorChangedSinceRender();
      case "isEmptyDocument":
        return target?.kind === "empty";
      case "isBlockTarget":
        return target?.kind === "block";
      case "isCellTarget":
        return target?.kind === "cell";
      case "isCellEditableTable":
        return target?.kind === "cell" && this._cells.isCellEditableTable(target.id);
      case "isInSessionTable":
        return target?.kind === "cell" && target.id === this._cells.sessionBlockId();
      case "canKeepTableId":
        return this._cells.planFor(/** @type {TableOperationTarget|null} */ (target)?.op ?? null);
      case "hasNextCell":
        return this._cells.neighbour("next") !== null;
      case "hasPreviousCell":
        return this._cells.neighbour("previous") !== null;
      case "hasCellBelow":
        return this._cells.neighbour("below") !== null;
      case "canApplyTableOperation":
        return Boolean(/** @type {TableOperationTarget|null} */ (target)?.op) && this._cells.canApplyOperation(/** @type {TableOperationTarget} */ (target).op);
      case "canInsertBlock":
        return this._insertPlan(/** @type {InsertTarget} */ (target)).kind !== "refuse";
      case "hasBlockRange":
        return this._ranges.readRange() !== null;
      default:
        throw new Error(`Unknown block edit guard: ${guard}`);
    }
  }

  /**
   * @purity non-pure
   * @param {import("../stateTable.js").Transition} next
   * @param {BlockEditTarget|null} target
   * @param {string} event
   * @returns {Promise<void>|undefined}
   */
  _run(next, target, event) {
    let resolved = target;
    // The cell an INV-64 move opens, taken before the open cell closes.
    const move = MOVE_EVENTS[event] ? this._cellTarget(this._cells.neighbour(/** @type {"next"|"previous"|"below"} */ (MOVE_EVENTS[event]))) : null;
    let rendering = null;
    let committed = null; // where the committed text is now (commitBlock)
    let inserting = null; // { rendering, blockId, model } of insertBlock
    const modelBefore = this.orchestrator.getModel(); // undoJustCommitted
    // INV-46: where the tapped block was before an open editor above it
    // closed and changed the layout (PRT-U07).
    const tapped = this._tappedPlace(next, target);
    for (const action of next.actions) {
      switch (action) {
        case "commitBlock":
          committed = this._commitBlock();
          break;
        case "discardBlockEditor":
          this._closeEditor();
          break;
        case "showPalette":
          this.host.showPalette();
          break;
        case "hidePalette":
          this.host.hidePalette();
          break;
        case "startEmptyDocument":
          rendering = this.orchestrator.startEmptyDocument();
          resolved = { kind: "empty" };
          break;
        case "resolveBlockById":
          resolved = this._resolve(resolved);
          break;
        case "openBlockEditor":
          if (!rendering) this._openBlockEditor(resolved, tapped);
          break;
        case "renderFromEditor":
          this.host.renderFromEditor();
          break;
        case "clearSelection":
          // The word a double click selected (INV-57).
          window.getSelection()?.removeAllRanges();
          break;
        case "undoLastUnit":
          // INV-48 (2); #editor changes are rendered first instead (INV-45).
          if (this.host.isEditorChangedSinceRender()) this.host.renderFromEditor();
          else this.orchestrator.undoLastCommit();
          break;
        case "undoJustCommitted":
          // INV-48 (1): only the unit the commit of this crossing made (R1)
          if (this.orchestrator.getModel() !== modelBefore) this.orchestrator.undoLastCommit();
          break;
        case "redoLastUnit":
          // as undoLastUnit: #editor changes are rendered instead (R3)
          if (this.host.isEditorChangedSinceRender()) this.host.renderFromEditor();
          else this.orchestrator.redoLastCommit();
          break;
        case "startTableSession":
          // the tapped table is gone (the commit before changed it): nothing opens
          if (!resolved) break;
          this._cells.startSession(/** @type {number} */ (resolved.id));
          this._lastOpenedBlockId = /** @type {number} */ (resolved.id);
          this._keepTappedPlace(tapped, /** @type {number} */ (resolved.id));
          break;
        case "endTableSession":
          this._cells.endSession();
          break;
        case "openCell":
          if (resolved?.kind === "cell" && this._cells.sessionBlockId() === resolved.id) {
            this._cells.openCell(resolved.row, resolved.col, resolved.caret ?? null, resolved.selectAll === true);
          }
          break;
        case "commitCell":
          this._cells.commitCell();
          break;
        case "discardCell":
          this._cells.discardCell();
          break;
        case "moveToCell":
          resolved = move;
          break;
        case "applyTableOperation":
          resolved = this._cellTarget(this._cells.applyTableOperation(/** @type {TableOperationTarget} */ (target).op));
          break;
        case "openTableSourceWithToast":
          // the toast only when the source did open (the table may be gone)
          this._openBlockEditor(resolved, tapped);
          if (this._editor) this.host.showToast(CONFIG.messages.edit.tableNotCellEditable);
          break;
        case "showTableEditEndedToast":
          this.host.showToast(CONFIG.messages.edit.tableEditEnded);
          break;
        case "insertBlock":
          inserting = this._insertBlock(/** @type {InsertTarget} */ (target), committed);
          break;
        case "showInsertRefusedToast":
          this.host.showToast(CONFIG.messages.edit.insertNotPossible);
          break;
        case "clearBlockRange":
          this._ranges.clearSelection();
          break;
        case "copyBlockRange":
          this._copyBlockRange(target);
          break;
        case "cutBlockRange":
          this._cutBlockRange(target);
          break;
        case "deleteBlockRange":
          this._deleteBlockRange(target);
          break;
        default:
          // showToast: inside renderFromEditor; enqueueFullRender: by the caller
          break;
      }
    }
    // A cell opened or closed: told before the state moves on (11-c contract).
    if (next.actions.some((a) => CELL_ACTIONS.has(a))) this.host.onEditStateChanged();
    if (inserting) {
      this._settle(next.to);
      this._insertsPending++;
      return inserting.rendering
        .then(() => this._openInsertedAfterRender(inserting, /** @type {InsertTarget} */ (target)))
        .catch((error) => console.error("Opening the inserted block failed:", errorNameForLog(error)))
        .finally(() => this._insertsPending--);
    }
    if (!rendering) {
      this._settle(next.to);
      return undefined;
    }
    // The empty block exists only after the full render.
    this._settle(IDLE);
    return rendering.then(() => this._openEmptyAfterRender());
  }

  /**
   * INV-74 (4): the source of the range to the clipboard (the host writes
   * it, nothing is read). Written now, or else a little later through
   * navigator.clipboard: the Copy button shows a check once written (U3),
   * or a toast says it failed. Ids no longer in the model: nothing.
   * @purity non-pure
   * @param {BlockEditTarget|null} target
   */
  _copyBlockRange(target) {
    const text = this._readRangeSource(target);
    if (text === null) return;
    if (this.host.writeClipboardNow(text)) {
      this._ranges.showCopied();
      return;
    }
    /** @purity non-pure */
    void this.host.writeClipboardLater(text).then((isWritten) => {
      if (isWritten) this._ranges.showCopied();
      else this.host.showToast(RANGE_MESSAGES.copyFailed);
    });
  }

  /**
   * INV-74 (4): a cut deletes only when its source was written now; else
   * its blocks stay, nothing is written later, and a toast says so
   * (coordinator ruling 2026-10-24).
   * @purity non-pure
   * @param {BlockEditTarget|null} target
   */
  _cutBlockRange(target) {
    const text = this._readRangeSource(target);
    if (text === null) return;
    if (this.host.writeClipboardNow(text)) this._deleteBlockRange(target);
    else this.host.showToast(RANGE_MESSAGES.cutFailed);
  }

  /**
   * INV-74 (3): the blocks of the range go as one unit, and the selection
   * with them. The scroll anchor is taken first, while the layout is clean
   * (taking the frame off first would lay the preview out again, INV-51).
   * @purity non-pure
   * @param {BlockEditTarget|null} target
   */
  _deleteBlockRange(target) {
    if (target?.kind === "blockRange") void this.orchestrator.deleteBlocks(target.firstId, target.lastId);
    this._ranges.clearSelection();
  }

  /**
   * The source of a block range target, or null (no range, or its ids are
   * no longer in the model).
   * @purity semi-pure-mutable
   * @param {BlockEditTarget|null} target
   * @returns {string|null}
   */
  _readRangeSource(target) {
    if (target?.kind !== "blockRange") return null;
    return this.orchestrator.readBlocksSource(target.firstId, target.lastId);
  }

  /**
   * @purity non-pure
   */
  _openEmptyAfterRender() {
    if (this._currentBlockEditState !== IDLE || this._editor) return;
    this._openBlockEditor({ kind: "empty" });
    this._settle(EDITING);
  }

  /**
   * The plan of an insert in the open editor (INV-52), worked out once per
   * press (the guard, then insertBlock after the commit); kept per target.
   * @purity non-pure
   * @param {InsertTarget} target - the blockInsertRequested target
   * @returns {ReturnType<typeof MarkdownTextOps.planBlockInsert>}
   */
  _insertPlan(target) {
    let plan = this._insertPlans.get(target);
    if (!plan) {
      let range = this.getSelectionRange();
      if (range && /** @type {OpenEditor} */ (this._editor).gap) {
        // planned on the text the gap editor commits (INV-73)
        const { text, lead } = BlockEditController._gapText(range.text);
        range = /** @type {{text: string, selStart: number, selEnd: number}} */ ({ text, selEnd: Math.min(Math.max(range.selEnd - lead, 0), text.length) });
      }
      plan = range
        ? MarkdownTextOps.planBlockInsert(range.text, range.selEnd, /** @type {OpenEditor} */ (this._editor).blockType, {
            ...this._textLexers(),
            maxInlineChars: CONFIG.edit.invisibleMarkMaxChars, // a huge paragraph is not lexed inline (INV-71)
          })
        : { kind: "refuse" };
      this._insertPlans.set(target, plan);
    }
    return plan;
  }

  /**
   * INV-52: put target.raw in, as one change of its own. After a commit,
   * where the plan puts it in the committed text (cutting that block in
   * two, and the line end spaces that no longer break a line go); the
   * block at the committed block's start keeps its place (its upper part,
   * or the inserted block when it went above. INV-46). Not editing: after
   * the last opened block, or at the end. The inserted block (the last
   * one, when raw has more blocks: the math boxes) becomes the last opened
   * one. null without a model.
   * @purity non-pure
   * @param {InsertTarget} target
   * @param {{start: number, text: string, anchor: import("./RendererOrchestrator.js").CapturedAnchor|null}|null} committed
   * @returns {{rendering: Promise<void>, blockId: number, model: MarkdownBlockModel}|null}
   */
  _insertBlock(target, committed) {
    const plan = this._insertPlans.get(target);
    /** @type {Parameters<import("./RendererOrchestrator.js").default["insertBlock"]>[1]} */
    let at = { afterBlockId: this._lastOpenedBlockId };
    if (committed && plan) {
      const { lexBlocks } = this._textLexers();
      at = {
        offset: committed.start + MarkdownTextOps.insertOffset(committed.text, /** @type {{kind: string, line: number}} */ (plan)),
        removeBefore: MarkdownTextOps.cutLineEndBreak(committed.text, /** @type {{kind: string, line: number}} */ (plan), lexBlocks),
        scroll: committed.anchor,
        anchorOffset: committed.start,
      };
    }
    const { rendering, blockId, lastBlockId } = this.orchestrator.insertBlock(target.raw, at);
    if (blockId === null) return null;
    this._lastOpenedBlockId = lastBlockId; // the next insert goes after it (review L5)
    return { rendering, blockId, model: /** @type {MarkdownBlockModel} */ (this.orchestrator.getModel()) };
  }

  /**
   * INV-52: the inserted block is drawn. Only when nothing happened
   * meanwhile (still editModeIdle, no editor or cell open, the model is the
   * one of the insert, no unrendered #editor change), and the block is of
   * the inserted kind (not a whole document that could not be split): a table's first
   * header cell opens with its text selected, a Mermaid block's source with
   * the caret at the end of the diagram's first line. Then the least scroll
   * that shows it (none when it is in view). The math boxes (opens "none")
   * open nothing, so that they are seen drawn: only the least scroll that
   * shows the first inserted block.
   * @purity non-pure
   * @param {{blockId: number, model: MarkdownBlockModel}} inserting
   * @param {InsertTarget} target
   */
  _openInsertedAfterRender(inserting, target) {
    if (this._currentBlockEditState !== IDLE || this.isEditing()) return;
    if (this.orchestrator.getModel() !== inserting.model || this.host.isEditorChangedSinceRender()) return;
    const id = inserting.blockId;
    if (target.opens === "none") {
      this.scrollMemento.reveal(this.blockLocator.getBlockElement(id));
      return;
    }
    const block = inserting.model.getBlocks()[inserting.model.findIndexById(id)];
    if (block?.type !== (target.opens === "cell" ? "table" : "code")) return;
    /** @type {BlockEditTarget} */
    const opened =
      target.opens === "cell"
        ? { kind: "cell", id, row: 0, col: 0, caret: null, selectAll: true }
        : { kind: "block", id, caretLineEnd: 1 };
    this.dispatch("insertedBlockRendered", opened);
    this.scrollMemento.reveal(this._editor?.textarea ?? this._cells.openCellElement());
  }

  /**
   * The next state; an editing cell whose editor could not open stays idle.
   * Entering or leaving edit mode adds or removes the document listeners.
   * @purity non-pure
   * @param {string} to
   */
  _settle(to) {
    if (to === CELL && !this._cells.isOpen() && this._cells.sessionBlockId() !== null) {
      this._cells.endSession(); // the cell did not open (11-c note)
      this.host.onEditStateChanged();
    }
    const next = (to === EDITING && !this._editor) || (to === CELL && !this._cells.isOpen()) ? IDLE : to;
    const wasBrowsing = this._currentBlockEditState === BROWSING;
    this._currentBlockEditState = next;
    if (wasBrowsing && next !== BROWSING) {
      this._gaps.enable();
      this._ranges.enable();
      document.addEventListener("pointerdown", this._onPointerDown, true);
      document.addEventListener("pointerup", this._onPointerUp, true);
      document.addEventListener("pointercancel", this._onPointerCancel, true);
    } else if (!wasBrowsing && next === BROWSING) {
      this._gaps.disable();
      this._ranges.disable();
      document.removeEventListener("pointerdown", this._onPointerDown, true);
      document.removeEventListener("pointerup", this._onPointerUp, true);
      document.removeEventListener("pointercancel", this._onPointerCancel, true);
      this._press = null;
    }
    // a block range is only for editModeIdle (INV-74): an editor or a cell takes it away
    if (next === EDITING || next === CELL) this._ranges.reset();
  }

  /**
   * The tapped block's element and its place on screen before anything of
   * the tap changed the layout: taken at pointerdown (a mouse press outside
   * commits there, INV-30), or else before the actions of the cell run. null
   * when the cell opens no block.
   * @purity semi-pure-mutable
   * @param {import("../stateTable.js").Transition} next
   * @param {BlockEditTarget|null} target
   * @returns {TappedPlace|null}
   */
  _tappedPlace(next, target) {
    if (!target || !PLACED_KINDS.has(target.kind)) return null;
    if (!next.actions.some((a) => OPENING_ACTIONS.has(a))) return null;
    return /** @type {PlacedTarget} */ (target).place ?? this._placeOf(/** @type {PlacedTarget} */ (target).id);
  }

  /**
   * INV-46 for a table session started by a tap: the table goes back to
   * where it was when it was pressed (an open editor above it closed), and
   * the commit's queued render keeps it there.
   * @purity non-pure
   * @param {TappedPlace|null} tapped
   * @param {number} blockId - the table block
   */
  _keepTappedPlace(tapped, blockId) {
    const wrapper = this.blockLocator.getBlockElement(blockId);
    if (!tapped || tapped.wrapper !== wrapper) return;
    this.scrollMemento.restoreAnchor(tapped.anchor, wrapper);
    this.orchestrator.retargetPendingAnchor(blockId);
  }

  /**
   * A block's element and where its top is on screen now.
   * @purity semi-pure-mutable
   * @param {number} blockId
   * @returns {TappedPlace|null}
   */
  _placeOf(blockId) {
    const wrapper = this.blockLocator.getBlockElement(blockId);
    return wrapper ? { wrapper, anchor: this.scrollMemento.captureAnchor(wrapper) } : null;
  }

  /**
   * The tapped block, if it is still in the current model (INV-30).
   * @purity semi-pure-mutable
   * @param {BlockEditTarget|null} target
   * @returns {BlockEditTarget|null}
   */
  _resolve(target) {
    if (target?.kind === "gap") return this._resolveGap(target);
    if (!target || target.id === undefined) return target;
    const model = this.orchestrator.getModel();
    return model && model.findIndexById(target.id) >= 0 ? target : null;
  }

  /**
   * The gap of a gapInsertRequested on the current model, as the block it
   * comes after (null: before the first block), and the block after it; null
   * when it is gone (INV-73). The start and the end of the document always
   * stay; another gap follows its upper block, or else its lower one (a
   * commit before it may have changed either).
   * @purity semi-pure-mutable
   * @param {import("./BlockGapInsert.js").GapTarget} target
   * @returns {import("./BlockGapInsert.js").GapTarget|null}
   */
  _resolveGap(target) {
    const model = this.orchestrator.getModel();
    const blocks = model ? model.getBlocks() : [];
    if (blocks.length === 0) return null;
    /**
     * @purity semi-pure-mutable
     * @param {number} index
     * @returns {import("./BlockGapInsert.js").GapTarget}
     */
    const gap = (index) => ({ kind: "gap", afterBlockId: index < 0 ? null : blocks[index].id, beforeBlockId: blocks[index + 1]?.id ?? null });
    if (target.afterBlockId === null) return gap(-1);
    const after = /** @type {MarkdownBlockModel} */ (model).findIndexById(target.afterBlockId);
    if (after >= 0) return gap(after);
    if (target.beforeBlockId === null) return gap(blocks.length - 1);
    const before = /** @type {MarkdownBlockModel} */ (model).findIndexById(target.beforeBlockId);
    return before >= 0 ? gap(before - 1) : null;
  }

  /**
   * Where a press on a cell was, and the top of that cell then: the cell can
   * move before it opens (the palette's edit-mode layout, a commit above
   * or in the same table), and the caret point follows it (INV-57, INV-62).
   * @purity semi-pure-mutable
   * @param {CellTarget} target
   * @param {MouseEvent|PointerEvent} e
   * @returns {{x: number, y: number, top: number|null}}
   */
  _caretOf(target, e) {
    const cell = this.blockLocator.getTableElement(target.id)?.rows[target.row]?.cells[target.col];
    return { x: e.clientX, y: e.clientY, top: cell ? cell.getBoundingClientRect().top : null };
  }

  /**
   * Where a press on a block's text was (INV-84), taken at the press: the
   * block can move before it opens, and its text is matched to the source
   * when it opens. null off its text.
   * @purity semi-pure-mutable
   * @param {BlockIdTarget} target
   * @param {MouseEvent|PointerEvent} e
   * @returns {TextPlace|null}
   */
  _textPlaceOf(target, e) {
    const element = this.blockLocator.getBlockElement(target.id);
    return element ? BlockCaretMap.pointAt(element, e.clientX, e.clientY) : null;
  }

  /**
   * INV-83: the text style a block editor takes from the rendered block,
   * read before the block's content is taken out (font, size, weight, line
   * height, margins; a code block's padding). A new block (an empty
   * document, a gap) takes the body text's. null: the editor keeps its
   * monospace (style.css).
   * @purity semi-pure-mutable
   * @param {Element} wrapper
   * @param {string|null} blockType
   * @param {boolean} isNew
   * @returns {Object<string, string>|null}
   */
  _matchedTextStyle(wrapper, blockType, isNew) {
    if (isNew) return BlockEditController._pick(getComputedStyle(this.preview), EDITOR_TEXT_PROPS);
    const spec = MATCHED_TEXT[/** @type {string} */ (blockType)];
    if (!spec) return null;
    let text = null;
    for (const selector of spec.text) {
      text = wrapper.querySelector(selector);
      if (text) break;
    }
    if (!text) return null;
    const box = getComputedStyle(wrapper.querySelector(spec.box) ?? text);
    return {
      ...BlockEditController._pick(getComputedStyle(text), EDITOR_TEXT_PROPS),
      ...BlockEditController._pick(box, ["marginTop", "marginBottom", ...(spec.padding ? EDITOR_PADDING_PROPS : [])]),
    };
  }

  /**
   * @purity pure
   * @param {CSSStyleDeclaration} style
   * @param {ReadonlyArray<string>} props
   * @returns {Object<string, string>}
   */
  static _pick(style, props) {
    /** @type {Record<string, string>} */
    const out = {};
    for (const prop of props) out[prop] = /** @type {Record<string, string>} */ (/** @type {unknown} */ (style))[prop];
    return out;
  }

  /**
   * The top of the line of the editor's caret at offset, from the wrapper's
   * top; null for a long wrapping text (INV-84, CONFIG.edit.caretLineMaxChars).
   * A measuring copy is added to the page and removed (caretOffsetIn).
   * @purity non-pure
   * @param {{textarea: HTMLTextAreaElement, wrapper: Element}} editor
   * @param {number} offset
   * @returns {number|null}
   */
  _editorLineOffset(editor, offset) {
    const { textarea, wrapper } = editor;
    const top = BlockCaretMap.caretOffsetIn(textarea, offset, CONFIG.edit.caretLineMaxChars);
    return top === null ? null : top + textarea.getBoundingClientRect().top - wrapper.getBoundingClientRect().top;
  }

  /**
   * A cell of the session's table as a target, or null.
   * @purity semi-pure-mutable
   * @param {{row: number, col: number}|null} at
   * @returns {CellTarget|null}
   */
  _cellTarget(at) {
    const id = this._cells.sessionBlockId();
    return at && id !== null ? { kind: "cell", id, row: at.row, col: at.col } : null;
  }

  /**
   * Put the editor in place of the block's rendered content (INV-46 anchor).
   * tapped: the place the block had before this cell closed another editor;
   * the block goes back there, and a queued render keeps it there.
   * @purity non-pure
   * @param {BlockEditTarget|null} target
   * @param {TappedPlace|null} [tapped]
   */
  _openBlockEditor(target, tapped = null) {
    if (!target || this._editor) return;
    let wrapper;
    let raw = "";
    let blockId = null;
    let blockType = null;
    if (target.kind === "empty") {
      wrapper = this.blockLocator.getEmptyBlockElement();
    } else if (target.kind === "gap") {
      // INV-73: a wrapper of its own in the gap, kept there by the renderer
      wrapper = document.createElement("div");
      wrapper.className = "md-block md-block-gap";
      this.blockLocator.placeGapEditor(wrapper, target.afterBlockId, target.beforeBlockId);
    } else {
      // a block, a table's tab, or a table opened as its source
      const model = this.orchestrator.getModel();
      const index = model ? model.findIndexById(/** @type {number} */ (target.id)) : -1;
      if (index < 0) return;
      const block = /** @type {MarkdownBlockModel} */ (model).getBlocks()[index];
      wrapper = this.blockLocator.getBlockElement(block.id);
      raw = MarkdownBlockModel.toEditableText(block.raw);
      blockId = block.id;
      blockType = block.type;
    }
    if (!wrapper) return;

    const anchor = tapped && tapped.wrapper === wrapper ? tapped.anchor : this.scrollMemento.captureAnchor(wrapper);
    // INV-83 / INV-84: read from the rendered block before it is taken out
    const textStyle = this._matchedTextStyle(wrapper, blockType, blockId === null);
    const place = blockId !== null && textStyle && /** @type {BlockTarget} */ (target).textPlace ? /** @type {BlockTarget} */ (target).textPlace : null;
    // the block's text as it was at the press (the same unless a commit at
    // that press changed this block too; the caret is then a little off)
    const renderedText = place ? place.text : "";
    const textarea = document.createElement("textarea");
    textarea.className = "md-block-editor";
    textarea.spellcheck = false;
    textarea.rows = 1;
    textarea.value = raw;
    textarea.style.overflowY = "hidden"; // INV-40: the height follows the content
    if (textStyle) Object.assign(textarea.style, textStyle);
    const savedNodes = [...wrapper.childNodes];
    wrapper.replaceChildren(textarea);
    wrapper.classList.add("md-block-editing");
    const gap = target.kind === "gap" ? { afterBlockId: target.afterBlockId } : null;
    this._editor = { textarea, wrapper, blockId, blockType, original: raw, savedNodes, overlay: null, gap, matched: textStyle !== null, scrolls: null, fitted: null, fittedWidth: null };
    this._gaps.hide();
    this._composing = false;
    this.editGeneration++;
    if (blockId !== null) {
      this.orchestrator.holdBlock(blockId); // Q-d1
      this._lastOpenedBlockId = blockId;
    }

    textarea.addEventListener("keydown", this._onKeyDown);
    textarea.addEventListener("input", this._onInput);
    textarea.addEventListener("paste", this._onPaste);
    textarea.addEventListener("compositionstart", this._onCompositionStart);
    textarea.addEventListener("compositionend", this._onCompositionEnd);
    this._fitHeight();
    this._attachOverlay(textarea, blockType);
    textarea.focus({ preventScroll: true });
    let kept = anchor;
    if (typeof /** @type {BlockTarget} */ (target).caretLineEnd === "number") {
      // INV-52: the end of a line of the source (a Mermaid diagram's first line)
      const end = raw.split("\n").slice(0, /** @type {number} */ (/** @type {BlockTarget} */ (target).caretLineEnd) + 1).join("\n").length;
      textarea.setSelectionRange(end, end);
    } else if (place) {
      // INV-84: the caret where the block was pressed, and that line stays
      // where it was on screen
      const offset = sourceOffsetFor(raw, renderedText, blockType, place.count, place.afterSpace, place.index);
      textarea.setSelectionRange(offset, offset);
      const line = anchor ? this._editorLineOffset(this._editor, offset) : null;
      if (line !== null) kept = { offsetTop: /** @type {{offsetTop: number}} */ (anchor).offsetTop + place.lineOffset - line };
    }
    this.scrollMemento.restoreAnchor(kept, wrapper);
    // after the anchor: the view is where it stays while typing (INV-40)
    this._editor.scrolls = this.scrollMemento.noteScrolls();
    if (blockId !== null) this.orchestrator.retargetPendingAnchor(blockId);
    this.host.onEditStateChanged();
  }

  /**
   * Remove the editor and put the rendered content back.
   * @purity non-pure
   * @returns {{blockId: number|null, blockType: string|null, text: string, original: string, gap: {afterBlockId: number|null}|null}|null}
   */
  _closeEditor() {
    const openEditor = this._editor;
    if (!openEditor) return null;
    const { textarea } = openEditor;
    textarea.removeEventListener("keydown", this._onKeyDown);
    textarea.removeEventListener("input", this._onInput);
    textarea.removeEventListener("paste", this._onPaste);
    textarea.removeEventListener("compositionstart", this._onCompositionStart);
    textarea.removeEventListener("compositionend", this._onCompositionEnd);
    openEditor.overlay?.detach();
    openEditor.scrolls?.stop();
    clearTimeout(this._spellTimer);
    this._spellTimer = 0;
    openEditor.wrapper.replaceChildren(...openEditor.savedNodes);
    openEditor.wrapper.classList.remove("md-block-editing");
    if (openEditor.gap) this.blockLocator.removeGapEditor();
    this._editor = null;
    this._composing = false;
    this.editGeneration++;
    this._lexers = null; // the kept block lexing goes with the editor
    this.orchestrator.releaseBlock();
    this.host.onEditStateChanged();
    return {
      blockId: openEditor.blockId,
      blockType: openEditor.blockType,
      text: textarea.value,
      original: openEditor.original,
      gap: openEditor.gap,
    };
  }

  /**
   * Close the editor, then update the model (synchronous; the DOM render is
   * queued by the orchestrator). An unchanged text commits nothing.
   * Returns where the block's text is in the body now (start, and the text
   * committed or kept) and the anchor taken, for an insert that follows
   * (INV-52); null when no editor was open.
   * @purity non-pure
   * @returns {{start: number, text: string, anchor: import("./RendererOrchestrator.js").CapturedAnchor|null}|null}
   */
  _commitBlock() {
    // INV-46: the anchor is taken while the editor is still open, when the
    // layout is still clean; the block's top does not move when its own
    // content changes. Taking it after closing forced a layout of the whole
    // preview (~20 ms on a 1 MB document).
    const open = this._editor;
    const anchor = open && (open.blockId !== null || open.gap) ? this.scrollMemento.captureAnchor(open.wrapper) : undefined;
    // INV-84: the line of the caret, kept where it is on screen
    const line = anchor && /** @type {OpenEditor} */ (open).blockId !== null && /** @type {OpenEditor} */ (open).matched ? this._caretLine(/** @type {OpenEditor} */ (open)) : null;
    const model = this.orchestrator.getModel();
    const closed = this._closeEditor();
    if (!closed) return null;
    if (closed.gap) return this._commitGap(/** @type {{text: string, gap: {afterBlockId: number|null}}} */ (closed), model, anchor ?? null);
    const kept = {
      start: !model ? 0 : closed.blockId === null ? model.toBody().length : model.startOffsetOf(closed.blockId),
      text: closed.blockId === null ? "" : closed.original,
      anchor: anchor ?? null,
    };
    /** Nothing to render: the rendered block is back as it was. @purity non-pure */
    const keepLine = () => {
      if (line) {
        const place = BlockCaretMap.placeOfLine(line, /** @type {OpenEditor} */ (open).wrapper, closed.original, closed.blockType);
        this.scrollMemento.restoreAnchor(BlockCaretMap.lineAnchor(/** @type {import("./RendererOrchestrator.js").CapturedAnchor} */ ({ ...anchor, line }), /** @type {OpenEditor} */ (open).wrapper, place), /** @type {OpenEditor} */ (open).wrapper);
      }
      return kept;
    };
    if (closed.text === closed.original) return keepLine();
    const text = this._committedText(closed);
    if (text === closed.original) return keepLine();
    if (closed.blockId === null) {
      // The empty first block of an empty document (INV-31, INV-49).
      if (text.trim() === "") return kept;
      void this.orchestrator.insertAfter(null, text);
      // it went in at the end of the (blank) body
      return { ...kept, start: this.orchestrator.getBody().length - text.length, text };
    }
    void this.orchestrator.commitBlock(closed.blockId, text, line ? /** @type {import("./RendererOrchestrator.js").CapturedAnchor} */ ({ ...anchor, line }) : anchor);
    return { ...kept, text };
  }

  /**
   * The line of an open editor's caret (INV-84): its top from the wrapper's
   * top, and the caret in the source; null when it is not measured (see
   * _editorLineOffset).
   * @purity non-pure
   * @param {{textarea: HTMLTextAreaElement, wrapper: Element}} editor
   * @returns {{offset: number, sourceOffset: number}|null}
   */
  _caretLine(editor) {
    const sourceOffset = editor.textarea.selectionStart;
    const offset = this._editorLineOffset(editor, sourceOffset);
    return offset === null ? null : { offset, sourceOffset };
  }

  /**
   * INV-73: what was typed in a gap editor goes in at that gap as one
   * change of its own (blank lines around it as needed), and the new block
   * keeps the place the editor had (INV-46). Blank: nothing changes. Returns
   * as _commitBlock (where the text is now).
   * @purity non-pure
   * @param {{text: string, gap: {afterBlockId: number|null}}} closed
   * @param {MarkdownBlockModel|null} model - the model when it was open
   * @param {import("./RendererOrchestrator.js").CapturedAnchor|null} anchor
   * @returns {{start: number, text: string, anchor: import("./RendererOrchestrator.js").CapturedAnchor|null}}
   */
  _commitGap(closed, model, anchor) {
    const offset = model ? model.gapOffset(closed.gap.afterBlockId) : 0;
    const kept = { start: offset, text: "", anchor };
    const text = this._committedText({ blockType: null, text: BlockEditController._gapText(closed.text).text });
    if (!model || text === "") return kept;
    const { blockId } = this.orchestrator.insertBlock(text, { offset, scroll: anchor });
    if (blockId === null) return kept;
    this._lastOpenedBlockId = blockId; // the next Insert table / Mermaid goes after it (INV-52)
    // the text went in as typed, after the blank lines the gap needed (only "\n")
    return { start: this.orchestrator.getBody().indexOf(text, offset), text, anchor };
  }

  /**
   * The text a gap editor puts in (INV-73): its leading blank lines and
   * trailing white space belong to the gap, not to the block. lead: the
   * length taken off the start.
   * @purity pure
   * @param {string} value
   * @returns {{text: string, lead: number}}
   */
  static _gapText(value) {
    const lead = /** @type {RegExpExecArray} */ (/^(?:[ \t]*\n)*/.exec(value))[0].length;
    return { text: value.slice(lead).trimEnd(), lead };
  }

  /**
   * Summary: the text a changed block is committed with: a table is aligned; in a paragraph, list or quote, or in an editor with no type (a gap editor, the empty block), the line ends of spaces that make no line break go.
   * Spec: INV-61, INV-71 (6), INV-73 (5).
   * @purity semi-pure-mutable
   * @param {{blockType: string|null, text: string}} closed
   * @returns {string}
   */
  _committedText(closed) {
    if (closed.blockType === "table") return this.orchestrator.formatTableText(closed.text);
    if (!MarkdownTextOps.usesHardBreaks(closed.blockType)) return closed.text;
    // Why: the editor is closed by now, so its kept lexing (_textLexers) would hold the committed text until the next one closes (review N2)
    const { lexFull, walkTokens, lexBlocks } = this.orchestrator.textLexers();
    return MarkdownTextOps.stripMeaninglessHardBreaks(closed.text, lexFull, walkTokens, lexBlocks);
  }

  /**
   * The marks layer behind the editor (INV-70); line end marks only in the
   * blocks of INV-71.
   * @purity non-pure
   * @param {HTMLTextAreaElement} textarea
   * @param {string|null} blockType
   */
  _attachOverlay(textarea, blockType) {
    /**
     * @purity non-pure
     * @param {string} value
     */
    const lineEndMarks = (value) => MarkdownTextOps.hardBreakLines(value, this._textLexers().lexBlocks);
    const overlay = this.createOverlay(textarea, {
      maxChars: CONFIG.edit.invisibleMarkMaxChars,
      maxMarks: CONFIG.edit.invisibleMarkMaxMarks,
      lineEndMarks: MarkdownTextOps.usesHardBreaks(blockType) ? lineEndMarks : null,
    });
    /** @type {OpenEditor} */ (this._editor).overlay = overlay;
    overlay.attach();
    this._scheduleSpellCheck(0);
  }

  // ---- internals: pointer (INV-29, INV-30) ----

  /**
   * @purity non-pure
   * @param {PointerEvent} e
   */
  _handlePointerDown(e) {
    const node = /** @type {Node|null} */ (e.target);
    const onGapLine = this._gaps.isLineNode(node);
    if (!onGapLine) this._gaps.hide(); // a touch shows it until the next press
    const inEditor = this._isInEditor(node) || this._cells.containsNode(node);
    const inPalette = this.host.isPaletteNode(node);
    const onScrollbar = this._isScrollbarPress(e);
    // INV-30: while a cell is open, its table is not outside; a press on
    // another of its cells is a cell tap at pointerup.
    const inSessionTable = !inEditor && this._cells.isInSessionTable(node);
    const outside = !inEditor && !inPalette && !onScrollbar && !inSessionTable;
    // INV-73: a touch on a gap between blocks (in the preview, not on the
    // top bar over it) shows its line at pointerup (a tap on that line
    // inserts); it opens no block.
    const onPreview = node instanceof Node && this.preview.contains(node);
    const gap = outside && onPreview && !onGapLine && e.pointerType !== "mouse" && e.button === 0 ? this._gaps.gapAt(e.clientX, e.clientY) : null;
    // The block id (and the cell) and its place on screen are taken now;
    // layout may move before pointerup (a mouse press commits an open
    // editor below).
    const target = /** @type {BlockEditTarget|null} */ (gap ?? ((outside || inSessionTable) && e.button === 0 ? this._targetAt(node) : null));
    if (target?.kind === "cell") target.caret = this._caretOf(target, e);
    if (target?.kind === "block") target.textPlace = this._textPlaceOf(target, e);
    // INV-46: where the tapped block is before an open editor or cell is
    // committed by this press (nothing moves when none is open)
    const isOpen = this._editor !== null || this._cells.isOpen();
    if (target && outside && isOpen && PLACED_KINDS.has(target.kind)) /** @type {PlacedTarget} */ (target).place = this._placeOf(/** @type {PlacedTarget} */ (target).id);
    this._press = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      pointerType: e.pointerType,
      outside,
      target,
    };
    if (outside && e.pointerType === "mouse") this.dispatch("pointerPressedOutside");
  }

  /**
   * @purity non-pure
   * @param {PointerEvent} e
   */
  _handlePointerUp(e) {
    const press = this._press;
    this._press = null;
    if (!press || press.pointerId !== e.pointerId) return;
    if (isPastActivation(press, { x: e.clientX, y: e.clientY })) return; // a drag, judged at the release only
    const isTap = press.target !== null && this._isSelectionEmpty();
    const target = press.target?.kind === "cell" ? { ...press.target, caret: { ...press.target.caret, x: e.clientX, y: e.clientY } } : press.target;
    const isEditing = this._currentBlockEditState === EDITING || this._currentBlockEditState === CELL;
    if (target?.kind === "gap") {
      // INV-73: an open editor or cell is committed (outside); then the line
      // shows where the gap is now
      if (isEditing) this.dispatch("pointerPressedOutside");
      const gap = isTap ? this._gaps.gapAt(e.clientX, e.clientY) : null;
      if (gap) this._gaps.show(gap);
      return;
    }
    if (isEditing && press.outside && press.pointerType !== "mouse") {
      this.dispatch(isTap ? /** @type {string} */ (this._tapEvent(/** @type {BlockEditTarget} */ (target), true)) : "pointerPressedOutside", target);
      return;
    }
    if (!isTap) return;
    const event = this._tapEvent(/** @type {BlockEditTarget} */ (target), false);
    if (event) this.dispatch(event, target);
  }

  /**
   * The 11-c event of a tap on target. whileEditing: a touch tap outside
   * the open editor or cell (it commits there, INV-30). The *WithUnrenderedEditor
   * events come from editModeIdle only (#editor focus ends editing).
   * @purity semi-pure-mutable
   * @param {BlockEditTarget} target
   * @param {boolean} whileEditing
   * @returns {string|null}
   */
  _tapEvent(target, whileEditing) {
    const unrendered = !whileEditing && this.host.isEditorChangedSinceRender() ? "WithUnrenderedEditor" : "";
    switch (target.kind) {
      case "cell":
        return `cellTapped${unrendered}`;
      case "tableSource":
        return `tableSourceTapped${unrendered}`;
      case "tableMargin":
        return whileEditing ? "pointerPressedOutside" : null; // W6 / M1: opens nothing
      default:
        return whileEditing ? "otherBlockTapped" : `blockTapped${unrendered}`;
    }
  }

  /**
   * @purity non-pure
   */
  _forgetPress() {
    this._press = null;
  }

  /**
   * The block a tap on node would open, or null (exclusions of INV-29).
   * @purity semi-pure-mutable
   * @param {EventTarget|null} node
   * @returns {BlockEditTarget|null}
   */
  _targetAt(node) {
    if (!(node instanceof Element) || !this.preview.contains(node) || node === this.preview) return null;
    if (node.closest(OPEN_EXCLUDED_SELECTOR)) return null;
    const empty = this.blockLocator.getEmptyBlockElement();
    if (empty && empty.contains(node)) return { kind: "empty" };
    const id = this.blockLocator.findBlockIdAt(node);
    if (id === null) return null;
    const table = this.blockLocator.getTableElement(id);
    if (!table) return { kind: "block", id };
    // INV-29 (a) to (c): a cell of the rendered table, the tab, or the margin
    if (this.blockLocator.isTableTab(node)) return { kind: "tableSource", id };
    const at = TableCellEditor.cellAt(table, node);
    return at ? { kind: "cell", id, row: at.row, col: at.col } : { kind: "tableMargin", id };
  }

  /**
   * Inside the open editor (by reference; its wrapper counts as the editor).
   * @purity semi-pure-mutable
   * @param {EventTarget|null} node
   * @returns {boolean}
   */
  _isInEditor(node) {
    const openEditor = this._editor;
    return openEditor !== null && (node === openEditor.wrapper || openEditor.textarea.contains(/** @type {Node|null} */ (node)));
  }

  /**
   * A press on the scroll bar of the preview (or of the page): not "outside",
   * and not a double click on the preview (ScrollMemento owns the check).
   * @purity semi-pure-mutable
   * @param {MouseEvent} e
   * @returns {boolean}
   */
  _isScrollbarPress(e) {
    return this.scrollMemento.isScrollbarPress(e);
  }

  /**
   * @purity semi-pure-mutable
   */
  _isSelectionEmpty() {
    const selection = window.getSelection();
    return !selection || selection.isCollapsed;
  }

  // ---- internals: editor keys and size ----

  /**
   * Summary: Esc applies and closes; Shift+Enter in a table inserts the line break text and Enter is the browser's newline there (owner ruling B2); Enter / Shift+Enter in a paragraph, list or quote, or in an editor with no type (a gap editor, the empty block), the line break mark; with Ctrl / Alt / Meta, Enter is the browser's in all of them. Tab is left to the browser. Nothing is done during IME composition.
   * Spec: INV-28, INV-27, INV-71, INV-73 (5), INV-53.
   * @purity non-pure
   * @param {KeyboardEvent} e
   */
  _handleKeyDown(e) {
    if (e.isComposing || e.keyCode === 229 || this._composing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!e.repeat) this.dispatch("escapePressed"); // a held Esc acts once (ruling Q-a)
    } else if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // with Ctrl / Alt / Meta, Enter is the browser's (INV-27 by owner ruling Q-b, INV-71)
      if (/** @type {OpenEditor} */ (this._editor).blockType === "table") {
        if (!e.shiftKey) return; // the browser's newline (owner ruling B2)
        e.preventDefault();
        this._insertTableLineBreak();
      } else if (MarkdownTextOps.usesHardBreaks(/** @type {OpenEditor} */ (this._editor).blockType)) {
        this._insertHardBreak(e);
      }
    }
  }

  /**
   * INV-71: the line break mark through the editor's undoable insert; a
   * line that is not paragraph text keeps the browser's newline.
   * @purity non-pure
   * @param {KeyboardEvent} e
   */
  _insertHardBreak(e) {
    if (this._isHugeBlock()) return; // the browser's newline (owner ruling 2026-10-23)
    const { textarea } = /** @type {OpenEditor} */ (this._editor);
    const edit = MarkdownTextOps.insertHardBreak(textarea.value, textarea.selectionStart, textarea.selectionEnd, this._textLexers());
    if (!edit) return;
    e.preventDefault();
    if (!this._replaceText(edit)) this._handleInput();
  }

  /**
   * @purity non-pure
   */
  _insertTableLineBreak() {
    const { textarea } = /** @type {OpenEditor} */ (this._editor);
    const start = textarea.selectionStart;
    const text = textarea.value.slice(0, start) + textarea.value.slice(textarea.selectionEnd);
    if (!this._replaceText(MarkdownTextOps.insertTextAt(text, start, CONFIG.edit.tableLineBreak))) this._handleInput();
  }

  /**
   * Replace the editor text with edit.text as one undoable step: only the
   * changed range is selected and inserted with execCommand("insertText"),
   * which the browser puts on the editor's own undo history (INV-52, OS-18).
   * Where that is refused or missing, the value is assigned instead.
   * @purity non-pure
   * @param {{text: string, selStart: number, selEnd: number}} edit
   * @returns {boolean} true when the browser inserted it (its input event has run)
   */
  _replaceText(edit) {
    const { textarea } = /** @type {OpenEditor} */ (this._editor);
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
      this.editGeneration++; // also when assigned: no input event then
    }
    textarea.setSelectionRange(edit.selStart, edit.selEnd);
    textarea.focus({ preventScroll: true });
    /** @type {OpenEditor} */ (this._editor).overlay?.refresh(); // an assigned value fires no input event
    return byBrowser;
  }

  /**
   * @purity non-pure
   */
  _handleInput() {
    this.editGeneration++;
    this._fitKeepingView();
    this.host.onEditorInput();
    this._scheduleSpellCheck(CONFIG.spell.squigglePauseMs);
  }

  /**
   * Summary: check the open editor's words after a pause (INV-114 (1)); a key only sets the timer again.
   * @param {number} pauseMs - 0: the first idle turn after the editor opened
   * @purity non-pure
   */
  _scheduleSpellCheck(pauseMs) {
    const spelling = this.host.spelling;
    if (!spelling || !this._editor || !SPELL_BLOCK_TYPES.has(this._editor.blockType)) return;
    clearTimeout(this._spellTimer);
    /** @purity non-pure */
    const checkNow = () => {
      this._spellTimer = 0;
      this.refreshSpelling();
    };
    this._spellTimer = setTimeout(checkNow, pauseMs);
  }

  /**
   * Summary: underline the suspect words of the open editor now (after a pause, or after [Ignore]).
   * Spec: INV-114 (1)(4). Not while an IME composes (its end checks again). The
   * dictionary runs here the first time, never in the task that opens the editor.
   * @purity non-pure
   */
  refreshSpelling() {
    const spelling = this.host.spelling;
    const editor = this._editor;
    if (!spelling || !editor || !editor.overlay || this._composing || !SPELL_BLOCK_TYPES.has(editor.blockType)) return;
    const dictionary = spelling.peek();
    if (!dictionary) {
      /** @purity non-pure */
      const again = () => {
        if (this._editor === editor) this.refreshSpelling();
      };
      // Why: a dictionary that cannot run draws no wavy lines (INV-115 (2)); nothing to tell here.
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
    editor.overlay.setSpellMarks(text, ranges);
  }

  /**
   * INV-40: fit the height to the text the input left, and keep the view.
   * @purity non-pure
   */
  _fitKeepingView() {
    const { scrolls } = /** @type {OpenEditor} */ (this._editor);
    // the view before this input: where it was at its last scroll (reading
    // it now would lay out the document once more, G10)
    const before = scrolls ? scrolls.last() : null;
    const now = this._fitHeight(before);
    if (now) this._keepViewAcrossInput(/** @type {number} */ (before), now);
  }

  /**
   * INV-40: the input moved the view: it goes back where it was before the
   * input, and from there the least that shows the caret's line (none when
   * the line is in view there). WebKit can move the view far off at an
   * insert, even past the caret (the iPad, beta2: to the start of the
   * block, and back at the next key), and Chromium's scroll anchoring moves
   * it a line at a hard break. A caret too far into a wrapping text to be
   * measured keeps the browser's move, but for a view pulled back to the
   * end. Laid out only after a move.
   * @purity non-pure
   * @param {number} before - the view's position before the input
   * @param {{at: number, pulled: boolean}} now - its position after it, and
   *   whether the browser pulled it back to its end while the editor was
   *   short (both read in the layout of the measure)
   */
  _keepViewAcrossInput(before, now) {
    const moved = now.at - before;
    if (Math.abs(moved) < 1) return;
    const { textarea } = /** @type {OpenEditor} */ (this._editor);
    const lineTop = BlockCaretMap.caretOffsetIn(textarea, textarea.selectionEnd, CONFIG.edit.caretLineMaxChars);
    if (lineTop === null) {
      // the caret's line cannot be measured: only a view pulled back to the
      // end is put back (ESF-1, ESF-8); another move is the browser's
      if (now.pulled) this.scrollMemento.restore(before);
      return;
    }
    const style = getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * NORMAL_LINE_HEIGHT;
    // where the caret's line is on screen with the view back where it was
    const top = textarea.getBoundingClientRect().top + lineTop + moved;
    const shownTop = this.scrollMemento.shownTop();
    const shownBottom = this.scrollMemento.shownBottom();
    let target = before;
    if (top < shownTop) target += top - shownTop;
    else if (top + lineHeight > shownBottom) target += Math.min(top + lineHeight - shownBottom, top - shownTop);
    if (Math.abs(target - now.at) >= 1) this.scrollMemento.restore(target);
  }

  /**
   * INV-69 (Ctrl+V / Cmd+V, and the context menu's paste): selected text,
   * the paste's text/plain a URL (read synchronously, no permission), the
   * selected text not a URL itself (ruling Q6), and the selection where a
   * link can go (formatRange with strictEnds: one inline range, not in a
   * code span, an inline HTML tag or a link destination): the paste is
   * stopped and the selection becomes a link, put in as one undoable step
   * of the editor. Otherwise the browser's paste is left alone.
   * @purity non-pure
   * @param {ClipboardEvent} e
   */
  _handlePaste(e) {
    if (!this._editor || this._composing) return;
    const { textarea } = /** @type {OpenEditor} */ (this._editor);
    const { selectionStart: start, selectionEnd: end } = textarea;
    if (start === end) return;
    const options = ClipboardLink.urlOptions();
    const url = ClipboardLink.urlFromPasteEvent(e, options);
    if (!url || ClipboardLink.isLinkableUrl(textarea.value.slice(start, end), options.schemes, options.maxLength)) return;
    const edit = MarkdownTextOps.formatRange(textarea.value, start, end, /** @type {import("./InlineRuns.js").InlineOp} */ (ClipboardLink.linkOp(url, true)), this._formatContext());
    if (!edit) return;
    e.preventDefault();
    if (!this._replaceText(edit)) this._handleInput();
  }

  /**
   * @purity non-pure
   * @param {boolean} isComposing
   */
  _setComposing(isComposing) {
    this._composing = isComposing;
  }

  /**
   * The end of an IME composition: the composed text can be shorter than
   * what was being composed, so the height is fitted to it in full (INV-40).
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
   * INV-40: the editor is as tall as its content. An input that only added
   * text (or one during an IME composition, or no change) cannot make it
   * shorter while its width stays: the editor's own scrollHeight shows how
   * much it grew, and the editor is not made shorter to be measured. Made short, WebKit can show
   * the caret where it is in the short editor and move the view there (the
   * iPad, beta2: to the start of the block, at the first key). When the
   * editor opens (no caret yet), and after an input that took text away (a
   * deletion, a replacement, an undo), and when the editor got wider (an
   * iPad turned, a window widened: fewer lines wrap), the height is set to
   * auto to be measured, as a shorter text can only be measured so
   * (_keepViewAcrossInput puts back a view the browser moves then).
   * @purity non-pure
   * @param {number|null} [before] - the view's position before the input:
   *   the view is then read too
   * @returns {{at: number, pulled: boolean}|null} the view's position and
   *   whether it was pulled back to its end from before, read in the layout
   *   of the measure (before the new height), or null when not asked
   */
  _fitHeight(before = null) {
    const editor = /** @type {OpenEditor} */ (this._editor);
    const { textarea } = editor;
    const text = textarea.value;
    const prev = editor.fitted;
    const grew = prev !== null && (text === prev || this._composing || BlockEditController._onlyInserted(prev, text, textarea.selectionEnd));
    editor.fitted = text;
    // box-sizing: border-box (style.css): the height includes the borders
    const measure = () => textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight;
    let height = grew ? measure() : null;
    // read in that layout: a width that changed makes the editor measured short
    if (height !== null && textarea.clientWidth !== editor.fittedWidth) height = null;
    if (height === null) {
      textarea.style.height = "auto";
      height = measure();
    }
    editor.fittedWidth = textarea.clientWidth;
    let view = null;
    if (before !== null) {
      const at = this.scrollMemento.save();
      view = { at, pulled: at < before && this.scrollMemento.isPulledBackFrom(before) };
    }
    textarea.style.height = `${height}px`;
    return view;
  }

  /**
   * after is before with text inserted just before end (the caret after
   * typing or a paste), nothing taken away.
   * @purity pure
   * @param {string} before
   * @param {string} after
   * @param {number} end
   * @returns {boolean}
   */
  static _onlyInserted(before, after, end) {
    const start = end - (after.length - before.length);
    return start >= 0 && start < end && after.slice(0, start) === before.slice(0, start) && after.slice(end) === before.slice(start);
  }
}

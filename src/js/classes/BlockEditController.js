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
 */

/**
 * @typedef {{wrapper: Element, anchor: PlaceAnchor}} TappedPlace
 */

/**
 * @typedef {{count: number, afterSpace: boolean, lineOffset: number, index: number, text: string}} TextPlace
 */

/**
 * @typedef {{kind: "empty", id?: undefined}} EmptyTarget
 */

/**
 * @typedef {{kind: "none", id?: undefined}} NoneTarget
 */

/**
 * @typedef {{kind: "block", id: number, textPlace?: TextPlace|null, place?: TappedPlace|null, caretLineEnd?: number}} BlockTarget
 */

/**
 * @typedef {{kind: "cell", id: number, row: number, col: number, caret?: {x: number, y: number, top?: number|null}|null, selectAll?: boolean, place?: TappedPlace|null}} CellTarget
 */

/**
 * @typedef {{kind: "tableSource", id: number, place?: TappedPlace|null}} TableSourceTarget
 */

/**
 * @typedef {{kind: "tableMargin", id: number}} TableMarginTarget
 */

/**
 * @typedef {{kind: "insert", raw: string, opens: "cell"|"source"|"none", id?: undefined}} InsertTarget
 */

/**
 * @typedef {import("./BlockRangeSelection.js").BlockRange & {id?: undefined}} RangeTarget
 */

/**
 * @typedef {{op: import("./TableCellEditor.js").TableOperation, kind?: undefined, id?: undefined}} TableOperationTarget
 */

/**
 * @typedef {EmptyTarget|NoneTarget|BlockTarget|CellTarget|TableSourceTarget|TableMarginTarget|import("./BlockGapInsert.js").GapTarget & {id?: undefined}|InsertTarget|RangeTarget|TableOperationTarget} BlockEditTarget
 */

/**
 * @typedef {BlockTarget|CellTarget|TableSourceTarget|TableMarginTarget} BlockIdTarget
 */

/**
 * @typedef {BlockTarget|CellTarget|TableSourceTarget} PlacedTarget
 */

/**
 * @typedef {{kind: "block", blockId: number|null, generation: number, start: number, end: number}} BlockLinkTarget
 */

/**
 * @typedef {{textarea: HTMLTextAreaElement, wrapper: Element, blockId: number|null, blockType: string|null, original: string, savedNodes: ChildNode[], overlay: InvisibleCharOverlay|null, gap: {afterBlockId: number|null}|null, matched: boolean, scrolls: {last: () => number, stop: () => void}|null, fitted: string|null, fittedWidth: number|null}} OpenEditor
 */

/**
 * @typedef {{peek: () => {isKnown: (word: string, ignored?: Set<string>) => boolean}|null, load: () => Promise<unknown>, lex: (text: string) => import("marked").Token[], ignored: Set<string>}} BlockEditSpelling
 */

/**
 * @typedef {{showPalette: () => void, hidePalette: () => void, isPaletteNode: (node: EventTarget|null) => boolean, isEditorChangedSinceRender: () => boolean, renderFromEditor: () => void, onEditorInput: () => void, onEditStateChanged: () => void, onTransitionEnded?: () => void, showToast: (message: string) => void, writeClipboardNow: (text: string) => boolean, writeClipboardLater: (text: string) => Promise<boolean>, isApple?: boolean, spelling?: BlockEditSpelling|null}} BlockEditHost
 */

/** Spec: INV-114 (3). The block editors that get wavy lines: the prose blocks, and those with no type (a gap, an empty document). */
const SPELL_BLOCK_TYPES = new Set([null, "paragraph", "heading", "list", "blockquote", "table"]);

const BROWSING = "browsingPreview";
const IDLE = "editModeIdle";
const EDITING = "editingBlock";
const CELL = "editingCell";

// Spec: INV-64.
// Summary: The map shall name the move of each INV-64 event: to the cell, or (the id not kept) out of the table session.
/** @type {Record<string, string>} */
const MOVE_EVENTS = { nextCellRequested: "next", previousCellRequested: "previous", cellBelowRequested: "below" };
// Spec: INV-46.
// Summary: PLACED_KINDS shall list the taps whose block keeps its place on screen when an editor above it closes first, and OPENING_ACTIONS the actions that open that block or its table.
/** @type {Set<string|undefined>} */
const PLACED_KINDS = new Set(["block", "cell", "tableSource"]);
const OPENING_ACTIONS = new Set(["openBlockEditor", "startTableSession", "openTableSourceWithToast"]);
const CELL_ACTIONS = new Set(["openCell", "commitCell", "discardCell", "endTableSession"]);
// Spec: INV-74.
const RANGE_MESSAGES = CONFIG.messages.blockRange;
/** @type {Record<string, string>} */
const RANGE_EVENTS = { delete: "blockRangeDeleteRequested", cut: "blockRangeCutRequested", copy: "blockRangeCopyRequested" };
// Spec: INV-40.
// Summary: The constant shall be a line height of "normal" as a multiple of the font size, about what browsers use.
const NORMAL_LINE_HEIGHT = 1.2;

// Spec: INV-29.
// Why: The list is kept as written in the spec, because user HTML may contain the same classes and roles, and they stay excluded (ruling T2); the editor and the palette are recognized by reference.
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

// Spec: INV-83, 5.14.13.
// Summary: Each entry shall name the selectors of the rendered element a block editor takes its text style from (the first that matches), the element whose margins it takes, and whether it takes its padding too (a code block's).
// Why: Other types (a table's source, math, a diagram, HTML) keep the monospace.
/** @type {Record<string, {text: string[], box: string, padding?: boolean}>} */
const MATCHED_TEXT = {
  paragraph: { text: ["p"], box: "p" },
  heading: { text: ["h1, h2, h3, h4, h5, h6"], box: "h1, h2, h3, h4, h5, h6" },
  list: { text: ["li"], box: "ul, ol" },
  blockquote: { text: ["blockquote p", "blockquote"], box: "blockquote" },
  code: { text: ["pre code", "pre"], box: "pre", padding: true },
};

// Spec: INV-57.
// Why: A double click here keeps its own meaning, the zoom reset of a diagram.
const DIAGRAM_SELECTOR = [".mermaid", ".plantuml-wrapper", ".plantuml-diagram", ".plantuml-pending"].join(", ");

const STATES = [BROWSING, IDLE, EDITING, CELL];
/**
 * @purity pure
 * @param {...(import("../stateTable.js").TableEntry|null)} cells
 */
const transitions = (...cells) => row(STATES, cells);

/**
 * Spec: INV-64, 11-c.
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
 * Spec: 11-c, INV-45.
 * Why: The caller (UIController) does "enqueueFullRender" after dispatch returns and "showToast" is part of host.renderFromEditor(), so neither is an action here.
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
  // Spec: INV-28, INV-74.
  // Why: Esc applies and closes (owner ruling D1) and Ctrl+Z then takes it back; a block range is taken away first (owner ruling D14).
  escapePressed: transitions(
    null,
    choice(cell(IDLE, ["clearBlockRange"], "hasBlockRange"), cell(BROWSING, ["hidePalette"])),
    cell(IDLE, ["commitBlock"], "isImeIdle"),
    cell(IDLE, ["commitCell", "endTableSession"], "isImeIdle"),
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
  ),
  // Spec: INV-48, INV-59.
  // Why: A changed editor or cell has nothing to redo (R2), so it stays open and the redo record is kept.
  redoRequested: transitions(
    null,
    cell(IDLE, ["redoLastUnit"]),
    choice(cell(EDITING, [], "hasUncommittedChange"), cell(IDLE, ["commitBlock", "redoLastUnit"])),
    choice(cell(CELL, [], "hasUncommittedChange"), cell(IDLE, ["commitCell", "endTableSession", "redoLastUnit"])),
  ),
  saveRequested: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  saveAsRequested: transitions(null, null, cell(IDLE, ["commitBlock"]), cell(IDLE, ["commitCell", "endTableSession"])),
  // Spec: INV-80.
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
      // Spec: INV-62 (1).
      // Why: A table not editable by cell acts as a click there (owner ruling Q-c).
      cell(EDITING, ["clearSelection", "showPalette", "openTableSourceWithToast"], "isCellTarget"),
      cell(EDITING, ["clearSelection", "showPalette", "openBlockEditor"], "isEmptyDocument"),
      cell(EDITING, ["clearSelection", "showPalette", "openBlockEditor"], "isBlockTarget"),
      cell(IDLE, ["clearSelection", "showPalette"]),
    ),
    null,
    null,
    null,
  ),
  // Spec: INV-52.
  // Why: While editing, the editor is committed first as a change of its own, then the block goes in where planned; a place that refuses keeps the editor open and tells why.
  blockInsertRequested: transitions(
    null,
    cell(IDLE, ["insertBlock"]),
    choice(cell(IDLE, ["commitBlock", "insertBlock"], "canInsertBlock"), cell(EDITING, ["showInsertRefusedToast"])),
    null,
  ),
  // Spec: INV-73.
  // Why: Owner ruling B1: an open editor or cell is committed first as a change of its own, then an empty editor opens in that gap; what is typed goes in as a new block when it is committed, and an empty one changes nothing.
  gapInsertRequested: transitions(
    null,
    choice(
      cell(IDLE, ["renderFromEditor", "showToast"], "hasUnrenderedEditor"),
      cell(EDITING, ["resolveBlockById", "openBlockEditor"]),
    ),
    cell(EDITING, ["commitBlock", "resolveBlockById", "openBlockEditor"]),
    cell(EDITING, ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"]),
  ),
  // Spec: INV-74, INV-45.
  // Why: Owner rulings D1 to D14: the blocks a selection touches in the preview are deleted, cut or copied as a whole; a delete or a cut is one unit, and with an unrendered #editor nothing happens but the full render.
  // Why: A copy changes nothing, so it copies what is on screen.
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
  // Spec: INV-52.
  // Why: Once the inserted block has been drawn and nothing else happened meanwhile, a table opens its first cell and a Mermaid block its source; the math boxes open nothing, so this event is not dispatched for them.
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
 * Spec: 5.14.6, 11-c, INV-45, INV-74 (4), INV-62, INV-65.
 * Why: The editor element never leaves this class; text and selection go through getSelectionRange() and applyTextEdit() (LoD).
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
    this._editor = null; // Summary: Holds the open editor: { textarea, wrapper, blockId, blockType, original, savedNodes, overlay, gap, matched, scrolls, fitted, fittedWidth }.
    /** @type {ReturnType<import("./RendererOrchestrator.js").default["textLexers"]>|null} */
    this._lexers = null;
    /** @type {{pointerId: number, x: number, y: number, pointerType: string, outside: boolean, target: BlockEditTarget|null}|null} */
    this._press = null;
    this._composing = false;
    this._spellTimer = 0; // Spec: INV-114 (1).
    /** @type {number|null} */
    this._lastOpenedBlockId = null;
    this._transitionDepth = 0; // Spec: INV-45.
    /** @type {WeakMap<object, ReturnType<typeof MarkdownTextOps.planBlockInsert>>} */
    this._insertPlans = new WeakMap(); // Spec: INV-52.
    this._insertsPending = 0; // Why: Counts inserts whose opening after the render has not run (owner ruling D5).
    this.editGeneration = 0; // Spec: INV-69.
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
      isSuppressed: () => this._ranges.hasRange(), // Spec: INV-74.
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

  // Section: state machine (11-c)

  /**
   * Summary: The method shall handle one 11-c event, change nothing for a "-" cell, and return a Promise only for emptyDocumentStarted and blockInsertRequested, whose editor or cell opens after the render.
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
    // Spec: INV-45.
    // Why: The host defers the palette's button states while a crossing runs (a cell closes before the next one opens, K-1), and gets them once at the end of the outermost one, because a crossing can dispatch another.
    this._transitionDepth++;
    try {
      return this._run(next, target, event);
    } finally {
      this._transitionDepth--;
      if (this._transitionDepth === 0) this.host.onTransitionEnded?.();
    }
  }

  /**
   * Spec: INV-52.
   * Why: An insert's block is not drawn yet and its cell or source opens after the render, so the page's one-key shortcuts wait meanwhile (owner ruling D5).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isInsertPending() {
    return this._insertsPending > 0;
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isInTransition() {
    return this._transitionDepth > 0;
  }

  /**
   * Spec: INV-57, INV-29.
   * Summary: The method shall return what a double click opens, for previewDoubleClicked: null on the scroll bar, inside the INV-29 exclusions and the diagrams; {kind: "empty"} when the document has no block; {kind: "block", id}; {kind: "cell", id, row, col, caret}; or {kind: "none"} for a margin, also a table's.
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
   * Spec: INV-59 (b).
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isEditorElement(node) {
    return this._editor !== null && node === this._editor.textarea;
  }

  /**
   * Spec: INV-59 (c).
   * @purity semi-pure-mutable
   * @param {Node|null} node
   * @returns {boolean}
   */
  isCellElement(node) {
    return this._cells.containsNode(node);
  }

  /**
   * Spec: INV-74.
   * Summary: The method shall read now the block range the selection makes in edit mode, {kind: "blockRange", firstId, lastId}, or null (none, not editModeIdle, or the focus in a text entry), and show nothing.
   * @purity semi-pure-mutable
   * @returns {import("./BlockRangeSelection.js").BlockRange|null}
   */
  readBlockRange() {
    return this._ranges.readRange();
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditing() {
    // Why: The editor itself decides, so a commit's onModelChanged (inside the transition) already sees the editor closed; a cell closes before its commit too.
    return this._editor !== null || this._cells.isOpen();
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditingCell() {
    return this._cells.isOpen();
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   * @returns {{row: number, col: number, columns: number, alignment: string, kind: string}|null}
   */
  cellState() {
    return this._cells.cellState();
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditingTable() {
    return this._editor !== null && this._editor.blockType === "table";
  }

  /**
   * Spec: INV-52.
   * @purity semi-pure-mutable
   * @returns {number|null}
   */
  getLastOpenedBlockId() {
    return this._lastOpenedBlockId;
  }

  /**
   * Spec: INV-21.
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
   * Spec: 5.15.5, INV-67 (6).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canFormatSelection() {
    if (this._cells.isOpen()) return this._cells.canFormatSelection();
    const range = this.getSelectionRange();
    if (!range || range.selStart === range.selEnd) return false;
    // Why: In a huge block (isHugeBlock) any selection counts, so no lexing runs here and the format checks when pressed.
    if (this._isHugeBlock()) return true;
    return MarkdownTextOps.canFormatRange(range.text, range.selStart, range.selEnd, this._textLexers().lexBlocks);
  }

  /**
   * Spec: INV-66, INV-67.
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
   * Spec: INV-69.
   * Summary: The method shall return the link target of the open editor or cell, which the button compares by value once the clipboard has been read.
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
   * Spec: 5.15.5, INV-67 (6).
   * Why: Owner ruling F-R1 allows a caret where a link can go in.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canPasteLink() {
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
   * Spec: INV-69.
   * Summary: The method shall turn the selection into a link to url, or with no selection put a link in at the caret with its text label (the clipboard's link text) or else url, selected, as an editor change (not a commit).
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
        ? // Why: The text is the clipboard's link text, or the URL when that text cannot go in as written.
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
   * Spec: 5.15.5, INV-51, INV-71.
   * Why: Only the place is checked with one inline lexing, and a huge block is not lexed.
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
   * Spec: INV-52.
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
   * Spec: INV-52, OS-18.
   * @purity non-pure
   * @param {{text: string, selStart: number, selEnd: number}} edit
   */
  applyTextEdit(edit) {
    if (!this._editor) return;
    // Why: a value assigned without the browser fires no input event, so no wavy-line check would follow (INV-114 (1)).
    if (!this._replaceText(edit)) this._scheduleSpellCheck(CONFIG.spell.squigglePauseMs);
    this._fitHeight();
  }

  // Section: internals: guards and actions

  /**
   * Spec: INV-70.
   * Summary: The method shall return true when the open block editor holds more than CONFIG.edit.invisibleMarkMaxChars characters (owner ruling 2026-10-23).
   * Why: Its whole text is not lexed on each key or frame; Enter is the browser's newline, and the format and link buttons are on for a selection and check when pressed.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  _isHugeBlock() {
    return this._editor !== null && this._editor.textarea.value.length > CONFIG.edit.invisibleMarkMaxChars;
  }

  /**
   * Why: The format buttons of a huge block (_isHugeBlock) are on without checking, so a format that cannot go in is told (owner ruling Q-f).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isHugeBlock() {
    return this._isHugeBlock();
  }

  /**
   * @purity non-pure
   * @returns {{lexBlocks: import("./MarkdownTextOps.js").Lexer, lexInline: import("./MarkdownTextOps.js").Lexer, colors: string[]}}
   */
  _formatContext() {
    const { lexBlocks, lexInline } = this._textLexers();
    return { lexBlocks, lexInline, colors: Object.values(CONFIG.edit.textColors).map((c) => c.light) };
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
    // Why: The cache holds the last two texts, so the editor's text and a rewrite of it checked in the same frame (a link on an empty line) do not push each other out; the inline lexing works the same way, so the button states of one frame lex the inline range once; the tokens are only read.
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
   * Spec: 11-c.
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
    // Spec: INV-64.
    const move = MOVE_EVENTS[event] ? this._cellTarget(this._cells.neighbour(/** @type {"next"|"previous"|"below"} */ (MOVE_EVENTS[event]))) : null;
    let rendering = null;
    let committed = null;
    let inserting = null; // Summary: Holds { rendering, blockId, model } of insertBlock.
    const modelBefore = this.orchestrator.getModel();
    // Spec: INV-46, PRT-U07.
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
          // Spec: INV-57.
          window.getSelection()?.removeAllRanges();
          break;
        case "undoLastUnit":
          // Spec: INV-48 (2), INV-45.
          // Why: #editor changes are rendered first instead.
          if (this.host.isEditorChangedSinceRender()) this.host.renderFromEditor();
          else this.orchestrator.undoLastCommit();
          break;
        case "undoJustCommitted":
          // Spec: INV-48 (1).
          // Why: Only the unit the commit of this crossing made is undone (R1).
          if (this.orchestrator.getModel() !== modelBefore) this.orchestrator.undoLastCommit();
          break;
        case "redoLastUnit":
          // Why: As in undoLastUnit, #editor changes are rendered instead (R3).
          if (this.host.isEditorChangedSinceRender()) this.host.renderFromEditor();
          else this.orchestrator.redoLastCommit();
          break;
        case "startTableSession":
          // Why: When the tapped table is gone because the commit before changed it, nothing opens.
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
          // Why: The toast shows only when the source did open, because the table may be gone.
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
          // Why: showToast is done inside renderFromEditor and enqueueFullRender by the caller, so this case does nothing.
          break;
      }
    }
    // Spec: 11-c.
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
    // Why: The empty block exists only after the full render.
    this._settle(IDLE);
    return rendering.then(() => this._openEmptyAfterRender());
  }

  /**
   * Spec: INV-74 (4).
   * Summary: The method shall give the source of the range to the host to write to the clipboard, now or else a little later through navigator.clipboard, show a check on the Copy button once written (U3) or a toast when it failed, and do nothing for ids no longer in the model.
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
   * Spec: INV-74 (4).
   * Why: A cut deletes only when its source was written now; else its blocks stay, nothing is written later, and a toast says so (coordinator ruling 2026-10-24).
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
   * Spec: INV-74 (3), INV-51.
   * Why: The scroll anchor is taken first, while the layout is clean, because taking the frame off first would lay the preview out again.
   * @purity non-pure
   * @param {BlockEditTarget|null} target
   */
  _deleteBlockRange(target) {
    if (target?.kind === "blockRange") void this.orchestrator.deleteBlocks(target.firstId, target.lastId);
    this._ranges.clearSelection();
  }

  /**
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
   * Spec: INV-52.
   * Why: The plan is worked out once per press (the guard, then insertBlock after the commit) and kept per target, so the guard and insertBlock share it.
   * @purity non-pure
   * @param {InsertTarget} target - the blockInsertRequested target
   * @returns {ReturnType<typeof MarkdownTextOps.planBlockInsert>}
   */
  _insertPlan(target) {
    let plan = this._insertPlans.get(target);
    if (!plan) {
      let range = this.getSelectionRange();
      if (range && /** @type {OpenEditor} */ (this._editor).gap) {
        // Spec: INV-73.
        const { text, lead } = BlockEditController._gapText(range.text);
        range = /** @type {{text: string, selStart: number, selEnd: number}} */ ({ text, selEnd: Math.min(Math.max(range.selEnd - lead, 0), text.length) });
      }
      plan = range
        ? MarkdownTextOps.planBlockInsert(range.text, range.selEnd, /** @type {OpenEditor} */ (this._editor).blockType, {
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
   * Summary: The method shall put target.raw in as one change of its own, where the plan puts it in the committed text after a commit, else after the last opened block or at the end, make the inserted block (the last one when raw has more blocks) the last opened one, and return null without a model.
   * Why: After a commit the plan cuts that block in two and drops the line end spaces that no longer break a line.
   * Why: The block at the committed block's start keeps its place: its upper part, or the inserted block when it went above.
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
    this._lastOpenedBlockId = lastBlockId; // Why: The next insert goes after this block, so its id is kept (review L5).
    return { rendering, blockId, model: /** @type {MarkdownBlockModel} */ (this.orchestrator.getModel()) };
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall, only when nothing happened since the insert (still editModeIdle, no editor or cell open, the model is the insert's, no unrendered #editor change) and the block is of the inserted kind, open a table's first header cell with its text selected or a Mermaid block's source with the caret at the end of the diagram's first line, then scroll the least that shows it.
   * Why: The math boxes (opens "none") open nothing so that they are seen drawn, and only get the least scroll that shows the first inserted block.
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
   * @purity non-pure
   * @param {string} to
   */
  _settle(to) {
    if (to === CELL && !this._cells.isOpen() && this._cells.sessionBlockId() !== null) {
      this._cells.endSession(); // Spec: 11-c.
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
    // Spec: INV-74.
    // Why: A block range exists only in editModeIdle, so an editor or a cell takes it away.
    if (next === EDITING || next === CELL) this._ranges.reset();
  }

  /**
   * Spec: INV-30.
   * Summary: The method shall return the tapped block's element and its place on screen before anything of the tap changed the layout, taken at pointerdown (a mouse press outside commits there) or else before the actions of the cell run, or null when the cell opens no block.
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
   * Spec: INV-46.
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
   * @purity semi-pure-mutable
   * @param {number} blockId
   * @returns {TappedPlace|null}
   */
  _placeOf(blockId) {
    const wrapper = this.blockLocator.getBlockElement(blockId);
    return wrapper ? { wrapper, anchor: this.scrollMemento.captureAnchor(wrapper) } : null;
  }

  /**
   * Spec: INV-30.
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
   * Spec: INV-73.
   * Summary: The method shall return the gap of a gapInsertRequested on the current model, as the block it comes after (null: before the first block) and the block after it, or null when it is gone.
   * Why: The start and the end of the document always stay; another gap follows its upper block, or else its lower one, because a commit before it may have changed either.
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
   * Spec: INV-57, INV-62.
   * Why: The cell can move before it opens (the palette's edit-mode layout, a commit above or in the same table), and the caret point follows it.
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
   * Spec: INV-84.
   * Why: It is taken at the press, because the block can move before it opens, and its text is matched to the source when it opens.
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
   * Spec: INV-83.
   * Summary: The method shall return the text style (font, size, weight, line height, margins, and a code block's padding) a block editor takes from the rendered block (the body text's for a new block: an empty document, a gap), or null so that the editor keeps its monospace (style.css).
   * Why: The style comes from the rendered block, so it is read before the block's content is taken out.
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
   * Spec: INV-84.
   * Why: caretOffsetIn adds a measuring copy to the page and removes it, so the method is non-pure.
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
   * @purity semi-pure-mutable
   * @param {{row: number, col: number}|null} at
   * @returns {CellTarget|null}
   */
  _cellTarget(at) {
    const id = this._cells.sessionBlockId();
    return at && id !== null ? { kind: "cell", id, row: at.row, col: at.col } : null;
  }

  /**
   * Spec: INV-46.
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
      // Spec: INV-73.
      wrapper = document.createElement("div");
      wrapper.className = "md-block md-block-gap";
      this.blockLocator.placeGapEditor(wrapper, target.afterBlockId, target.beforeBlockId);
    } else {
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
    // Spec: INV-83, INV-84.
    const textStyle = this._matchedTextStyle(wrapper, blockType, blockId === null);
    const place = blockId !== null && textStyle && /** @type {BlockTarget} */ (target).textPlace ? /** @type {BlockTarget} */ (target).textPlace : null;
    // Why: The block's text is as it was at the press, the same unless a commit at that press changed this block too, and then the caret is a little off.
    const renderedText = place ? place.text : "";
    const textarea = document.createElement("textarea");
    textarea.className = "md-block-editor";
    textarea.spellcheck = false;
    textarea.rows = 1;
    textarea.value = raw;
    textarea.style.overflowY = "hidden"; // Spec: INV-40.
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
      this.orchestrator.holdBlock(blockId); // Why: Ruling Q-d1.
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
      // Spec: INV-52.
      const end = raw.split("\n").slice(0, /** @type {number} */ (/** @type {BlockTarget} */ (target).caretLineEnd) + 1).join("\n").length;
      textarea.setSelectionRange(end, end);
    } else if (place) {
      // Spec: INV-84.
      const offset = sourceOffsetFor(raw, renderedText, blockType, place.count, place.afterSpace, place.index);
      textarea.setSelectionRange(offset, offset);
      const line = anchor ? this._editorLineOffset(this._editor, offset) : null;
      if (line !== null) kept = { offsetTop: /** @type {{offsetTop: number}} */ (anchor).offsetTop + place.lineOffset - line };
    }
    this.scrollMemento.restoreAnchor(kept, wrapper);
    // Spec: INV-40.
    // Why: This runs after the anchor, so the view is where it stays while typing.
    this._editor.scrolls = this.scrollMemento.noteScrolls();
    if (blockId !== null) this.orchestrator.retargetPendingAnchor(blockId);
    this.host.onEditStateChanged();
  }

  /**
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
    this._lexers = null; // Why: The kept block lexing belongs to the editor, so it is dropped when the editor closes.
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
   * Spec: INV-52.
   * Summary: The method shall close the editor, update the model, and return where the block's text is in the body now (start, and the text committed or kept) and the anchor taken, for an insert that follows, or null when no editor was open.
   * @purity non-pure
   * @returns {{start: number, text: string, anchor: import("./RendererOrchestrator.js").CapturedAnchor|null}|null}
   */
  _commitBlock() {
    // Spec: INV-46.
    // Why: The anchor is taken while the editor is still open and the layout is still clean, because the block's top does not move when its own content changes, whereas taking it after closing forced a layout of the whole preview (~20 ms on a 1 MB document).
    const open = this._editor;
    const anchor = open && (open.blockId !== null || open.gap) ? this.scrollMemento.captureAnchor(open.wrapper) : undefined;
    // Spec: INV-84.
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
    /** @purity non-pure */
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
      // Spec: INV-31, INV-49.
      if (text.trim() === "") return kept;
      void this.orchestrator.insertAfter(null, text);
      return { ...kept, start: this.orchestrator.getBody().length - text.length, text };
    }
    void this.orchestrator.commitBlock(closed.blockId, text, line ? /** @type {import("./RendererOrchestrator.js").CapturedAnchor} */ ({ ...anchor, line }) : anchor);
    return { ...kept, text };
  }

  /**
   * Spec: INV-84.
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
   * Spec: INV-73, INV-46.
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
    this._lastOpenedBlockId = blockId; // Spec: INV-52.
    // Why: The text went in as typed, after the blank lines the gap needed, which are only newlines.
    return { start: this.orchestrator.getBody().indexOf(text, offset), text, anchor };
  }

  /**
   * Spec: INV-73.
   * Summary: The method shall return value without the leading blank lines and trailing white space of a gap editor, which belong to the gap and not to the block, and lead, the length taken off the start.
   * @purity pure
   * @param {string} value
   * @returns {{text: string, lead: number}}
   */
  static _gapText(value) {
    const lead = /** @type {RegExpExecArray} */ (/^(?:[ \t]*\n)*/.exec(value))[0].length;
    return { text: value.slice(lead).trimEnd(), lead };
  }

  /**
   * Spec: INV-61, INV-71 (6), INV-73 (5).
   * Summary: The method shall return the text a changed block is committed with: a table is aligned, and in a paragraph, list or quote, or in an editor with no type (a gap editor, the empty block), line ends of spaces that make no line break go.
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
   * Spec: INV-70, INV-71.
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

  // Section: internals: pointer (INV-29, INV-30)

  /**
   * @purity non-pure
   * @param {PointerEvent} e
   */
  _handlePointerDown(e) {
    const node = /** @type {Node|null} */ (e.target);
    const onGapLine = this._gaps.isLineNode(node);
    if (!onGapLine) this._gaps.hide(); // Why: A touch shows the line until the next press, so this press hides it.
    const inEditor = this._isInEditor(node) || this._cells.containsNode(node);
    const inPalette = this.host.isPaletteNode(node);
    const onScrollbar = this._isScrollbarPress(e);
    // Spec: INV-30.
    // Why: While a cell is open, its table is not outside, so a press on another of its cells is a cell tap at pointerup.
    const inSessionTable = !inEditor && this._cells.isInSessionTable(node);
    const outside = !inEditor && !inPalette && !onScrollbar && !inSessionTable;
    // Spec: INV-73.
    // Summary: A touch on a gap between blocks, in the preview and not on the top bar over it, shows its line at pointerup and opens no block.
    const onPreview = node instanceof Node && this.preview.contains(node);
    const gap = outside && onPreview && !onGapLine && e.pointerType !== "mouse" && e.button === 0 ? this._gaps.gapAt(e.clientX, e.clientY) : null;
    // Why: The block id (and the cell) and its place on screen are taken now, because layout may move before pointerup when a mouse press commits an open editor below.
    const target = /** @type {BlockEditTarget|null} */ (gap ?? ((outside || inSessionTable) && e.button === 0 ? this._targetAt(node) : null));
    if (target?.kind === "cell") target.caret = this._caretOf(target, e);
    if (target?.kind === "block") target.textPlace = this._textPlaceOf(target, e);
    // Spec: INV-46.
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
    if (isPastActivation(press, { x: e.clientX, y: e.clientY })) return; // Why: A drag is judged at the release only.
    const isTap = press.target !== null && this._isSelectionEmpty();
    const target = press.target?.kind === "cell" ? { ...press.target, caret: { ...press.target.caret, x: e.clientX, y: e.clientY } } : press.target;
    const isEditing = this._currentBlockEditState === EDITING || this._currentBlockEditState === CELL;
    if (target?.kind === "gap") {
      // Spec: INV-73.
      // Why: An open editor or cell is committed as outside first, so the line shows where the gap is afterwards.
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
   * Spec: INV-30.
   * Why: whileEditing is a touch tap outside the open editor or cell, which commits there; the *WithUnrenderedEditor events come from editModeIdle only, because #editor focus ends editing.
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
        return whileEditing ? "pointerPressedOutside" : null; // Why: Rulings W6 / M1 decided that a table's margin opens nothing.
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
   * Spec: INV-29.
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
    // Spec: INV-29 (a), INV-29 (b), INV-29 (c).
    if (this.blockLocator.isTableTab(node)) return { kind: "tableSource", id };
    const at = TableCellEditor.cellAt(table, node);
    return at ? { kind: "cell", id, row: at.row, col: at.col } : { kind: "tableMargin", id };
  }

  /**
   * @purity semi-pure-mutable
   * @param {EventTarget|null} node
   * @returns {boolean}
   */
  _isInEditor(node) {
    const openEditor = this._editor;
    return openEditor !== null && (node === openEditor.wrapper || openEditor.textarea.contains(/** @type {Node|null} */ (node)));
  }

  /**
   * Why: A press on the scroll bar is neither "outside" nor a double click on the preview, so ScrollMemento owns the check that tells it.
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

  // Section: internals: editor keys and size

  /**
   * Spec: INV-28, INV-27, INV-71, INV-73 (5), INV-53.
   * Summary: Esc applies and closes; Shift+Enter in a table inserts the line break text; Enter / Shift+Enter in a paragraph, list or quote, or in an editor with no type, inserts the line break mark; Tab and Enter with Ctrl / Alt / Meta stay the browser's.
   * Why: Nothing is done during IME composition, because the composition owns the keys.
   * @purity non-pure
   * @param {KeyboardEvent} e
   */
  _handleKeyDown(e) {
    if (e.isComposing || e.keyCode === 229 || this._composing) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (!e.repeat) this.dispatch("escapePressed"); // Why: A held Esc acts once (ruling Q-a).
    } else if (e.key === "Enter" && !e.ctrlKey && !e.altKey && !e.metaKey) {
      // Spec: INV-27, INV-71.
      // Why: With Ctrl / Alt / Meta, Enter is the browser's (owner ruling Q-b).
      if (/** @type {OpenEditor} */ (this._editor).blockType === "table") {
        if (!e.shiftKey) return; // Why: Enter in a table is the browser's newline (owner ruling B2).
        e.preventDefault();
        this._insertTableLineBreak();
      } else if (MarkdownTextOps.usesHardBreaks(/** @type {OpenEditor} */ (this._editor).blockType)) {
        this._insertHardBreak(e);
      }
    }
  }

  /**
   * Spec: INV-71.
   * Why: A line that is not paragraph text keeps the browser's newline.
   * @purity non-pure
   * @param {KeyboardEvent} e
   */
  _insertHardBreak(e) {
    if (this._isHugeBlock()) return; // Why: A huge block keeps the browser's newline (owner ruling 2026-10-23).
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
   * Spec: INV-52, OS-18.
   * Why: Only the changed range is selected and inserted with execCommand("insertText"), because the browser puts that on the editor's own undo history; where that is refused or missing, the value is assigned instead.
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
      this.editGeneration++; // Why: An assigned value fires no input event, so the generation moves here too.
    }
    textarea.setSelectionRange(edit.selStart, edit.selEnd);
    textarea.focus({ preventScroll: true });
    /** @type {OpenEditor} */ (this._editor).overlay?.refresh(); // Why: An assigned value fires no input event, so the overlay is refreshed by hand.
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
   * Spec: INV-114 (1).
   * Why: A key only sets the timer again, so the check runs after a pause.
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
   * Spec: INV-114 (1), INV-114 (4).
   * Why: Nothing runs while an IME composes, because its end checks again.
   * Why: The dictionary runs here the first time, never in the task that opens the editor.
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
    editor.overlay.setSpellMarks(text, ranges);
  }

  /**
   * Spec: INV-40.
   * @purity non-pure
   */
  _fitKeepingView() {
    const { scrolls } = /** @type {OpenEditor} */ (this._editor);
    // Why: The view before this input is where it was at its last scroll, because reading it now would lay out the document once more (G10).
    const before = scrolls ? scrolls.last() : null;
    const now = this._fitHeight(before);
    if (now) this._keepViewAcrossInput(/** @type {number} */ (before), now);
  }

  /**
   * Spec: INV-40.
   * Summary: The method shall put the view back where it was before the input and from there scroll the least that shows the caret's line, none when the line is in view.
   * Why: WebKit can move the view far off at an insert, even past the caret (the iPad, beta2: to the start of the block, and back at the next key), and Chromium's scroll anchoring moves it a line at a hard break.
   * Why: A caret too far into a wrapping text to be measured keeps the browser's move, except for a view pulled back to the end, because measuring it costs a layout; layout happens only after a move.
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
      // Why: When the caret's line cannot be measured, only a view pulled back to the end is put back (ESF-1, ESF-8) and another move is the browser's.
      if (now.pulled) this.scrollMemento.restore(before);
      return;
    }
    const style = getComputedStyle(textarea);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * NORMAL_LINE_HEIGHT;
    const top = textarea.getBoundingClientRect().top + lineTop + moved;
    const shownTop = this.scrollMemento.shownTop();
    const shownBottom = this.scrollMemento.shownBottom();
    let target = before;
    if (top < shownTop) target += top - shownTop;
    else if (top + lineHeight > shownBottom) target += Math.min(top + lineHeight - shownBottom, top - shownTop);
    if (Math.abs(target - now.at) >= 1) this.scrollMemento.restore(target);
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall, for Ctrl+V / Cmd+V and the context menu's paste with selected text that is not a URL itself (ruling Q6), a URL as the paste's text/plain and a selection where a link can go (formatRange with strictEnds), stop the paste and turn the selection into a link as one undoable step, and otherwise leave the browser's paste alone.
   * Why: The URL is read synchronously, so no permission is needed.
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
    // Why: style.css sets box-sizing: border-box, so the height includes the borders.
    const measure = () => textarea.scrollHeight + textarea.offsetHeight - textarea.clientHeight;
    let height = grew ? measure() : null;
    // Why: A width that changed makes the editor measured short, so the width is read in that layout.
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

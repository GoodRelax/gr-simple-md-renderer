import { isTextOfDocument } from "../textOwner.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CONFIG } from "../config.ts";
import { endOfRun, startOfRun, walkWhile } from "../ranges.ts";
import { trimTrailingRun } from "../textTransforms.ts";
import { isCellBelowKey, isImeKey, shortcutLetter } from "../utils.ts";
import ClipboardLink from "./ClipboardLink.ts";
import BlockCaretMap from "./BlockCaretMap.ts";
import InlineRuns from "./InlineRuns.ts";
import InvisibleCharOverlay from "./InvisibleCharOverlay.ts";
import MarkdownTable from "./MarkdownTable.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import type { InlineContext, InlineEdit, InlineLink, InlineNode, InlineOp, InlineRun } from "./InlineRuns.ts";
import type { TableData } from "./MarkdownTable.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type EventTurn from "./EventTurn.ts";
import type RendererOrchestrator from "./RendererOrchestrator.ts";
import type MarkdownRenderer from "./MarkdownRenderer.ts";
import type { TextEdit } from "./MarkdownTextOps.ts";

// Spec: INV-63, INV-64.
// Summary: A cell shall take only these input types, while a line break goes in through INV-64 and a paste through the paste event.
const ALLOWED_INPUT_TYPES = new Set([
  "insertText",
  "insertCompositionText",
  "insertReplacementText",
  "deleteContentBackward",
  "deleteContentForward",
  "deleteWordBackward",
  "deleteWordForward",
  "deleteSoftLineBackward",
  "deleteSoftLineForward",
  "deleteHardLineBackward",
  "deleteHardLineForward",
  "deleteByCut",
]);

// Why: A footnote reference (GFM) is not read by marked, so it would be text and a WYSIWYG cell would write it escaped (owner ruling 2026-10-22, X02).
const FOOTNOTE_REFERENCE = /(?:^|[^\\])(?:\\\\)*\[\^[^\]\s]+\]/;
// Why: DOMPurify drops an HTML comment, so the cell's HTML still matches and a WYSIWYG cell would lose the comment when written (review CR-2).
const HTML_COMMENT = "<!--";
// Why: These are the elements, with the attributes each may have, that a cell may be written with to open as rendered in another nesting (X02); any other (a title on strong, a class) would be lost (CR-3).
const FORMAT_ATTRIBUTES: ReadonlyMap<string, readonly string[]> = new Map([["strong", []], ["b", []], ["em", []], ["i", []], ["br", []], ["a", ["href", "title"]], ["span", ["style"]]]);
// Summary: The pattern shall match in the HTML of a cell a tag with one attribute at most, or a link with a title as marked writes it.
// Why: Of two attributes of one name the browser keeps the first only.
const CELL_TAG = /<(\/?)([a-z]+)(?:\s+[^\s"'<>=]+=(?:"[^"]*"|'[^']*'|[^\s"'<>]+)|\shref="[^"]*"\stitle="[^"]*")?\s*\/?>/gi;
// Why: The normal form writes only these elements, so any other tag of the source would be lost.
const FORMAT_TAGS = new Set(["strong", "b", "em", "i", "del", "code", "a", "span"]);
// Why: A cell may hold these nodes to open as rendered when its HTML is not what the normal form draws (bold, italic, links, palette colors in any nesting, owner ruling 2026-10-22, X02); "mark" and "br" hold no format.
const FORMAT_KINDS = new Set(["text", "br", "mark", "strong", "em", "a", "span"]);

const EDITING_CLASS = "grsmd-cell-editing";
const RAW_CLASS = "grsmd-cell-raw";
const MARK_CLASS = "grsmd-invisible";

type TableCellState = {
  row: number;
  col: number;
  element: HTMLTableCellElement;
  saved: ChildNode[];
  raw: string;
  kind: "wysiwyg" | "raw";
  links: Map<Element, number>;
  linkInfo: Array<InlineLink | null>;
  openedMarkdown: string;
  /** Summary: The field shall hold the text of openedMarkdown without the line breaks at its end. */
  openedBody: string;
  literals: string[];
  /** Summary: The field shall be true from the first input that deletes or replaces text. */
  isTextRemoved: boolean;
};

export type TableOperation = { kind: string; value?: string | null };

type TableReplacePlan = ReturnType<RendererOrchestrator["planTableReplace"]>;

type TableEditPlan = {
  generation: number;
  commit: TableReplacePlan | null;
  operation: TableReplacePlan | null;
  op: TableOperation | null;
};

/**
 * Spec: INV-63, 5.14.12, INV-70.
 * Summary: The function shall copy the kind of each allowed element, the link index of an a element that was there when the cell opened (by reference), a span's style, and the text, with marks as "mark" nodes and without filler line breaks or any other attribute.
 * @purity semi-pure-mutable
 * @returns InlineRuns.fromNodes() nodes
 */
export function snapshotNodes(
  root: Node,
  refs: { links: Map<Element, number>; marks: WeakSet<Element>; fillers: WeakSet<Element> },
): InlineNode[] {
  const out: InlineNode[] = [];
  for (const node of root.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      out.push({ kind: "text", text: (node as Text).data });
      continue;
    }
    if (node.nodeType !== Node.ELEMENT_NODE || refs.fillers.has(node as Element)) continue;
    const children = snapshotNodes(node, refs);
    if (refs.marks.has(node as Element)) {
      out.push({ kind: "mark", children });
      continue;
    }
    switch ((node as Element).tagName.toLowerCase()) {
      case "br":
        out.push({ kind: "br" });
        break;
      case "strong":
      case "b":
        out.push({ kind: "strong", children });
        break;
      case "em":
      case "i":
        out.push({ kind: "em", children });
        break;
      case "del":
      case "s":
        out.push({ kind: "del", children });
        break;
      case "code":
        out.push({ kind: "code", children });
        break;
      case "a":
        out.push({ kind: "a", link: refs.links.has(node as Element) ? refs.links.get(node as Element) : null, children });
        break;
      case "span":
        out.push({ kind: "span", style: (node as Element).getAttribute("style"), children });
        break;
      default:
        out.push({ kind: "other", children });
        break;
    }
  }
  return out;
}

/**
 * Spec: INV-63.
 * @purity semi-pure-immutable
 */
export function fixRawCellText(text: string): string {
  return InlineRuns.escapeCellPipes(text, { isInTableCell: true }).replace(/\n/g, CONFIG.edit.tableLineBreak);
}

/**
 * Spec: INV-72 (d).
 * Why: marked takes the backslash before a pipe away before it reads a cell.
 * @purity pure
 */
const unescapePipes = (cell: string): string => cell.replace(/\\\|/g, "|");

/**
 * Spec: INV-62, INV-63, INV-64, INV-65, INV-72, 5.14.12, INV-47, AT-STA-07, 11-c.
 * Why: AT-STA-07 allows no other file to set contentEditable.
 * Summary: The class shall do the actions that the 11-c state machine of BlockEditController decides.
 */
export default class TableCellEditor {
  declare orchestrator: RendererOrchestrator;
  declare renderer: MarkdownRenderer;
  declare host: { turn: EventTurn; dispatch: (event: string) => void; onCellInput: () => void };
  declare isApple: boolean;
  declare _session: { blockId: number; documentId: number | null } | null;
  declare _cell: TableCellState | null;
  declare _plan: TableEditPlan | null;
  declare _lastPosition: { row: number; col: number } | null;
  declare _parsed: { raw: string; table: TableData | null } | null;
  declare _isComposing: boolean;
  declare _savedSpellcheck: string | null;
  declare editGeneration: number;
  declare _marks: WeakSet<Element>;
  declare _fillers: WeakSet<Element>;
  declare _onKeyDown: (e: Event) => void;
  declare _onBeforeInput: (e: Event) => void;
  declare _onInput: () => void;
  declare _onPaste: (e: Event) => void;
  declare _onDrop: (e: Event) => void;
  declare _onCompositionStart: () => void;
  declare _onCompositionEnd: () => void;

  /**
   * @param renderer - tables, cell HTML and the image gate
   * @param options - isApple: the primary modifier is Cmd (INV-14), as UIController has it
   * @purity non-pure
   */
  constructor(
    orchestrator: RendererOrchestrator,
    renderer: MarkdownRenderer,
    host: { turn: EventTurn; dispatch: (event: string) => void; onCellInput: () => void },
    options: { isApple?: boolean } = {},
  ) {
    this.orchestrator = orchestrator;
    this.renderer = renderer;
    this.host = host;
    this.isApple = Boolean(options.isApple);
    this._session = null;
    this._cell = null;
    this._plan = null; // Summary: The field shall hold the { generation, commit, operation, op } from canKeepTableId().
    this._lastPosition = null; // Summary: The field shall hold the cell closed last, where a table operation acts.
    this._parsed = null; // Summary: The field shall hold the session's table as data, { raw, table }.
    this._isComposing = false;
    // Spec: CON-17.
    // Why: The open cell's own spellcheck value (or none) is kept, so the cell gets it back when it closes.
    this._savedSpellcheck = null;
    this.editGeneration = 0; // Spec: INV-69.
    this._marks = new WeakSet();
    this._fillers = new WeakSet();
    this._onKeyDown = this.host.turn.entry((e: Event) => this._handleKeyDown(e as KeyboardEvent));
    this._onBeforeInput = this.host.turn.entry((e: Event) => this._handleBeforeInput(e as InputEvent));
    this._onInput = this.host.turn.entry(() => this._changed());
    this._onPaste = this.host.turn.entry((e: Event) => this._handlePaste(e as ClipboardEvent));
    this._onDrop = this.host.turn.entry((e: Event) => this._handleDrop(e as DragEvent));
    /** @purity non-pure */
    this._onCompositionStart = this.host.turn.entry(() => {
      this._isComposing = true;
      this._unwrapSelectedLinks();
    });
    /** @purity non-pure */
    this._onCompositionEnd = this.host.turn.entry(() => {
      this._isComposing = false;
    });
  }

  // Section: queries

  /**
   * @purity semi-pure-mutable
   * @returns the table block of the session
   */
  sessionBlockId(): number | null {
    return this._session ? this._session.blockId : null;
  }

  /**
   * Spec: INV-52.
   * @purity semi-pure-mutable
   */
  openCellElement(): HTMLElement | null {
    return this._cell ? this._cell.element : null;
  }

  /** @purity semi-pure-mutable */
  isOpen(): boolean {
    return this._cell !== null;
  }

  /** @purity semi-pure-mutable */
  isComposing(): boolean {
    return this._isComposing;
  }

  /** @purity semi-pure-mutable */
  isInOpenCell(node: Node | null): boolean {
    return this._cell !== null && node instanceof Node && this._cell.element.contains(node);
  }

  /**
   * Spec: INV-30.
   * @purity semi-pure-mutable
   */
  isInSessionTable(node: Node | null): boolean {
    if (!this._session || !(node instanceof Node)) return false;
    const table = this.renderer.getTableElement(this._session.blockId);
    return Boolean(table) && (table as Element).contains(node);
  }

  /**
   * Spec: INV-62 (1).
   * Summary: The guard isCellEditableTable shall hold when the rendered table has as many rows, and each row as many cells, as the table's text.
   * @purity semi-pure-mutable
   */
  isCellEditableTable(blockId: number): boolean {
    const block = this._modelBlock(blockId);
    const table = this.renderer.getTableElement(blockId);
    const isTableOnScreen = block && block.type === "table" && table;
    if (!isTableOnScreen) return false;
    const parsed = MarkdownTable.parse(block.raw);
    if (!parsed || table.rows.length !== parsed.rows.length) return false;
    for (const row of table.rows) if (row.cells.length !== parsed.aligns.length) return false;
    return true;
  }

  /**
   * Spec: INV-62.
   * @purity semi-pure-mutable
   */
  hasUncommittedChange(): boolean {
    if (this._cell === null || this.isLeft()) return false;
    const { openedMarkdown, isTextRemoved } = this._cell;
    return this._readCell() !== openedMarkdown || (isTextRemoved && this._readBody() !== openedMarkdown);
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   */
  cellState(): { row: number; col: number; columns: number; alignment: string; kind: string } | null {
    const table = this._sessionTable();
    if (!this._cell || !table) return null;
    const { row, col, kind } = this._cell;
    return { row, col, columns: table.aligns.length, alignment: table.aligns[col] ?? "none", kind };
  }

  /**
   * Spec: INV-64.
   * @purity semi-pure-mutable
   */
  neighbour(direction: "next" | "previous" | "below"): { row: number; col: number } | null {
    const table = this._sessionTable();
    if (!this._cell || !table) return null;
    const { row, col } = this._cell;
    const rows = table.rows.length;
    const cols = table.aligns.length;
    if (direction === "below") return row + 1 < rows ? { row: row + 1, col } : null;
    let index = row * cols + col + (direction === "next" ? 1 : -1);
    if (index < 0 || index >= rows * cols) return null;
    return { row: Math.floor(index / cols), col: index % cols };
  }

  /**
   * Spec: INV-65.
   * Why: Owner ruling D2 keeps the header row and the only column.
   * @purity semi-pure-mutable
   */
  canApplyOperation(op: { kind: string }): boolean {
    const state = this.cellState();
    if (!state) return false;
    if (op.kind === "deleteRow") return state.row > 0;
    if (op.kind === "deleteColumn") return state.columns > 1;
    return ["insertRow", "insertColumn", "align"].includes(op.kind);
  }

  /**
   * Spec: 11-c.
   * Summary: The guard canKeepTableId shall hold when every commit of this crossing (the open cell's and the table operation's) keeps the table's id.
   * Why: The plan is kept for the commit that follows, so the text is lexed once.
   * @purity non-pure
   * @param op - tableOperationRequested
   */
  canKeepTableId(op: TableOperation | null = null): boolean {
    const commit = this._planCommit();
    let operation = null;
    if (op) {
      const base = commit ? commit.model : this.orchestrator.getModel();
      const block = base?.getBlocks()[base.findIndexById((this._session as { blockId: number }).blockId)];
      const table = block ? MarkdownTable.parse(block.raw) : null;
      const next = table ? this._operatedTable(table, op) : null;
      if (next) operation = this.orchestrator.planTableReplace((this._session as { blockId: number }).blockId, MarkdownTable.format(next), base as MarkdownBlockModel | undefined);
    }
    this._plan = { generation: this.editGeneration, commit, operation, op };
    return (!commit || commit.isIdKept) && (!operation || operation.isIdKept);
  }

  // Section: session and cell

  /**
   * Spec: INV-47.
   * @purity non-pure
   */
  startSession(blockId: number) {
    this._session = { blockId, documentId: this.orchestrator.getDocumentId() };
    this.orchestrator.holdBlock(blockId);
  }

  /**
   * Spec: INV-55 (6).
   * Summary: The method shall tell whether the table being edited is of a document that is not there any more.
   * @purity semi-pure-mutable
   */
  isLeft(): boolean {
    return this._session !== null && this._session.documentId !== this.orchestrator.getDocumentId();
  }

  /**
   * Spec: INV-55 (6).
   * @purity non-pure
   */
  _isOfThisDocument(): boolean {
    return isTextOfDocument("the table cell", this._session?.documentId ?? null, this.orchestrator.getDocumentId());
  }

  /**
   * Why: The hold is released, so a stale table is drawn again.
   * @purity non-pure
   */
  endSession() {
    if (!this._session) return;
    const errors = this._cell ? this._closeDom(true) : [];
    this._session = null;
    this._plan = null;
    // Spec: 5.15.7.
    this._parsed = null;
    this._lastPosition = null;
    errors.push(...attemptEach([() => this.orchestrator.releaseBlock()]));
    throwFirst(errors, "the end of the table editing");
  }

  /**
   * Spec: INV-62, INV-52.
   * Summary: The method shall open cell (row, col) of the session's table, keep its children aside, and show a copy to edit as rendered (WYSIWYG) when the cell's HTML and the written-back Markdown both match what is shown, or else as its text (a raw cell).
   * Summary: caret shall be where the click was, and selectsAll selects the cell's whole text instead (a table just inserted), so that typing replaces it.
   * @purity non-pure
   * @returns true when a cell opened
   */
  openCell(
    row: number,
    col: number,
    caret: { x: number; y: number; top?: number | null } | null = null,
    selectsAll = false,
  ): boolean {
    if (!this._session || this._cell) return false;
    const table = this.renderer.getTableElement(this._session.blockId);
    const parsed = this._sessionTable();
    const element = table?.rows[row]?.cells[col];
    if (!element || !parsed) return false;
    const raw = parsed.rows[row][col];
    // Why: The cell moved since it was pressed, so the point moves with it.
    const point = caret && typeof caret.top === "number" ? { x: caret.x, y: caret.y + element.getBoundingClientRect().top - caret.top } : caret;
    // Spec: INV-70, INV-101 (7), INV-63.
    // Why: The hidden character marks go first, so the cell is read and compared without them and shows the INV-70 marks only.
    this.renderer.unmarkHiddenChars?.(element);
    const saved = [...element.childNodes];
    const opened = this._wysiwygCopy(element, raw);
    // Spec: INV-69.
    // Summary: literals shall hold URL texts taken off a link here, which stay text when written.
    const cell: TableCellState = { row, col, element, saved, raw, kind: opened ? "wysiwyg" : "raw", links: new Map(), linkInfo: [], openedMarkdown: raw, openedBody: raw, literals: [], isTextRemoved: false };
    if (opened) {
      cell.links = opened.links;
      cell.linkInfo = opened.linkInfo;
      element.replaceChildren(...opened.nodes);
    } else {
      element.replaceChildren(document.createTextNode(raw));
      element.classList.add(RAW_CLASS);
    }
    this._cell = cell;
    try {
      this._letTypeIn(cell);
    } catch (error) {
      // Spec: INV-134.
      // Why: A cell that is open for the program only takes no key, and keeps the next one from opening.
      throwFirst([error, ...this._closeDom(true)], "the opening of a cell");
    }
    element.focus({ preventScroll: true });
    if (selectsAll) this._selectAll(element);
    else this._placeCaret(element, point);
    return true;
  }

  /**
   * Spec: INV-62, 11-c.
   * Summary: The method shall put the open cell's text into the document, close the cell, and draw it in place.
   * Why: The body takes the text before the cell closes, so when that fails the cell stays open with what the user typed; a later error is thrown only after the rest of the commit.
   * @purity non-pure
   * @returns true when the text changed
   */
  commitCell(): boolean {
    if (!this._cell) return false;
    if (!this._isOfThisDocument()) {
      this.discardCell();
      return false;
    }
    const { element } = this._cell;
    const text = this._textToCommit();
    const plan = text !== this._cell.openedMarkdown ? this._currentPlan().commit : null;
    if (plan) this.orchestrator.takeTableBody(plan);
    const errors: unknown[] = [];
    errors.push(...attemptEach([() => void errors.push(...this._closeDom(plan === null))]));
    if (plan) {
      const { blockId } = this._session as { blockId: number };
      errors.push(...attemptEach([
        () => void this.orchestrator.replaceTableBlock(blockId, plan),
        () => this.orchestrator.finishTakenBody(),
        () => plan.isIdKept && this._drawCell(blockId, element, text),
      ]));
    }
    throwFirst(errors, "the commit of a cell");
    return plan !== null;
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   */
  _drawCell(blockId: number, element: HTMLElement, text: string) {
    const links = (this.orchestrator.getModel() as MarkdownBlockModel).links;
    /** @purity non-pure */
    this.orchestrator.writeHeldInterior(blockId, () => {
      element.innerHTML = this.renderer.inlineHtml(text, links, blockId);
      this.renderer.applyImageGate(element);
      this.renderer.markHiddenChars?.(element); // Spec: INV-101 (4).
    });
  }

  /**
   * Why: The document is replaced, so the cell's children come back without a commit.
   * @purity non-pure
   */
  discardCell() {
    if (this._cell) throwFirst(this._closeDom(true), "the closing of a cell");
  }

  /**
   * Spec: INV-65.
   * Summary: The method shall apply the table operation after the cell commit of the same crossing as one undoable unit, draw the table element again in place from blockHtml when the table keeps its id, and return the cell to open next, or null.
   * @purity non-pure
   */
  applyTableOperation(op: TableOperation): { row: number; col: number } | null {
    if (!this._session || !this._isOfThisDocument()) return null;
    // Spec: 11-c.
    // Why: 11-c always plans first (canKeepTableId); the plan is null when the operation changes nothing (the alignment the column has), so the same cell opens again and no unit is recorded.
    const plan = this._plan && this._plan.op === op ? this._plan.operation : null;
    const from = this._lastPosition;
    this._plan = null;
    if (!plan || !plan.isChanged) return from && op.kind === "align" ? from : null;
    const before = this.orchestrator.getModel();
    this.orchestrator.replaceTableBlock(this._session.blockId, plan);
    if (!plan.isIdKept || this.orchestrator.getModel() === before) return null;
    const blockId = this._session.blockId;
    const links = (this.orchestrator.getModel() as MarkdownBlockModel).links;
    const block = this._modelBlock(blockId);
    /** @purity non-pure */
    this.orchestrator.writeHeldInterior(blockId, () => {
      const old = this.renderer.getTableElement(blockId);
      if (!old || this._writeRowChange(old, op, from)) return;
      const table = this._parsedTable(this.renderer.cachedBlockHtml(block as NonNullable<ReturnType<TableCellEditor["_modelBlock"]>>, links));
      if (!table) return;
      old.replaceWith(table);
      this.renderer.applyImageGate(table);
      this.renderer.markHiddenChars?.(table); // Spec: INV-101 (4).
    });
    return from ? TableCellEditor.cellPositionAfterOperation(op, from) : null;
  }

  /**
   * Spec: INV-65, INV-47, INV-51.
   * Summary: The method shall change only the changed rows or cells of the held table element, with new elements from marked + DOMPurify (blockHtml of a small table with the same alignment) through the image gate, and return false when the change is not one of these.
   * Why: Patching avoids drawing a big table again, so only on false is the whole table drawn again.
   * @purity non-pure
   * @param at - where the operation was done
   * @returns true when written
   */
  _writeRowChange(table: HTMLTableElement, op: TableOperation, at: { row: number; col: number } | null): boolean {
    const body = table.tBodies[0];
    if (!at || !body) return false;
    const rows = [...table.rows];
    switch (op.kind) {
      case "deleteRow":
        if (body.rows.length < 2) return false; // Why: marked writes no tbody without a body row.
        rows[at.row].remove();
        return true;
      case "deleteColumn":
        for (const row of rows) row.cells[at.col]?.remove();
        return true;
      case "insertRow": {
        const fresh = this._createSampleCells("none", this._sessionTable()?.aligns);
        if (!fresh) return false;
        if (at.row === 0) body.prepend(fresh.row);
        else rows[at.row].after(fresh.row);
        this.renderer.applyImageGate(fresh.row);
        return true;
      }
      case "insertColumn":
      case "align": {
        const fresh = this._createSampleCells(op.kind === "align" ? (op.value as string) : "none");
        if (!fresh) return false;
        for (const [r, row] of rows.entries()) {
          const cell = (r === 0 ? fresh.head : fresh.cell).cloneNode(false) as Element;
          const at0 = row.cells[at.col];
          if (!at0) return false;
          if (op.kind === "insertColumn") {
            at0.after(cell);
          } else {
            cell.append(...at0.childNodes);
            at0.replaceWith(cell);
          }
        }
        return true;
      }
      default:
        return false;
    }
  }

  /**
   * @purity non-pure
   * @param aligns - for the row
   */
  _createSampleCells(align: string, aligns: string[] = [align]): { head: Element; cell: Element; row: HTMLTableRowElement } | null {
    const empty = aligns.map(() => "");
    const raw = MarkdownTable.format({ aligns, rows: [empty, [...empty]], extras: [[], []] });
    const table = this._parsedTable(this.renderer.blockHtml(raw, {}).html);
    const head = table?.rows[0]?.cells[0];
    const row = table?.tBodies[0]?.rows[0] ?? null;
    return head && row ? { head, cell: row.cells[0], row } : null;
  }

  /**
   * Why: The HTML is parsed in an inert template, so nothing of it runs.
   * @purity non-pure
   * @param html - marked + DOMPurify output
   */
  _parsedTable(html: string): HTMLTableElement | null {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content.querySelector("table");
  }

  /**
   * Spec: INV-29 (a).
   * Why: A cell of a table nested inside is not one, so closest("td") is not used.
   * @purity semi-pure-mutable
   */
  static cellPositionOf(table: HTMLTableElement, node: Node | null): { row: number; col: number } | null {
    for (let el = node; el && el !== table; el = el.parentNode) {
      const isCell = el.nodeType === Node.ELEMENT_NODE && ((el as Element).tagName === "TD" || (el as Element).tagName === "TH");
      if (!isCell) continue;
      const row = (el.parentNode as HTMLTableRowElement | null)?.rowIndex ?? -1;
      if (row >= 0 && table.rows[row]?.cells[(el as HTMLTableCellElement).cellIndex] === el) return { row, col: (el as HTMLTableCellElement).cellIndex };
    }
    return null;
  }

  /**
   * Spec: INV-65.
   * @purity pure
   */
  static cellPositionAfterOperation(op: TableOperation, at: { row: number; col: number }): { row: number; col: number } {
    switch (op.kind) {
      case "insertRow":
        return { row: at.row + 1, col: at.col };
      case "deleteRow":
        return { row: at.row - 1, col: at.col };
      case "insertColumn":
        return { row: at.row, col: at.col + 1 };
      case "deleteColumn":
        return { row: at.row, col: Math.max(at.col - 1, 0) };
      default:
        return { row: at.row, col: at.col };
    }
  }

  // Section: formats (INV-66 / 67)

  /**
   * Spec: 5.15.5, INV-67 (6).
   * @purity semi-pure-mutable
   */
  canFormatSelection(): boolean {
    const range = this._selectionOffsets();
    if (!range || range.start === range.end) return false;
    if ((this._cell as TableCellState).kind === "wysiwyg") return true;
    const text = this._rawText();
    return MarkdownTextOps.canFormatRange(text, range.start, range.end, this.orchestrator.textLexers().lexBlocks);
  }

  /**
   * Spec: INV-66, INV-67, INV-47.
   * Summary: The method shall apply Bold / Italic / text color to the cell's selection as a change of the open cell, not a commit, drawing a WYSIWYG cell again from the written Markdown (marked + DOMPurify) and checking it against the format runs, and rewriting a raw cell's text (formatRange).
   * @purity non-pure
   * @returns true when it changed
   */
  applyFormat(op: InlineOp): boolean {
    const range = this._selectionOffsets();
    if (!range || range.start === range.end) return false;
    return (this._cell as TableCellState).kind === "wysiwyg" ? this._formatWysiwyg(op, range) : this._formatRaw(op, range);
  }

  // Section: links (INV-69)

  /**
   * Summary: The method shall return what Paste link acts on, with start and end null when the selection is not in the cell, or null when no cell is open.
   * @purity semi-pure-mutable
   */
  linkPasteTarget(): { kind: "cell"; blockId: number; row: number; col: number; generation: number; start: number | null; end: number | null } | null {
    if (!this._cell) return null;
    const range = this._selectionOffsets();
    return {
      kind: "cell",
      blockId: (this._session as { blockId: number }).blockId,
      row: this._cell.row,
      col: this._cell.col,
      generation: this.editGeneration,
      start: range ? range.start : null,
      end: range ? range.end : null,
    };
  }

  /**
   * Spec: 5.15.5.
   * Why: Owner ruling F-R1 allows no link inside a link, a code span or another piece kept whole.
   * @purity semi-pure-mutable
   */
  canPasteLink(): boolean {
    const range = this._selectionOffsets();
    if (!range) return false;
    if (range.start !== range.end) return this.canFormatSelection();
    if ((this._cell as TableCellState).kind === "raw") return MarkdownTextOps.canInsertLink(this._rawText(), range.start, this._formatContext());
    const runs = this._runs();
    const index = this._caretRunIndex();
    return InlineRuns.canInsertLinkAt(runs, index) && this._isLinkRecognizedAfter(runs, index);
  }

  /**
   * Summary: The method shall return true when a link written before run index i is read as a link, because the word right before it (its text up to a space, a bare URL too) does not swallow it.
   * Why: marked reads "https://a.example/[L](u)" as one bare URL.
   * Summary: The method shall write the word and a stand-in link as insertLinkAt writes them (a "!" before it as \!).
   * @purity semi-pure-mutable
   */
  _isLinkRecognizedAfter(runs: InlineRun[], i: number): boolean {
    const a = startOfRun(runs, i, (run) => run.type === "text" && !/\s/.test(run.text));
    if (a === i) return true;
    const options = this._serializeOptions();
    const probe = InlineRuns.insertLinkAt(runs.slice(a, i), i - a, "x", InlineRuns.inlineLink("u"), options);
    if (!probe) return false;
    const tokens = this.orchestrator.textLexers().lexInline(InlineRuns.serialize(probe.runs, options));
    return tokens.some((t) => t.type === "link" && t.href === "u");
  }

  /**
   * Spec: 5.15.5.
   * @purity semi-pure-mutable
   */
  canRemoveLink(): boolean {
    const range = this._selectionOffsets();
    if (!range) return false;
    if ((this._cell as TableCellState).kind === "wysiwyg") return InlineRuns.hasLinkAt(this._runs(), range.start, range.end);
    return MarkdownTextOps.canRemoveLink(this._rawText(), range.start, range.end, this._formatContext());
  }

  /**
   * @purity non-pure
   * @returns true when it changed
   */
  pasteLink(url: string, label: string | null): boolean {
    const range = this._selectionOffsets();
    if (!range) return false;
    const op = ClipboardLink.linkOp(url);
    if (range.start !== range.end) return this.applyFormat(op);
    // Summary: The method shall try the texts in order: the clipboard's link text, then the URL when that text cannot go in as written.
    const texts = label && label !== op.url ? [label, op.url] : [op.url];
    if ((this._cell as TableCellState).kind === "wysiwyg") {
      const runs = this._runs();
      const index = this._caretRunIndex();
      if (!this._isLinkRecognizedAfter(runs, index)) return false;
      return texts.some((text) => this._writeWysiwyg(InlineRuns.insertLinkAt(runs, index, text, op.link, this._serializeOptions())));
    }
    const raw = this._rawText();
    return texts.some((text) => this._writeRaw(MarkdownTextOps.insertLink(raw, range.start, text, op.link, this._formatContext())));
  }

  /**
   * Summary: The method shall remove the link at the caret or every link the selection touches, and keep a URL text taken off as text, also when the cell is written again from its DOM.
   * @purity non-pure
   * @returns true when it changed
   */
  removeLink(): boolean {
    const range = this._selectionOffsets();
    if (!range) return false;
    if ((this._cell as TableCellState).kind === "raw") {
      return this._writeRaw(MarkdownTextOps.removeLink(this._rawText(), range.start, range.end, this._formatContext()));
    }
    const runs = this._runs();
    const result = InlineRuns.apply(runs, range.start, range.end, { kind: "unlink" }, this._serializeOptions());
    if (!result) return false;
    // Why: Each link taken off is kept as text with the text next to it, because an autolink could take both ("[www](u).example") when the cell is written again.
    const kept = new Set(result.runs.map((r) => r.marks.link).filter(Boolean));
    const removed: string[] = [];
    /** @purity non-pure */
    walkWhile(0, runs.length, (from) => {
      const link = runs[from].marks.link;
      if (!link || kept.has(link)) return from + 1;
      const to = endOfRun(runs, from, (run) => run.marks.link === link);
      const around = InlineRuns.textAround(result.runs, from, to);
      removed.push(result.runs.slice(around.from, around.to).map((r) => r.text).join(""));
      return to;
    });
    const literals = (this._cell as TableCellState).literals;
    (this._cell as TableCellState).literals = [...literals, ...removed];
    if (this._writeWysiwyg(result)) return true;
    (this._cell as TableCellState).literals = literals;
    return false;
  }

  // Section: internals: opening

  /**
   * Spec: INV-62 (2).
   * Summary: The method shall return the nodes to edit, or null when the cell opens as its text (a raw cell).
   * Why: The HTML of the source is compared with the HTML of the normal form; a cell of bold, italic, links and palette colors only may differ in how they nest, then its format runs (each character's bold, italic, color and link) must be the same as the normal form's (owner ruling 2026-10-22, X02).
   * Why: The source is written in the normal form only when the cell is changed.
   * @purity non-pure
   */
  _wysiwygCopy(
    element: HTMLElement,
    raw: string,
  ): { nodes: Node[]; links: Map<Element, number>; linkInfo: Array<InlineLink | null> } | null {
    if (FOOTNOTE_REFERENCE.test(raw) || raw.includes(HTML_COMMENT)) return null;
    const links = this.orchestrator.getModel()?.links;
    if (this._normalizedHtml(this.renderer.inlineHtml(raw, links, this._session?.blockId)) !== element.innerHTML) return null;
    const linkInfo = InlineRuns.linksOf(this.orchestrator.textLexers().lexInline(unescapePipes(raw)));
    const nodes = [...element.childNodes].map((n) => n.cloneNode(true));
    const holder = document.createElement("div");
    holder.append(...nodes);
    const anchors = [...holder.querySelectorAll("a")];
    if (anchors.length !== linkInfo.length || linkInfo.some((l) => !l)) return null;
    const map = new Map(anchors.map((a, i) => [a, i]));
    const tree = snapshotNodes(holder, { links: map, marks: this._marks, fillers: this._fillers });
    const runs = InlineRuns.fromNodes(tree, linkInfo, this._colors());
    const normalForm = InlineRuns.serialize(runs, this._serializeOptions());
    // Spec: INV-62 (8).
    // Why: The cleaning takes classes, handlers and elements off the source, so they are looked for in the HTML before it, and nothing that the source has is lost without a word.
    const [written, rewritten] = [raw, normalForm].map((text) => this.renderer.uncleanedInlineHtml(text, links));
    if (written === null || rewritten === null) return null;
    if (!TableCellEditor._hasOnlyFormatTags(written)) return null;
    const isWrittenBackAlike = this._normalizedHtml(written) === this._normalizedHtml(rewritten) || (TableCellEditor._hasOnlyFormatElements(written) && this._hasSameFormats(tree, runs, this.renderer.inlineHtml(normalForm, links, this._session?.blockId), linkInfo));
    if (!isWrittenBackAlike) return null;
    return { nodes: [...holder.childNodes], links: map, linkInfo };
  }

  /**
   * @purity non-pure
   * @param tree - snapshotNodes of the cell
   * @param runs - its format runs
   * @param html - the normal form drawn (marked + DOMPurify)
   */
  _hasSameFormats(tree: InlineNode[], runs: InlineRun[], html: string, linkInfo: Array<InlineLink | null>): boolean {
    if (!this._hasOnlyAllowedFormats(tree, linkInfo)) return false;
    const template = document.createElement("template");
    template.innerHTML = html;
    const anchors = [...template.content.querySelectorAll("a")];
    if (anchors.length !== linkInfo.length) return false;
    const drawn = snapshotNodes(template.content, { links: new Map(anchors.map((a, i) => [a, i])), marks: new WeakSet(), fillers: new WeakSet() });
    if (!this._hasOnlyAllowedFormats(drawn, linkInfo)) return false;
    const again = InlineRuns.fromNodes(drawn, linkInfo, this._colors());
    return JSON.stringify(InlineRuns.signature(again)) === JSON.stringify(InlineRuns.signature(runs));
  }

  /**
   * Summary: The method shall tell whether the HTML of a cell before its cleaning holds nothing but texts and the elements of the formats, with the attributes that the normal form keeps.
   * Why: A tag such as <?x> or <!x> is a comment for the browser.
   * @purity pure
   */
  static _hasOnlyFormatElements(html: string): boolean {
    const template = document.createElement("template");
    template.innerHTML = html;
    if (template.innerHTML.includes(HTML_COMMENT)) return false;
    /** @purity pure */
    return [...template.content.querySelectorAll("*")].every((el) => {
      const allowed = FORMAT_ATTRIBUTES.get(el.localName);
      return allowed !== undefined && el.getAttributeNames().every((name) => allowed.includes(name));
    });
  }

  /**
   * Spec: INV-62 (8).
   * Summary: The method shall tell whether each tag in the HTML of a cell before its cleaning is a line break, opens a format around some content, or closes one that is open.
   * Why: The browser drops some tags and makes no element of them (<head>, a closing tag alone), so the method looks at the letters. marked writes a < of a text as &lt;, so a < left over is of a tag.
   * @purity semi-pure-immutable
   */
  static _hasOnlyFormatTags(html: string): boolean {
    const openCounts = new Map<string, number>();
    /** @purity non-pure */
    const rest = html.replace(CELL_TAG, (tag: string, slash: string, tagName: string) => {
      const name = tagName.toLowerCase();
      if (name === "br") return "";
      const count = (openCounts.get(name) ?? 0) + (slash ? -1 : 1);
      if (!FORMAT_TAGS.has(name) || count < 0) return tag;
      openCounts.set(name, count);
      return "";
    });
    if (rest.includes("<")) return false;
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content.querySelector(":empty:not(br)") === null;
  }

  /** @purity semi-pure-mutable */
  _hasOnlyAllowedFormats(tree: InlineNode[], linkInfo: Array<InlineLink | null>): boolean {
    const colors = this._colors().colors.map((c) => c.toLowerCase());
    for (const node of tree) {
      if (!FORMAT_KINDS.has(node.kind)) return false;
      const hasLink = Number.isInteger(node.link) && linkInfo[node.link as number];
      if (node.kind === "a" && !hasLink) return false;
      if (node.kind === "span") {
        const color = /^color: (#[0-9A-Fa-f]{6})$/.exec(node.style ?? "");
        if (!color || !colors.includes(color[1].toLowerCase())) return false;
      }
      if (node.children && !this._hasOnlyAllowedFormats(node.children, linkInfo)) return false;
    }
    return true;
  }

  /**
   * Why: The result is compared with an element's innerHTML, so the DOM writes the HTML back, in an inert template where nothing of it runs.
   * @purity semi-pure-mutable
   */
  _normalizedHtml(html: string): string {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.innerHTML;
  }

  /** @purity non-pure */
  _setEditable(element: HTMLElement, on: boolean) {
    if (!on) {
      element.removeAttribute("contenteditable");
      if (this._savedSpellcheck === null) element.removeAttribute("spellcheck");
      else element.setAttribute("spellcheck", this._savedSpellcheck);
      this._savedSpellcheck = null;
      return;
    }
    // Why: A browser spell checker can send the typed text to a server (CON-17).
    this._savedSpellcheck = element.getAttribute("spellcheck");
    element.setAttribute("spellcheck", "false");
    // Spec: 5.14.12.
    try {
      element.contentEditable = "plaintext-only";
    } catch {
      element.contentEditable = "true";
    }
    if (element.contentEditable !== "plaintext-only") element.contentEditable = "true";
  }

  /** @purity non-pure */
  _listen(element: HTMLElement, on: boolean) {
    const method = on ? "addEventListener" : "removeEventListener";
    element[method]("keydown", this._onKeyDown);
    element[method]("beforeinput", this._onBeforeInput);
    element[method]("input", this._onInput);
    element[method]("paste", this._onPaste);
    element[method]("drop", this._onDrop);
    element[method]("compositionstart", this._onCompositionStart);
    element[method]("compositionend", this._onCompositionEnd);
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   */
  _selectAll(element: HTMLElement) {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /** @purity non-pure */
  _placeCaret(element: HTMLElement, point: { x: number; y: number } | null) {
    const selection = window.getSelection();
    if (!selection) return;
    const caret = point ? BlockCaretMap.caretAt(point.x, point.y) : null;
    const range = document.createRange();
    if (caret && element.contains(caret.node)) range.setStart(caret.node, caret.offset);
    else {
      range.selectNodeContents(element);
      range.collapse(false);
    }
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Section: internals: reading and closing

  /**
   * Spec: INV-67, INV-72, INV-63.
   * @purity semi-pure-mutable
   */
  _readCell(): string {
    // Spec: INV-61, INV-62.
    // Why: The text is trimmed as the table holds a cell, so what is compared, planned and drawn is what the table's text will have.
    if ((this._cell as TableCellState).kind === "raw") return MarkdownTable.trimCell(fixRawCellText(this._rawText()));
    return MarkdownTable.trimCell(InlineRuns.serialize(this._runs(), this._serializeOptions()));
  }

  /**
   * Spec: INV-64 (7), INV-67 (10).
   * Summary: The method shall return the cell's text without the line breaks at its end, written so that marked reads what the cell shows, and the text the cell opened with when only such breaks came to it.
   * Why: Many tables end a cell with Enter, and a break at the end shows nothing, so it would go into the file unseen.
   * Why: A browser leaves a break of its own in a cell whose text was deleted, so after a deletion a break at the end is not taken for the one of the source.
   * @purity semi-pure-mutable
   */
  _textToCommit(): string {
    const { openedMarkdown, openedBody, isTextRemoved, kind } = this._cell as TableCellState;
    if (!isTextRemoved && this._readBody() === openedBody) return openedMarkdown;
    if (kind === "raw") return this._readBody();
    return MarkdownTable.trimCell(this._writeReadable(this._bodyRuns()));
  }

  /**
   * Spec: INV-67 (10), INV-72 (d-4).
   * @purity semi-pure-mutable
   */
  _writeReadable(runs: InlineRun[]): string {
    const { lexInline } = this.orchestrator.textLexers();
    /** @purity semi-pure-mutable */
    const read = (source: string) => InlineRuns.fromTokens(lexInline(unescapePipes(source)), this._colors());
    return InlineRuns.writeReadable(runs, this._serializeOptions(), read);
  }

  /**
   * Spec: INV-64 (7).
   * Summary: The method shall return the cell's text without the line breaks and the blanks at its end, also when a link or a format holds them.
   * @purity semi-pure-mutable
   */
  _readBody(): string {
    if ((this._cell as TableCellState).kind === "raw") return MarkdownTable.trimCell(fixRawCellText(trimTrailingRun(this._rawText(), " \t\n")));
    return MarkdownTable.trimCell(InlineRuns.serialize(this._bodyRuns(), this._serializeOptions()));
  }

  /**
   * Spec: INV-64 (7).
   * Summary: The method shall return the runs of a WYSIWYG cell without the line breaks and the blanks at its end.
   * @purity semi-pure-mutable
   */
  _bodyRuns(): InlineRun[] {
    const runs = this._runs();
    /** @purity pure */
    const hasContent = (run: InlineRun) => run.type !== "br" && !(run.type === "text" && MarkdownTable.trimCell(run.text) === "");
    return runs.slice(0, runs.findLastIndex(hasContent) + 1);
  }

  /**
   * Why: A cell has no line of its own, so a newline in a text node is read as a line break.
   * @purity semi-pure-mutable
   */
  _runs(): InlineRun[] {
    const { element, links, linkInfo } = this._cell as TableCellState;
    const tree = snapshotNodes(element, { links, marks: this._marks, fillers: this._fillers });
    /** @purity pure */
    return InlineRuns.fromNodes(tree, linkInfo, this._colors()).map((r) =>
      r.type === "text" && r.text === "\n" ? { ...r, type: "br", text: "" } : r,
    );
  }

  /** @purity semi-pure-mutable */
  _rawText(): string {
    let text = "";
    /** @purity semi-pure-mutable */
    const walk = (node: Node) => {
      for (const child of node.childNodes) {
        if (child.nodeType === Node.TEXT_NODE) text += (child as Text).data;
        else if (child.nodeType !== Node.ELEMENT_NODE || this._fillers.has(child as Element)) continue;
        else if ((child as Element).tagName === "BR") text += "\n";
        else walk(child);
      }
    };
    walk((this._cell as TableCellState).element);
    return text;
  }

  /**
   * Spec: INV-62, INV-63, INV-70.
   * Summary: The method shall make the cell that openCell() filled take the keys of the user.
   * @purity non-pure
   */
  _letTypeIn(cell: TableCellState) {
    const { element } = cell;
    this._markInvisible(element);
    if (cell.kind === "wysiwyg") {
      cell.openedMarkdown = this._readCell();
      cell.openedBody = this._readBody();
    }
    element.classList.add(EDITING_CLASS);
    this._setEditable(element, true);
    this._listen(element, true);
    this.editGeneration++;
  }

  /**
   * Summary: The method shall close the open cell, go through each step also after one that threw, and return the errors.
   * @param restore - put the cell's children back as they were; else its text stays until it is drawn
   * @purity non-pure
   */
  _closeDom(restore: boolean): unknown[] {
    const cell = this._cell as TableCellState;
    this._cell = null;
    this._isComposing = false;
    this._lastPosition = { row: cell.row, col: cell.col };
    const { element } = cell;
    this.editGeneration++;
    /** @purity non-pure */
    const letCaretGo = () => {
      const selection = window.getSelection();
      if (selection?.anchorNode && element.contains(selection.anchorNode)) selection.removeAllRanges();
    };
    /** @purity non-pure */
    const takeLookOff = () => {
      element.classList.remove(EDITING_CLASS, RAW_CLASS);
      if (element.getAttribute("class") === "") element.removeAttribute("class");
    };
    /** @purity non-pure */
    const putChildrenBack = () => {
      element.replaceChildren(...cell.saved);
      this.renderer.markHiddenChars?.(element); // Spec: INV-101 (4).
    };
    return attemptEach([
      () => this._listen(element, false),
      // Spec: INV-51.
      // Why: The caret leaves first, because a focused editable cell made not editable makes the browser lay the table out again at once.
      letCaretGo,
      () => element.contains(document.activeElement) && element.blur(),
      () => this._setEditable(element, false),
      takeLookOff,
      restore ? putChildrenBack : () => this._unmark(element),
    ]);
  }

  /** @purity non-pure */
  _currentPlan(): { commit: TableReplacePlan | null } {
    const model = this.orchestrator.getModel();
    const plan = this._plan;
    const isPlanCurrent = plan && plan.generation === this.editGeneration && (!plan.commit || plan.commit.base === model);
    if (isPlanCurrent) {
      this._plan = { ...plan, commit: null, generation: -1 };
      return plan;
    }
    return { commit: this._planCommit() };
  }

  /**
   * Summary: The method shall return null when the open cell did not change.
   * @purity semi-pure-mutable
   */
  _planCommit(): TableReplacePlan | null {
    if (!this._cell || !this._session) return null;
    const text = this._textToCommit();
    if (text === this._cell.openedMarkdown) return null;
    const table = this._sessionTable();
    if (!table) return null;
    const rows = table.rows.map((r) => [...r]);
    rows[this._cell.row][this._cell.col] = text;
    return this.orchestrator.planTableReplace(this._session.blockId, MarkdownTable.format({ ...table, rows }));
  }

  /** @purity semi-pure-mutable */
  _operatedTable(table: TableData, op: TableOperation): TableData | null {
    const at = this._cell ?? this._lastPosition;
    if (!at) return null;
    switch (op.kind) {
      case "insertRow":
        return MarkdownTable.insertRow(table, at.row);
      case "deleteRow":
        return MarkdownTable.deleteRow(table, at.row);
      case "insertColumn":
        return MarkdownTable.insertColumn(table, at.col);
      case "deleteColumn":
        return MarkdownTable.deleteColumn(table, at.col);
      case "align":
        return table.aligns[at.col] === op.value ? null : MarkdownTable.setAlignment(table, at.col, op.value as string);
      default:
        return null;
    }
  }

  // Section: internals: keys and input (INV-63, INV-64)

  /**
   * Spec: INV-64, INV-118 (5), INV-14 (1).
   * Why: Every key handled here is preventDefault()ed, so the document shortcuts do not take it; the key to the cell below goes on to the page, which offers it (INPUT_ROUTES).
   * @purity non-pure
   */
  _handleKeyDown(e: KeyboardEvent) {
    if (isImeKey(e) || this._isComposing) return;
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    // Why: Safari sends no beforeinput event for a deletion in a cell that holds only line breaks.
    const isDeleteKey = e.key === "Backspace" || e.key === "Delete";
    if (isDeleteKey && this._readBody() === "") this._noteTextRemoved();
    if (e.key === "Tab" && plain) {
      e.preventDefault();
      this.host.dispatch(e.shiftKey ? "previousCellRequested" : "nextCellRequested");
    } else if (e.key === "Enter") {
      if (isCellBelowKey(e, this.isApple)) return;
      e.preventDefault();
      if (plain) this._insertLineBreak();
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (!e.repeat) this.host.dispatch("escapePressed"); // Why: A held Esc acts once (ruling Q-a).
    } else if (this._isRedo(e)) {
      // Spec: INV-59, 11-c.
      e.preventDefault();
      if (!e.repeat) this.host.dispatch("redoRequested");
    }
  }

  /** @purity semi-pure-mutable */
  _isRedo(e: KeyboardEvent): boolean {
    const letter = shortcutLetter(e, this.isApple);
    return (letter === "z" && e.shiftKey) || (letter === "y" && !e.shiftKey && !this.isApple);
  }

  /** @purity non-pure */
  _handleBeforeInput(e: InputEvent) {
    if (!ALLOWED_INPUT_TYPES.has(e.inputType)) e.preventDefault();
    else if (e.inputType.startsWith("delete") || this._isTextSelected()) this._noteTextRemoved();
    if (e.inputType === "insertText") this._unwrapSelectedLinks();
  }

  /**
   * Spec: INV-63 (14).
   * Summary: The method shall take off each link whose whole text is selected, and keep its text and the selection.
   * Why: Typing over such a link leaves the first letter in it and the rest behind it in Safari, and in Chrome when text stands before the link; a pasted text stays in it in Chrome and not in Firefox.
   * @purity non-pure
   */
  _unwrapSelectedLinks() {
    const selected = this._selectionOffsets(1);
    if (!selected || selected.start === selected.end) return;
    /** @purity semi-pure-mutable */
    const isWhollySelected = (link: Element) => selected.start <= this._offsetOf(link, 0, 1) && this._offsetOf(link, link.childNodes.length, 1) <= selected.end;
    const links = [...(this._cell as TableCellState).element.querySelectorAll("a")].filter(isWhollySelected);
    if (links.length === 0) return;
    for (const link of links) link.replaceWith(...link.childNodes);
    this._selectOffsets(selected.start, selected.end, 1);
  }

  /**
   * Why: It is asked for an input to the open cell only, so the selection is there; Firefox can put its ends on the row at Ctrl+A.
   * @purity semi-pure-mutable
   */
  _isTextSelected(): boolean {
    return window.getSelection()?.isCollapsed === false;
  }

  /**
   * Spec: INV-64 (7).
   * Why: The deletion can leave the cell as it was read before (only a break), so the part that asks for the unsaved mark is told here.
   * @purity non-pure
   */
  _noteTextRemoved() {
    const cell = this._cell as TableCellState;
    if (cell.isTextRemoved) return;
    cell.isTextRemoved = true;
    this.editGeneration++;
    this.host.onCellInput();
  }

  /**
   * Spec: INV-69, INV-63.
   * @purity non-pure
   */
  _handlePaste(e: ClipboardEvent) {
    e.preventDefault();
    if (this._pasteAsLink(e)) return;
    const text = (e.clipboardData?.getData("text/plain") ?? "").replace(/\r\n?|\n/g, " ");
    if (text === "") return;
    if (this._isTextSelected()) this._noteTextRemoved();
    this._unwrapSelectedLinks();
    try {
      if (typeof document.execCommand === "function" && document.execCommand("insertText", false, text)) return;
    } catch {
      // Why: A browser that refuses insertText gets the direct insert below.
    }
    this._insertNodes([document.createTextNode(text)]);
  }

  /**
   * Summary: The method shall return the run index of the caret, or -1 when it is not in the cell or is inside a code span or another piece kept whole.
   * Why: A line break counts 1, so a caret at a line start is after its break.
   * @purity semi-pure-mutable
   */
  _caretRunIndex(): number {
    const caret = this._selectionOffsets(1);
    return caret ? InlineRuns.runIndexAt(this._runs(), caret.start, 1) : -1;
  }

  /**
   * Spec: INV-69.
   * Why: The Ctrl+V link in the open cell is synchronous and needs no permission.
   * @purity non-pure
   * @returns true when the selection became a link
   */
  _pasteAsLink(e: ClipboardEvent): boolean {
    if (this._isComposing) return false; // Why: As in the block editor, nothing acts during IME composition.
    const range = this._selectionOffsets();
    if (!range || range.start === range.end) return false;
    const options = ClipboardLink.urlOptions();
    const url = ClipboardLink.urlFromPasteEvent(e, options);
    if (!url) return false;
    const shown = (this._cell as TableCellState).kind === "wysiwyg" ? this._runs().map((r) => r.text).join("") : this._rawText();
    if (ClipboardLink.isLinkableUrl(shown.slice(range.start, range.end), options.schemes, options.maxLength)) return false;
    return this.applyFormat(ClipboardLink.linkOp(url, true));
  }

  /**
   * Spec: INV-63, INV-17.
   * @purity non-pure
   */
  _handleDrop(e: DragEvent) {
    const types = [...(e.dataTransfer?.types ?? [])];
    if (!types.includes("Files")) e.preventDefault();
  }

  /**
   * Spec: INV-64.
   * Why: A break at the very end needs a filler break to show the new line; the filler is not read.
   * @purity non-pure
   */
  _insertLineBreak() {
    const br = document.createElement("br");
    if (!this._insertNodes([br])) return;
    const after = document.createRange();
    after.setStartAfter(br);
    after.setEndAfter((this._cell as TableCellState).element.lastChild as ChildNode);
    if (after.toString() === "" && !after.cloneContents().querySelector("br")) {
      const filler = document.createElement("br");
      this._fillers.add(filler);
      br.after(filler);
      // Why: The caret is set again now that the line exists, because WebKit put it before a break that ended the cell.
      const caret = document.createRange();
      caret.setStartAfter(br);
      caret.collapse(true);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(caret);
    }
  }

  /**
   * @purity non-pure
   * @returns true when they were put in (a selection in the cell)
   */
  _insertNodes(nodes: Node[]): boolean {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return false;
    const range = selection.getRangeAt(0);
    if (!this.isInOpenCell(range.startContainer) || !this.isInOpenCell(range.endContainer)) return false;
    range.deleteContents();
    for (const node of nodes.slice().reverse()) range.insertNode(node);
    range.setStartAfter(nodes[nodes.length - 1]);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    this._changed();
    return true;
  }

  /**
   * Spec: INV-50, INV-70.
   * Why: The text is in the cell by now, so the unsaved mark comes also when the hidden characters could not be marked.
   * @purity non-pure
   */
  _changed() {
    if (!this._cell) return;
    const { element } = this._cell;
    this.editGeneration++;
    /** @purity non-pure */
    const markAgain = () => {
      if (!this._hasStaleMarks(element)) return;
      const caret = this._selectionOffsets(1);
      this._unmark(element);
      this._markInvisible(element);
      if (caret) this._selectOffsets(caret.start, caret.end, 1);
    };
    throwFirst(attemptEach([markAgain, () => this.host.onCellInput()]), "an input in a cell");
  }

  // Section: internals: INV-70 marks

  /**
   * Spec: INV-63.
   * @purity non-pure
   */
  _markInvisible(root: Node) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!this._marks.has(n.parentNode as Element)) texts.push(n as Text);
    for (const text of texts) {
      const parts = InvisibleCharOverlay.segments(text.data);
      if (!parts.some((p) => p.mark)) continue;
      /** @purity non-pure */
      const nodes = parts.map((p) => {
        if (!p.mark) return document.createTextNode(p.text);
        const span = document.createElement("span");
        span.className = MARK_CLASS;
        span.textContent = p.text;
        this._marks.add(span);
        return span;
      });
      text.replaceWith(...nodes);
    }
  }

  /** @purity non-pure */
  _unmark(root: Element) {
    for (const span of [...root.querySelectorAll(`span.${MARK_CLASS}`)]) {
      if (this._marks.has(span)) span.replaceWith(...span.childNodes);
    }
    root.normalize();
  }

  /** @purity semi-pure-mutable */
  _hasStaleMarks(root: Node): boolean {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parts = InvisibleCharOverlay.segments((n as Text).data);
      const inMark = this._marks.has(n.parentNode as Element);
      if (inMark ? parts.some((p) => !p.mark) : parts.some((p) => p.mark)) return true;
    }
    return false;
  }

  // Section: internals: selection offsets

  /**
   * Summary: The method shall return the selection as text offsets, where a line break counts brWidth (0 for the format runs, 1 for a raw cell and the caret), or null when it is not inside the open cell.
   * @purity semi-pure-mutable
   */
  _selectionOffsets(brWidth: number = this._cell?.kind === "raw" ? 1 : 0): { start: number; end: number } | null {
    if (!this._cell) return null;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    if (!this.isInOpenCell(range.startContainer) || !this.isInOpenCell(range.endContainer)) return null;
    const start = this._offsetOf(range.startContainer, range.startOffset, brWidth);
    const end = this._offsetOf(range.endContainer, range.endOffset, brWidth);
    return { start: Math.min(start, end), end: Math.max(start, end) };
  }

  /** @purity semi-pure-mutable */
  _offsetOf(container: Node, offset: number, brWidth: number): number {
    let n = 0;
    let done = false;
    /** @purity semi-pure-mutable */
    const walk = (node: Node) => {
      for (const [i, child] of node.childNodes.entries()) {
        if (done) return;
        if (node === container && i === offset) {
          done = true;
          return;
        }
        if (child.nodeType === Node.TEXT_NODE) {
          if (child === container) {
            n += offset;
            done = true;
            return;
          }
          n += (child as Text).data.length;
        } else if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName === "BR") {
          if (!this._fillers.has(child as Element)) n += brWidth;
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          walk(child);
        }
      }
      if (node === container) done = true;
    };
    walk((this._cell as TableCellState).element);
    return n;
  }

  /** @purity non-pure */
  _selectOffsets(start: number, end: number, brWidth: number) {
    const selection = window.getSelection();
    if (!selection || !this._cell) return;
    const a = this._domPointAt(start, brWidth);
    const b = this._domPointAt(end, brWidth);
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /** @purity semi-pure-mutable */
  _domPointAt(target: number, brWidth: number): { node: Node; offset: number } {
    const root = (this._cell as TableCellState).element;
    let left = target;
    let found: { node: Node; offset: number } | null = null;
    /** @purity semi-pure-mutable */
    const walk = (node: Node) => {
      for (const [i, child] of node.childNodes.entries()) {
        if (found) return;
        if (child.nodeType === Node.TEXT_NODE) {
          if (left <= (child as Text).data.length) found = { node: child, offset: left };
          else left -= (child as Text).data.length;
        } else if (child.nodeType === Node.ELEMENT_NODE && (child as Element).tagName === "BR") {
          if (this._fillers.has(child as Element)) continue;
          if (left === 0) found = { node, offset: i };
          else left -= brWidth;
        } else if (child.nodeType === Node.ELEMENT_NODE) {
          walk(child);
        }
      }
    };
    walk(root);
    return found ?? { node: root, offset: root.childNodes.length };
  }

  // Section: internals: formats

  /** @purity non-pure */
  _formatWysiwyg(op: InlineOp, range: { start: number; end: number }): boolean {
    return this._writeWysiwyg(InlineRuns.apply(this._runs(), range.start, range.end, op, this._serializeOptions()));
  }

  /**
   * Spec: INV-47, INV-67 (8).
   * Summary: The method shall draw the WYSIWYG cell from new format runs (marked + DOMPurify), check it against them, select result.start / end, and change nothing when result is null or the check fails.
   * @purity non-pure
   * @returns true when it changed
   */
  _writeWysiwyg(result: InlineEdit | null): boolean {
    if (!result) return false;
    const markdown = this._writeReadable(result.runs);
    const cell = this._cell as TableCellState;
    const before = [...cell.element.childNodes];
    const defs = (this.orchestrator.getModel() as MarkdownBlockModel).links;
    const links = { map: cell.links, info: [...cell.linkInfo] };
    /** @purity non-pure */
    const putBack = () => {
      cell.element.replaceChildren(...before);
      cell.links = links.map;
      cell.linkInfo = links.info;
    };
    /** @purity non-pure */
    const drawCell = () => {
      cell.element.innerHTML = this.renderer.inlineHtml(markdown, defs, this._session?.blockId);
      this.renderer.applyImageGate(cell.element);
    };
    try {
      if (!this.orchestrator.writeHeldInterior((this._session as { blockId: number }).blockId, drawCell)) return false;
      this._relink(cell, result.runs);
      if (JSON.stringify(InlineRuns.signature(this._runs())) !== JSON.stringify(InlineRuns.signature(result.runs))) {
        // Spec: INV-67 (8).
        // Why: marked reads the written text otherwise, so the cell stays as it was.
        putBack();
        return false;
      }
    } catch (error) {
      putBack(); // Why: Half a rewrite would be committed as the text of the cell.
      throw error;
    }
    this._showWritten(result.start, result.end, 0);
    return true;
  }

  /**
   * Spec: INV-50, INV-70.
   * Summary: After a rewrite of the open cell, the method shall mark its hidden characters, select start / end, and tell the change, each also after a step that threw.
   * @purity non-pure
   */
  _showWritten(start: number, end: number, brWidth: number) {
    const errors = attemptEach([
      () => this._markInvisible((this._cell as TableCellState).element),
      () => this._selectOffsets(start, end, brWidth),
      () => this._changed(),
    ]);
    throwFirst(errors, "a rewrite of a cell");
  }

  /**
   * Spec: INV-72 (a).
   * Summary: After a rewrite, the method shall make the cell's a elements stand for the links of the runs in order, and treat an a element whose href is not the next link's (a URL the user typed, which marked made a link) as no link of the runs.
   * @purity non-pure
   */
  _relink(cell: TableCellState, runs: InlineRun[]) {
    const order: InlineLink[] = [];
    let previous: InlineLink | null = null;
    for (const r of runs) {
      if (r.marks.link && r.marks.link !== previous) order.push(r.marks.link);
      previous = r.marks.link;
    }
    const map: Map<Element, number> = new Map();
    const anchors = [...cell.element.querySelectorAll("a")];
    // Why: With as many a elements as links they match by position, so an href DOMPurify took off stays a link; with more, the extra ones are URLs the user typed.
    const byPosition = anchors.length === order.length;
    for (const a of anchors) {
      const next = order.at(map.size); // Why: Each a element in the map took one link.
      if (!next) break;
      if (!byPosition && !TableCellEditor._isSameHref(a.getAttribute("href"), next.href)) continue;
      const index = cell.linkInfo.indexOf(next);
      map.set(a, index < 0 ? cell.linkInfo.push(next) - 1 : index);
    }
    cell.links = map;
  }

  /**
   * Why: marked writes the href URI-encoded, so the attribute is compared with the encoded href too.
   * @purity pure
   */
  static _isSameHref(attribute: string | null, href: string): boolean {
    if (attribute === href) return true;
    try {
      return attribute === encodeURI(href).replace(/%25/g, "%");
    } catch {
      return false;
    }
  }

  /** @purity non-pure */
  _formatRaw(op: InlineOp, range: { start: number; end: number }): boolean {
    return this._writeRaw(MarkdownTextOps.formatRange(this._rawText(), range.start, range.end, op, this._formatContext()));
  }

  /**
   * @purity non-pure
   * @returns true when it changed
   */
  _writeRaw(edit: TextEdit | null): boolean {
    if (!edit) return false;
    const nodes: Node[] = [];
    for (const [i, line] of edit.text.split("\n").entries()) {
      if (i > 0) nodes.push(document.createElement("br"));
      if (line !== "") nodes.push(document.createTextNode(line));
    }
    (this._cell as TableCellState).element.replaceChildren(...nodes);
    this._showWritten(edit.selStart, edit.selEnd, 1);
    return true;
  }

  // Section: internals: data

  /** @purity semi-pure-mutable */
  _colors(): { colors: string[] } {
    return { colors: Object.values(CONFIG.edit.textColors).map((c) => c.light) };
  }

  /**
   * @purity semi-pure-mutable
   */
  _formatContext() {
    const { lexBlocks, lexInline } = this.orchestrator.textLexers();
    return { lexBlocks, lexInline, colors: this._colors().colors };
  }

  /**
   * Spec: INV-72 (a), INV-72 (d), INV-69.
   * @purity semi-pure-mutable
   */
  _serializeOptions(): InlineContext {
    const { lexInline } = this.orchestrator.textLexers();
    return {
      isInTableCell: true,
      literalUrls: this._cell?.literals ?? [],
      /** @purity semi-pure-mutable */
      isLinkableUrl: (text: string): boolean => {
        // Spec: INV-69.
        // Why: isLinkableUrl takes no white space, control or invisible character inside, and the text is written as it is, so none around it either.
        if (text !== text.trim() || !ClipboardLink.isLinkableUrl(text, CONFIG.edit.linkSchemes, CONFIG.edit.maxPastedUrlLength)) return false;
        const bare = lexInline(text);
        const angle = lexInline(`<${text}>`);
        return bare.length === 1 && bare[0].type === "link" && bare[0].raw === text && angle.length === 1 && angle[0].type === "link";
      },
    };
  }

  /** @purity semi-pure-mutable */
  _modelBlock(blockId: number) {
    const model = this.orchestrator.getModel();
    const index = model ? model.findIndexById(blockId) : -1;
    return index < 0 ? null : (model as MarkdownBlockModel).getBlocks()[index];
  }

  /** @purity semi-pure-mutable */
  _sessionTable(): TableData | null {
    const block = this._session ? this._modelBlock(this._session.blockId) : null;
    if (!block) return null;
    // Why: The table is parsed once per raw, because the guards and the palette ask several times.
    if (this._parsed?.raw !== block.raw) this._parsed = { raw: block.raw, table: MarkdownTable.parse(block.raw) };
    return this._parsed.table;
  }
}

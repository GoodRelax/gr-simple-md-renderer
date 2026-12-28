import { CONFIG } from "../config.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import type BlockEditController from "./BlockEditController.ts";
import type EditCodeText from "./EditCodeText.ts";
import type DocumentFind from "./DocumentFind.ts";
import type EditPalette from "./EditPalette.ts";
import type { Press } from "./EventTurn.ts";
import type { TextEdit } from "./MarkdownTextOps.ts";
import type { DrawingSide } from "../drawingSide.ts";
import type { BlockEditTarget } from "../blockEditPorts.ts";
import type { TableOperation } from "../tableOperations.ts";

/** Summary: The type shall hold what UIController hands to the commands of the palette. */
type CommandParts = {
  drawing: Pick<DrawingSide, "body">;
  blockEdit: BlockEditController;
  editCodeText: EditCodeText;
  documentFind: DocumentFind | null;
  palette: EditPalette;
  offer: (event: "undoRequested" | "tableOperationRequested" | "deleteBlockRequested", input?: BlockEditTarget | null, press?: Press) => void;
  isPastingLink: () => boolean;
  pasteLink: () => Promise<void>;
  save: () => void;
  saveAs: () => void;
  savePdf: (size: string) => void;
  refreshDirtyMark: () => void;
  toast: (message: string) => void;
};

/** Summary: The type shall be what a command of the palette runs, with the argument of its button. */
type CommandRun = (arg?: string) => void;

/**
 * Spec: 5.15.5, INV-51.
 * Summary: The class shall decide which buttons of the palette work, and run them.
 */
export default class PaletteCommands {
  declare parts: CommandParts;
  declare _runs: Map<string, CommandRun>;

  /** @purity non-pure */
  constructor(parts: CommandParts) {
    this.parts = parts;
    this._runs = new Map(Object.entries(this._createRuns()));
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 5.15.5, INV-60.
   * Summary: The keys shall be those of EditPalette.setButtonStates, and bold and italic are also the condition of INV-60 for primary + B / I.
   * @purity semi-pure-mutable
   */
  buttonStates(): Record<string, boolean | string | null> {
    // Spec: INV-85.
    const undoState = this.parts.editCodeText.undoState();
    if (undoState) return { undo: undoState.canUndo, redo: undoState.canRedo };
    const isEditing = this.parts.blockEdit.isEditing();
    // Spec: INV-67 (6).
    // Summary: The value shall be true when the selection is in one inline range.
    const canFormat = isEditing && this.parts.blockEdit.canFormatSelection();
    const isInTableSource = isEditing && this.parts.blockEdit.isEditingTable();
    const cell = this.parts.blockEdit.cellState(); // Summary: The value shall be null unless a cell is open.
    const isFormatOpen = isEditing && this.parts.palette.openPopoverKey() === "format";
    // Spec: INV-69, INV-51.
    // Why: Lexing the inline range costs time, so it runs only while the Format Palette is open, and it is off while a read of the clipboard waits.
    const canPasteLink = isFormatOpen && !this.parts.isPastingLink() && this.parts.blockEdit.canPasteLink();
    return {
      bold: canFormat,
      italic: canFormat,
      textColor: canFormat,
      linkPaste: canPasteLink,
      linkRemove: isFormatOpen && this.parts.blockEdit.canRemoveLink(),
      // Spec: INV-51.
      // Why: The place of inline math is lexed only while the Format Palette is open, as the links.
      insertInlineMath: isFormatOpen && this.parts.blockEdit.canInsertInlineMath(),
      format: isEditing,
      deleteBlock: isEditing && this.parts.blockEdit.canDeleteOpenBlock(), // Spec: INV-146.
      insertTable: cell === null, // Why: No insert while a cell is open (W7).
      insertMermaid: cell === null,
      insertMathBox: cell === null,
      undo: this.parts.drawing.body.canUndo() || this.parts.blockEdit.hasUncommittedChange(), // Spec: INV-48.
      insertRow: isInTableSource || cell !== null,
      insertColumn: isInTableSource || cell !== null,
      rowDelete: cell !== null && cell.row > 0,
      columnDelete: cell !== null && cell.columns > 1,
      tableOptions: cell !== null,
      alignment: cell ? cell.alignment : null,
    };
  }

  // Section: non-pure

  /**
   * Summary: The method shall run the command of a button, and do nothing for a name that no command has.
   * @purity non-pure
   */
  runCommand(command: string, arg?: string) {
    this._runs.get(command)?.(arg);
  }

  /**
   * Spec: 5.15.5.
   * Summary: The method shall return what each command of the palette runs, by its name.
   * @purity non-pure
   */
  _createRuns(): Record<string, CommandRun> {
    const { parts } = this;
    const saveCommands: Record<string, CommandRun> = {
      save: () => void parts.save(),
      saveAs: () => void parts.saveAs(),
      savePdf: (size) => parts.savePdf(size as string),
    };
    return {
      ...saveCommands,
      bold: () => this._formatInBlock({ kind: "strong" }), // Spec: INV-67.
      italic: () => this._formatInBlock({ kind: "em" }),
      textColor: (name) => this._colorInBlock(name as string),
      linkPaste: () => void parts.pasteLink(), // Summary: The palette shall start it in the button's pointerup (INV-69).
      linkRemove: () => this._removeLink(),
      insertRow: () => this._tableOperation({ kind: "insertRow" }, () => this._editInBlock((range) => MarkdownTextOps.insertTableRow(range.text, range.selStart))),
      insertColumn: () => this._tableOperation({ kind: "insertColumn" }, () => this._editInBlock((range) => MarkdownTextOps.insertTableColumn(range.text, range.selStart))),
      rowDelete: () => this._tableOperation({ kind: "deleteRow" }),
      columnDelete: () => this._tableOperation({ kind: "deleteColumn" }),
      alignColumn: (value) => this._tableOperation({ kind: "align", value }),
      deleteBlock: () => parts.offer("deleteBlockRequested", null, { handled: parts.refreshDirtyMark }),
      undo: () => this._undo(),
      redo: () => this._redo(),
      find: () => parts.documentFind?.open(),
      insertTable: () => this._insertBlock(CONFIG.edit.tableTemplate, "cell"),
      insertMermaid: (kind) => this._insertBlock((CONFIG.edit.mermaidSamples as Record<string, string>)[kind as string], "source"),
      insertInlineMath: () => this._insertInlineMath(),
      insertMathBox: () => this._insertBlock(CONFIG.edit.mathBoxesTemplate, "none"),
    };
  }

  /**
   * Spec: INV-48, INV-88.
   * @purity non-pure
   */
  _undo() {
    this.parts.offer("undoRequested");
    this.parts.refreshDirtyMark();
  }

  /**
   * Spec: INV-88.
   * Why: NE-2: only the palette of the code editor has it.
   * @purity non-pure
   */
  _redo() {
    this.parts.editCodeText.redo();
    this.parts.refreshDirtyMark();
  }

  /**
   * Spec: INV-66.
   * Summary: The source shall get the light value, and "none" removes the color.
   * @purity non-pure
   */
  _colorInBlock(name: string) {
    const color = (CONFIG.edit.textColors as Record<string, { light: string } | undefined>)[name];
    this._formatInBlock({ kind: "color", value: color?.light ?? null });
  }

  /**
   * Spec: INV-69.
   * @purity non-pure
   */
  _removeLink() {
    if (this.parts.blockEdit.removeLink()) this.parts.refreshDirtyMark();
    // Why: As the formats (owner ruling Q-f), a huge block's button is on without checking.
    else if (this.parts.blockEdit.isHugeBlock()) this.parts.toast(CONFIG.messages.edit.linkNotRemovable);
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall change nothing unless the result reads as the math and as before.
   * @purity non-pure
   */
  _insertInlineMath() {
    if (this.parts.blockEdit.insertInlineMath(CONFIG.edit.inlineMathTemplate)) this.parts.refreshDirtyMark();
    else this.parts.toast(CONFIG.messages.edit.mathNotInsertable);
  }

  /**
   * Spec: INV-65, 11-c.
   * Summary: The method shall work only while a cell is open (tableOperationRequested).
   * @purity non-pure
   * @param left - runs when no cell is open (the source of a table is edited as text)
   */
  _tableOperation(op: TableOperation, left?: () => void) {
    this.parts.offer("tableOperationRequested", { op }, { left });
    this.parts.refreshDirtyMark();
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall change the editor without a commit, where edit(range) returns a TextEdit, or null for no change.
   * @purity non-pure
   */
  _editInBlock(
    edit: (range: TextEdit) => Parameters<BlockEditController["applyTextEdit"]>[0] | null,
  ) {
    const range = this.parts.blockEdit.getSelectionRange();
    const next = range ? edit(range) : null;
    if (!next) return;
    this.parts.blockEdit.applyTextEdit(next);
    this.parts.refreshDirtyMark();
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall change the editor without a commit.
   * @purity non-pure
   */
  _formatInBlock(op: { kind: "color" | "em" | "strong"; value?: string | null }) {
    if (this.parts.blockEdit.formatSelection(op)) {
      this.parts.refreshDirtyMark();
      return;
    }
    // Spec: INV-71 (13), 5.15.5.
    // Why: The buttons look only at the place of the selection, so a toast says why nothing changed; taking a color off where there is none is no refusal, except in a huge block, which is not looked into.
    const isColorOff = op.kind === "color" && !op.value;
    const isRefused = !isColorOff || this.parts.blockEdit.isHugeBlock();
    if (isRefused && this.parts.blockEdit.canFormatSelection()) this.parts.toast(CONFIG.messages.edit.formatNotApplicable);
  }

  /**
   * Spec: INV-52, 11-c.
   * Summary: opens shall tell what is opened after the render, which is a table's first cell ("cell"), the Mermaid block's source ("source") or nothing ("none", the math boxes).
   * @purity non-pure
   */
  _insertBlock(blockText: string, opens: "cell" | "source" | "none") {
    this.parts.blockEdit.dispatch("blockInsertRequested", { kind: "insert", raw: blockText, opens });
    this.parts.refreshDirtyMark();
  }
}

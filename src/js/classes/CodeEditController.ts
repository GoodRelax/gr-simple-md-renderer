import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CONFIG } from "../config.ts";
import { detectBom } from "../textEncoding.ts";
import { readCodeText } from "../readFileText.ts";
import { isMarkdownFileName } from "../fileOpenChecks.ts";
import { readCodeAsBefore } from "../fileRereading.ts";
import { listedLines, unencodableMessage } from "../unencodableText.ts";
import { inferIndentUnit } from "../indentText.ts";
import { foldJsonOnce, unfoldJsonOnce } from "../jsonFold.ts";
import CodeDocument from "./CodeDocument.ts";
import EventDispatcher from "./EventDispatcher.ts";
import WriteDocumentFile from "./WriteDocumentFile.ts";
import { codeEditModeStateMachine, EDITING, VIEWING } from "../codeEditTransitions.ts";
import { selectCell } from "../stateTable.ts";
import { runEditStep } from "../editSteps.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type Editor from "./CodeEditor.ts";
import type { CodeNotice } from "../codeEditPorts.ts";
import type { CodeEditInputKind, CodeEditModeEventKind } from "../codeEditTransitions.ts";
import type LocalFileAccess from "./LocalFileAccess.ts";
import type CodeFileDialog from "./CodeFileDialog.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type TellColoringDisabled from "./TellColoringDisabled.ts";
import type { CodeFilePlace, NewCodeDocument, RememberedEncoding } from "./CurrentCodeDocument.ts";
import type { DiskBase, DiskTarget } from "../fileStamps.ts";
import type { OverwriteConfirmPort, SavePickerType, WriteOutcome } from "../savingPorts.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type RunOneSave from "./RunOneSave.ts";
import type { SaveEnd } from "./RunOneSave.ts";
import { knownEncoding } from "./CodeDocument.ts";
import { extensionOf, languageOrPlaintext, PICKER_EXTENSION } from "../fileNames.ts";

/** Summary: The type shall be what CodeEditController.createReloadReader() gives to one Reload. */
export type CodeReloadReader = { readText: (file: File, bytes: Uint8Array) => Promise<string | null>; isCurrent: () => boolean; canReplace: () => boolean; next: () => NewCodeDocument | null };

export interface CodeEditHost {
  turn: EventTurn;
  openFind: () => void;
  toast: (message: string) => void;
  /** Summary: The method shall ask whether a save may write over a file whose text could not be read whole (INV-89 (11)). */
  confirmLossyWrite: () => boolean;
  offerDownload: (offer: { fileName: string; start: () => void }) => void;
  codeFileSaved: (file: File) => void;
  /** Summary: The method shall let the view (when it shows the text), the Index and the command palette follow the language of the document. */
  codeLanguageChanged: (isViewShown: boolean) => void;
  reopenAsMarkdown: (file: File, fileHandle: FileSystemFileHandle, lastModified: number | null) => Promise<void>;
  codeEditModeChanged: (isEditing: boolean) => void;
  showCodeText: (text: string, isEdited: boolean) => void;
  codeTextChanged: () => void;
  codeTextSettled: () => void;
}

type EncodedText = { data: Uint8Array; encoding: string; unencodableLines: null };

type UnencodableText = { data: null; encoding: string; unencodableLines: number[] };

/**
 * Summary: The type shall be the file that a save wrote, as the host shows it or opens it again.
 * Why: A File always has a time, so lastModified tells apart a time that could not be read after the write (null).
 */
type SavedFile = { file: File; fileHandle: FileSystemFileHandle; lastModified: number | null };

/** Summary: The type shall be how a save ended, with the file saved as .md to reopen (NE-19), or null for none. */
type CodeSaveEnd = { event: SaveEnd; reopen: SavedFile | null };
const NOT_WRITTEN: CodeSaveEnd = Object.freeze({ event: "saveCanceled", reopen: null });
const FAILED: CodeSaveEnd = Object.freeze({ event: "writeFailed", reopen: null });

/** Summary: The type shall hold the parts of the code document that codeEditWiring.ts makes; openEditor returns the editor that was made last, for the parts of the screen that work with the editor itself. */
type CodeEditParts = {
  currentCodeDocument: CurrentCodeDocument;
  editCodeText: EditCodeText;
  tellColoringDisabled: TellColoringDisabled;
  openEditor: () => Editor | null;
};

/** Summary: The type shall be a text that belongs to one document, the document of that generation. */
type TextOfGeneration = { text: string; generation: number };

/** Summary: The type shall hold what a save takes of the document before its first wait. */
type SavedSource = { doc: CodeDocument; text: string; name: string; ownFile: FileSystemFileHandle | null; diskBase: DiskBase; generation: number };

/** Summary: The type shall hold the bytes to write, the encoding that was chosen for them (a .md name is written in UTF-8 all the same), and the answer to remember. */
type SavedContent = { encoded: EncodedText; chosen: string; remember: RememberedEncoding };

/** Summary: The type shall be the outcome of a save that wrote a file. */
type WrittenCode = Extract<WriteOutcome<EncodedText>, { event: "fileWritten" }>;

/**
 * Summary: The function shall return the text of a notice.
 * @purity semi-pure-immutable
 */
function textOfNotice(notice: CodeNotice): string {
  const texts = CONFIG.messages.codeEdit;
  switch (notice) {
    case "slowEdit":
      return texts.slowEdit;
    case "colorsOffByLength":
      return texts.colorsOff(CONFIG.codeEdit.highlightMaxChars / 1024);
    case "colorsOffByLongLine":
      return texts.colorsOffLongLine;
  }
}

/**
 * @purity non-pure
 * @param lastModified - null: not known, so the file gets the time now
 */
function fileOfBytes(bytes: Uint8Array, name: string, lastModified: number | null): File {
  return new File([bytes as Uint8Array<ArrayBuffer>], name, lastModified === null ? {} : { lastModified });
}

/**
 * Spec: SC-27, INV-33, INV-39, INV-85, INV-88, INV-89, INV-90, INV-92, INV-108, INV-111.
 * Summary: The class shall hold the code document while the code view is shown (UI layer), and run its opening, Reload, Save and Save as with their questions, the edit mode, the JSON fold and the reopen of a file saved as .md in the Markdown view.
 * Why: The document follows the editor's text at every change, so Save writes it and the unsaved mark follows it.
 * Summary: In the port CodeEditHost (UIController), languageChanged shall tell that Save as gave a name of another language, isEdited that the file info's line count follows the text, and codeTextSettled that typing stopped or a fold ran, so that Find and the Index follow.
 */
export default class CodeEditController {
  declare currentCodeDocument: CurrentCodeDocument;
  declare _fileAccess: LocalFileAccess;
  declare _writeDocumentFile: WriteDocumentFile;
  declare _dialog: CodeFileDialog;
  declare _host: CodeEditHost & OverwriteConfirmPort;
  declare _editCodeText: EditCodeText;
  declare _tellColoringDisabled: TellColoringDisabled;
  declare _events: EventDispatcher<CodeEditModeEventKind>;
  declare _viewUnit: TextOfGeneration | null;
  declare _oneSave: RunOneSave;
  declare _openEditor: () => Editor | null;
  declare _displayText: TextOfGeneration | null;

  /**
   * @purity non-pure
   * @param host - CodeEditHost
   * @param oneSave - shared with the Markdown document (SaveMarkdownDocument), INV-54
   */
  constructor(
    fileAccess: LocalFileAccess,
    dialog: CodeFileDialog,
    host: CodeEditHost & OverwriteConfirmPort,
    oneSave: RunOneSave,
    parts: CodeEditParts,
  ) {
    this._fileAccess = fileAccess;
    this._writeDocumentFile = new WriteDocumentFile(fileAccess, CONFIG.messages.edit); // Spec: INV-111 (9).
    this._dialog = dialog;
    this._host = host;
    this._oneSave = oneSave;
    this.currentCodeDocument = parts.currentCodeDocument;
    this._editCodeText = parts.editCodeText;
    this._tellColoringDisabled = parts.tellColoringDisabled;
    this._openEditor = parts.openEditor;
    this._events = new EventDispatcher(host.turn, (event: CodeEditModeEventKind) => this._step(event)); // Spec: 11-h.
    this._viewUnit = null; // Summary: The field shall hold the indent unit of an unfold in the view, inferred once a document (L24), or null before the first one.
    this._displayText = null; // Summary: The field shall hold the view's text with its JSON folds (INV-92), or null when the view shows the document's text.
  }

  // Section: semi-pure-immutable: saving (INV-90)

  /**
   * Summary: The method shall return the bytes to write under a name in the chosen encoding (NE-30), or the lines of the characters the encoding cannot hold instead of bytes.
   * Why: A name ending in .md is always UTF-8 (the BOM as CodeDocument.toBytes keeps it).
   * @purity semi-pure-immutable
   * @param text - LF text
   * @param chosen - the encoding chosen (or known)
   * @param name - the name written to
   */
  _encode(
    doc: CodeDocument,
    text: string,
    chosen: string,
    name: string,
  ): EncodedText | UnencodableText {
    const encoding = isMarkdownFileName(name) ? "utf-8" : chosen;
    const { bytes, unencodableLines } = doc.toBytes(text, encoding);
    return unencodableLines.length > 0 ? { data: null, encoding, unencodableLines } : { data: bytes, encoding, unencodableLines: null };
  }

  /**
   * Why: The save dialog keeps the extension of its file type on the name, so the type is the file's own extension, and "all files" stays offered so that the user can change it (NE-8).
   * @purity semi-pure-immutable
   */
  _pickerTypes(name: string): SavePickerType[] {
    const ext = extensionOf(name);
    if (!PICKER_EXTENSION.test(ext)) return [];
    return [{ description: CONFIG.messages.codeEdit.fileType(ext.slice(1).toUpperCase()), accept: { "text/plain": [ext] } }];
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  get document(): CodeDocument | null {
    return this.currentCodeDocument.document;
  }

  /** @purity semi-pure-mutable */
  hasDocument(): boolean {
    return this.document !== null;
  }

  /** @purity semi-pure-mutable */
  fileName(): string {
    return this.currentCodeDocument.fileName();
  }

  /** @purity semi-pure-mutable */
  currentText(): string {
    return this.currentCodeDocument.currentText();
  }

  /**
   * Spec: INV-21.
   * @purity semi-pure-mutable
   * @param isTyping - asked for the mark while typing
   */
  isDirty(isTyping = false): boolean {
    return this._editCodeText.isUnsaved(isTyping);
  }

  /**
   * Spec: INV-54.
   * @purity semi-pure-mutable
   */
  isSaving(): boolean {
    return this._oneSave.isSaving();
  }

  /**
   * Spec: INV-89.
   * @purity semi-pure-mutable
   */
  fileInfo(): { encoding: string; hasBom: boolean; lineEndingMode: string; lastModified: number | null } | null {
    const d = this.document;
    return d ? { encoding: d.encoding, hasBom: d.hasBom, lineEndingMode: d.lineEndingMode, lastModified: d.lastModified } : null;
  }

  /** @purity semi-pure-mutable */
  language(): string {
    return languageOrPlaintext(this.fileName());
  }

  /**
   * Spec: INV-92.
   * @purity semi-pure-mutable
   */
  isJson(): boolean {
    return this.language() === "json";
  }

  /**
   * Spec: INV-85, INV-55 (6).
   * @purity semi-pure-mutable
   */
  isEditing(): boolean {
    return this._editCodeText.isEditing();
  }

  /**
   * Spec: INV-92.
   * @purity semi-pure-mutable
   * @returns the text of the view with its folds, or null when the view shows the text of the document
   */
  _foldedText(): string | null {
    return this._displayText?.generation === this.currentCodeDocument.generation ? this._displayText.text : null;
  }

  /**
   * Spec: INV-80.
   * Why: Find edits through the editor, so it needs this getter.
   * @purity semi-pure-mutable
   */
  get editor(): Editor | null {
    return this.isEditing() ? this._openEditor() : null;
  }

  /**
   * Spec: INV-91.
   * @purity semi-pure-mutable
   */
  shownText(): string {
    return this._editCodeText.editedText() ?? this._foldedText() ?? this.currentText();
  }

  /**
   * Spec: INV-88.
   * @purity semi-pure-mutable
   */
  undoState(): ReturnType<EditCodeText["undoState"]> {
    return this._editCodeText.undoState();
  }

  /** @purity semi-pure-mutable */
  _isGuardTrue(guard: string): boolean {
    if (guard === "canEdit") return this._editCodeText.canStart();
    throw new Error("Unknown guard: " + guard);
  }

  // Section: semi-pure-mutable: opening (INV-89)

  /**
   * Spec: INV-55 (1), INV-21.
   * Summary: The field shall give the file that a Save writes and a Reload reads, or null.
   * @purity semi-pure-mutable
   */
  get fileHandle(): FileSystemFileHandle | null {
    return this.currentCodeDocument.fileHandle as FileSystemFileHandle | null;
  }

  /**
   * Spec: INV-105.
   * Why: The path is offered only while a save would ask where (no file handle yet; a download gives none, so the path stays); otherwise null.
   * @purity semi-pure-mutable
   */
  get pathToOffer(): string | null {
    return this.currentCodeDocument.pathToOffer;
  }

  // Section: semi-pure-mutable: saving (INV-90)

  /**
   * Summary: The method shall return what the check on the return to the tab reads, the file handle and the baseline bytes of the code document, or null.
   * Why: a save in progress and a document without a handle or baseline bytes are not checked.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   */
  diskCheckTarget(): DiskTarget<FileSystemFileHandle> | null {
    const { baselineBytes } = this.currentCodeDocument.diskBase();
    const { fileHandle } = this;
    const canCheckDisk = !this.isSaving() && fileHandle && baselineBytes;
    return canCheckDisk ? { fileHandle, baselineBytes } : null;
  }

  // Section: non-pure

  /**
   * @purity non-pure
   * @param text - LF text
   */
  updateText(text: string) {
    this.currentCodeDocument.updateText(text);
  }

  /**
   * Spec: INV-85.
   * @purity non-pure
   */
  toggleEdit() {
    this._events.post("editToggled");
  }

  /**
   * Spec: 11-h, 11-f.
   * @purity non-pure
   */
  leaveWithoutPalette() {
    this._events.post("codePaletteShowFailed");
  }

  /**
   * Spec: 11-h, 5.11.
   * Summary: The method shall take an input that means something in the state now.
   * @purity non-pure
   * @returns true when the input was taken
   */
  take(event: CodeEditInputKind, press: Press = {}): boolean {
    return this._host.turn.take(() => this._workOf(event), press);
  }

  /**
   * Why: The reload, after its questions, draws the view (L5), so edit mode ends without drawing it; nothing happens when not editing.
   * @purity non-pure
   */
  stopEditing() {
    this._events.post("reloadStarted");
  }

  /**
   * Why: stopEditing leaves the view empty, so a Reload that fails after it calls this to show the document's text again. An editor that could not be left holds the text itself, and the view would be drawn over it (INV-137 (5)).
   * @purity non-pure
   */
  showDocumentText() {
    if (this.hasDocument() && !this.isEditing()) this._host.showCodeText(this.shownText(), true);
  }

  /**
   * Spec: INV-81 (3).
   * Summary: When the text to show differs from the text that the view drew, the method shall draw the view again.
   * Why: While the view of a file that was opened waits for highlight.js or its colors, the user can edit the text and leave edit mode, or fold JSON.
   * @param drawn - the text that the view drew
   * @purity non-pure
   */
  showTextOver(drawn: string) {
    const text = this.shownText();
    if (text !== drawn && !this.isEditing()) this._host.showCodeText(text, this._foldedText() === null);
  }

  /**
   * Spec: 5.14.11, INV-88.
   * Summary: The method shall make all that a new code document, or none (null), brings with it, and change nothing yet.
   * @param place - the file, or null without a document; left out for a Reload, which keeps the file
   * @purity non-pure
   */
  prepareDocument(codeDocument: CodeDocument | null, place?: CodeFilePlace | null): NewCodeDocument {
    return this.currentCodeDocument.prepareDocument(codeDocument, place);
  }

  /**
   * Spec: 11-h, 5.14.11.
   * Summary: After takeDocument(), the method shall end the editor of the document before.
   * @purity non-pure
   */
  letEditorGo() {
    this._events.post("codeDocumentReplaced");
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   */
  undo() {
    this._editCodeText.undo();
  }

  /** @purity non-pure */
  redo() {
    this._editCodeText.redo();
  }

  /**
   * Spec: INV-92.
   * Summary: The method shall fold or unfold one level of a JSON file (NE-21, NE-22): in the editor its text as one undo step, in the view the text shown only.
   * @purity non-pure
   */
  fold(direction: "fold" | "unfold") {
    if (!this.hasDocument()) return;
    const m = CONFIG.messages.codeEdit;
    if (!this.isJson()) {
      this._host.toast(m.foldJsonOnly);
      return;
    }
    const source = this.shownText();
    const result = direction === "fold" ? foldJsonOnce(source) : unfoldJsonOnce(source, this._indentUnit());
    if (result.error) {
      this._host.toast(m.foldInvalid);
      return;
    }
    if (!result.changed) {
      this._host.toast(direction === "fold" ? m.nothingToFold : m.nothingToUnfold);
      return;
    }
    const caret = this._editCodeText.caret();
    if (caret !== null) {
      this._editCodeText.replaceText(result.text, Math.min(caret, result.text.length));
      return;
    }
    this._displayText = { text: result.text, generation: this.currentCodeDocument.generation };
    this._host.showCodeText(result.text, false);
  }

  /**
   * Spec: INV-130 (5).
   * Summary: The method shall show the toast that the code editor has no colors, once for a document, whatever the reason and whoever calls.
   * @purity non-pure
   */
  tellColorsOff(message: string) {
    this._tellColoringDisabled.tellOnce(() => this._host.toast(message));
  }

  /**
   * Spec: 5.16.7.
   * Summary: The method shall show the text of a notice (CodeNoticePort).
   * @purity non-pure
   */
  tell(notice: CodeNotice) {
    this._host.toast(textOfNotice(notice));
  }

  /**
   * Spec: 11-h.
   * Summary: The method shall handle one 11-h event, and change nothing for a "-" cell.
   * @purity non-pure
   */
  _step(event: CodeEditModeEventKind) {
    this._workOf(event)?.();
  }

  /**
   * Summary: The method shall return the work of the cell for the event, or null when the state now has none.
   * @purity non-pure
   */
  _workOf(event: CodeEditModeEventKind): (() => void) | null {
    const currentCodeEditModeState = this._editCodeText.isShown() ? EDITING : VIEWING;
    const next = selectCell(codeEditModeStateMachine[event][currentCodeEditModeState], (guard) => this._isGuardTrue(guard));
    if (!next) return null;
    if (event === "codeDocumentReplaced") return () => this._runEach(next.actions);
    /** @purity non-pure */
    const act = () => this._runActions(next.actions);
    // Why: The button, the key and a palette that could not show take no error, so it is logged without its message, which can hold text of the document (CON-03). A Reload is stopped by it instead.
    const isErrorLogged = event === "editToggled" || event === "codePaletteShowFailed";
    return isErrorLogged ? () => void runEditStep("edit mode", act) : act;
  }

  /** @purity non-pure */
  _runActions(actions: readonly string[]) {
    for (const action of actions) {
      const isLast = this._runTransitionAction(action);
      if (isLast) break;
    }
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall run each action, also after one that threw, and keep the editor for the next edit only when it could stop.
   * @purity non-pure
   */
  _runEach(actions: readonly string[]) {
    const errors = attemptEach(actions.map((action) => () => void this._runTransitionAction(action)));
    this._editCodeText.forgetStuckEditor();
    throwFirst(errors, "the end of the code editor");
  }

  /**
   * Spec: 11-h.
   * @purity non-pure
   * @returns true: no action follows any more
   */
  _runTransitionAction(action: string): boolean {
    switch (action) {
      case "dropViewFolds": // Spec: INV-92.
        this._displayText = null;
        break;
      case "startEditor":
        this._editCodeText.start();
        break;
      case "showCodePalette":
        this._host.codeEditModeChanged(true);
        break;
      case "stopEditor":
        this._editCodeText.stop();
        break;
      case "keepEditedText": // Why: Taken before the editor goes, so when the document cannot take the text, the editor stays with it (INV-137 (5)).
        this._editCodeText.takeEditedText();
        break;
      case "drawView":
        // Why: keepEditedText put the text of the editor into the document, and the text of a document before is not shown (INV-55 (6)).
        if (runEditStep("view", () => this._host.showCodeText(this.currentText(), true))) break;
        // Spec: INV-137 (6).
        this._editCodeText.start();
        return true;
      case "hideCodePalette":
        this._host.codeEditModeChanged(false);
        break;
      case "undoStep":
        this.undo();
        break;
      case "redoStep":
        this.redo();
        break;
      case "openFind":
        this._host.turn.add(() => this._host.openFind());
        break;
      default:
        throw new Error("Unknown action: " + action);
    }
    return false;
  }

  /**
   * Why: An unfold uses the editor's indent unit while editing (it inferred it when editing started), else one inferred once from the document's text, not from the folded text shown (L24).
   * @purity non-pure
   */
  _indentUnit(): string {
    const editedUnit = this._editCodeText.indentUnit();
    if (editedUnit !== null) return editedUnit;
    if (this._viewUnit?.generation !== this.currentCodeDocument.generation) {
      this._viewUnit = { text: inferIndentUnit((this.document as CodeDocument).text, CONFIG.codeEdit.defaultIndent), generation: this.currentCodeDocument.generation };
    }
    return this._viewUnit.text;
  }

  // Section: non-pure: opening (INV-89)

  /**
   * Spec: INV-18, INV-89.
   * Summary: The method shall read a dropped file: decode it, and ask with the open dialog when it is not valid UTF-8 or mixes line endings (NE-15, NE-25).
   * Why: A decoded text that holds U+0000 is refused before the dialog asks anything (owner ruling AQ11), and so is the text of an encoding chosen in the dialog.
   * Why: The method changes nothing, because the caller opens the result (prepareDocument, takeDocument) after its own questions.
   * @purity non-pure
   * @param bytes - what the caller read of the file
   * @param lastModified - of the file; null: not known
   * @returns null when the dialog was canceled
   * @throws {FileRefusal} the text holds U+0000 (the caller tells it)
   */
  async read(file: File, bytes: Uint8Array, lastModified: number | null): Promise<CodeDocument | null> {
    const reading = readCodeText(this._dialog, file.name, bytes);
    const decoded = reading instanceof Promise ? await reading : reading;
    if (!decoded) return null;
    return CodeDocument.fromDecoded({
      ...decoded,
      fileName: file.name,
      lastModified,
      hasBom: detectBom(bytes) === decoded.encoding,
      fileBytes: bytes.length,
      diskBytes: bytes,
    });
  }

  /**
   * Spec: INV-79.
   * Summary: The method shall note the file of the current document, so that the next save dialog starts in its folder.
   * @purity non-pure
   */
  noteFile() {
    this._fileAccess.noteFile(this.fileHandle);
  }

  /**
   * Spec: INV-89 (6).
   * Summary: readText shall decode the bytes of the file, which the caller read (for SourceFileRenderer.reload), as before or as a file that opens, or give null when the user closed the open dialog, and next gives the document read, ready to take the place of the current one once the view has shown it, or null when the reload went stale.
   * Why: isCurrent tells that no other document came since, so the caller asks its questions only then.
   * Summary: canReplace shall also tell that no save runs or finished since (INV-21 (14-d)).
   * Why: Such a save writes the text that the reload throws away, so the text read is not in the file any more.
   * @purity non-pure
   */
  createReloadReader(): CodeReloadReader {
    const generation = this.currentCodeDocument.generation;
    const before = this.document as CodeDocument;
    const { writeMark } = this.currentCodeDocument;
    let next: NewCodeDocument | null = null;
    /** @purity semi-pure-mutable */
    const isCurrent = () => generation === this.currentCodeDocument.generation;
    /** @purity semi-pure-mutable */
    const isFileAsRead = () => writeMark === this.currentCodeDocument.writeMark && !this.isSaving();
    return {
      /** @purity non-pure */
      readText: async (file: File, bytes: Uint8Array) => {
        const same = readCodeAsBefore(bytes, before);
        if (!same && !isCurrent()) return ""; // Why: Another document came while the file was read, so the caller drops the text and tells it, and no dialog asks about a file that is gone.
        const read = same ? before.withReloaded(same, file.lastModified, detectBom(bytes) === before.encoding, bytes.length, bytes) : await this.read(file, bytes, file.lastModified);
        if (!read) return null;
        next = this.prepareDocument(read);
        return read.text;
      },
      isCurrent,
      canReplace: () => isCurrent() && isFileAsRead(),
      next: () => (isCurrent() ? next : null),
    };
  }

  // Section: non-pure: saving (INV-90)

  /**
   * Spec: INV-33.
   * Why: The browser grants the write access only inside a user gesture, so it starts inside the key or button press, or inside the click of the encoding question.
   * @purity non-pure
   * @returns settles when the save has finished
   */
  save(): Promise<void> {
    return this._save(false);
  }

  /** @purity non-pure */
  saveAs(): Promise<void> {
    return this._save(true);
  }

  /** @purity non-pure */
  async _save(isSaveAs: boolean): Promise<void> {
    const doc = this.document;
    if (!doc || !this._oneSave.dispatch(isSaveAs ? "saveAsRequested" : "saveRequested")) return; // Spec: 11-e, INV-58.
    const generation = this.currentCodeDocument.generation;
    let end = NOT_WRITTEN;
    try {
      if (!this._mayWriteLossy(doc, isSaveAs)) return;
      let encoding = knownEncoding(doc, isSaveAs);
      let remember = null;
      if (encoding === null) {
        const answer = await this._dialog.askSaveEncoding(doc.encoding);
        if (!answer || generation !== this.currentCodeDocument.generation) return;
        encoding = answer === "original" ? doc.encoding : "utf-8";
        if (!isSaveAs) remember = answer;
      }
      end = await this._write({ isSaveAs, encoding, generation, remember });
    } catch (error) {
      console.error(`Saving code document ${generation} failed:`, errorNameForLog(error));
      this._host.toast(CONFIG.messages.edit.saveFailed);
      end = FAILED;
    } finally {
      this._oneSave.dispatch(end.event);
    }
    const { reopen } = end;
    if (!reopen) return;
    await this._host.reopenAsMarkdown(reopen.file, reopen.fileHandle, reopen.lastModified);
    const isStillShown = generation === this.currentCodeDocument.generation && this.fileName() === reopen.file.name;
    if (isStillShown && this.currentCodeDocument.hasNewLanguage()) this._followLanguage(generation);
  }

  /**
   * Spec: INV-89 (11).
   * Summary: Before the first Save over a file that could not be read whole, the method shall ask once, inside the press.
   * @purity non-pure
   * @returns false: nothing is written
   */
  _mayWriteLossy(doc: CodeDocument, isSaveAs: boolean): boolean {
    if (!doc.isLossy || !this._writeDocumentFile.canReplaceFile(isSaveAs)) return true;
    if (!this._host.confirmLossyWrite()) return false;
    this.currentCodeDocument.acceptLoss();
    return true;
  }

  /**
   * Spec: INV-33, INV-108.
   * Summary: The method shall run synchronously up to the start of the permission request, the save dialog or the download, unless it asks about characters the chosen encoding cannot write.
   * Summary: The method shall take the document, its text, its file and what that file held (INV-111) once, before the first wait.
   * Why: The user can open, reload or close a document during a wait, and the base of another document would let this save overwrite, without a question, what another app wrote.
   * Why: Save's answer to the encoding question is remembered only once the file is written in it, or its download started (NE-24, L20), so a save stopped or canceled asks again.
   * @purity non-pure
   * @param w.generation - of the document the save started from
   * @param w.remember - Save asked: the answer to remember
   * @returns how the save ended, after its toast
   */
  async _write({ isSaveAs, encoding: chosen, generation, remember }: { isSaveAs: boolean; encoding: string; generation: number; remember: RememberedEncoding }): Promise<CodeSaveEnd> {
    this._editCodeText.takeEditedText(); // Spec: INV-137 (3).
    const doc = this.document as CodeDocument;
    const source: SavedSource = { doc, text: this.currentText(), name: doc.fileName, ownFile: this.fileHandle, diskBase: this.currentCodeDocument.diskBase(), generation };
    // Why: The text is encoded and checked before the permission request or the save dialog, because the dialog may create the file it returns, so a stop after it could leave an empty file.
    // Why: In place or downloaded the name is known (NE-30: a .md name is UTF-8); the name of the save dialog only after it (_contentForPicked).
    const first = this._encode(doc, source.text, chosen, this._writeDocumentFile.asksForFile(source.ownFile, isSaveAs) ? "" : source.name);
    const content = first.unencodableLines ? await this._encodeInUtf8(source, first, remember) : { encoded: first, chosen, remember };
    if (!content) return NOT_WRITTEN;
    this._oneSave.dispatch("editsCommitted");
    // Why: Nothing may wait from the last question to here, because the press or the button of the question opens the file (INV-33).
    const offeredName = this.currentCodeDocument.offeredName(source.name);
    const access = this._writeDocumentFile.startAccess(source.ownFile, isSaveAs, { fileName: offeredName, types: this._pickerTypes(offeredName), otherNames: [source.name] });
    const outcome = await this._writeDocumentFile.execute({
      access,
      fileName: source.name,
      fileToRecognize: source.ownFile, // Spec: INV-137 (4).
      diskBase: source.diskBase,
      contentFor: (pickedName) => (pickedName === null ? content.encoded : this._contentForPicked(source, content.encoded, pickedName)),
      mimeType: CONFIG.codeEdit.downloadMimeType,
      confirmer: this._host,
    });
    if (outcome.event === "fileWritten") return { event: outcome.event, reopen: this._followWritten(source, content, outcome) };
    this._followUnwritten(content, generation, outcome);
    return { event: outcome.event, reopen: null };
  }

  /**
   * Spec: INV-90.
   * Summary: The method shall return the encoded text for the name that the user picked: as it is, or for a .md name in UTF-8 (NE-30).
   * Why: The name that the user picks is known only after the save dialog, so the text is encoded again then.
   * @purity non-pure
   * @returns null: nothing is written, after the alert
   */
  _contentForPicked({ doc, text }: SavedSource, encoded: EncodedText, name: string): EncodedText | null {
    if (!isMarkdownFileName(name) || encoded.encoding === "utf-8") return encoded;
    const again = this._encode(doc, text, "utf-8", name);
    return again.unencodableLines ? this._tellUnencodable(again) : again; // Why: Only a lone surrogate remains unencodable here.
  }

  /**
   * Spec: INV-26, INV-108.
   * Summary: The method shall do what follows a save that wrote no file: tell it, offer the download, and after a download remember the answer to the encoding question.
   * Why: A download changes no base, so the document stays unsaved; the answer is kept for the next Save.
   * @purity non-pure
   * @param generation - of the document the save started from
   */
  _followUnwritten({ encoded, chosen, remember }: SavedContent, generation: number, outcome: Exclude<WriteOutcome<EncodedText>, WrittenCode>) {
    if (outcome.event === "saveCanceled") {
      if (outcome.downloadOffer) this._host.offerDownload(outcome.downloadOffer);
      return;
    }
    const isDownloaded = outcome.event === "downloadStarted";
    const answer = isDownloaded && generation === this.currentCodeDocument.generation ? remember : null;
    if (answer) this.currentCodeDocument.rememberEncoding(answer);
    this._host.toast(outcome.message);
    if (isDownloaded) this._toastIfMadeUtf8(chosen, encoded.encoding);
  }

  /**
   * Spec: INV-90.
   * Summary: When the encoding cannot write some characters, the method shall ask whether to write in UTF-8 instead (the press of that button then starts the request, the dialog or the download; NE-31).
   * @purity non-pure
   * @returns null: nothing is written
   */
  async _encodeInUtf8({ doc, text, name, generation }: SavedSource, unencodable: UnencodableText, remember: RememberedEncoding): Promise<SavedContent | null> {
    if (!(await this._askUtf8(unencodable)) || generation !== this.currentCodeDocument.generation) return null;
    const encoded = this._encode(doc, text, "utf-8", name);
    if (encoded.unencodableLines) return this._tellUnencodable(encoded);
    return { encoded, chosen: "utf-8", remember: remember && "utf-8" }; // Why: The answer UTF-8 is what Save remembers.
  }

  /**
   * Spec: INV-24, INV-137 (4).
   * Summary: The method shall do what follows a write: note what the file holds, take it as the base, tell the user and the host, and show the unsaved mark.
   * @purity non-pure
   * @returns the file to reopen as Markdown (NE-19), or null for none
   */
  _followWritten({ text, ownFile, generation }: SavedSource, { chosen, remember }: SavedContent, { message, written: { fileHandle, isRecognized, fileName: savedName, content: encoded, lastModified } }: WrittenCode): CodeSaveEnd["reopen"] {
    const isCurrent = generation === this.currentCodeDocument.generation;
    // Why: The save dialog gives a new handle, also for the document's own file, and diskBase() compares handles.
    if (isCurrent) this.currentCodeDocument.noteWritten({ fileHandle: isRecognized ? (ownFile as FileSystemFileHandle) : fileHandle, bytes: encoded.data, lastModified });
    const isBaseTaken = isCurrent && this._followWrite(generation, () => this.currentCodeDocument.takeWritten({ text, savedName, lastModified, encoding: encoded.encoding, bytes: encoded.data, fileHandle, remember }));
    this._followWrite(generation, () => this._host.toast(message));
    this._followWrite(generation, () => this._toastIfMadeUtf8(chosen, encoded.encoding));
    if (!isCurrent) return null;
    const hasNewLanguage = isBaseTaken && this.currentCodeDocument.hasNewLanguage();
    let reopen: CodeSaveEnd["reopen"] = null;
    /** @purity non-pure */
    const isTold = this._followWrite(generation, () => {
      const file = fileOfBytes(encoded.data, savedName, lastModified);
      if (isMarkdownFileName(savedName)) reopen = { file, fileHandle, lastModified };
      // Spec: INV-90 (8).
      // Why: A .md file is told too, because it can stay in the code view: its opening waits for a file dropped before, and is refused by Cancel or for the size.
      if (isBaseTaken) this._host.codeFileSaved(file); // Why: Without the new base the document keeps its name and file, so the screen must not show another name.
    });
    const isMarkSet = isBaseTaken && isTold;
    if (!isMarkSet) this._followWrite(generation, () => this._refreshMark());
    if (hasNewLanguage && !reopen) this._followLanguage(generation); // Why: A .md file leaves the code view at once, so its colors and tools follow only when it stays there after all (_save).
    return reopen;
  }

  /**
   * Spec: INV-137 (4).
   * Summary: The method shall let the host show the unsaved mark as it is now, and do nothing else.
   * Why: codeFileSaved sets the mark, but not when it threw or was left out. isDirty() compares first, so the mark of codeTextChanged, which compares nothing, is exact.
   * @purity non-pure
   */
  _refreshMark() {
    this.isDirty();
    this._host.codeTextChanged();
  }

  /**
   * Spec: 11-e, INV-24.
   * Summary: The method shall run a step that follows a write, and only log its error.
   * Why: The file is written already, so an error here must not tell that the save failed, and must not keep the later steps from running.
   * @purity non-pure
   * @param generation - of the document the save started from
   * @returns false when the step threw
   */
  _followWrite(generation: number, step: () => void): boolean {
    try {
      step();
      return true;
    } catch (error) {
      console.error(`A step after the save of code document ${generation} failed:`, errorNameForLog(error));
      return false;
    }
  }

  /**
   * Spec: INV-90 (7), INV-90 (8).
   * Summary: After a Save as gave a name of another language, the method shall color the text of the editor again, and tell the host.
   * @purity non-pure
   * @param generation - of the document the save started from
   */
  _followLanguage(generation: number) {
    this.currentCodeDocument.followLanguage();
    this._followWrite(generation, () => this._editCodeText.recolor());
    this._followWrite(generation, () => this._host.codeLanguageChanged(!this.isEditing())); // Why: The editor colors its text itself, and the view does not.
  }

  /**
   * Summary: The method shall ask whether to save in UTF-8 instead when the encoding cannot write some characters (NE-31), and write nothing in the encoding with them lost.
   * Why: A UTF encoding fails only on a lone surrogate, which UTF-8 cannot write either: the alert, and no.
   * @purity non-pure
   * @returns true: save in UTF-8
   */
  async _askUtf8(encoded: { encoding: string; unencodableLines: number[] }): Promise<boolean> {
    if (encoded.encoding.startsWith("utf-")) return Boolean(this._tellUnencodable(encoded));
    return this._dialog.askSaveUtf8(encoded.encoding, listedLines(encoded.unencodableLines));
  }

  /**
   * @purity non-pure
   * @returns nothing written
   */
  _tellUnencodable({ encoding, unencodableLines }: { encoding: string; unencodableLines: number[] }): null {
    window.alert(unencodableMessage(encoding, unencodableLines));
    return null;
  }

  /**
   * Why: NE-30: a .md file was written in UTF-8 although another encoding was chosen, so a toast says so (not when UTF-8 was chosen, L4).
   * @purity non-pure
   */
  _toastIfMadeUtf8(chosen: string, written: string) {
    if (chosen !== "utf-8" && written === "utf-8") this._host.toast(CONFIG.messages.codeEdit.savedMarkdownUtf8);
  }
}

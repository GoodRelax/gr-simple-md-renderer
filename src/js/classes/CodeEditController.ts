import { attemptEach, throwFirst } from "../attemptEach.ts";
import { isTextOfDocument } from "../textOwner.ts";
import { CONFIG } from "../config.ts";
import { detectBom } from "../textEncoding.ts";
import { readCodeText } from "../fileDecoding.ts";
import { isMarkdownFileName } from "../fileOpenChecks.ts";
import { readCodeAsBefore } from "../fileRereading.ts";
import { listedLines, unencodableMessage } from "../unencodableText.ts";
import { inferIndentUnit } from "../indentText.ts";
import { foldJsonOnce, unfoldJsonOnce } from "../jsonFold.ts";
import CodeDocument from "./CodeDocument.ts";
import CodeEditHistory from "./CodeEditHistory.ts";
import DocumentLocation from "./DocumentLocation.ts";
import EventDispatcher from "./EventDispatcher.ts";
import CheckFileChange from "./CheckFileChange.ts";
import { languageOfFileName } from "./SourceFileRenderer.ts";
import { cell, row, choice, selectCell } from "../stateTable.ts";
import { runEditStep } from "../editSteps.ts";
import { errorNameForLog } from "../textTransforms.ts";
import type Editor from "./CodeEditor.ts";
import type { CodeEditorHost } from "./CodeEditor.ts";
import type { TableEntry } from "../stateTable.ts";
import type LocalFileAccess from "./LocalFileAccess.ts";
import type { SavePickerType } from "./LocalFileAccess.ts";
import type CodeFileDialog from "./CodeFileDialog.ts";
import type { DiskTarget, OverwriteConfirmPort } from "../savingPorts.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type RunOneSave from "./RunOneSave.ts";
import type { SaveEnd } from "./RunOneSave.ts";

// Why: The save dialog accepts only such an extension as a file type (NE-8); others are offered as "all files" only.
const PICKER_EXTENSION = /^\.[A-Za-z0-9+]{1,15}$/;

const VIEWING = "viewing";
const EDITING = "editing";
const MODE_STATES = [VIEWING, EDITING];
/** @purity pure */
const codeEditModeTransitions = (...cells: (TableEntry | null)[]) => row(MODE_STATES, cells);

/** Summary: The type shall name the inputs that the code edit mode takes (5.11). */
export type CodeEditInputEvent = "undoRequested" | "redoRequested" | "findKeyPressed" | "reloadArrived";
type CodeEditEvent = "editToggled" | "codePaletteShowFailed" | "reloadStarted" | "codeDocumentReplaced" | CodeEditInputEvent;
/** Summary: The type shall hold where a file is: the handle to write it, and its path from the launcher (INV-105). */
export type CodeFilePlace = { fileHandle: FileSystemFileHandle | null; fullPath: string | null };

/** Summary: The type shall hold a code document, or none, with an undo record of its own, made before it takes the place of the current one; without a place the file stays (Reload). */
export type NewCodeDocument = { document: CodeDocument | null; history: CodeEditHistory; place: { location: DocumentLocation | null; extension: string } | null; language: string | null };
/** Summary: The type shall be what CodeEditController.createReloadReader() gives to one Reload. */
export type CodeReloadReader = { readText: (file: File, bytes: Uint8Array) => Promise<string | null>; isCurrent: () => boolean; canReplace: () => boolean; next: () => NewCodeDocument | null };

interface CodeEditHost {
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

type EncodedText = { bytes: Uint8Array; encoding: string; unencodableLines: null };

type UnencodableText = { bytes: null; encoding: string; unencodableLines: number[] };

/** Why: A File always has a time, so lastModified tells apart a time that could not be read after the write (null). */
type WrittenFile = { file: File; fileHandle: FileSystemFileHandle; lastModified: number | null };

/** Summary: The type shall be how a save ended, with the file saved as .md to reopen (NE-19), or null for none. */
type CodeSaveEnd = { event: SaveEnd; reopen: WrittenFile | null };
const NOT_WRITTEN: CodeSaveEnd = Object.freeze({ event: "saveCanceled", reopen: null });
const FAILED: CodeSaveEnd = Object.freeze({ event: "writeFailed", reopen: null });

type CreateEditor = (host: CodeEditorHost) => Editor;

interface CodeEditing {
  createEditor?: CreateEditor;
  highlight?: (text: string, language: string | null) => string | null;
  isColoringOff?: (text: string, language: string | null) => boolean;
  isColoringGivenUp?: () => boolean;
  now?: () => number;
}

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

/**
 * Summary: The type shall hold what a save put into a file, while the document could not take it as its base.
 * Why: It is remembered by one assignment right after the write, before any step that can throw.
 */
type UnfollowedWrite = { generation: number; fileHandle: FileSystemFileHandle; bytes: Uint8Array; lastModified: number | null };

/** Summary: The type shall hold what a file held when it was last read or written here: its bytes and its time, or null for what is not known. */
type DiskBase = { baselineBytes: Uint8Array | null; baselineTime: number | null };

type RememberedEncoding = "original" | "utf-8" | null;

/** Summary: The type shall hold what a save takes of the document before its first wait. */
type SavedSource = { doc: CodeDocument; text: string; name: string; ownFile: FileSystemFileHandle | null; diskBase: DiskBase; generation: number };

/** Summary: The type shall hold the bytes to write, the encoding that was chosen for them (a .md name is written in UTF-8 all the same), and the answer to remember. */
type SavedContent = { encoded: EncodedText; chosen: string; remember: RememberedEncoding };

/** Summary: The type shall hold what a save wrote and where, and whether that is the file that the document had before. */
type WrittenCode = { fileHandle: FileSystemFileHandle; isOwnFile: boolean; savedName: string; encoded: EncodedText; lastModified: number | null };

/** @purity pure */
function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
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
  declare _fileAccess: LocalFileAccess;
  declare _changeCheck: CheckFileChange;
  declare _dialog: CodeFileDialog;
  declare _host: CodeEditHost & OverwriteConfirmPort;
  declare _createEditor: CreateEditor | null;
  declare _highlight: (text: string, language: string | null) => string | null;
  declare _isColoringOff: (text: string, language: string | null) => boolean;
  declare _isColoringGivenUp: () => boolean;
  declare _events: EventDispatcher<CodeEditEvent>;
  declare _document: CodeDocument | null;
  declare _isDirty: boolean | null;
  declare _openedExtension: string;
  declare _viewUnit: string | null;
  declare _location: DocumentLocation | null;
  declare _generation: number;
  declare _unfollowedWrite: UnfollowedWrite | null;
  declare _oneSave: RunOneSave;
  declare _editor: Editor | null;
  declare _leftEditor: Editor | null;
  declare _editorGeneration: number;
  declare _displayText: string | null;
  declare _isSlowToastShown: boolean;
  declare _isPlainToastShown: boolean;
  declare _shownLanguage: string | null;
  declare _history: CodeEditHistory;
  declare _newHistory: () => CodeEditHistory;

  /**
   * @purity non-pure
   * @param host - CodeEditHost
   * @param oneSave - shared with the Markdown document (DocumentLifecycle), INV-54
   * @param editing - createEditor(editorHost) -> CodeEditor (without
   *   it there is no edit mode); highlight(text, language) -> string|null
   *   (SourceFileRenderer.highlightText); isColoringOff(text, language) ->
   *   boolean (SourceFileRenderer.isColoringOff); isColoringGivenUp() ->
   *   boolean (SourceFileRenderer.isColoringGivenUp); now: the clock of the Undo steps
   */
  constructor(
    fileAccess: LocalFileAccess,
    dialog: CodeFileDialog,
    host: CodeEditHost & OverwriteConfirmPort,
    oneSave: RunOneSave,
    editing: CodeEditing = {},
  ) {
    this._fileAccess = fileAccess;
    this._changeCheck = new CheckFileChange(fileAccess); // Spec: INV-111 (9).
    this._dialog = dialog;
    this._host = host;
    this._oneSave = oneSave;
    this._createEditor = editing.createEditor ?? null;
    this._highlight = editing.highlight ?? (() => null);
    this._isColoringOff = editing.isColoringOff ?? (() => false);
    this._isColoringGivenUp = editing.isColoringGivenUp ?? (() => false);
    this._events = new EventDispatcher(host.turn, (event: CodeEditEvent) => this._step(event)); // Spec: 11-h.
    this._document = null;
    this._isDirty = null; // Summary: The field shall hold whether the document is unsaved, or null until compared (isDirty).
    this._openedExtension = ""; // Summary: The field shall hold the extension of the file opened, e.g. ".txt" (NE-8).
    this._viewUnit = null; // Summary: The field shall hold the indent unit of an unfold in the view, inferred once a document (L24).
    this._location = null; // Summary: The field shall hold where the code document is saved, the only place that tells it, or null without a document (INV-55 (1)).
    this._generation = 0; // Why: A new document (open, close, reload) since a save started makes that save stale.
    this._unfollowedWrite = null; // Summary: The field shall hold the last write until the document has taken it as its base, or null.
    this._editor = null; // Summary: The field shall hold the CodeEditor, made at the first edit.
    this._leftEditor = null; // Summary: The field shall hold the editor of the document before from takeDocument() until letEditorGo().
    this._editorGeneration = 0; // Summary: The field shall hold the generation of the document that the editor was started with (INV-55 (6)).
    this._displayText = null; // Summary: The field shall hold the view's text with its JSON folds (INV-92), or null when the view shows the document's text.
    this._isSlowToastShown = false; // Summary: The field shall be true once the large file toast (NE-32) was shown for this document.
    this._isPlainToastShown = false; // Summary: The field shall be true once a toast that the editor has no colors (INV-86 (2), INV-127 (4), INV-130 (5)) was shown for this document.
    this._shownLanguage = null; // Summary: The field shall hold the language (languageOfFileName) that the colors and the tools followed last.
    /** @purity non-pure */
    this._newHistory = () =>
      new CodeEditHistory({
        limit: CONFIG.edit.undoMaxSteps,
        pauseMs: CONFIG.codeEdit.undoPauseMs,
        now: editing.now ?? (() => performance.now()), // Why: A pause (INV-88) is an elapsed time, so a monotonic clock measures it (R3 Time).
      });
    this._history = this._newHistory();
  }

  /** @purity semi-pure-mutable */
  get document(): CodeDocument | null {
    return this._document;
  }

  /** @purity semi-pure-mutable */
  hasDocument(): boolean {
    return this._document !== null;
  }

  /** @purity semi-pure-mutable */
  fileName(): string {
    return this._document?.fileName ?? "";
  }

  /** @purity semi-pure-mutable */
  currentText(): string {
    return this._document?.text ?? "";
  }

  /**
   * Why: A key does no comparison of the texts (G10), so another length counts as unsaved for sure and the same length is compared when asked (isDirty).
   * @purity non-pure
   * @param text - LF text
   */
  updateText(text: string) {
    if (!this._document) return;
    this._setDocument(this._document.withText(text));
    if (text.length !== this._document.savedText.length) this._isDirty = true;
  }

  /**
   * Spec: INV-21.
   * Spec: INV-137 (4).
   * Why: A key does no comparison of the texts (G10), so while typing a text not compared yet counts as unsaved, and it is compared when typing stops or when asked otherwise.
   * Why: Asked otherwise, the text on the screen decides, because the document can be behind it after a failure.
   * Why: When the saved text did not follow a write, no text is known to be the file's, not even the one the document was opened with, so the document counts as unsaved until the next save or document.
   * @purity semi-pure-mutable
   * @param isTyping - asked for the mark while typing
   */
  isDirty(isTyping = false): boolean {
    if (this._document === null) return false;
    if (this._unfollowedWrite?.generation === this._generation) return true;
    const edited = isTyping ? null : this._editedText();
    if (edited !== null && edited !== this._document.text) return edited !== this._document.savedText;
    if (this._isDirty === null) {
      if (isTyping) return true;
      this._isDirty = this._document.isDirty();
    }
    return this._isDirty;
  }

  /**
   * @purity semi-pure-mutable
   * @returns the text of the open editor, or null when not editing
   */
  _editedText(): string | null {
    return this.isEditing() ? (this._editor as Editor).text() : null;
  }

  /**
   * Spec: INV-137 (3)(5).
   * Summary: The method shall take the text on the screen into the document when they differ.
   * @purity non-pure
   */
  _takeEditedText() {
    const edited = this._editedText();
    if (edited !== null && edited !== this.currentText()) this._takeEditorText(edited);
  }

  /**
   * Why: Setting _isDirty to null defers the comparison of the texts to the next isDirty call, so a key does none (G10).
   * @purity non-pure
   */
  _setDocument(codeDocument: CodeDocument | null) {
    this._document = codeDocument;
    this._isDirty = null;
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
    const d = this._document;
    return d ? { encoding: d.encoding, hasBom: d.hasBom, lineEndingMode: d.lineEndingMode, lastModified: d.lastModified } : null;
  }

  /** @purity semi-pure-mutable */
  language(): string {
    return (this._document && languageOfFileName(this._document.fileName)) || "plaintext";
  }

  /**
   * Spec: INV-92.
   * @purity semi-pure-mutable
   */
  isJson(): boolean {
    return this.language() === "json";
  }

  /**
   * Spec: INV-85.
   * @purity semi-pure-mutable
   */
  isEditing(): boolean {
    return this._editor !== null && this._editor.isActive();
  }

  /**
   * Spec: INV-80.
   * Why: Find edits through the editor, so it needs this getter.
   * @purity semi-pure-mutable
   */
  get editor(): Editor | null {
    return this.isEditing() ? this._editor : null;
  }

  /**
   * Spec: INV-91.
   * @purity semi-pure-mutable
   */
  shownText(): string {
    if (this.isEditing()) return (this._editor as Editor).text();
    return this._displayText ?? this.currentText();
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
  take(event: CodeEditInputEvent, press: Press = {}): boolean {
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
    if (this._document && !this.isEditing()) this._host.showCodeText(this.shownText(), true);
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
    if (text !== drawn && !this.isEditing()) this._host.showCodeText(text, this._displayText === null);
  }

  /**
   * Spec: 11-h.
   * Summary: The method shall handle one 11-h event, and change nothing for a "-" cell.
   * @purity non-pure
   */
  _step(event: CodeEditEvent) {
    this._workOf(event)?.();
  }

  /**
   * Summary: The method shall return the work of the cell for the event, or null when the state now has none.
   * @purity non-pure
   */
  _workOf(event: CodeEditEvent): (() => void) | null {
    if (this._leftEditor && !this._leftEditor.isActive()) this._takeEditorBack();
    const currentCodeEditModeState = this._leftEditor || this.isEditing() ? EDITING : VIEWING;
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
    const run = { text: "", isCut: false };
    for (const action of actions) {
      this._runTransitionAction(action, run);
      if (run.isCut) break;
    }
  }

  /**
   * Spec: 5.14.11.
   * Summary: The method shall run each action, also after one that threw, and keep the editor for the next edit only when it could stop.
   * @purity non-pure
   */
  _runEach(actions: readonly string[]) {
    const run = { text: "", isCut: false };
    const errors = attemptEach(actions.map((action) => () => this._runTransitionAction(action, run)));
    this._leftEditor = null; // Why: One that could not stop is not started again.
    throwFirst(errors, "the end of the code editor");
  }

  /**
   * Summary: The method shall take the editor that takeDocument() set aside back for the next edit, once it is stopped.
   * @purity non-pure
   */
  _takeEditorBack() {
    this._editor ??= this._leftEditor;
    this._leftEditor = null;
  }

  /** @purity semi-pure-mutable */
  _isGuardTrue(guard: string): boolean {
    if (guard === "canEdit") return this._document !== null && this._createEditor !== null;
    throw new Error("Unknown guard: " + guard);
  }

  /**
   * Spec: 11-h.
   * @purity non-pure
   * @param run - the text the editor stopped with, for the later actions; isCut: no action follows any more
   */
  _runTransitionAction(action: string, run: { text: string; isCut: boolean }) {
    switch (action) {
      case "dropViewFolds": // Spec: INV-92.
        this._displayText = null;
        break;
      case "startEditor":
        this._startEditor();
        break;
      case "showCodePalette":
        this._host.codeEditModeChanged(true);
        break;
      case "stopEditor":
        run.text = ((this._leftEditor ?? this._editor) as Editor).stop();
        this._takeEditorBack();
        if (this._editorGeneration !== this._generation) run.text = this.currentText(); // Why: The text of a document before is not shown either (INV-55 (6)).
        break;
      case "keepEditedText": // Why: Taken before the editor goes, so when the document cannot take the text, the editor stays with it (INV-137 (5)).
        this._takeEditedText();
        break;
      case "drawView":
        if (runEditStep("view", () => this._host.showCodeText(run.text, true))) break;
        // Spec: INV-137 (6).
        this._startEditor();
        run.isCut = true;
        break;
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
  }

  /** @purity non-pure */
  _startEditor() {
    this._editor ??= (this._createEditor as CreateEditor)(this._createEditorCallbacks());
    this._editorGeneration = this._generation;
    this._editor.start((this._document as CodeDocument).text, this._history);
    // Why: NE-32: a file of slowEditBytes or more (its size now, as the file info shows) gets one toast a document.
    if (!this._isSlowToastShown && (this._document as CodeDocument).fileBytes >= CONFIG.codeEdit.slowEditBytes) {
      this._isSlowToastShown = true;
      this._host.toast(CONFIG.messages.codeEdit.slowEdit);
    }
    // Spec: INV-130 (5).
    // Why: Asked here and not told when the view gives up, because the commit of a Reload that comes later would forget it.
    if (this._isColoringGivenUp()) this.tellColorsOff(null);
    this._tellNoColorsReason();
  }

  /**
   * Spec: 5.14.11, INV-88.
   * Summary: The method shall make all that a new code document, or none (null), brings with it, and change nothing yet.
   * @param place - the file, or null without a document; left out for a Reload, which keeps the file
   * @purity non-pure
   */
  prepareDocument(codeDocument: CodeDocument | null, place?: CodeFilePlace | null): NewCodeDocument {
    const history = this._newHistory();
    history.reset(codeDocument?.text ?? "", 0, 0);
    const fileName = codeDocument?.fileName ?? "";
    const language = languageOfFileName(fileName);
    if (place === undefined) return { document: codeDocument, history, place: null, language };
    const location = place && new DocumentLocation(fileName, place.fileHandle, place.fullPath);
    return { document: codeDocument, history, place: { location, extension: extensionOf(fileName) }, language };
  }

  /**
   * Spec: 5.14.11, INV-55, INV-90.
   * Summary: The method shall put a prepared code document, or none, in the place of the current one, with the file it is saved to, and set the editor of the one before aside for letEditorGo().
   * Why: The Markdown document changes in the same step, and nothing here is called, so nothing can throw between them.
   * @purity non-pure
   */
  takeDocument(next: NewCodeDocument) {
    this._generation++;
    this._displayText = null;
    this._viewUnit = null;
    this._isSlowToastShown = false;
    this._isPlainToastShown = false;
    this._history = next.history;
    this._leftEditor = this._editor;
    this._editor = null;
    this._openedExtension = next.place ? next.place.extension : this._openedExtension;
    this._location = next.place ? next.place.location : this._location;
    this._document = next.document;
    this._isDirty = null;
    this._shownLanguage = next.language;
  }

  /**
   * Spec: 11-h, 5.14.11.
   * Summary: After takeDocument(), the method shall end the editor of the document before.
   * @purity non-pure
   */
  letEditorGo() {
    this._events.post("codeDocumentReplaced");
  }

  /** @purity semi-pure-mutable */
  canUndo(): boolean {
    return this.isEditing() && (this._editor as Editor).canUndo();
  }

  /** @purity semi-pure-mutable */
  canRedo(): boolean {
    return this.isEditing() && (this._editor as Editor).canRedo();
  }

  /**
   * Spec: INV-88.
   * @purity non-pure
   * @returns true when a step was undone
   */
  undo(): boolean {
    return this.isEditing() && (this._editor as Editor).undo();
  }

  /**
   * @purity non-pure
   * @returns true when a step was redone
   */
  redo(): boolean {
    return this.isEditing() && (this._editor as Editor).redo();
  }

  /**
   * Spec: INV-92.
   * Summary: The method shall fold or unfold one level of a JSON file (NE-21, NE-22): in the editor its text as one undo step, in the view the text shown only.
   * @purity non-pure
   */
  fold(direction: "fold" | "unfold") {
    if (!this._document) return;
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
    if (this.isEditing()) {
      // Spec: INV-86 (4).
      // Summary: The replacement shall be one undo step, and Find and the Index follow at the typing pause (N1).
      const caret = Math.min(((this._editor as Editor).input as HTMLTextAreaElement).selectionStart, result.text.length);
      (this._editor as Editor).setText(result.text, caret, caret);
      return;
    }
    this._displayText = result.text;
    this._host.showCodeText(result.text, false);
  }

  /**
   * Why: An unfold uses the editor's indent unit while editing (it inferred it when editing started), else one inferred once from the document's text, not from the folded text shown (L24).
   * @purity non-pure
   */
  _indentUnit(): string {
    if (this.isEditing()) return (this._editor as Editor).indentUnit;
    this._viewUnit ??= inferIndentUnit((this._document as CodeDocument).text, CONFIG.codeEdit.defaultIndent);
    return this._viewUnit;
  }

  /**
   * Spec: INV-55 (6).
   * Summary: The method shall be the one way of the editor's text into the document, and take no text of a document before.
   * @purity non-pure
   * @returns true when the document took it
   */
  _takeEditorText(text: string): boolean {
    if (!isTextOfDocument("the code editor", this._editorGeneration, this._generation)) return false;
    this._isDirty = null; // Why: Until the document has the text, the text counts as unsaved (INV-137).
    this.updateText(text);
    return true;
  }

  /** @purity non-pure */
  _createEditorCallbacks(): CodeEditorHost {
    return {
      highlight: (text, language) => this._highlight(text, language ?? this.language()),
      isColoringOff: (text) => this._isColoringOff(text, this.language()),
      canFold: () => this.isJson(),
      onFold: (direction) => this.fold(direction),
      /** @purity non-pure */
      onTextChanged: (text) => {
        let isTaken = true;
        /** @purity non-pure */
        const take = () => {
          isTaken = this._takeEditorText(text);
        };
        runEditStep("document", take);
        if (isTaken) runEditStep("mark", () => this._host.codeTextChanged());
      },
      /** @purity non-pure */
      onTextSettled: () => {
        runEditStep("colors off toast", () => this._tellNoColorsReason());
        runEditStep("settled text", () => this._host.codeTextSettled());
      },
    };
  }

  /**
   * Spec: INV-86 (2), INV-130 (5).
   * Summary: When the editor first shows the document with no colors (at the start of edit mode or at a pause), the method shall show one toast for the document.
   * Why: the owner read the white text after a fold as a lost color (JGQA B1 = a); the toast tells the cause.
   * @purity non-pure
   */
  _tellNoColorsReason() {
    const reason = this._editor?.plainReason ?? null;
    if (reason === null || reason === "slow") return; // Why: whoever turned the colors off for the time they take tells it (INV-127 (2)(4)), through tellColorsOff.
    if (this.language() === "plaintext") return; // Why: no colors of this text can go (INV-86 (2), INV-130 (7)).
    const { colorsOff, colorsOffLongLine } = CONFIG.messages.codeEdit;
    this.tellColorsOff(reason === "longLine" ? colorsOffLongLine : colorsOff(CONFIG.codeEdit.highlightMaxChars / 1024));
  }

  /**
   * Spec: INV-130 (5).
   * Summary: The method shall show the toast that the code editor has no colors, once for a document, whatever the reason and whoever calls.
   * @purity non-pure
   * @param message - null: the view told it already, so it is only remembered
   */
  tellColorsOff(message: string | null) {
    if (!this._isPlainToastShown && message !== null) this._host.toast(message);
    this._isPlainToastShown = true;
  }

  // Section: opening (INV-89)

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
   * Spec: INV-55 (1), INV-21.
   * Summary: The field shall give the file that a Save writes and a Reload reads, or null.
   * @purity semi-pure-mutable
   */
  get fileHandle(): FileSystemFileHandle | null {
    return (this._location?.fileHandle ?? null) as FileSystemFileHandle | null;
  }

  /**
   * Spec: INV-105.
   * Why: The path is offered only while a save would ask where (no file handle yet; a download gives none, so the path stays); otherwise null.
   * @purity semi-pure-mutable
   */
  get pathToOffer(): string | null {
    return this.fileHandle ? null : (this._location?.fullPath ?? null);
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
    const generation = this._generation;
    const before = this._document as CodeDocument;
    const diskBytes = this._document?.diskBytes; // Why: A save makes new ones, and typed text keeps them.
    const lastWrite = this._unfollowedWrite; // Why: A save whose bytes the document could not take shows here only (INV-137 (4)).
    let next: NewCodeDocument | null = null;
    /** @purity semi-pure-mutable */
    const isCurrent = () => generation === this._generation;
    /** @purity semi-pure-mutable */
    const isFileAsRead = () => diskBytes === this._document?.diskBytes && lastWrite === this._unfollowedWrite && !this.isSaving();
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

  // Section: saving (INV-90)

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
    const doc = this._document;
    if (!doc || !this._oneSave.dispatch(isSaveAs ? "saveAsRequested" : "saveRequested")) return; // Spec: 11-e, INV-58.
    const generation = this._generation;
    let end = NOT_WRITTEN;
    try {
      if (!isSaveAs && !this._mayWriteLossy(doc)) return;
      let encoding = this._knownEncoding(doc, isSaveAs);
      let remember = null;
      if (encoding === null) {
        const answer = await this._dialog.askSaveEncoding(doc.encoding);
        if (!answer || generation !== this._generation) return;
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
    const isStillShown = generation === this._generation && this.fileName() === reopen.file.name;
    if (isStillShown && this._hasNewLanguage()) this._followLanguage(generation);
  }

  /**
   * Spec: INV-89 (11).
   * Summary: Before the first Save over a file that could not be read whole, the method shall ask once, inside the press.
   * @purity non-pure
   * @returns false: nothing is written
   */
  _mayWriteLossy(doc: CodeDocument): boolean {
    if (!doc.isLossy || !this._fileAccess.canWriteInPlace()) return true;
    if (!this._host.confirmLossyWrite()) return false;
    this._setDocument((this._document as CodeDocument).withLossAccepted());
    return true;
  }

  /**
   * Summary: The method shall return the encoding to write without asking (NE-24): UTF-8 for a UTF-8 file, or Save's remembered choice; null: ask (Save as always asks).
   * @purity pure
   */
  _knownEncoding(doc: CodeDocument, isSaveAs: boolean): string | null {
    if (doc.encoding === "utf-8") return "utf-8";
    if (isSaveAs || !doc.saveEncoding) return null;
    return doc.saveEncoding === "original" ? doc.encoding : "utf-8";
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
    this._takeEditedText(); // Spec: INV-137 (3).
    const doc = this._document as CodeDocument;
    const source: SavedSource = { doc, text: this.currentText(), name: doc.fileName, ownFile: this.fileHandle, diskBase: this._diskBase(), generation };
    const isDownload = !this._fileAccess.canWriteInPlace();
    const isPicked = !isDownload && (isSaveAs || source.ownFile === null);
    // Why: The text is encoded and checked before the permission request or the save dialog, because the dialog may create the file it returns, so a stop after it could leave an empty file.
    // Why: In place or downloaded the name is known (NE-30: a .md name is UTF-8); the dialog's name only after it, then a .md name is encoded again in UTF-8.
    const first = this._encode(doc, source.text, chosen, isPicked ? "" : source.name);
    const content = first.unencodableLines ? await this._encodeInUtf8(source, first, remember) : { encoded: first, chosen, remember };
    if (!content) return NOT_WRITTEN;
    this._oneSave.dispatch("editsCommitted");
    if (isDownload) {
      this._startDownload(source.name, content.encoded, generation, content.remember);
      this._toastIfMadeUtf8(content.chosen, content.encoded.encoding);
      return { event: "downloadStarted", reopen: null };
    }
    let written: WrittenCode | CodeSaveEnd;
    try {
      written = await (isPicked ? this._writePickedFile(source, content.encoded) : this._writeOwnFile(source, content.encoded));
    } catch (error) {
      this._host.toast(this._failureMessage(error));
      return FAILED;
    }
    if ("event" in written) return written;
    return { event: "fileWritten", reopen: this._followWritten(source, content, written) };
  }

  /**
   * Spec: INV-90.
   * Summary: When the encoding cannot write some characters, the method shall ask whether to write in UTF-8 instead (the press of that button then starts the request, the dialog or the download; NE-31).
   * @purity non-pure
   * @returns null: nothing is written
   */
  async _encodeInUtf8({ doc, text, name, generation }: SavedSource, unencodable: UnencodableText, remember: RememberedEncoding): Promise<SavedContent | null> {
    if (!(await this._askUtf8(unencodable)) || generation !== this._generation) return null;
    const encoded = this._encode(doc, text, "utf-8", name);
    if (encoded.unencodableLines) return this._tellUnencodable(encoded);
    return { encoded, chosen: "utf-8", remember: remember && "utf-8" }; // Why: The answer UTF-8 is what Save remembers.
  }

  /**
   * Spec: INV-33, INV-90 (4).
   * Summary: The method shall ask for the permission at once and write the file of the document.
   * @purity non-pure
   * @returns what was written, or how the save ended without a write
   */
  async _writeOwnFile({ name, ownFile, diskBase }: SavedSource, encoded: EncodedText): Promise<WrittenCode | CodeSaveEnd> {
    const fileHandle = ownFile as FileSystemFileHandle;
    const refused = await this._askOverwrite(this._fileAccess.startPermissionRequest(fileHandle), fileHandle, diskBase);
    if (refused) return refused;
    return { fileHandle, isOwnFile: true, savedName: name, encoded, lastModified: await this._fileAccess.writeFile(fileHandle, encoded.bytes) };
  }

  /**
   * Spec: INV-33, INV-108.
   * Summary: The method shall open the save dialog at once and write the chosen file, a .md name in UTF-8 (NE-30).
   * Summary: When the save dialog ends with AbortError, the method shall offer the encoded bytes as a download, which remembers nothing.
   * Why: Whether the file is the document's own is asked before the write, so that nothing waits between the write and what follows it.
   * @purity non-pure
   * @returns what was written, or how the save ended without a write
   */
  async _writePickedFile({ doc, text, name, ownFile }: SavedSource, offered: EncodedText): Promise<WrittenCode | CodeSaveEnd> {
    const fileHandle = await this._pickedOrOffer(this._startSavePicker(name), name, offered.bytes);
    if (fileHandle === null) return NOT_WRITTEN;
    const isMadeMarkdown = isMarkdownFileName(fileHandle.name) && offered.encoding !== "utf-8";
    const encoded = isMadeMarkdown ? this._encode(doc, text, "utf-8", fileHandle.name) : offered;
    if (encoded.unencodableLines) return this._notEncoded(encoded); // Why: Only a lone surrogate remains unencodable here.
    const isOwnFile = ownFile !== null && (await this._fileAccess.isSameFile(fileHandle, ownFile));
    return { fileHandle, isOwnFile, savedName: fileHandle.name, encoded, lastModified: await this._fileAccess.writeFile(fileHandle, encoded.bytes) };
  }

  /**
   * Spec: INV-24, INV-137 (4).
   * Summary: The method shall do what follows a write: note what the file holds, take it as the base, tell the user and the host, and show the unsaved mark.
   * @purity non-pure
   * @returns the file to reopen as Markdown (NE-19), or null for none
   */
  _followWritten({ text, ownFile, generation }: SavedSource, { chosen, remember }: SavedContent, { fileHandle, isOwnFile, savedName, encoded, lastModified }: WrittenCode): CodeSaveEnd["reopen"] {
    const isCurrent = generation === this._generation;
    // Why: The save dialog gives a new handle, also for the document's own file, and _diskBase compares handles.
    if (isCurrent) this._unfollowedWrite = { generation, fileHandle: isOwnFile ? (ownFile as FileSystemFileHandle) : fileHandle, bytes: encoded.bytes, lastModified };
    const isBaseTaken = isCurrent && this._followWrite(generation, () => this._takeWrittenAsBase({ text, savedName, lastModified, encoded, fileHandle, remember }));
    this._followWrite(generation, () => this._host.toast(CONFIG.messages.edit.saved(savedName)));
    this._followWrite(generation, () => this._toastIfMadeUtf8(chosen, encoded.encoding));
    if (!isCurrent) return null;
    const hasNewLanguage = isBaseTaken && this._hasNewLanguage();
    let reopen: CodeSaveEnd["reopen"] = null;
    /** @purity non-pure */
    const isTold = this._followWrite(generation, () => {
      const file = fileOfBytes(encoded.bytes, savedName, lastModified);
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
   * Spec: INV-26.
   * Summary: The method shall start the download of the encoded text and tell it, and remember the answer to the encoding question.
   * Why: The base (unsaved) stays; the answer is kept for the next Save.
   * @purity non-pure
   * @param generation - of the document the save started from
   * @param remember - Save asked: the answer to remember
   */
  _startDownload(name: string, encoded: EncodedText, generation: number, remember: RememberedEncoding) {
    this._fileAccess.startDownload(name, encoded.bytes, CONFIG.codeEdit.downloadMimeType);
    if (remember && generation === this._generation) this._document = (this._document as CodeDocument).withSaveEncoding(remember);
    this._host.toast(CONFIG.messages.edit.downloadStarted(name));
  }

  /**
   * Summary: The method shall open the save dialog with the offered name and its file type.
   * Why: The document's own name goes along so that it stays out of the save log too.
   * Spec: INV-109 (4).
   * @purity non-pure
   * @param name - the file's name now
   */
  _startSavePicker(name: string): Promise<FileSystemFileHandle> {
    const offered = this._offeredName(name);
    return this._fileAccess.startSavePicker(offered, this._pickerTypes(offered), [name]);
  }

  /**
   * Spec: INV-108.
   * Summary: The method shall return the file chosen in the save dialog, or offer the encoded bytes as a download and return null when the dialog ends with AbortError; any other error passes through.
   * Why: A cancel and a save the browser did not write (Edge, R5) both end so.
   * @purity non-pure
   * @param picker - the save dialog, started in the press
   */
  async _pickedOrOffer(picker: Promise<FileSystemFileHandle>, name: string, bytes: Uint8Array): Promise<FileSystemFileHandle | null> {
    try {
      return await picker;
    } catch (error) {
      if ((error as Error)?.name !== "AbortError") throw error;
      /** @purity non-pure */
      const start = () => this._fileAccess.startDownload(name, bytes, CONFIG.codeEdit.downloadMimeType);
      this._host.offerDownload({ fileName: name, start });
      return null;
    }
  }

  /**
   * Spec: INV-24, INV-90, INV-111 (6).
   * Summary: The method shall make the written text, name, time, encoding and bytes the base of the document, and the written file its target.
   * Why: When UTF-8 was chosen, the document is UTF-8 now, so nothing is left to remember.
   * @purity non-pure
   * @param w.remember - Save asked: the answer to remember
   */
  _takeWrittenAsBase({ text, savedName, lastModified, encoded, fileHandle, remember }: {
    text: string;
    savedName: string;
    lastModified: number | null;
    encoded: EncodedText;
    fileHandle: FileSystemFileHandle;
    remember: RememberedEncoding;
  }) {
    const doc = this._document as CodeDocument;
    const { bytes, encoding } = encoded;
    const saved = doc.withSaved(text, savedName, lastModified, encoding, bytes.length, bytes);
    this._setDocument(remember === "original" && encoding === doc.encoding ? saved.withSaveEncoding("original") : saved);
    this._location = new DocumentLocation(savedName, fileHandle);
    this._unfollowedWrite = null;
  }

  /**
   * Spec: INV-90 (8).
   * Summary: The method shall return true when the name of the document has another language than the colors and the tools show.
   * Why: After a save as .md they follow only when the opening as Markdown ended, and another save can give another .md name before that.
   * @purity semi-pure-mutable
   */
  _hasNewLanguage(): boolean {
    return languageOfFileName(this.fileName()) !== this._shownLanguage;
  }

  /**
   * Spec: INV-90 (7), INV-90 (8).
   * Summary: After a Save as gave a name of another language, the method shall color the text of the editor again, and tell the host.
   * Why: recolor does the pause's work without its onTextSettled, and a text typed over the limit just before may be plain now (INV-86 (2)), so _tellNoColorsReason follows it.
   * @purity non-pure
   * @param generation - of the document the save started from
   */
  _followLanguage(generation: number) {
    this._shownLanguage = languageOfFileName(this.fileName());
    /** @purity non-pure */
    this._followWrite(generation, () => {
      this.editor?.recolor();
      this._tellNoColorsReason();
    });
    this._followWrite(generation, () => this._host.codeLanguageChanged(!this.isEditing())); // Why: The editor colors its text itself, and the view does not.
  }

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
    return unencodableLines.length > 0 ? { bytes: null, encoding, unencodableLines } : { bytes, encoding, unencodableLines: null };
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
   * @purity non-pure
   * @returns nothing written, after the alert
   */
  _notEncoded(encoded: UnencodableText): CodeSaveEnd {
    this._tellUnencodable(encoded);
    return NOT_WRITTEN;
  }

  /**
   * Why: NE-30: a .md file was written in UTF-8 although another encoding was chosen, so a toast says so (not when UTF-8 was chosen, L4).
   * @purity non-pure
   */
  _toastIfMadeUtf8(chosen: string, written: string) {
    if (chosen !== "utf-8" && written === "utf-8") this._host.toast(CONFIG.messages.codeEdit.savedMarkdownUtf8);
  }

  /**
   * Summary: The method shall return the offered name of the save dialog (NE-8): the file's name with the extension it was opened with (after a Save as to another extension, the opened one again); a name without one stays as it is.
   * @purity semi-pure-mutable
   * @param name - the file's name now
   */
  _offeredName(name: string): string {
    const ext = extensionOf(name);
    if (!this._openedExtension || ext === this._openedExtension) return name;
    return name.slice(0, name.length - ext.length) + this._openedExtension;
  }

  /**
   * Summary: The method shall ask for the permission, then check the content and ask with the save conflict modal when the file changed since it was read or saved, and let errors pass through (NotFoundError gives the toast saveNotFound in the caller).
   * Spec: INV-90 (4), INV-111 (9).
   * @purity non-pure
   * @param permission - started in the press
   * @param diskBase - what the file held for the document the save started from, taken before the first wait
   * @returns how the save ended without a write (denied, after its toast, or the answer was Cancel), or null to write
   */
  async _askOverwrite(permission: Promise<string>, fileHandle: FileSystemFileHandle, diskBase: DiskBase): Promise<CodeSaveEnd | null> {
    if ((await permission) !== "granted") {
      this._host.toast(CONFIG.messages.edit.saveDenied);
      return FAILED;
    }
    const isAgreed = await this._changeCheck.confirmBeforeWrite({ fileHandle, ...diskBase, confirmer: this._host });
    return isAgreed ? null : NOT_WRITTEN;
  }

  /**
   * Spec: INV-111, INV-137 (4).
   * Summary: The method shall return the bytes and the time that the document's file had when it was last read or written here.
   * Why: After a write that the document could not take as its base, the file holds what was written, and another base would tell the user that another app wrote it.
   * @purity semi-pure-mutable
   */
  _diskBase(): DiskBase {
    const write = this._unfollowedWrite;
    const isOwnFileWritten = write !== null && write.generation === this._generation && write.fileHandle === this.fileHandle;
    if (isOwnFileWritten) return { baselineBytes: write.bytes, baselineTime: write.lastModified };
    return { baselineBytes: this._document?.diskBytes ?? null, baselineTime: this._document?.lastModified ?? null };
  }

  /**
   * Summary: The method shall return what the check on the return to the tab reads, the file handle and the baseline bytes of the code document, or null.
   * Why: a save in progress and a document without a handle or baseline bytes are not checked.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   */
  diskCheckTarget(): DiskTarget | null {
    const { baselineBytes } = this._diskBase();
    const { fileHandle } = this;
    const canCheckDisk = !this.isSaving() && fileHandle && baselineBytes;
    return canCheckDisk ? { fileHandle, baselineBytes } : null;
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

  /**
   * Spec: INV-25.
   * @purity semi-pure-immutable
   */
  _failureMessage(error: unknown): string {
    const m = CONFIG.messages.edit;
    if ((error as Error | undefined)?.name === "SecurityError") return m.saveActivationLost;
    if ((error as Error | undefined)?.name === "NotFoundError") return m.saveNotFound;
    return m.saveFailed;
  }
}

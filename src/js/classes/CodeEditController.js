import { CONFIG } from "../config.js";
import { decodeFileBytes, decodeAs, detectBom, countLineEndings, hasMixedLineEndings } from "../textEncoding.js";
import { checkTextToOpen } from "../fileOpenChecks.js";
import { inferIndentUnit } from "../indentText.js";
import { foldJsonOnce, unfoldJsonOnce } from "../jsonFold.js";
import CodeDocument, { singleLineEnding } from "./CodeDocument.js";
import CodeEditHistory from "./CodeEditHistory.js";
import FileChangeCheck from "./FileChangeCheck.js";
import { languageOfFileName } from "./SourceFileRenderer.js";
import { cell, row, choice, selectCell } from "../stateTable.js";
import { errorNameForLog } from "../textTransforms.js";

// An extension the save dialog accepts as a file type (NE-8); others are
// offered as "all files" only.
const PICKER_EXTENSION = /^\.[A-Za-z0-9+]{1,15}$/;

const VIEWING = "viewing";
const EDITING = "editing";
const MODE_STATES = [VIEWING, EDITING];
/**
 * @purity pure
 * @param {...(import("../stateTable.js").TableEntry|null)} cells
 */
const mode = (...cells) => row(MODE_STATES, cells);

/**
 * @typedef {object} CodeEditHost
 * @property {(message: string) => void} toast
 * @property {(offer: {fileName: string, start: () => void}) => void} offerDownload
 * @property {(file: File, fileHandle: FileSystemFileHandle, languageChanged: boolean) => void} codeFileSaved
 * @property {(file: File, fileHandle: FileSystemFileHandle) => Promise<void>} reopenAsMarkdown
 * @property {(isEditing: boolean) => void} codeEditModeChanged
 * @property {(text: string, isEdited: boolean) => void} showCodeText
 * @property {() => void} codeTextChanged
 * @property {() => void} codeTextSettled
 */

/**
 * @typedef {import("./CodeEditor.js").default} Editor
 * @typedef {(host: import("./CodeEditor.js").CodeEditorHost) => Editor} CreateEditor
 * @typedef {object} CodeEditing
 * @property {CreateEditor} [createEditor]
 * @property {(text: string, language: string|null) => string|null} [highlight]
 * @property {() => number} [now]
 */

/**
 * Spec 11-h: the code edit mode (INV-85). Event -> current state -> cell
 * (null = nothing happens). The state is not stored: it is "editing" while
 * the CodeEditor is active (its DOM is in the preview), else "viewing".
 * Guard canEdit: there is a document and an editor factory.
 */
export const codeEditModeStateMachine = Object.freeze({
  // [Edit] / e (toggleEdit)
  editToggled: mode(
    choice(cell(EDITING, ["dropViewFolds", "startEditor", "showCodePalette"], "canEdit")),
    cell(VIEWING, ["stopEditor", "keepEditedText", "drawView", "hideCodePalette"]),
  ),
  // Reload, after its questions (INV-21): the reload draws the view (L5)
  reloadStarted: mode(null, cell(VIEWING, ["stopEditor", "keepEditedText", "hideCodePalette"])),
  // opened, close, the commit of a Reload: a new document (or none)
  documentReplaced: mode(
    cell(VIEWING, ["replaceDocument"]),
    cell(VIEWING, ["stopEditor", "hideCodePalette", "replaceDocument"]),
  ),
});

/**
 * The extension of a file name with its dot (".txt"), or "".
 * @purity pure
 * @param {string} name
 * @returns {string}
 */
function extensionOf(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

/**
 * True for a name the Markdown view opens (NE-19).
 * @purity pure
 * @param {string} name
 * @returns {boolean}
 */
function isMarkdownName(name) {
  return name.toLowerCase().endsWith(".md");
}

/**
 * Summary: the code document while the code view is shown (UI layer): reading a file with the open dialog, Reload in its encoding, Save and Save as with the encoding question, the stop on characters the encoding cannot write, the write through MarkdownFileAccess (permission, content check, save dialog, download) and the reopen of a file saved as .md in the Markdown view.
 * Spec: SC-27, INV-89, INV-90, INV-33, INV-39, INV-111.
 *
 * Spec: INV-85, INV-88 (edit mode): [Edit] / e makes the whole file one
 * CodeEditor; its Undo history lives as long as the document (kept across
 * edit modes, new on open and Reload). The document follows the editor's
 * text at every change, so Save writes it and the unsaved mark follows it.
 *
 * Spec: INV-92 (JSON fold): in the view the shown text only (not unsaved), in
 * the editor the text itself, as one undo step.
 *
 * Spec: INV-108, INV-111 (CodeEditHost, the port it calls back, UIController):
 *   toast(message), offerDownload({fileName, start()}) (the toast
 *   with [Download] when the save dialog ended with AbortError, INV-108),
 *   confirmOverwrite({reason, baselineTime, diskTime}) -> Promise<boolean>
 *   (the save conflict modal, INV-111),
 *   codeFileSaved(file, fileHandle, languageChanged) (the file info follows
 *   the written file; languageChanged: Save as gave a name of another language),
 *   reopenAsMarkdown(file, fileHandle) -> Promise (NE-19),
 *   codeEditModeChanged(isEditing) (the palette, Search and the Index follow),
 *   showCodeText(text, isEdited) (the view shows this text; isEdited: the
 *   file info's line count follows it), codeTextChanged() (the unsaved
 *   mark), codeTextSettled() (typing stopped or a fold: Search and the
 *   Index follow).
 */
export default class CodeEditController {
  /**
   * @purity non-pure
   * @param {import("./MarkdownFileAccess.js").default} fileAccess
   * @param {import("./CodeFileDialog.js").default} dialog
   * @param {CodeEditHost & import("./SaveDocumentAs.js").OverwriteConfirmPort} host - CodeEditHost
   * @param {CodeEditing} [editing] - createEditor(editorHost) -> CodeEditor (without
   *   it there is no edit mode); highlight(text, language) -> string|null
   *   (SourceFileRenderer.highlightText); now: the clock of the Undo steps
   */
  constructor(fileAccess, dialog, host, editing = {}) {
    this._fileAccess = fileAccess;
    this._changeCheck = new FileChangeCheck(fileAccess); // Spec: INV-111 (9): the content check before a write in place
    this._dialog = dialog;
    this._host = host;
    this._createEditor = editing.createEditor ?? null;
    this._highlight = editing.highlight ?? (() => null);
    /** @type {CodeDocument|null} */
    this._document = null; // CodeDocument
    this._dirty = null; // unsaved: true / false, or null until compared (isDirty)
    this._openedExtension = ""; // the extension of the file opened, e.g. ".txt" (NE-8)
    /** @type {string|null} */
    this._viewUnit = null; // the indent unit of an unfold in the view, inferred once a document (L24)
    /** @type {FileSystemFileHandle|null} */
    this._fileHandle = null; // the file to write in place, or null
    this._fullPath = null; // the file's full path from the launcher (INV-105), or null
    this._generation = 0; // a new document (open, close, reload) since a save started
    this._saving = false; // a save runs, from its encoding question to its end (INV-54)
    /** @type {import("./CodeEditor.js").default|null} */
    this._editor = null; // the CodeEditor, made at the first edit
    this._displayText = null; // the view's text with JSON folds (INV-92), or null: the document's
    this._toldSlow = false; // NE-32: the large file toast was shown for this document
    this._toldPlain = false; // Spec: INV-86 (2). Summary: the toast that colors are off was shown for this document.
    this._history = new CodeEditHistory({
      limit: CONFIG.edit.undoMaxSteps,
      pauseMs: CONFIG.codeEdit.undoPauseMs,
      now: editing.now ?? (() => performance.now()), // Spec: INV-88. Why: A pause is an elapsed time, so a monotonic clock measures it (R3 Time).
    });
  }

  /**
   * @purity semi-pure-mutable
   * @returns {CodeDocument|null}
   */
  get document() {
    return this._document;
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  hasDocument() {
    return this._document !== null;
  }

  /**
   * The name the palette status shows.
   * @purity semi-pure-mutable
   * @returns {string}
   */
  fileName() {
    return this._document?.fileName ?? "";
  }

  /**
   * The text that Save writes: the document's (the editor's while editing).
   * @purity semi-pure-mutable
   * @returns {string}
   */
  currentText() {
    return this._document?.text ?? "";
  }

  /**
   * The document's text changed (the editor). No comparison of the texts
   * here (a key, G10): another length is unsaved for sure; the same length
   * is compared when asked (isDirty).
   * @purity non-pure
   * @param {string} text - LF text
   */
  updateText(text) {
    if (!this._document) return;
    this._setDocument(this._document.withText(text));
    if (text.length !== this._document.savedText.length) this._dirty = true;
  }

  /**
   * Unsaved: the text differs from the text at the last load or save.
   * Asked for the mark while typing (once a key), a text not compared yet
   * counts as unsaved; it is compared when typing stops or when asked
   * otherwise (INV-21).
   * @purity semi-pure-mutable
   * @param {boolean} [isTyping] - asked for the mark while typing
   * @returns {boolean}
   */
  isDirty(isTyping = false) {
    if (this._document === null) return false;
    if (this._dirty === null) {
      if (isTyping) return true;
      this._dirty = this._document.isDirty();
    }
    return this._dirty;
  }

  /**
   * The document now; whether it is unsaved is compared when next asked.
   * @purity non-pure
   * @param {CodeDocument|null} codeDocument
   */
  _setDocument(codeDocument) {
    this._document = codeDocument;
    this._dirty = null;
  }

  /**
   * INV-54: a save of the code document runs.
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isSaving() {
    return this._saving;
  }

  /**
   * What the file info line shows besides the file (INV-89), or null.
   * @purity semi-pure-mutable
   * @returns {{encoding: string, bom: boolean, lineEndingMode: string}|null}
   */
  fileInfo() {
    const d = this._document;
    return d ? { encoding: d.encoding, bom: d.bom, lineEndingMode: d.lineEndingMode } : null;
  }

  /**
   * The highlight.js language of the document's file (EXT_TO_HLJS), or
   * "plaintext".
   * @purity semi-pure-mutable
   * @returns {string}
   */
  language() {
    return (this._document && languageOfFileName(this._document.fileName)) || "plaintext";
  }

  /**
   * The JSON fold applies (INV-92).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isJson() {
    return this.language() === "json";
  }

  /**
   * The code view is in edit mode (INV-85).
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  isEditing() {
    return this._editor !== null && this._editor.isActive();
  }

  /**
   * The editor while editing, else null (Search edits through it, INV-80).
   * @purity semi-pure-mutable
   * @returns {import("./CodeEditor.js").default|null}
   */
  get editor() {
    return this.isEditing() ? this._editor : null;
  }

  /**
   * The text shown now: the editor's while editing, else the view's (with
   * its folds). The Index lists it (INV-91).
   * @purity semi-pure-mutable
   * @returns {string}
   */
  shownText() {
    if (this.isEditing()) return /** @type {Editor} */ (this._editor).text();
    return this._displayText ?? this.currentText();
  }

  /**
   * [Edit] / e in the code view (INV-85): into edit mode, or back to the view.
   * @purity non-pure
   */
  toggleEdit() {
    this._dispatch("editToggled");
  }

  /**
   * Edit mode ends without drawing the view (Reload, after its questions:
   * the reload draws the view; L5). Nothing when not editing.
   * @purity non-pure
   * @returns {boolean} true when edit mode ended
   */
  stopEditing() {
    return this._dispatch("reloadStarted");
  }

  /**
   * The view shows the document's text again (a Reload that could not
   * read the file after stopEditing).
   * @purity non-pure
   */
  showDocumentText() {
    if (this._document) this._host.showCodeText(this.shownText(), true);
  }

  /**
   * Run an event of 11-h (codeEditModeStateMachine).
   * @purity non-pure
   * @param {"editToggled"|"reloadStarted"|"documentReplaced"} event
   * @param {{document?: CodeDocument|null}} [input] - documentReplaced: the new document
   * @returns {boolean} true when a cell was taken
   */
  _dispatch(event, input = {}) {
    const state = this.isEditing() ? EDITING : VIEWING;
    const next = selectCell(codeEditModeStateMachine[event][state], (guard) => this._isGuardTrue(guard));
    if (!next) return false;
    const run = { text: "" };
    for (const action of next.actions) this._runAction(action, input, run);
    return true;
  }

  /**
   * @purity semi-pure-mutable
   * @param {string} guard
   * @returns {boolean}
   */
  _isGuardTrue(guard) {
    if (guard === "canEdit") return this._document !== null && this._createEditor !== null;
    throw new Error("Unknown guard: " + guard);
  }

  /**
   * One action of an 11-h cell.
   * @purity non-pure
   * @param {string} action
   * @param {{document?: CodeDocument|null}} input
   * @param {{text: string}} run - the text the editor stopped with, for the later actions
   */
  _runAction(action, input, run) {
    switch (action) {
      case "dropViewFolds": // INV-92: edit mode starts on the document's text
        this._displayText = null;
        break;
      case "startEditor":
        this._editor ??= /** @type {CreateEditor} */ (this._createEditor)(this._editorHost());
        this._editor.start(/** @type {CodeDocument} */ (this._document).text, this._history);
        // NE-32: a file of slowEditBytes or more (its size now, as the file info shows): one toast a document
        if (!this._toldSlow && /** @type {CodeDocument} */ (this._document).fileBytes >= CONFIG.codeEdit.slowEditBytes) {
          this._toldSlow = true;
          this._host.toast(CONFIG.messages.codeEdit.slowEdit);
        }
        this._tellPlain();
        break;
      case "showCodePalette":
        this._host.codeEditModeChanged(true);
        break;
      case "stopEditor":
        run.text = /** @type {Editor} */ (this._editor).stop();
        break;
      case "keepEditedText": // the document keeps it; unsaved stays as it is
        this.updateText(run.text);
        break;
      case "drawView":
        this._host.showCodeText(run.text, true);
        break;
      case "hideCodePalette":
        this._host.codeEditModeChanged(false);
        break;
      case "replaceDocument":
        this._generation++;
        this._displayText = null;
        this._viewUnit = null;
        this._toldSlow = false;
        this._toldPlain = false;
        this._history.reset(input.document?.text ?? "", 0, 0);
        this._setDocument(input.document ?? null);
        break;
      default:
        throw new Error("Unknown action: " + action);
    }
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canUndo() {
    return this.isEditing() && /** @type {Editor} */ (this._editor).canUndo();
  }

  /**
   * @purity semi-pure-mutable
   * @returns {boolean}
   */
  canRedo() {
    return this.isEditing() && /** @type {Editor} */ (this._editor).canRedo();
  }

  /**
   * Undo in the editor (INV-88; the palette's Undo, the keys outside it).
   * @purity non-pure
   * @returns {boolean} true when a step was undone
   */
  undo() {
    return this.isEditing() && /** @type {Editor} */ (this._editor).undo();
  }

  /**
   * @purity non-pure
   * @returns {boolean} true when a step was redone
   */
  redo() {
    return this.isEditing() && /** @type {Editor} */ (this._editor).redo();
  }

  /**
   * Fold or unfold one level of a JSON file (INV-92, NE-21, NE-22): in the
   * editor its text, as one undo step; in the view the text shown only.
   * Not JSON, not readable as JSON, or nothing to do: a toast, nothing
   * changes.
   * @purity non-pure
   * @param {"fold"|"unfold"} direction
   */
  fold(direction) {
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
      // one undo step; Search and the Index follow at the typing pause (INV-86 (4), N1)
      const caret = Math.min(/** @type {HTMLTextAreaElement} */ (/** @type {Editor} */ (this._editor).input).selectionStart, result.text.length);
      /** @type {Editor} */ (this._editor).setText(result.text, caret, caret);
      return;
    }
    this._displayText = result.text;
    this._host.showCodeText(result.text, false);
  }

  /**
   * The indent unit an unfold uses (L24): the editor's while editing (it
   * inferred it when editing started), else one inferred once from the
   * document's text (not from the folded text shown).
   * @purity non-pure
   * @returns {string}
   */
  _indentUnit() {
    if (this.isEditing()) return /** @type {Editor} */ (this._editor).indentUnit;
    this._viewUnit ??= inferIndentUnit(/** @type {CodeDocument} */ (this._document).text, CONFIG.codeEdit.defaultIndent);
    return this._viewUnit;
  }

  /**
   * CodeEditorHost (the port the editor calls back).
   * @purity non-pure
   * @returns {import("./CodeEditor.js").CodeEditorHost}
   */
  _editorHost() {
    return {
      highlight: (text, language) => this._highlight(text, language ?? this.language()),
      canFold: () => this.isJson(),
      onFold: (direction) => this.fold(direction),
      /** @purity non-pure */
      onTextChanged: (text) => {
        this.updateText(text);
        this._host.codeTextChanged();
      },
      /** @purity non-pure */
      onTextSettled: () => {
        this._tellPlain();
        this._host.codeTextSettled();
      },
    };
  }

  /**
   * Spec: INV-86 (2).
   * Summary: the first time the editor shows the document with no colors (at the start of edit mode or at a pause), one toast a document.
   * Why: the owner read the white text after a fold as a lost color (JGQA B1 = a); the toast tells the cause, the length.
   * @purity non-pure
   */
  _tellPlain() {
    if (this._toldPlain || !this._editor?.isPlain) return;
    this._toldPlain = true;
    this._host.toast(CONFIG.messages.codeEdit.colorsOff(CONFIG.codeEdit.highlightMaxChars / 1024));
  }

  // ---- opening (INV-89) ----

  /**
   * Read a dropped file: decode it, and ask with the open dialog when it is
   * not valid UTF-8 or mixes line endings (NE-15, NE-25). A decoded text
   * that holds U+0000 is refused before the dialog asks anything (INV-18,
   * owner ruling AQ11), and so is the text of an encoding chosen in the
   * dialog. Nothing changes here: the caller opens the result (opened)
   * after its own questions.
   * @purity non-pure
   * @param {File} file
   * @returns {Promise<CodeDocument|null>} null when the dialog was canceled
   * @throws {FileRefusal} the text holds U+0000 (the caller tells it)
   */
  async read(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const decoded = decodeFileBytes(bytes);
    checkTextToOpen(decoded.text);
    const counts = countLineEndings(decoded.text);
    const mixed = hasMixedLineEndings(counts);
    let encoding = decoded.encoding;
    /** @type {"\r\n"|"\n"|"\r"|"keep"} */
    let lineEndingMode = singleLineEnding(counts);
    let text = decoded.text;
    if (!decoded.valid || mixed) {
      const choice = await this._dialog.askOpen({ fileName: file.name, bytes, decoded, counts, mixed });
      if (!choice) return null;
      encoding = choice.encoding;
      lineEndingMode = choice.lineEndingMode;
      if (encoding !== decoded.encoding) text = decodeAs(bytes, encoding);
      checkTextToOpen(text);
    }
    return CodeDocument.fromDecoded({
      fileName: file.name,
      lastModified: file.lastModified,
      text,
      encoding,
      bom: detectBom(bytes) === encoding,
      lineEndingMode,
      fileBytes: bytes.length,
      diskBytes: bytes,
    });
  }

  /**
   * The code view shows this document now. The next save dialog starts in
   * its folder (INV-79).
   * @purity non-pure
   * @param {CodeDocument} codeDocument
   * @param {FileSystemFileHandle|null} fileHandle
   * @param {string|null} [fullPath] - from the launcher (INV-105)
   */
  opened(codeDocument, fileHandle, fullPath = null) {
    this._dispatch("documentReplaced", { document: codeDocument });
    this._openedExtension = extensionOf(codeDocument.fileName);
    this._fileHandle = fileHandle ?? null;
    this._fullPath = fullPath ?? null;
    this._fileAccess.noteFile(fileHandle ?? null);
  }

  /**
   * The full path that [Save] puts on the clipboard (INV-105): only while a
   * save would ask where (no file handle yet; a download gives none, so the
   * path stays). Null otherwise.
   * @purity semi-pure-mutable
   * @returns {string|null}
   */
  get pathToOffer() {
    return this._fileHandle ? null : this._fullPath;
  }

  /**
   * The code view is left (Clear, a Markdown document): no code document.
   * @purity non-pure
   */
  close() {
    this._dispatch("documentReplaced", { document: null });
    this._openedExtension = "";
    this._fileHandle = null;
    this._fullPath = null;
  }

  /**
   * Reload in the encoding the file was opened with, keeping its line
   * ending mode; no dialog. readText decodes (for SourceFileRenderer.reload);
   * commit makes the read document the current one, once the view has
   * shown it (nothing changes when the reload went stale). isCurrent: no
   * other document came since (the caller asks its questions only then).
   * @purity non-pure
   * @returns {{readText: (file: File) => Promise<string>, isCurrent: () => boolean, commit: () => void}}
   */
  reloadReader() {
    const generation = this._generation;
    /** @type {CodeDocument|null} */
    let next = null;
    return {
      /**
       * @purity non-pure
       * @param {File} file
       */
      readText: async (file) => {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const current = this._document;
        if (!current) return decodeAs(bytes, "utf-8");
        next = current.withReloaded(decodeAs(bytes, current.encoding), file.lastModified, detectBom(bytes) === current.encoding, bytes.length, bytes);
        return next.text;
      },
      isCurrent: () => generation === this._generation,
      /** @purity non-pure */
      commit: () => {
        if (!next || generation !== this._generation) return;
        this._dispatch("documentReplaced", { document: next });
      },
    };
  }

  // ---- saving (INV-90) ----

  /**
   * Save: overwrite the file (as Save as without one). The write access
   * starts inside the key or button press (INV-33), or inside the click of
   * the encoding question.
   * @purity non-pure
   * @returns {Promise<void>} settles when the save has finished
   */
  save() {
    return this._save(false);
  }

  /**
   * Save as: the save dialog, starting with the file's own name and
   * extension (NE-8).
   * @purity non-pure
   * @returns {Promise<void>}
   */
  saveAs() {
    return this._save(true);
  }

  /**
   * @purity non-pure
   * @param {boolean} isSaveAs
   * @returns {Promise<void>}
   */
  async _save(isSaveAs) {
    const doc = this._document;
    if (!doc) return;
    if (this._saving) return; // ignored, as a Markdown save in progress (11-e, INV-58)
    this._saving = true;
    const generation = this._generation;
    let reopen = null;
    try {
      let encoding = this._knownEncoding(doc, isSaveAs);
      let remember = null;
      if (encoding === null) {
        const answer = await this._dialog.askSaveEncoding(doc.encoding);
        if (!answer || generation !== this._generation) return;
        encoding = answer === "original" ? doc.encoding : "utf-8";
        if (!isSaveAs) remember = answer;
      }
      reopen = await this._write({ isSaveAs, encoding, generation, remember });
    } catch (error) {
      console.error("Save error:", errorNameForLog(error));
      this._host.toast(CONFIG.messages.edit.saveFailed);
    } finally {
      this._saving = false;
    }
    if (reopen) await this._host.reopenAsMarkdown(reopen.file, reopen.fileHandle);
  }

  /**
   * The encoding to write without asking (NE-24): UTF-8 for a UTF-8 file,
   * Save's remembered choice; null: ask (Save as always asks).
   * @purity pure
   * @param {CodeDocument} doc
   * @param {boolean} isSaveAs
   * @returns {string|null}
   */
  _knownEncoding(doc, isSaveAs) {
    if (doc.encoding === "utf-8") return "utf-8";
    if (isSaveAs || !doc.saveEncoding) return null;
    return doc.saveEncoding === "original" ? doc.encoding : "utf-8";
  }

  /**
   * Encode and write. Synchronous up to the start of the permission request,
   * the save dialog or the download (INV-33). Characters the chosen encoding
   * cannot write are found before any of them: the save asks whether to
   * write in UTF-8 instead (NE-31; its button press starts them), else
   * nothing is written. A .md name is written in UTF-8 (NE-30), known after
   * the save dialog for Save as.
   * Save's answer to the encoding question is remembered once the file is
   * written in it, or its download started (NE-24, L20): a save stopped or
   * canceled asks again. A save dialog that ends with AbortError offers the
   * encoded bytes as a download (INV-108); that download remembers nothing.
   * @purity non-pure
   * @param {object} w
   * @param {boolean} w.isSaveAs
   * @param {string} w.encoding
   * @param {number} w.generation - of the document the save started from
   * @param {"original"|"utf-8"|null} w.remember - Save asked: the answer to remember
   * @returns {Promise<{file: File, fileHandle: FileSystemFileHandle}|null>} a file saved as .md to reopen (NE-19)
   */
  async _write({ isSaveAs, encoding: asked, generation, remember: answer }) {
    const doc = /** @type {CodeDocument} */ (this._document);
    const text = this.currentText();
    const access = this._fileAccess;
    const name = doc.fileName;
    const download = !access.canWriteInPlace();
    const inPlace = !download && !isSaveAs && this._fileHandle !== null;
    // Encoded and checked before the permission request or the save dialog:
    // the dialog may create the file it returns, so a stop after it could
    // leave an empty file. In place or downloaded the name is known (NE-30:
    // a .md name is UTF-8); the dialog's name only after it, then a .md
    // name is encoded again in UTF-8.
    let chosen = asked;
    let remember = answer;
    let encoded = this._encode(doc, text, chosen, inPlace || download ? name : "");
    if (encoded.unencodableLines) {
      if (!(await this._askUtf8(encoded)) || generation !== this._generation) return null;
      chosen = "utf-8"; // NE-31: answered UTF-8 (remembered as such for Save)
      if (remember) remember = "utf-8";
      encoded = this._encode(doc, text, chosen, name);
      if (encoded.unencodableLines) return this._unencodable(encoded);
    }
    if (download) {
      access.startDownload(name, encoded.bytes, CONFIG.codeEdit.downloadMimeType);
      // the base (unsaved) stays (INV-26); the answer is kept for the next Save
      if (remember && generation === this._generation) this._document = /** @type {CodeDocument} */ (this._document).withSaveEncoding(remember);
      this._host.toast(CONFIG.messages.edit.downloadStarted(name));
      this._toastIfMadeUtf8(chosen, encoded.encoding);
      return null;
    }
    /** @type {FileSystemFileHandle} */
    let fileHandle = /** @type {FileSystemFileHandle} */ (this._fileHandle);
    const offered = this._offeredName(name);
    // the document's own name is kept out of the save log too (INV-109 (4))
    const started = inPlace ? access.startPermissionRequest(fileHandle) : access.startSavePicker(offered, this._pickerTypes(offered), [name]);
    let lastModified;
    try {
      if (inPlace) {
        if (!(await this._mayOverwrite(/** @type {Promise<string>} */ (started), fileHandle, doc))) return null;
      } else {
        try {
          fileHandle = await /** @type {Promise<FileSystemFileHandle>} */ (started);
        } catch (error) {
          if (/** @type {Error} */ (error)?.name !== "AbortError") throw error;
          // INV-108: a cancel and a save the browser did not write (Edge, R5) both end so
          const { bytes } = encoded;
          /** @purity non-pure */
          const start = () => access.startDownload(name, bytes, CONFIG.codeEdit.downloadMimeType);
          this._host.offerDownload({ fileName: name, start });
          return null;
        }
        if (isMarkdownName(fileHandle.name) && encoded.encoding !== "utf-8") {
          encoded = this._encode(doc, text, "utf-8", fileHandle.name);
          if (encoded.unencodableLines) return this._unencodable(encoded); // a lone surrogate
        }
      }
      lastModified = await access.writeFile(fileHandle, encoded.bytes);
    } catch (error) {
      this._host.toast(this._failureMessage(error));
      return null;
    }
    const { bytes, encoding } = encoded;
    const savedName = inPlace ? name : fileHandle.name;
    if (generation === this._generation) {
      const saved = /** @type {CodeDocument} */ (this._document).withSaved(text, savedName, lastModified, encoding, bytes.length, bytes);
      // UTF-8 chosen: the document is UTF-8 now, nothing left to remember
      this._setDocument(remember === "original" && encoding === doc.encoding ? saved.withSaveEncoding("original") : saved);
      this._fileHandle = fileHandle;
    }
    this._host.toast(CONFIG.messages.edit.saved(savedName));
    this._toastIfMadeUtf8(chosen, encoding);
    const file = new File([/** @type {Uint8Array<ArrayBuffer>} */ (bytes)], savedName, lastModified === null ? {} : { lastModified });
    if (isMarkdownName(savedName) && generation === this._generation) return { file, fileHandle };
    const languageChanged = languageOfFileName(doc.fileName) !== languageOfFileName(savedName);
    if (generation !== this._generation) return null;
    if (languageChanged) {
      this.editor?.recolor(); // INV-90 (7): the editor's colors follow the new name
      this._tellPlain(); // Why: recolor does the pause's work without its onTextSettled, and a text typed over the limit just before may be plain now (INV-86 (2))
    }
    this._host.codeFileSaved(file, fileHandle, languageChanged);
    return null;
  }

  /**
   * The bytes to write under a name, in the chosen encoding; a name ending
   * in .md is always UTF-8 (NE-30; the BOM as CodeDocument.toBytes keeps
   * it). Characters the encoding cannot hold: their lines instead of bytes.
   * @purity semi-pure-immutable
   * @param {CodeDocument} doc
   * @param {string} text - LF text
   * @param {string} chosen - the encoding chosen (or known)
   * @param {string} name - the name written to
   * @returns {{bytes: Uint8Array, encoding: string, unencodableLines: null}|{bytes: null, encoding: string, unencodableLines: number[]}}
   */
  _encode(doc, text, chosen, name) {
    const encoding = isMarkdownName(name) ? "utf-8" : chosen;
    const { bytes, unencodableLines } = doc.toBytes(text, encoding);
    return unencodableLines.length > 0 ? { bytes: null, encoding, unencodableLines } : { bytes, encoding, unencodableLines: null };
  }

  /**
   * Characters the encoding cannot write (NE-31): ask whether to save in
   * UTF-8 instead; nothing is written in the encoding with them lost
   * (NE-24). A UTF encoding fails only on a lone surrogate, which UTF-8
   * cannot write either: the alert, and no.
   * @purity non-pure
   * @param {{encoding: string, unencodableLines: number[]}} encoded
   * @returns {Promise<boolean>} true: save in UTF-8
   */
  async _askUtf8(encoded) {
    if (encoded.encoding.startsWith("utf-")) return Boolean(this._unencodable(encoded));
    return this._dialog.askSaveUtf8(encoded.encoding, this._listed(encoded.unencodableLines));
  }

  /**
   * The alert of a save stopped by characters the encoding cannot write.
   * @purity non-pure
   * @param {{encoding: string, unencodableLines: number[]}} encoded
   * @returns {null} nothing written
   */
  _unencodable({ encoding, unencodableLines }) {
    const m = CONFIG.messages.codeEdit;
    window.alert(m.unencodable(/** @type {Record<string, string>} */ (m.encodingNames)[encoding] ?? encoding, this._listed(unencodableLines)));
    return null;
  }

  /**
   * NE-30: a .md file was written in UTF-8 although another encoding was
   * chosen: a toast says so (not when UTF-8 was chosen, L4).
   * @purity non-pure
   * @param {string} chosen
   * @param {string} written
   */
  _toastIfMadeUtf8(chosen, written) {
    if (chosen !== "utf-8" && written === "utf-8") this._host.toast(CONFIG.messages.codeEdit.savedMarkdownUtf8);
  }

  /**
   * The name the save dialog offers (NE-8): the file's name with the
   * extension it was opened with (after a Save as to another extension,
   * the opened one again). A name without one stays as it is.
   * @purity semi-pure-mutable
   * @param {string} name - the file's name now
   * @returns {string}
   */
  _offeredName(name) {
    const ext = extensionOf(name);
    if (!this._openedExtension || ext === this._openedExtension) return name;
    return name.slice(0, name.length - ext.length) + this._openedExtension;
  }

  /**
   * Summary: Save in place: the permission, then the content check that asks with the save conflict modal when the file changed since it was read or saved.
   * Why: errors pass through (NotFoundError gives the toast saveNotFound in the caller, INV-25).
   * Spec: INV-90 (4), INV-111 (9).
   * @purity non-pure
   * @param {Promise<string>} permission - started in the press
   * @param {FileSystemFileHandle} fileHandle
   * @param {CodeDocument} doc - the document the save started from (its baseline bytes and time)
   * @returns {Promise<boolean>} false: not written (a toast was shown, or the answer was Cancel)
   */
  async _mayOverwrite(permission, fileHandle, doc) {
    if ((await permission) !== "granted") {
      this._host.toast(CONFIG.messages.edit.saveDenied);
      return false;
    }
    return this._changeCheck.confirmBeforeWrite({
      fileHandle,
      baselineBytes: doc.diskBytes,
      baselineTime: doc.lastModified,
      confirmer: this._host,
    });
  }

  /**
   * Summary: what the check on the return to the tab reads: the file handle and the baseline bytes of the code document, or null.
   * Why: a save in progress and a document without a handle or baseline bytes are not checked.
   * Spec: INV-112 (1).
   * @purity semi-pure-mutable
   * @returns {{fileHandle: FileSystemFileHandle, baselineBytes: Uint8Array}|null}
   */
  diskTarget() {
    const baselineBytes = this._document?.diskBytes ?? null;
    if (this._saving || !this._fileHandle || !baselineBytes) return null;
    return { fileHandle: this._fileHandle, baselineBytes };
  }

  /**
   * The save dialog's file type: the file's own extension, so the name
   * keeps it; "all files" stays offered, so it can be changed (NE-8).
   * @purity semi-pure-immutable
   * @param {string} name
   * @returns {import("./MarkdownFileAccess.js").SavePickerType[]}
   */
  _pickerTypes(name) {
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot) : "";
    if (!PICKER_EXTENSION.test(ext)) return [];
    return [{ description: CONFIG.messages.codeEdit.fileType(ext.slice(1).toUpperCase()), accept: { "text/plain": [ext] } }];
  }

  /**
   * The lines of characters an encoding cannot write, listed: at most
   * CONFIG.codeEdit.maxListedLines, then ", ...".
   * @purity semi-pure-immutable
   * @param {number[]} lines - 1-based
   * @returns {string}
   */
  _listed(lines) {
    const max = CONFIG.codeEdit.maxListedLines;
    return lines.slice(0, max).join(", ") + (lines.length > max ? ", ..." : "");
  }

  /**
   * Toast text for a failure (INV-25), as SaveDocumentAs.
   * @purity semi-pure-immutable
   * @param {unknown} error
   * @returns {string}
   */
  _failureMessage(error) {
    const m = CONFIG.messages.edit;
    if (/** @type {Error|undefined} */ (error)?.name === "SecurityError") return m.saveActivationLost;
    if (/** @type {Error|undefined} */ (error)?.name === "NotFoundError") return m.saveNotFound;
    return m.saveFailed;
  }
}

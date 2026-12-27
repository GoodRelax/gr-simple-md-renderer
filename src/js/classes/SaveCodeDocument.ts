import { isMarkdownFileName } from "../fileOpenChecks.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { knownEncoding } from "./CodeDocument.ts";
import type CodeDocument from "./CodeDocument.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type EditCodeText from "./EditCodeText.ts";
import type RunOneSave from "./RunOneSave.ts";
import type WriteDocumentFile from "./WriteDocumentFile.ts";
import type { RememberedEncoding } from "./CurrentCodeDocument.ts";
import type { SaveEnd } from "./RunOneSave.ts";
import type { CodeNoticePort, CodeSaveFollowUpPort, CodeTextPort, PickerTypesPort, SaveEncodingQuestionPort } from "../codeEditPorts.ts";
import type { DiskBase, DiskTarget } from "../fileStamps.ts";
import type { FileAccessPort, SaveConfirmPort, SavedCodeFile, SavedFileHandle, SaveOutcomePort, UnwrittenOutcome, WrittenOutcome } from "../savingPorts.ts";

/** Summary: The type shall hold what the class works with; oneSave and writeDocumentFile are shared with the Markdown document (INV-54). */
type SaveCodeParts = {
  currentCodeDocument: CurrentCodeDocument;
  editCodeText: EditCodeText;
  oneSave: RunOneSave;
  fileAccess: Pick<FileAccessPort, "noteFile">;
  writeDocumentFile: WriteDocumentFile;
  questions: SaveEncodingQuestionPort;
  confirm: SaveConfirmPort;
  outcomes: SaveOutcomePort;
  notices: CodeNoticePort;
  followUp: CodeSaveFollowUpPort;
  screen: Pick<CodeTextPort, "codeTextChanged">;
  pickerTypes: PickerTypesPort;
  settings: { readonly downloadMimeType: string };
};

type EncodedText = { data: Uint8Array; encoding: string; unencodableLines: null };

type UnencodableText = { data: null; encoding: string; unencodableLines: number[] };

/**
 * Summary: The type shall be the file that a save wrote, as the host shows it or opens it again.
 * Why: A file always has a time, so lastModified tells apart a time that could not be read after the write (null).
 */
type SavedFile = { file: SavedCodeFile; fileHandle: SavedFileHandle; lastModified: number | null };

/** Summary: The type shall be how a save ended, with the file saved as .md to reopen (NE-19), or null for none. */
type CodeSaveEnd = { event: SaveEnd; reopen: SavedFile | null };
const NOT_WRITTEN: CodeSaveEnd = Object.freeze({ event: "saveCanceled", reopen: null });
const FAILED: CodeSaveEnd = Object.freeze({ event: "writeFailed", reopen: null });

/** Summary: The type shall hold what a save takes of the document before its first wait. */
type SavedSource = { doc: CodeDocument; text: string; name: string; ownFile: SavedFileHandle | null; diskBase: DiskBase; generation: number };

/** Summary: The type shall hold the bytes to write, the encoding that was chosen for them (a .md name is written in UTF-8 all the same), and the answer to remember. */
type SavedContent = { encoded: EncodedText; chosen: string; remember: RememberedEncoding };

/**
 * Spec: INV-33, INV-39, INV-90, INV-108, INV-111, INV-137 (3)(4).
 * Summary: The class shall lead the save of the code document from the press to what the document takes of the written file, with its questions on the encoding.
 */
export default class SaveCodeDocument {
  declare _parts: SaveCodeParts;

  /** @purity non-pure */
  constructor(parts: SaveCodeParts) {
    this._parts = parts;
  }

  // Section: semi-pure-immutable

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

  // Section: semi-pure-mutable

  /**
   * Spec: INV-112 (1).
   * Summary: The method shall return what the check on the return to the tab reads, the file handle and the baseline bytes of the code document, or null.
   * Why: a save in progress and a document without a handle or baseline bytes are not checked.
   * @purity semi-pure-mutable
   */
  diskCheckTarget(): DiskTarget<SavedFileHandle> | null {
    const { baselineBytes } = this._parts.currentCodeDocument.diskBase();
    const fileHandle = this._parts.currentCodeDocument.fileHandle as SavedFileHandle | null;
    const canCheckDisk = !this._parts.oneSave.isSaving() && fileHandle && baselineBytes;
    return canCheckDisk ? { fileHandle, baselineBytes } : null;
  }

  // Section: non-pure

  /**
   * Spec: INV-79.
   * Summary: The method shall note the file of the current document, so that the next save dialog starts in its folder.
   * @purity non-pure
   */
  noteFile() {
    this._parts.fileAccess.noteFile(this._parts.currentCodeDocument.fileHandle as SavedFileHandle | null);
  }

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
    const doc = this._parts.currentCodeDocument.document;
    if (!doc || !this._parts.oneSave.dispatch(isSaveAs ? "saveAsRequested" : "saveRequested")) return; // Spec: 11-e, INV-58.
    const generation = this._parts.currentCodeDocument.generation;
    let end = NOT_WRITTEN;
    try {
      if (!this._mayWriteLossy(doc, isSaveAs)) return;
      let encoding = knownEncoding(doc, isSaveAs);
      let remember = null;
      if (encoding === null) {
        const answer = await this._parts.questions.askSaveEncoding(doc.encoding);
        if (!answer || generation !== this._parts.currentCodeDocument.generation) return;
        encoding = answer === "original" ? doc.encoding : "utf-8";
        if (!isSaveAs) remember = answer;
      }
      end = await this._write({ isSaveAs, encoding, generation, remember });
    } catch (error) {
      console.error(`Saving code document ${generation} failed:`, errorNameForLog(error));
      this._parts.notices.tell("saveFailed");
      end = FAILED;
    } finally {
      this._parts.oneSave.dispatch(end.event);
    }
    const { reopen } = end;
    if (!reopen) return;
    await this._parts.followUp.reopenAsMarkdown(reopen.file, reopen.fileHandle, reopen.lastModified);
    const isStillShown = generation === this._parts.currentCodeDocument.generation && this._parts.currentCodeDocument.fileName() === reopen.file.name;
    if (isStillShown && this._parts.currentCodeDocument.hasNewLanguage()) this._followLanguage(generation);
  }

  /**
   * Spec: INV-89 (11).
   * Summary: Before the first Save over a file that could not be read whole, the method shall ask once, inside the press.
   * @purity non-pure
   * @returns false: nothing is written
   */
  _mayWriteLossy(doc: CodeDocument, isSaveAs: boolean): boolean {
    if (!doc.isLossy || !this._parts.writeDocumentFile.canReplaceFile(isSaveAs)) return true;
    if (!this._parts.confirm.confirmLossyWrite()) return false;
    this._parts.currentCodeDocument.acceptLoss();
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
    const { currentCodeDocument, writeDocumentFile } = this._parts;
    this._parts.editCodeText.takeEditedText(); // Spec: INV-137 (3).
    const doc = currentCodeDocument.document as CodeDocument;
    const source: SavedSource = { doc, text: currentCodeDocument.currentText(), name: doc.fileName, ownFile: currentCodeDocument.fileHandle as SavedFileHandle | null, diskBase: currentCodeDocument.diskBase(), generation };
    // Why: The text is encoded and checked before the permission request or the save dialog, because the dialog may create the file it returns, so a stop after it could leave an empty file.
    // Why: In place or downloaded the name is known (NE-30: a .md name is UTF-8); the name of the save dialog only after it (_contentForPicked).
    const first = this._encode(doc, source.text, chosen, writeDocumentFile.asksForFile(source.ownFile, isSaveAs) ? "" : source.name);
    const content = first.unencodableLines ? await this._encodeInUtf8(source, first, remember) : { encoded: first, chosen, remember };
    if (!content) return NOT_WRITTEN;
    this._parts.oneSave.dispatch("editsCommitted");
    // Why: Nothing may wait from the last question to here, because the press or the button of the question opens the file (INV-33).
    const offeredName = currentCodeDocument.offeredName(source.name);
    const access = writeDocumentFile.startAccess(source.ownFile, isSaveAs, { fileName: offeredName, types: this._parts.pickerTypes.typesOf(offeredName), otherNames: [source.name] });
    const outcome = await writeDocumentFile.execute({
      access,
      fileName: source.name,
      fileToRecognize: source.ownFile, // Spec: INV-137 (4).
      diskBase: source.diskBase,
      contentFor: (pickedName) => (pickedName === null ? content.encoded : this._contentForPicked(source, content.encoded, pickedName)),
      mimeType: this._parts.settings.downloadMimeType,
      confirmer: this._parts.confirm,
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
  _followUnwritten({ encoded, chosen, remember }: SavedContent, generation: number, outcome: UnwrittenOutcome) {
    if (outcome.event === "saveCanceled") {
      if (outcome.downloadOffer) this._parts.outcomes.offerDownload(outcome.downloadOffer);
      return;
    }
    const isDownloaded = outcome.event === "downloadStarted";
    const answer = isDownloaded && generation === this._parts.currentCodeDocument.generation ? remember : null;
    if (answer) this._parts.currentCodeDocument.rememberEncoding(answer);
    this._parts.notices.tellWriteEnded(outcome.message);
    if (isDownloaded) this._toastIfMadeUtf8(chosen, encoded.encoding);
  }

  /**
   * Spec: INV-90.
   * Summary: When the encoding cannot write some characters, the method shall ask whether to write in UTF-8 instead (the press of that button then starts the request, the dialog or the download; NE-31).
   * @purity non-pure
   * @returns null: nothing is written
   */
  async _encodeInUtf8({ doc, text, name, generation }: SavedSource, unencodable: UnencodableText, remember: RememberedEncoding): Promise<SavedContent | null> {
    if (!(await this._askUtf8(unencodable)) || generation !== this._parts.currentCodeDocument.generation) return null;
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
  _followWritten({ text, ownFile, generation }: SavedSource, { chosen, remember }: SavedContent, { message, written: { fileHandle, isRecognized, fileName: savedName, content: encoded, lastModified } }: WrittenOutcome<EncodedText>): CodeSaveEnd["reopen"] {
    const isCurrent = generation === this._parts.currentCodeDocument.generation;
    // Why: The save dialog gives a new handle, also for the document's own file, and diskBase() compares handles.
    if (isCurrent) this._parts.currentCodeDocument.noteWritten({ fileHandle: isRecognized ? (ownFile as SavedFileHandle) : fileHandle, bytes: encoded.data, lastModified });
    const isBaseTaken = isCurrent && this._followWrite(generation, () => this._parts.currentCodeDocument.takeWritten({ text, savedName, lastModified, encoding: encoded.encoding, bytes: encoded.data, fileHandle, remember }));
    this._followWrite(generation, () => this._parts.notices.tellWriteEnded(message));
    this._followWrite(generation, () => this._toastIfMadeUtf8(chosen, encoded.encoding));
    if (!isCurrent) return null;
    const hasNewLanguage = isBaseTaken && this._parts.currentCodeDocument.hasNewLanguage();
    let reopen: CodeSaveEnd["reopen"] = null;
    /** @purity non-pure */
    const isTold = this._followWrite(generation, () => {
      const file = this._parts.followUp.createFile(encoded.data, savedName, lastModified);
      if (isMarkdownFileName(savedName)) reopen = { file, fileHandle, lastModified };
      // Spec: INV-90 (8).
      // Why: A .md file is told too, because it can stay in the code view: its opening waits for a file dropped before, and is refused by Cancel or for the size.
      if (isBaseTaken) this._parts.followUp.codeFileSaved(file); // Why: Without the new base the document keeps its name and file, so the screen must not show another name.
    });
    const isMarkSet = isBaseTaken && isTold;
    if (!isMarkSet) this._followWrite(generation, () => this._refreshMark());
    if (hasNewLanguage && !reopen) this._followLanguage(generation); // Why: A .md file leaves the code view at once, so its colors and tools follow only when it stays there after all (_save).
    return reopen;
  }

  /**
   * Spec: INV-137 (4).
   * Summary: The method shall let the host show the unsaved mark as it is now, and do nothing else.
   * Why: codeFileSaved sets the mark, but not when it threw or was left out. isUnsaved() compares first, so the mark of codeTextChanged, which compares nothing, is exact.
   * @purity non-pure
   */
  _refreshMark() {
    this._parts.editCodeText.isUnsaved();
    this._parts.screen.codeTextChanged();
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
    this._parts.currentCodeDocument.followLanguage();
    this._followWrite(generation, () => this._parts.editCodeText.recolor());
    this._followWrite(generation, () => this._parts.followUp.codeLanguageChanged(!this._parts.editCodeText.isEditing())); // Why: The editor colors its text itself, and the view does not.
  }

  /**
   * Summary: The method shall ask whether to save in UTF-8 instead when the encoding cannot write some characters (NE-31), and write nothing in the encoding with them lost.
   * Why: A UTF encoding fails only on a lone surrogate, which UTF-8 cannot write either: the alert, and no.
   * @purity non-pure
   * @returns true: save in UTF-8
   */
  async _askUtf8(encoded: { encoding: string; unencodableLines: number[] }): Promise<boolean> {
    if (encoded.encoding.startsWith("utf-")) return Boolean(this._tellUnencodable(encoded));
    return this._parts.questions.askSaveUtf8(encoded.encoding, encoded.unencodableLines);
  }

  /**
   * @purity non-pure
   * @returns nothing written
   */
  _tellUnencodable({ encoding, unencodableLines }: { encoding: string; unencodableLines: number[] }): null {
    this._parts.outcomes.tellUnencodable(encoding, unencodableLines);
    return null;
  }

  /**
   * Why: NE-30: a .md file was written in UTF-8 although another encoding was chosen, so a toast says so (not when UTF-8 was chosen, L4).
   * @purity non-pure
   */
  _toastIfMadeUtf8(chosen: string, written: string) {
    if (chosen !== "utf-8" && written === "utf-8") this._parts.notices.tell("savedMarkdownInUtf8");
  }
}

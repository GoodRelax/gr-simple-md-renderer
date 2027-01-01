import { extensionOf, languageOfFileName } from "../fileNames.ts";
import DocumentLocation from "./DocumentLocation.ts";
import type CodeDocument from "./CodeDocument.ts";
import type CodeEditHistory from "./CodeEditHistory.ts";
import type { DiskBase } from "../fileStamps.ts";
import type { FileReference } from "../fileReference.ts";

/** Summary: The type shall hold where a file is: the reference to write it, and its path from the launcher (INV-105). */
export type CodeFilePlace = { fileHandle: FileReference | null; fullPath: string | null };

/** Summary: The type shall hold a code document, or none, with an undo record of its own, made before it takes the place of the current one; without a place the file stays (Reload). */
export type NewCodeDocument = { document: CodeDocument | null; history: CodeEditHistory; place: { location: DocumentLocation | null; extension: string } | null; language: string | null };

/** Summary: The type shall hold the bytes that a save put into a file, and the time of that file. */
type WrittenFile = { fileHandle: FileReference; bytes: Uint8Array; lastModified: number | null };

/**
 * Spec: INV-137 (4), INV-150 (4).
 * Why: An unanswered write invalidates the comparison with the saved text but supplies no new disk baseline.
 */
type UnfollowedWrite =
  | { fileHandle: FileReference | null; bytes: Uint8Array; lastModified: number | null; generation: number }
  | { generation: number; fileHandle?: undefined };

/** Summary: The type shall be the answer to the encoding question that the next Save takes again, or null for none. */
export type RememberedEncoding = CodeDocument["saveEncoding"];

/** Summary: The type shall hold what the document takes over from a write: the text, the name, the encoding and the bytes of the file, and the answer to remember. */
type WrittenBase = WrittenFile & { text: string; savedName: string; encoding: string; remember: RememberedEncoding };

/**
 * Spec: INV-21, INV-55, INV-90, INV-111, INV-137 (4).
 * Summary: The class shall hold the code document that is open now, with its undo record, the file it is saved to and what that file holds, and tell whether the document is unsaved and whether it is still the same one.
 * Why: What the document alone answers (its encoding, its line endings, that there is one) is asked of the document, so the class repeats none of it.
 */
export default class CurrentCodeDocument {
  declare _createHistory: () => CodeEditHistory;
  declare _document: CodeDocument | null;
  declare _history: CodeEditHistory;
  declare _isUnsaved: boolean | null;
  declare _location: DocumentLocation | null;
  declare _openedExtension: string;
  declare _generation: number;
  declare _unfollowedWrite: UnfollowedWrite | null;
  declare _followedLanguage: string | null;

  /**
   * @purity non-pure
   * @param createHistory - makes the empty undo record of one document
   */
  constructor(createHistory: () => CodeEditHistory) {
    this._createHistory = createHistory;
    this._document = null;
    this._history = createHistory();
    this._isUnsaved = null; // Summary: The field shall hold whether the document is unsaved, or null until compared (isUnsaved).
    this._location = null; // Summary: The field shall hold where the code document is saved, the only place that tells it, or null without a document (INV-55 (1)).
    this._openedExtension = ""; // Summary: The field shall hold the extension of the file opened, e.g. ".txt" (NE-8).
    this._generation = 0; // Why: A new document (open, close, reload) since a save started makes that save stale, and what a part holds with the generation of a document before counts as none.
    this._unfollowedWrite = null;
    this._followedLanguage = null; // Summary: The field shall hold the language (languageOfFileName) that the colors and the tools followed last.
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  get document(): CodeDocument | null {
    return this._document;
  }

  /** @purity semi-pure-mutable */
  get history(): CodeEditHistory {
    return this._history;
  }

  /**
   * Spec: INV-55 (6).
   * Summary: The field shall give the number of the document that is there now, which each new document raises.
   * @purity semi-pure-mutable
   */
  get generation(): number {
    return this._generation;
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
   * Spec: INV-55 (1), INV-21.
   * Summary: The field shall give the file that a Save writes and a Reload reads, or null.
   * @purity semi-pure-mutable
   */
  get fileHandle(): FileReference | null {
    return this._location?.fileHandle ?? null;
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
   * Summary: The method shall return the offered name of the save dialog (NE-8): the file's name with the extension it was opened with (after a Save as to another extension, the opened one again); a name without one stays as it is.
   * @purity semi-pure-mutable
   * @param name - the file's name now
   */
  offeredName(name: string): string {
    const ext = extensionOf(name);
    if (!this._openedExtension || ext === this._openedExtension) return name;
    return name.slice(0, name.length - ext.length) + this._openedExtension;
  }

  /**
   * Spec: INV-111, INV-137 (4).
   * Summary: The method shall return the bytes and the time that the document's file had when it was last read or written here.
   * Why: After a write that the document could not take as its base, the file holds what was written, and another base would tell the user that another app wrote it.
   * @purity semi-pure-mutable
   */
  diskBase(): DiskBase {
    const write = this._unfollowedWrite;
    const isOwnFileWritten = write !== null && write.fileHandle !== undefined && write.generation === this._generation && write.fileHandle === this.fileHandle;
    if (isOwnFileWritten) return { baselineBytes: write.bytes, baselineTime: write.lastModified };
    return { baselineBytes: this._document?.diskBytes ?? null, baselineTime: this._document?.lastModified ?? null };
  }

  /**
   * Spec: INV-21 (14), INV-137 (4), INV-150 (4).
   * Why: A confirmed or uncertain write can invalidate a Reload even when diskBase() still gives the same bytes.
   * @purity semi-pure-mutable
   */
  get writeMark(): object | null {
    return this._unfollowedWrite ?? this._document?.diskBytes ?? null;
  }

  // Section: non-pure

  /**
   * Spec: INV-21, INV-137 (4).
   * Why: A key does no comparison of the texts (G10), so while typing a text not compared yet counts as unsaved, and it is compared when typing stops or when asked otherwise.
   * Why: Asked otherwise, the text on the screen decides, because the document can be behind it after a failure.
   * Why: When the saved text did not follow a write, no text is known to be the file's, not even the one the document was opened with, so the document counts as unsaved until the next save or document, and nothing reads the editor for that answer.
   * @purity non-pure
   * @param readEditedText - gives the text of the editor of this document, or null when it has none
   * @param isTyping - asked for the mark while typing
   */
  isUnsaved(readEditedText: () => string | null, isTyping = false): boolean {
    if (this._document === null) return false;
    if (this._unfollowedWrite?.generation === this._generation) return true;
    const edited = isTyping ? null : readEditedText();
    if (edited !== null && edited !== this._document.text) return edited !== this._document.savedText;
    if (this._isUnsaved === null) {
      if (isTyping) return true;
      this._isUnsaved = this._document.isDirty();
    }
    return this._isUnsaved;
  }

  /**
   * Spec: 5.14.11, INV-88.
   * Summary: The method shall make all that a new code document, or none (null), brings with it, and change nothing yet.
   * @param place - the file, or null without a document; left out for a Reload, which keeps the file
   * @purity non-pure
   */
  prepareDocument(codeDocument: CodeDocument | null, place?: CodeFilePlace | null): NewCodeDocument {
    const history = this._createHistory();
    history.reset(codeDocument?.text ?? "", 0, 0);
    const fileName = codeDocument?.fileName ?? "";
    const language = languageOfFileName(fileName);
    if (place === undefined) return { document: codeDocument, history, place: null, language };
    const target = place && new DocumentLocation(fileName, place.fileHandle, place.fullPath);
    return { document: codeDocument, history, place: { location: target, extension: extensionOf(fileName) }, language };
  }

  /**
   * Spec: 5.14.11, INV-55, INV-90.
   * Summary: The method shall put a prepared code document, or none, in the place of the current one, with the file it is saved to.
   * Why: The Markdown document changes in the same step, and nothing here is called, so nothing can throw between them.
   * Why: The new generation alone parts what belongs to the document before (its editor, its folds, its indent unit, the toasts it had), so there is no list of things to set back that could miss one.
   * @purity non-pure
   */
  takeDocument(next: NewCodeDocument) {
    this._generation++;
    this._history = next.history;
    this._openedExtension = next.place ? next.place.extension : this._openedExtension;
    this._location = next.place ? next.place.location : this._location;
    this._document = next.document;
    this._isUnsaved = null;
    this._followedLanguage = next.language;
  }

  /**
   * Spec: INV-150.
   * @purity non-pure
   */
  releaseFile(file: FileReference): void {
    const place = this._location;
    if (place?.fileHandle !== file) return;
    this._location = new DocumentLocation(place.fileName, null, place.fullPath);
    // Why: A write that the document could not take still supplies its last disk baseline.
    const write = this._unfollowedWrite;
    if (write?.fileHandle === file) this._unfollowedWrite = { ...write, fileHandle: null };
  }

  /**
   * Spec: INV-137 (4).
   * Why: Until the document has the text, the text counts as unsaved, so the old answer is forgotten first.
   * Why: A key does no comparison of the texts (G10), so another length counts as unsaved for sure and the same length is compared when asked (isUnsaved).
   * @purity non-pure
   * @param text - LF text
   */
  updateText(text: string) {
    this._isUnsaved = null;
    if (!this._document) return;
    this._document = this._document.withText(text);
    if (text.length !== this._document.savedText.length) this._isUnsaved = true;
  }

  /**
   * Spec: INV-89 (11).
   * Summary: The method shall note that the user lets a save lose the bytes that could not be read.
   * @purity non-pure
   */
  acceptLoss() {
    if (!this._document) return;
    this._document = this._document.withLossAccepted();
    this._isUnsaved = null;
  }

  /**
   * Spec: INV-90.
   * Summary: The method shall note the answer to the encoding question for the next Save.
   * @purity non-pure
   */
  rememberEncoding(answer: NonNullable<RememberedEncoding>) {
    if (this._document) this._document = this._document.withSaveEncoding(answer);
  }

  /**
   * Spec: INV-137 (4), INV-150 (4), 5.33.
   * Why: An uncertain result invalidates a pending Reload but supplies no replacement for the last confirmed bytes and time.
   * @param result - the confirmed file with the document's own handle when recognized, or "unconfirmed" when the disk result is uncertain
   * @purity non-pure
   */
  noteWriteResult(result: WrittenFile | "unconfirmed") {
    const generation = this._generation;
    if (result !== "unconfirmed") {
      this._unfollowedWrite = { generation, ...result };
      return;
    }
    const previous = this._unfollowedWrite;
    this._unfollowedWrite = previous?.generation === generation ? { ...previous } : { generation };
  }

  /**
   * Spec: INV-24, INV-90, INV-111 (6).
   * Summary: The method shall make the written text, name, time, encoding and bytes the base of the document, and the written file its target.
   * Why: When UTF-8 was chosen, the document is UTF-8 now, so nothing is left to remember.
   * @purity non-pure
   * @param written.remember - Save asked: the answer to remember
   */
  takeWritten({ text, savedName, lastModified, encoding, bytes, fileHandle, remember }: WrittenBase) {
    const before = this._document as CodeDocument; // Why: Without a document this throws, so the write stays noted and no caller takes it for the base.
    const isEncodingKept = encoding === before.encoding;
    const saved = before.withSaved(text, savedName, lastModified, encoding, bytes.length, bytes);
    this._document = remember === "original" && isEncodingKept ? saved.withSaveEncoding("original") : saved;
    this._isUnsaved = null;
    const fullPath = this._location?.fileHandle === fileHandle ? this._location.fullPath : null;
    this._location = new DocumentLocation(savedName, fileHandle, fullPath);
    this._unfollowedWrite = null;
  }

  /**
   * Spec: INV-90 (7), INV-90 (8).
   * @purity non-pure
   */
  takeLanguageChange(): boolean {
    const language = languageOfFileName(this.fileName());
    if (language === this._followedLanguage) return false;
    this._followedLanguage = language;
    return true;
  }
}

import { readCodeText } from "../readFileText.ts";
import { readCodeAsBefore } from "../fileRereading.ts";
import { detectBom } from "../textEncoding.ts";
import CodeDocument from "./CodeDocument.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type { NewCodeDocument } from "./CurrentCodeDocument.ts";
import type { FileDialog } from "../readFileText.ts";

/** Summary: The type shall be what ReadCodeFile.startReload() gives to one Reload. */
export type CodeReloadReader = {
  readText: (file: { name: string; lastModified: number }, bytes: Uint8Array) => Promise<string | null>;
  isCurrent: () => boolean;
  canReplace: () => boolean;
  next: () => NewCodeDocument | null;
};

/**
 * Spec: INV-18, INV-21 (14), INV-89.
 * Summary: The class shall make, from the bytes of a file, the code document that can take the place of the current one, and tell whether a Reload that was read may still do so.
 * Why: It changes no document, because the caller opens the result after its own questions.
 */
export default class ReadCodeFile {
  declare _currentCodeDocument: CurrentCodeDocument;
  declare _dialog: FileDialog;
  declare _isSaving: boolean;

  /** @purity non-pure */
  constructor(currentCodeDocument: CurrentCodeDocument, dialog: FileDialog) {
    this._currentCodeDocument = currentCodeDocument;
    this._dialog = dialog;
    this._isSaving = false; // Summary: The field shall hold whether a save goes on, as noteSaving() heard last.
  }

  // Section: non-pure

  /**
   * Spec: 11-e, INV-21 (14).
   * Summary: The method shall remember whether a save goes on, and do nothing else.
   * @purity non-pure
   */
  noteSaving(isSaving: boolean) {
    this._isSaving = isSaving;
  }

  /**
   * Spec: INV-18, INV-89.
   * Summary: The method shall read a file: decode it, and ask with the open dialog when it is not valid UTF-8 or mixes line endings (NE-15, NE-25).
   * Why: A decoded text that holds U+0000 is refused before the dialog asks anything (owner ruling AQ11), and so is the text of an encoding chosen in the dialog.
   * @purity non-pure
   * @param bytes - what the caller read of the file
   * @param lastModified - of the file; null: not known
   * @returns null when the dialog was canceled
   * @throws {FileRefusal} the text holds U+0000 (the caller tells it)
   */
  async read(fileName: string, bytes: Uint8Array, lastModified: number | null): Promise<CodeDocument | null> {
    const reading = readCodeText(this._dialog, fileName, bytes);
    const decoded = reading instanceof Promise ? await reading : reading;
    if (!decoded) return null;
    return CodeDocument.fromDecoded({
      ...decoded,
      fileName,
      lastModified,
      hasBom: detectBom(bytes) === decoded.encoding,
      fileBytes: bytes.length,
      diskBytes: bytes,
    });
  }

  /**
   * Spec: INV-89 (6).
   * Summary: readText shall decode the bytes of the file, which the caller read (for SourceFileRenderer.reload), as before or as a file that opens, or give null when the user closed the open dialog, and next gives the document read, ready to take the place of the current one once the view has shown it, or null when the reload went stale.
   * Why: isCurrent tells that no other document came since, so the caller asks its questions only then.
   * Summary: canReplace shall also tell that no save runs or finished since (INV-21 (14-d)).
   * Why: Such a save writes the text that the reload throws away, so the text read is not in the file any more.
   * @purity non-pure
   */
  startReload(): CodeReloadReader {
    const { generation, writeMark } = this._currentCodeDocument;
    const before = this._currentCodeDocument.document as CodeDocument;
    let next: NewCodeDocument | null = null;
    /** @purity semi-pure-mutable */
    const isCurrent = () => generation === this._currentCodeDocument.generation;
    /** @purity semi-pure-mutable */
    const isFileAsRead = () => writeMark === this._currentCodeDocument.writeMark && !this._isSaving;
    return {
      /** @purity non-pure */
      readText: async ({ name, lastModified }, bytes) => {
        const same = readCodeAsBefore(bytes, before);
        if (!same && !isCurrent()) return ""; // Why: Another document came while the file was read, so the caller drops the text and tells it, and no dialog asks about a file that is gone.
        const read = same ? before.withReloaded(same, lastModified, detectBom(bytes) === before.encoding, bytes.length, bytes) : await this.read(name, bytes, lastModified);
        if (!read) return null;
        next = this._currentCodeDocument.prepareDocument(read);
        return read.text;
      },
      isCurrent,
      canReplace: () => isCurrent() && isFileAsRead(),
      next: () => (isCurrent() ? next : null),
    };
  }
}

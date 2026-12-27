import { normalizeLineEndings } from "../textTransforms.ts";
import { lineEndingsOf, applyLineEndings, majorityLineEnding } from "../textEncoding.ts";
import type { ReadText } from "../textEncoding.ts";
import { encodeText } from "../textWriting.ts";

/**
 * Spec: SC-27, INV-89, INV-90.
 * Why: The class holds the encoding chosen for Save (NE-24) but no browser types, so the file handle stays with CurrentCodeDocument.
 */
export default class CodeDocument {
  declare fileName: string;
  declare lastModified: number | null;
  declare encoding: string;
  declare hasBom: boolean;
  declare lineEndingMode: "\r\n" | "\n" | "\r" | "keep";
  declare original: { lines: string[]; endings: string[] } | null;
  declare text: string;
  declare savedText: string;
  declare saveEncoding: "original" | "utf-8" | null;
  declare fileBytes: number;
  declare diskBytes: Uint8Array<ArrayBufferLike> | null;
  declare isLossy: boolean;

  /**
   * @purity pure
   * @param v.lastModified - null: unknown after a write (shown as "unknown" in the save conflict modal, INV-111)
   * @param v.encoding - one of TEXT_ENCODINGS
   * @param v.original - for "keep"
   * @param v.text - LF text now
   * @param v.savedText - LF text at the last load or save
   * @param v.saveEncoding - Save's remembered choice (NE-24)
   * @param v.fileBytes - the file's size in bytes: as read, reloaded or last written (NE-32; 0: not known)
   * @param v.diskBytes - the file's bytes as read, reloaded or last written (INV-111); null: none
   * @param v.isLossy - the file holds bytes that could not be read, and the user has not accepted yet that a save loses them (INV-89 (11))
   */
  constructor(v: {
    fileName: string;
    lastModified: number | null;
    encoding: string;
    hasBom: boolean;
    lineEndingMode: "\r\n" | "\n" | "\r" | "keep";
    original: { lines: string[]; endings: string[] } | null;
    text: string;
    savedText: string;
    saveEncoding: "original" | "utf-8" | null;
    fileBytes?: number;
    diskBytes?: Uint8Array | null;
    isLossy?: boolean;
  }) {
    this.fileName = v.fileName;
    this.lastModified = v.lastModified;
    this.encoding = v.encoding;
    this.hasBom = v.hasBom;
    this.lineEndingMode = v.lineEndingMode;
    this.original = v.original;
    this.text = v.text;
    this.savedText = v.savedText;
    this.saveEncoding = v.saveEncoding;
    this.fileBytes = v.fileBytes ?? 0;
    this.diskBytes = v.diskBytes ?? null;
    this.isLossy = v.isLossy ?? false;
    Object.freeze(this);
  }

  // Section: pure

  /**
   * Summary: The method shall make a document from a file read: the decoded text with LF line endings, and for "keep" its lines and endings (applyLineEndings).
   * Spec: INV-89, INV-111.
   * @purity pure
   * @param v.text - decoded with the chosen encoding, any line endings
   * @param v.fileBytes - the file's size in bytes
   * @param v.diskBytes - the bytes read, the baseline of the check before a save
   */
  static fromDecoded({ fileName, lastModified, text, encoding, hasBom, lineEndingMode, fileBytes = 0, diskBytes = null, isLossy = false }: {
    fileName: string;
    lastModified: number | null;
    text: string;
    encoding: string;
    hasBom: boolean;
    lineEndingMode: "\r\n" | "\n" | "\r" | "keep";
    fileBytes?: number;
    diskBytes?: Uint8Array | null;
    isLossy?: boolean;
  }): CodeDocument {
    const lf = normalizeLineEndings(text);
    return new CodeDocument({
      fileName,
      lastModified,
      encoding,
      hasBom,
      lineEndingMode,
      original: lineEndingMode === "keep" ? originalOf(text) : null,
      text: lf,
      savedText: lf,
      saveEncoding: null,
      fileBytes,
      diskBytes,
      isLossy,
    });
  }

  /** @purity pure */
  isDirty(): boolean {
    return this.text !== this.savedText;
  }

  /**
   * Spec: SC-27.
   * @purity pure
   * @param text - LF text
   */
  withText(text: string): CodeDocument {
    return new CodeDocument({ ...this, text });
  }

  /** @purity pure */
  withSaveEncoding(choice: "original" | "utf-8"): CodeDocument {
    return new CodeDocument({ ...this, saveEncoding: choice });
  }

  /** @purity pure */
  withLossAccepted(): CodeDocument {
    return new CodeDocument({ ...this, isLossy: false });
  }

  /**
   * Summary: The method shall take the text, the saved text, the time, the size, the line ending mode, the baseline bytes and (for "keep") the original lines from the file read again (Reload), and keep the encoding.
   * Spec: INV-89 (6), INV-111.
   * @purity pure
   * @param read - decoded with this.encoding, any line endings
   * @param fileBytes - the file's size in bytes
   * @param diskBytes - the bytes read
   */
  withReloaded(
    { text, lineEndingMode, isLossy }: Pick<CodeDocument, "lineEndingMode"> & ReadText,
    lastModified: number,
    hasBom: boolean,
    fileBytes = 0,
    diskBytes: Uint8Array | null = null,
  ): CodeDocument {
    const lf = normalizeLineEndings(text);
    return new CodeDocument({
      ...this,
      lastModified,
      hasBom,
      lineEndingMode,
      original: lineEndingMode === "keep" ? originalOf(text) : null,
      text: lf,
      savedText: lf,
      fileBytes,
      diskBytes,
      isLossy,
    });
  }

  /**
   * Summary: The method shall return the document after a successful write of savedText, while the text typed meanwhile stays (it is unsaved then).
   * Why: written in another encoding (UTF-8 chosen, NE-24), the document is UTF-8 from now on, without a BOM, and Save no longer asks; for "keep" the original lines become the written ones; the bytes written are the baseline of the next check (INV-111 (6)).
   * Spec: INV-90, INV-111.
   * @purity pure
   * @param savedText - the LF text written
   * @param fileName - the name written to
   * @param lastModified - of the written file; null when unreadable
   * @param encoding - the encoding written
   * @param fileBytes - the number of bytes written (NE-32: the file's size now)
   * @param diskBytes - the bytes written
   */
  withSaved(
    savedText: string,
    fileName: string,
    lastModified: number | null,
    encoding: string,
    fileBytes: number,
    diskBytes: Uint8Array | null = null,
  ): CodeDocument {
    const changed = encoding !== this.encoding;
    const written = this.lineEndingMode === "keep" ? applyLineEndings(savedText, "keep", this.original as { lines: string[]; endings: string[] }) : null;
    return new CodeDocument({
      ...this,
      fileName,
      lastModified,
      encoding,
      hasBom: changed ? false : this.hasBom,
      saveEncoding: changed ? null : this.saveEncoding,
      original: written === null ? null : originalOf(written),
      savedText,
      fileBytes,
      diskBytes,
      isLossy: false,
    });
  }

  // Section: semi-pure-immutable

  /**
   * Spec: INV-90.
   * Summary: The method shall keep the BOM when the text is written in the document's own encoding, and write UTF-8 chosen for another encoding without one.
   * Summary: When unencodableLines (1-based) is not empty, the method shall return empty bytes, so nothing is saved.
   * @purity semi-pure-immutable
   * @param text - LF text
   * @param encoding - the encoding to write
   */
  toBytes(text: string, encoding: string): { bytes: Uint8Array; unencodableLines: number[] } {
    const final = applyLineEndings(text, this.lineEndingMode, this.original as { lines: string[]; endings: string[] });
    return encodeText(final, encoding, encoding === this.encoding ? this.hasBom : false);
  }
}

/**
 * Spec: INV-89.
 * Summary: The function shall return the line ending of a text that has one kind only (CRLF, LF or CR), and LF when it has none.
 * @purity pure
 * @param counts - countLineEndings
 */
export function singleLineEnding(counts: { crlf: number; lf: number; cr: number }): "\r\n" | "\n" | "\r" {
  return majorityLineEnding(counts);
}

/**
 * Summary: The function shall return the encoding to write without asking (NE-24): UTF-8 for a UTF-8 file, or Save's remembered choice; null: ask (Save as always asks).
 * @purity pure
 */
export function knownEncoding(doc: CodeDocument, isSaveAs: boolean): string | null {
  if (doc.encoding === "utf-8") return "utf-8";
  if (isSaveAs || !doc.saveEncoding) return null;
  return doc.saveEncoding === "original" ? doc.encoding : "utf-8";
}

/**
 * @purity pure
 * @param text - decoded text, any line endings
 */
function originalOf(text: string): { lines: string[]; endings: string[] } {
  return { lines: normalizeLineEndings(text).split("\n"), endings: lineEndingsOf(text) };
}

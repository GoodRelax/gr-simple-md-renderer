import { normalizeLineEndings } from "../textTransforms.js";
import { encodeText, lineEndingsOf, applyLineEndings } from "../textEncoding.js";

/**
 * Spec: INV-89.
 * Summary: The function shall return the line ending of a text that has one kind only (CRLF, LF or CR), and LF when it has none.
 * @purity pure
 * @param {{crlf: number, lf: number, cr: number}} counts - countLineEndings
 * @returns {"\r\n"|"\n"|"\r"}
 */
export function singleLineEnding(counts) {
  if (counts.crlf > 0) return "\r\n";
  if (counts.cr > 0) return "\r";
  return "\n";
}

/**
 * @purity pure
 * @param {string} text - decoded text, any line endings
 * @returns {{lines: string[], endings: string[]}}
 */
function originalOf(text) {
  return { lines: normalizeLineEndings(text).split("\n"), endings: lineEndingsOf(text) };
}

/**
 * Spec: SC-27, INV-89, INV-90.
 * Why: The class holds the encoding chosen for Save (NE-24) but no browser types, so the file handle stays with CodeEditController.
 */
export default class CodeDocument {
  /**
   * @purity pure
   * @param {object} v
   * @param {string} v.fileName
   * @param {number|null} v.lastModified - null: unknown after a write (shown as "unknown" in the save conflict modal, INV-111)
   * @param {string} v.encoding - one of TEXT_ENCODINGS
   * @param {boolean} v.bom
   * @param {"\r\n"|"\n"|"\r"|"keep"} v.lineEndingMode
   * @param {{lines: string[], endings: string[]}|null} v.original - for "keep"
   * @param {string} v.text - LF text now
   * @param {string} v.savedText - LF text at the last load or save
   * @param {"original"|"utf-8"|null} v.saveEncoding - Save's remembered choice (NE-24)
   * @param {number} [v.fileBytes] - the file's size in bytes: as read, reloaded or last written (NE-32; 0: not known)
   * @param {Uint8Array|null} [v.diskBytes] - the file's bytes as read, reloaded or last written (INV-111); null: none
   */
  constructor(v) {
    this.fileName = v.fileName;
    this.lastModified = v.lastModified;
    this.encoding = v.encoding;
    this.bom = v.bom;
    this.lineEndingMode = v.lineEndingMode;
    this.original = v.original;
    this.text = v.text;
    this.savedText = v.savedText;
    this.saveEncoding = v.saveEncoding;
    this.fileBytes = v.fileBytes ?? 0;
    this.diskBytes = v.diskBytes ?? null;
    Object.freeze(this);
  }

  /**
   * Summary: The method shall make a document from a file read: the decoded text with LF line endings, and for "keep" its lines and endings (applyLineEndings).
   * Spec: INV-89, INV-111.
   * @purity pure
   * @param {object} v
   * @param {string} v.fileName
   * @param {number} v.lastModified
   * @param {string} v.text - decoded with the chosen encoding, any line endings
   * @param {string} v.encoding
   * @param {boolean} v.bom
   * @param {"\r\n"|"\n"|"\r"|"keep"} v.lineEndingMode
   * @param {number} [v.fileBytes] - the file's size in bytes
   * @param {Uint8Array|null} [v.diskBytes] - the bytes read, the baseline of the check before a save
   * @returns {CodeDocument}
   */
  static fromDecoded({ fileName, lastModified, text, encoding, bom, lineEndingMode, fileBytes = 0, diskBytes = null }) {
    const lf = normalizeLineEndings(text);
    return new CodeDocument({
      fileName,
      lastModified,
      encoding,
      bom,
      lineEndingMode,
      original: lineEndingMode === "keep" ? originalOf(text) : null,
      text: lf,
      savedText: lf,
      saveEncoding: null,
      fileBytes,
      diskBytes,
    });
  }

  /**
   * @purity pure
   * @returns {boolean}
   */
  isDirty() {
    return this.text !== this.savedText;
  }

  /**
   * Spec: SC-27.
   * @purity pure
   * @param {string} text - LF text
   * @returns {CodeDocument}
   */
  withText(text) {
    return new CodeDocument({ ...this, text });
  }

  /**
   * @purity pure
   * @param {"original"|"utf-8"} choice
   * @returns {CodeDocument}
   */
  withSaveEncoding(choice) {
    return new CodeDocument({ ...this, saveEncoding: choice });
  }

  /**
   * Summary: The method shall take the text, the saved text, the time, the size, the baseline bytes and (for "keep") the original lines from the file read again (Reload), and keep the encoding and the line ending mode.
   * Spec: INV-89 (6), INV-111.
   * @purity pure
   * @param {string} text - decoded with this.encoding, any line endings
   * @param {number} lastModified
   * @param {boolean} bom
   * @param {number} [fileBytes] - the file's size in bytes
   * @param {Uint8Array|null} [diskBytes] - the bytes read
   * @returns {CodeDocument}
   */
  withReloaded(text, lastModified, bom, fileBytes = 0, diskBytes = null) {
    const lf = normalizeLineEndings(text);
    return new CodeDocument({
      ...this,
      lastModified,
      bom,
      original: this.lineEndingMode === "keep" ? originalOf(text) : null,
      text: lf,
      savedText: lf,
      fileBytes,
      diskBytes,
    });
  }

  /**
   * Summary: The method shall return the document after a successful write of savedText, while the text typed meanwhile stays (it is unsaved then).
   * Why: written in another encoding (UTF-8 chosen, NE-24), the document is UTF-8 from now on, without a BOM, and Save no longer asks; for "keep" the original lines become the written ones; the bytes written are the baseline of the next check (INV-111 (6)).
   * Spec: INV-90, INV-111.
   * @purity pure
   * @param {string} savedText - the LF text written
   * @param {string} fileName - the name written to
   * @param {number|null} lastModified - of the written file; null when unreadable
   * @param {string} encoding - the encoding written
   * @param {number} fileBytes - the number of bytes written (NE-32: the file's size now)
   * @param {Uint8Array|null} [diskBytes] - the bytes written
   * @returns {CodeDocument}
   */
  withSaved(savedText, fileName, lastModified, encoding, fileBytes, diskBytes = null) {
    const changed = encoding !== this.encoding;
    const written = this.lineEndingMode === "keep" ? applyLineEndings(savedText, "keep", /** @type {{lines: string[], endings: string[]}} */ (this.original)) : null;
    return new CodeDocument({
      ...this,
      fileName,
      lastModified,
      encoding,
      bom: changed ? false : this.bom,
      saveEncoding: changed ? null : this.saveEncoding,
      original: written === null ? null : originalOf(written),
      savedText,
      fileBytes,
      diskBytes,
    });
  }

  /**
   * Spec: INV-90.
   * Summary: The method shall keep the BOM when the text is written in the document's own encoding, and write UTF-8 chosen for another encoding without one.
   * Summary: When unencodableLines (1-based) is not empty, the method shall return empty bytes, so nothing is saved.
   * @purity semi-pure-immutable
   * @param {string} text - LF text
   * @param {string} encoding - the encoding to write
   * @returns {{bytes: Uint8Array, unencodableLines: number[]}}
   */
  toBytes(text, encoding) {
    const final = applyLineEndings(text, this.lineEndingMode, /** @type {{lines: string[], endings: string[]}} */ (this.original));
    return encodeText(final, encoding, encoding === this.encoding ? this.bom : false);
  }
}

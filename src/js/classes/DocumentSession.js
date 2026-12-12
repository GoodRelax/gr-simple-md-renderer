import {
  splitMarkdownWrapper,
  detectLineEnding,
  normalizeLineEndings,
  convertLineEndings,
} from "../textTransforms.js";

const BOM = "\uFEFF";

/**
 * Summary: baselineLastModified after a write whose new lastModified could not be read.
 * Why: it is not null (a document that did not come from a file) and never equals a file time; the save conflict modal shows it as "unknown" (the content check decides whether to ask).
 * Spec: INV-111 (4), 5.14.7.
 */
export const LAST_MODIFIED_UNKNOWN = Symbol("lastModifiedUnknown");

/**
 * The values of the document being edited (Entity, immutable value).
 * Holds what is needed to tell "unsaved" and to rebuild the file on save:
 * the wrapper removed on load, the line ending, the BOM, and the baseline body.
 * It holds no browser types (the fileHandle lives in DocumentLocation, INV-55).
 */
export default class DocumentSession {
  /**
   * @purity pure
   * @param {object} v
   * @param {number} v.documentId
   * @param {string} v.wrapperPrefix
   * @param {string} v.wrapperSuffix
   * @param {"\n"|"\r\n"} v.lineEnding
   * @param {boolean} v.hasBom
   * @param {string} v.baselineBodyText
   * @param {number|null|symbol} v.baselineLastModified - LAST_MODIFIED_UNKNOWN when unreadable
   * @param {Uint8Array|null} [v.baselineFileBytes] - the file's bytes at the last load or save (INV-111); null: none
   */
  constructor(v) {
    this.documentId = v.documentId;
    this.wrapperPrefix = v.wrapperPrefix;
    this.wrapperSuffix = v.wrapperSuffix;
    this.lineEnding = v.lineEnding;
    this.hasBom = v.hasBom;
    this.baselineBodyText = v.baselineBodyText;
    this.baselineLastModified = v.baselineLastModified;
    this.baselineFileBytes = v.baselineFileBytes ?? null;
    Object.freeze(this);
  }

  /**
   * Summary: a document read from a file (.md drop or Reload): the line ending is recorded, the text normalized to LF, then the wrapper split.
   * Spec: 5.14.1, INV-111.
   * @purity pure
   * @param {string} fileText - decoded text (File.text() has already removed the BOM)
   * @param {boolean} hasBom - judged from the first bytes of the file
   * @param {number|null|symbol} lastModified
   * @param {number} documentId
   * @param {Uint8Array|null} [fileBytes] - the whole file as read, the baseline of the check before a save
   * @returns {DocumentSession}
   */
  static fromFileText(fileText, hasBom, lastModified, documentId, fileBytes = null) {
    const lineEnding = detectLineEnding(fileText);
    const { prefix, body, suffix } = splitMarkdownWrapper(normalizeLineEndings(fileText));
    return new DocumentSession({
      documentId,
      wrapperPrefix: prefix,
      wrapperSuffix: suffix,
      lineEnding,
      hasBom,
      baselineBodyText: body,
      baselineLastModified: lastModified,
      baselineFileBytes: fileBytes,
    });
  }

  /**
   * A document that did not come from a file (paste, render from the top
   * editor in the initial state, empty document). LF, no BOM, no wrapper.
   * @purity pure
   * @param {string} bodyText - LF body, wrapper already removed
   * @param {number} documentId
   * @returns {DocumentSession}
   */
  static fromPastedText(bodyText, documentId) {
    return new DocumentSession({
      documentId,
      wrapperPrefix: "",
      wrapperSuffix: "",
      lineEnding: "\n",
      hasBom: false,
      baselineBodyText: bodyText,
      baselineLastModified: null,
    });
  }

  /**
   * @purity pure
   * @returns {string} the baseline body (last load or save)
   */
  getBodyText() {
    return this.baselineBodyText;
  }

  /**
   * @purity pure
   * @param {string} bodyText - the current body
   * @returns {boolean} true when it differs from the baseline
   */
  isBodyChanged(bodyText) {
    return bodyText !== this.baselineBodyText;
  }

  /**
   * Summary: the same document after a successful write (or push), with the written body as its baseline.
   * Why: a lastModified that could not be read (null) becomes LAST_MODIFIED_UNKNOWN; fileBytes left out keeps the file baseline, as a push writes no local file (INV-96).
   * Spec: INV-111 (6), 5.14.7.
   * @purity pure
   * @param {string} bodyText - the body that was written
   * @param {number|null|symbol} lastModified - lastModified of the written file, or null
   * @param {Uint8Array|null} [fileBytes] - the bytes written to the file
   * @returns {DocumentSession}
   */
  withSaved(bodyText, lastModified, fileBytes = this.baselineFileBytes) {
    return new DocumentSession({
      ...this,
      baselineBodyText: bodyText,
      baselineLastModified: lastModified ?? LAST_MODIFIED_UNKNOWN,
      baselineFileBytes: fileBytes,
    });
  }

  /**
   * Build the file text to save: wrapper, line ending and BOM restored (INV-38, INV-44).
   * @purity pure
   * @param {string} bodyText - LF body
   * @returns {string}
   */
  toFileText(bodyText) {
    const lf = this.wrapperPrefix + bodyText + this.wrapperSuffix;
    return (this.hasBom ? BOM : "") + convertLineEndings(lf, this.lineEnding);
  }
}

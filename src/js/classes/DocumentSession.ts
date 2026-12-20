import {
  splitMarkdownWrapper,
  detectLineEnding,
  normalizeLineEndings,
  convertLineEndings,
} from "../textTransforms.ts";

const BOM = "\uFEFF";

/**
 * Summary: The symbol shall be baselineLastModified after a write whose new lastModified could not be read.
 * Why: it is not null (a document that did not come from a file) and never equals a file time; the save conflict modal shows it as "unknown" (the content check decides whether to ask).
 * Spec: INV-111 (4), 5.14.7.
 */
export const LAST_MODIFIED_UNKNOWN = Symbol("lastModifiedUnknown");

/**
 * Spec: INV-55.
 * Summary: The session shall hold what is needed to tell "unsaved" and to rebuild the file on save (the wrapper removed on load, the line ending, the BOM, the baseline body).
 * Why: It holds no browser types, because the fileHandle lives in DocumentLocation.
 */
export default class DocumentSession {
  declare documentId: number;
  declare wrapperPrefix: string;
  declare wrapperSuffix: string;
  declare lineEnding: "\n" | "\r\n";
  declare hasBom: boolean;
  declare baselineBodyText: string;
  declare baselineLastModified: number | null | symbol;
  declare baselineFileBytes: Uint8Array<ArrayBufferLike> | null;

  /**
   * @purity pure
   * @param v.baselineLastModified - LAST_MODIFIED_UNKNOWN when unreadable
   * @param v.baselineFileBytes - the file's bytes at the last load or save (INV-111); null: none
   */
  constructor(v: {
    documentId: number;
    wrapperPrefix: string;
    wrapperSuffix: string;
    lineEnding: "\n" | "\r\n";
    hasBom: boolean;
    baselineBodyText: string;
    baselineLastModified: number | null | symbol;
    baselineFileBytes?: Uint8Array | null;
  }) {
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
   * Summary: The method shall record the line ending of a file read (.md drop or Reload), normalize the text to LF, then split the wrapper.
   * Spec: 5.14.1, INV-111.
   * @purity pure
   * @param fileText - decoded text (File.text() has already removed the BOM)
   * @param hasBom - judged from the first bytes of the file
   * @param fileBytes - the whole file as read, the baseline of the check before a save
   */
  static fromFileText(
    fileText: string,
    hasBom: boolean,
    lastModified: number | null | symbol,
    documentId: number,
    fileBytes: Uint8Array | null = null,
  ): DocumentSession {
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
   * Summary: The method shall make a document that did not come from a file (paste, render from the top editor in the initial state, empty document) with LF, no BOM and no wrapper.
   * @purity pure
   * @param bodyText - LF body, wrapper already removed
   */
  static fromPastedText(bodyText: string, documentId: number): DocumentSession {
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
   * @returns the baseline body (last load or save)
   */
  getBodyText(): string {
    return this.baselineBodyText;
  }

  /**
   * @purity pure
   * @param bodyText - the current body
   * @returns true when it differs from the baseline
   */
  isBodyChanged(bodyText: string): boolean {
    return bodyText !== this.baselineBodyText;
  }

  /**
   * Summary: The method shall return the same document after a successful write, with the written body as its baseline.
   * Why: a lastModified that could not be read (null) becomes LAST_MODIFIED_UNKNOWN; fileBytes left out keeps the file baseline.
   * Spec: INV-111 (6), 5.14.7.
   * @purity pure
   * @param bodyText - the body that was written
   * @param lastModified - lastModified of the written file, or null
   * @param fileBytes - the bytes written to the file
   */
  withSaved(
    bodyText: string,
    lastModified: number | null | symbol,
    fileBytes: Uint8Array | null = this.baselineFileBytes,
  ): DocumentSession {
    return new DocumentSession({
      ...this,
      baselineBodyText: bodyText,
      baselineLastModified: lastModified ?? LAST_MODIFIED_UNKNOWN,
      baselineFileBytes: fileBytes,
    });
  }

  /**
   * Spec: INV-38, INV-44.
   * @purity pure
   * @param bodyText - LF body
   */
  toFileText(bodyText: string): string {
    const lf = this.wrapperPrefix + bodyText + this.wrapperSuffix;
    return (this.hasBom ? BOM : "") + convertLineEndings(lf, this.lineEnding);
  }
}

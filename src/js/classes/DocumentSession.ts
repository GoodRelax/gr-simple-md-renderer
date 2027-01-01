import {
  splitMarkdownWrapper,
  detectLineEnding,
  normalizeLineEndings,
  convertLineEndings,
} from "../textTransforms.ts";

const BOM = "\uFEFF";
const WRITTEN = Object.freeze({ fileEncoding: "utf-8", isLossy: false, hasUnansweredWrite: false }); // Why: Every Markdown file is written in UTF-8 (NE-30), so the file that a save wrote holds the whole text.

/** Summary: The type shall hold a Markdown file as it was read: the text without its BOM, the encoding it was read in, whether bytes were lost in it (INV-89 (11)), its bytes and its time (null: not known). */
export type LoadedMarkdown = { text: string; encoding: string; isLossy: boolean; hasBom: boolean; bytes: Uint8Array | null; lastModified: number | null };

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
  declare fileEncoding: string;
  declare isLossy: boolean;
  declare hasUnansweredWrite: boolean;
  declare baselineBodyText: string | null;
  declare baselineLastModified: number | null;
  declare baselineFileBytes: Uint8Array<ArrayBufferLike> | null;

  /**
   * @purity pure
   * @param v.fileEncoding - what the file was read in (INV-89 (10)); a save writes UTF-8
   * @param v.isLossy - the file holds bytes that could not be read, and the user has not accepted yet that a save loses them (INV-89 (11))
   * @param v.baselineBodyText - the body at the last load or save; null: the file holds a body that could not be kept (INV-24 (2)), so every body is unsaved
   * @param v.baselineLastModified - the file time at the last load or save, in ms; null: no file time is known, the only meaning (DocumentLocation tells whether the document has a file)
   * @param v.baselineFileBytes - the file's bytes at the last load or save (INV-111); null: none
   */
  constructor(v: {
    documentId: number;
    wrapperPrefix: string;
    wrapperSuffix: string;
    lineEnding: "\n" | "\r\n";
    hasBom: boolean;
    fileEncoding?: string;
    isLossy?: boolean;
    hasUnansweredWrite?: boolean;
    baselineBodyText: string | null;
    baselineLastModified: number | null;
    baselineFileBytes?: Uint8Array | null;
  }) {
    this.documentId = v.documentId;
    this.wrapperPrefix = v.wrapperPrefix;
    this.wrapperSuffix = v.wrapperSuffix;
    this.lineEnding = v.lineEnding;
    this.hasBom = v.hasBom;
    this.fileEncoding = v.fileEncoding ?? "utf-8";
    this.isLossy = v.isLossy ?? false;
    this.hasUnansweredWrite = v.hasUnansweredWrite ?? false;
    this.baselineBodyText = v.baselineBodyText;
    this.baselineLastModified = v.baselineLastModified;
    this.baselineFileBytes = v.baselineFileBytes ?? null;
    Object.freeze(this);
  }

  /**
   * Summary: The method shall record the line ending of a file read (.md drop or Reload), normalize the text to LF, then split the wrapper.
   * Spec: 5.14.1, INV-111.
   * @purity pure
   */
  static fromFile({ text, encoding, isLossy, hasBom, bytes, lastModified }: LoadedMarkdown, documentId: number): DocumentSession {
    const lineEnding = detectLineEnding(text);
    const { prefix, body, suffix } = splitMarkdownWrapper(normalizeLineEndings(text));
    return new DocumentSession({
      documentId,
      wrapperPrefix: prefix,
      wrapperSuffix: suffix,
      lineEnding,
      hasBom,
      fileEncoding: encoding,
      isLossy,
      baselineBodyText: body,
      baselineLastModified: lastModified,
      baselineFileBytes: bytes,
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
   * Why: Only a document just opened is asked for it, and that one always has it.
   * @purity pure
   * @returns the baseline body (last load or save)
   */
  getBaselineBodyText(): string {
    return this.baselineBodyText as string;
  }

  /**
   * Spec: INV-150 (4), 5.33.
   * Why: The helper may have replaced the file before the answer was lost, so Undo cannot establish that the old body is on disk.
   * @purity pure
   */
  isBodyChanged(bodyText: string): boolean {
    return this.hasUnansweredWrite || bodyText !== this.baselineBodyText;
  }

  /** @purity pure */
  withLossAccepted(): DocumentSession {
    return new DocumentSession({ ...this, isLossy: false });
  }

  /**
   * Summary: The method shall return the same document after a successful write, with the written body as its baseline.
   * Spec: INV-24, INV-111 (6), 5.14.7.
   * @purity pure
   * @param bodyText - the body that was written
   * @param lastModified - of the written file; null: it could not be read, so no file time is known
   * @param fileBytes - the bytes written to the file
   */
  withSaved(
    bodyText: string,
    lastModified: number | null,
    fileBytes: Uint8Array,
  ): DocumentSession {
    return new DocumentSession({
      ...this,
      ...WRITTEN,
      baselineBodyText: bodyText,
      baselineLastModified: lastModified,
      baselineFileBytes: fileBytes,
    });
  }

  /**
   * Spec: INV-24 (2), INV-111 (3).
   * Summary: The method shall return the same document with no baseline, where every body is unsaved and the next save says that it cannot check the file.
   * @purity pure
   */
  withUnknownFile(): DocumentSession {
    return new DocumentSession({ ...this, ...WRITTEN, baselineBodyText: null, baselineLastModified: null, baselineFileBytes: null });
  }

  /**
   * Spec: INV-24 (2), INV-111 (6).
   * Summary: The method shall return the same document with only the written file as its baseline, where every body is unsaved.
   * Why: It keeps no body, so it is what still holds when withSaved throws.
   * @purity pure
   * @param lastModified - of the written file, as for withSaved
   * @param fileBytes - the bytes written to the file
   */
  withWrittenFile(lastModified: number | null, fileBytes: Uint8Array): DocumentSession {
    return new DocumentSession({ ...this, ...WRITTEN, baselineBodyText: null, baselineLastModified: lastModified, baselineFileBytes: fileBytes });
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

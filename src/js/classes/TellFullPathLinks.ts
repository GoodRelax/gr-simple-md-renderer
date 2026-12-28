// Spec: INV-147.
// Summary: The class shall remember the count last reported for each Markdown document.

import { shortenFullPathExample } from "../fullPathLinkExamples.ts";
import { findFullPathLinks } from "../fullPathLinks.ts";
import type { FullPathLinkNotice } from "../fullPathLinks.ts";
import type { DocumentToken } from "../documentTokens.ts";

/** Summary: The type shall read the same Markdown tokens as the preview. */
type ReadTokens = (body: string) => readonly DocumentToken[];

export default class TellFullPathLinks {
  declare _readTokens: ReadTokens;
  declare _toldCounts: Map<number, number>;

  /** Spec: INV-147. @purity non-pure */
  constructor(readTokens: ReadTokens) {
    this._readTokens = readTokens;
    this._toldCounts = new Map();
  }

  /**
   * Spec: INV-147.
   * Summary: After a write or download, the method shall return a notice if the count is above the last count told for this document.
   * Why: A download offer can outlive its document, so the counts belong to document IDs.
   * @purity non-pure
   */
  afterSave(documentId: number, body: string): FullPathLinkNotice | null {
    let notice: FullPathLinkNotice | null;
    try {
      notice = findFullPathLinks(this._readTokens(body));
    } catch {
      // Why: A read for the notice cannot change the outcome of a completed save.
      return null;
    }
    const previousCount = this._toldCounts.get(documentId) ?? 0;
    if (notice === null || notice.count <= previousCount) return null;
    this._toldCounts.set(documentId, notice.count);
    return { count: notice.count, path: shortenFullPathExample(notice.path) };
  }
}

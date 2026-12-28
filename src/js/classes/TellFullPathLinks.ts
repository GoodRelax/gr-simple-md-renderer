// Spec: INV-147.
// Summary: The class shall remember the count last reported for each Markdown document.

import { shortenFullPathExample } from "../fullPathLinkExamples.ts";
import { findFullPathLinks } from "../fullPathLinks.ts";
import type { FullPathLinkNotice } from "../fullPathLinks.ts";
import type { DocumentToken } from "../documentTokens.ts";
import { errorNameForLog } from "../textTransforms.ts";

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
   * Why: A download offer can outlive its document, so the counts belong to document IDs.
   * @purity non-pure
   */
  makeNoticeOfSave(documentId: number, body: string): FullPathLinkNotice | null {
    try {
      const notice = findFullPathLinks(this._readTokens(body));
      const previousCount = this._toldCounts.get(documentId) ?? 0;
      if (notice === null || notice.count <= previousCount) return null;
      return { documentId, count: notice.count, path: shortenFullPathExample(notice.path) };
    } catch (error) {
      console.error(`Counting the full-path links of document ${documentId} failed:`, errorNameForLog(error));
      return null;
    }
  }

  /** Spec: INV-147 (4). @purity non-pure */
  noteTold(documentId: number, count: number): void {
    if (count > (this._toldCounts.get(documentId) ?? 0)) this._toldCounts.set(documentId, count);
  }
}

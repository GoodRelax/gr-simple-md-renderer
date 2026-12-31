import { languageOrPlaintext } from "../fileNames.ts";
import type CurrentCodeDocument from "./CurrentCodeDocument.ts";
import type { CodeNoticePort, ColoringPort, PlainReason } from "../codeEditPorts.ts";

/**
 * Spec: INV-86 (2), INV-127 (4), INV-130 (5)(7).
 * Summary: The class shall tell once for a document that the code editor shows no colors, whatever the reason and whoever finds it.
 */
export default class TellColoringDisabled {
  declare _currentCodeDocument: CurrentCodeDocument;
  declare _notices: CodeNoticePort;
  declare _coloring: ColoringPort;
  declare _toldGeneration: number | null;

  /** @purity non-pure */
  constructor(currentCodeDocument: CurrentCodeDocument, notices: CodeNoticePort, coloring: ColoringPort) {
    this._currentCodeDocument = currentCodeDocument;
    this._notices = notices;
    this._coloring = coloring;
    this._toldGeneration = null; // Summary: The field shall hold the generation of the document that was told of last, or null for none.
  }

  // Section: non-pure

  /**
   * Spec: INV-130 (5).
   * Summary: The method shall run tell, which shows the user that the editor has no colors, unless the document was told of already.
   * @purity non-pure
   */
  tellOnce(tell: () => void) {
    const { generation } = this._currentCodeDocument;
    if (this._toldGeneration !== generation) tell();
    this._toldGeneration = generation;
  }

  /**
   * Spec: INV-130 (5).
   * Summary: When the view gave up the colors of the document and told it, the method shall count the document as told of.
   * Why: It is asked at the start of an edit and not told when the view gives up, because the commit of a Reload that comes later would forget it.
   * @purity non-pure
   */
  noteGivenUp() {
    if (this._coloring.isColoringGivenUp()) this._toldGeneration = this._currentCodeDocument.generation;
  }

  /**
   * Spec: INV-86 (2), INV-130 (5).
   * Summary: When the editor first shows the document with no colors (at the start of edit mode or at a pause), the method shall show one toast for the document.
   * Why: the owner read the white text after a fold as a lost color (JGQA B1 = a); the toast tells the cause.
   * @param reason - of the editor of this document, or null when it shows colors or there is none
   * @purity non-pure
   */
  tellReason(reason: PlainReason | null) {
    if (reason === "failed") return;
    if (reason === null || reason === "slow") return; // Why: whoever turned the colors off for the time they take tells it (INV-127 (2)(4)), through tellOnce.
    if (languageOrPlaintext(this._currentCodeDocument.fileName()) === "plaintext") return; // Why: no colors of this text can go (INV-86 (2), INV-130 (7)).
    const notice = reason === "jsonLength" ? "jsonColorsOff" : reason === "longLine" ? "colorsOffByLongLine" : "colorsOffByLength";
    this.tellOnce(() => this._notices.tell(notice));
  }
}

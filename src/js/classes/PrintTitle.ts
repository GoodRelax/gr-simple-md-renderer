import { whenPrintEnds } from "../printEnd.ts";

/**
 * Spec: INV-116.
 * Summary: The class shall make the page's title the name of the open file without its extension while the browser prints, and give the title back after it.
 * Why: The browser offers the title as the name of the PDF. The name stays out of the title at any other time, because the browser keeps titles in its history (CON-13).
 */
export default class PrintTitle {
  declare _doc: Document;
  declare _fileName: () => string | null;
  declare _titles: { own: string; printed: string } | null;

  /**
   * @param fileName - the name of the open file; empty or null: the document has none
   * @purity non-pure
   */
  constructor(win: Window, doc: Document, fileName: () => string | null) {
    this._doc = doc;
    this._fileName = fileName;
    this._titles = null; // Summary: The field shall hold the page's own title and the printed one while the browser prints.
    win.addEventListener("beforeprint", () => this._putFileName());
    whenPrintEnds(win, () => this._putBack());
  }

  /** @purity non-pure */
  _putFileName() {
    this._putBack(); // Why: A second print may start before the end of the first one is told.
    const name = this._fileName();
    if (!name) return;
    const own = this._doc.title;
    this._doc.title = name.replace(/(.)\.[^.]+$/, "$1");
    this._titles = { own, printed: this._doc.title }; // Why: The browser joins the spaces of a title, so the printed one is read back.
  }

  /**
   * Why: The unsaved mark can change the title while the print window is open, and that title is the newer one.
   * @purity non-pure
   */
  _putBack() {
    const titles = this._titles;
    this._titles = null;
    if (titles && this._doc.title === titles.printed) this._doc.title = titles.own;
  }
}

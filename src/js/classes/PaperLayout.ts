import { fitTablesToPaper } from "../paperTables.ts";

/**
 * Spec: FS-14.
 * Summary: The class shall make the page ready when the browser starts to print, and take that back when the print has ended.
 */
export default class PaperLayout {
  declare _preview: HTMLElement;
  declare _takeBack: Array<() => void>;

  /** @purity non-pure */
  constructor(win: Window, preview: HTMLElement) {
    this._preview = preview;
    this._takeBack = [];
    win.addEventListener("beforeprint", () => this._prepare());
    win.addEventListener("afterprint", () => this._restore());
  }

  /** @purity non-pure */
  _prepare() {
    this._restore(); // Why: Two prints may start before one ends, and the second must not take the first one's changes for the document's own.
    this._takeBack.push(fitTablesToPaper(this._preview));
  }

  /** @purity non-pure */
  _restore() {
    for (const step of this._takeBack.splice(0)) step();
  }
}

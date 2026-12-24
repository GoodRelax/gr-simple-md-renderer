import { whenPrintEnds } from "../printEnd.ts";

/**
 * Spec: FS-14.
 * Summary: The class shall make the page ready when the browser starts to print, and take that back when the print has ended.
 */
export default class PaperLayout {
  declare _preparations: Array<() => () => void>;
  declare _takeBack: Array<() => void>;

  /**
   * @param preparations - each prepares one part of the page at once and returns the step that takes this back
   * @purity non-pure
   */
  constructor(win: Window, preparations: Array<() => () => void>) {
    this._preparations = preparations;
    this._takeBack = [];
    win.addEventListener("beforeprint", () => this._prepare());
    whenPrintEnds(win, () => this._restore());
  }

  /** @purity non-pure */
  _prepare() {
    this._restore(); // Why: Two prints may start before one ends, and the second must not take the first one's changes for the document's own.
    for (const prepare of this._preparations) this._takeBack.unshift(prepare());
  }

  /** @purity non-pure */
  _restore() {
    for (const step of this._takeBack.splice(0)) step();
  }
}

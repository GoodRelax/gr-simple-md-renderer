import { whenPrintEnds } from "../printEnd.ts";
import { errorNameForLog } from "../textTransforms.ts";

/**
 * Spec: FS-14.
 * Summary: The class shall make the page ready when the browser starts to print, and take that back when the print has ended.
 */
export default class PaperLayout {
  declare _preparations: Record<string, () => () => void>;
  declare _takeBack: Array<() => void>;

  /**
   * @param preparations - by the name of the part of the page: each prepares its part at once and returns the step that takes this back
   * @purity non-pure
   */
  constructor(win: Window, preparations: Record<string, () => () => void>) {
    this._preparations = preparations;
    this._takeBack = [];
    win.addEventListener("beforeprint", () => this._prepare());
    whenPrintEnds(win, () => this._restore());
  }

  /** @purity non-pure */
  _prepare() {
    this._restore(); // Why: Two prints may start before one ends, and the second must not take the first one's changes for the document's own.
    for (const [part, prepare] of Object.entries(this._preparations)) {
      /** @purity non-pure */
      const keep = () => {
        const back = prepare();
        this._takeBack.unshift(() => this._attempt(part, back));
      };
      this._attempt(part, keep);
    }
  }

  /** @purity non-pure */
  _restore() {
    for (const step of this._takeBack.splice(0)) step();
  }

  /**
   * Spec: CON-03.
   * Why: The browser prints in any case, so a mistake in one part must not take the others from the paper, or leave them on the screen.
   * @param part - a fixed text of the program
   * @purity non-pure
   */
  _attempt(part: string, step: () => void) {
    try {
      step();
    } catch (error) {
      console.error(`Making ${part} ready for the paper, or taking that back, failed:`, errorNameForLog(error));
    }
  }
}

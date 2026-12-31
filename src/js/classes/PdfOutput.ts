import { CONFIG } from "../config.ts";
import { holdAttribute } from "../heldAttribute.ts";
import { whenPrintEnds } from "../printEnd.ts";
import { errorNameForLog } from "../textTransforms.ts";
import NearView from "./NearView.ts";

const LOOK_EVERY_MS = 50;
// Why: A failed Mermaid box keeps its loading class to hide the copy bar.
const LOADING_SELECTOR = ".mermaid-loading[data-waiting-source], .plantuml-loading";

/** @purity pure */
const pageRule = (size: string) => `@page { size: ${size}; }`;

/** Summary: The type shall hold what the class asks of the application; takeEditsIn settles with false when an edit stays open. */
type PrintSteps = {
  takeEditsIn: () => Promise<boolean>;
  shownDocument: () => unknown;
  rendered: () => Promise<void>;
  drawAllDiagrams: () => Promise<void>;
  showWaiting: (isWaiting: boolean) => void;
  tellFailure: () => void;
};

/**
 * Spec: INV-116.
 * Summary: The class shall open the browser's print window for the whole document on a paper of the chosen size.
 * Why: A page can neither write a PDF nor choose the destination, so the user chooses "Save as PDF" in that window.
 */
export default class PdfOutput {
  declare _win: Window;
  declare _preview: HTMLElement;
  declare _waitLimitMs: number;
  declare _steps: PrintSteps;
  declare _paper: HTMLStyleElement;
  declare _size: string;
  declare _isPreparing: boolean;
  declare _isOwnPrint: boolean;

  /**
   * @param waitLimitMs - how long after the press the print window opens at the latest
   * @purity non-pure
   */
  constructor(win: Window, preview: HTMLElement, waitLimitMs: number, steps: PrintSteps) {
    this._win = win;
    this._preview = preview;
    this._waitLimitMs = waitLimitMs;
    this._steps = steps;
    this._size = "";
    this._isPreparing = false;
    this._isOwnPrint = false; // Summary: The field shall be true from the call of the print window until the browser starts to print.
    this._paper = win.document.head.appendChild(win.document.createElement("style"));
    win.addEventListener("beforeprint", () => this._startPrint());
    whenPrintEnds(win, () => this._leavePaperToUser());
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 5.24.7.
   * Summary: The method shall return the width of the text on the paper of the print that starts now.
   * Why: No page can read the paper that the user chooses in the browser's own print window, so that one counts as the usual paper; a diagram as wide as this is whole on every wider paper too.
   * @purity semi-pure-mutable
   */
  textWidthPx(): number {
    return CONFIG.print.textWidthPx[this._paper.textContent === "" ? CONFIG.print.usualPaper : this._size];
  }

  /** @purity semi-pure-mutable */
  _missingImages(): HTMLImageElement[] {
    return [...this._preview.querySelectorAll("img")].filter((img) => !img.complete && NearView.isRendered(img));
  }

  /** @purity semi-pure-mutable */
  _arePicturesMissing(): boolean {
    return this._missingImages().length > 0 || [...this._preview.querySelectorAll(LOADING_SELECTOR)].some(NearView.isRendered);
  }

  // Section: non-pure

  /**
   * Spec: INV-116 (4).
   * Summary: The method shall open the window when the document is ready, on the paper chosen last, and not at all when another document came or the edit of the press stayed open.
   * @param size - as the CSS descriptor size names it, e.g. "A4 landscape"
   * @purity non-pure
   */
  async print(size: string): Promise<void> {
    this._size = size;
    if (this._isPreparing) return;
    this._isPreparing = true;
    this._steps.showWaiting(true);
    let isReady = false;
    try {
      isReady = await this._prepare();
    } catch (error) {
      console.error("Preparing the print failed:", errorNameForLog(error)); // Spec: CON-03.
      this._steps.tellFailure();
    }
    this._isPreparing = false;
    this._steps.showWaiting(false);
    if (!isReady) return;
    this._isOwnPrint = true;
    this._paper.textContent = pageRule(this._size);
    this._win.print();
  }

  /**
   * Summary: The method shall take in the edit that is open at the press, and then wait for the document until the time is over.
   * Why: The user can go on typing during the wait, so an editor opened then stays open; its text goes onto the paper from there (paperEditors.ts).
   * @returns true: the document of the press is still there, ready for the paper as far as the time allowed
   * @purity non-pure
   */
  async _prepare(): Promise<boolean> {
    const end = performance.now() + this._waitLimitMs;
    const chosen = this._steps.shownDocument();
    if (!(await this._steps.takeEditsIn())) return false;
    const timeOver = new Promise((go) => setTimeout(go, end - performance.now()));
    await Promise.race([this._documentReady(end, chosen), timeOver]);
    return this._steps.shownDocument() === chosen;
  }

  /**
   * Summary: The method shall start no further step when the time is over or another document came.
   * @purity non-pure
   */
  async _documentReady(end: number, chosen: unknown): Promise<void> {
    /** @purity semi-pure-mutable */
    const isStale = () => performance.now() >= end || this._steps.shownDocument() !== chosen;
    await this._steps.rendered();
    if (isStale()) return;
    await this._steps.drawAllDiagrams();
    if (isStale()) return;
    await this._picturesArrived(isStale);
    if (isStale()) return;
    await this._steps.rendered(); // Why: The user can close an editor during the wait, and its block is drawn after that.
  }

  /**
   * Why: The next print may be the browser's own (Ctrl+P, its menu), where the user chooses the paper (PB-8).
   * @purity non-pure
   */
  _startPrint() {
    if (!this._isOwnPrint) this._leavePaperToUser();
    this._isOwnPrint = false;
  }

  /** @purity non-pure */
  _leavePaperToUser() {
    this._isOwnPrint = false;
    this._paper.textContent = "";
  }

  /**
   * Summary: The method shall settle when every picture that the paper shows has arrived or failed, or when the wait is stale.
   * Why: The browser gets a lazy image only when it comes near the screen, so the ones far away are asked for here.
   * @purity non-pure
   */
  async _picturesArrived(isStale: () => boolean): Promise<void> {
    const lazy = this._missingImages().filter((img) => img.loading === "lazy");
    const back = lazy.map((img) => holdAttribute(img, "loading"));
    for (const img of lazy) img.loading = "eager";
    while (!isStale() && this._arePicturesMissing()) await new Promise((go) => setTimeout(go, LOOK_EVERY_MS));
    for (const step of back) step();
  }
}

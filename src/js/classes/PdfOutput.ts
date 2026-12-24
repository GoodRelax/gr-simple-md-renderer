import { CONFIG } from "../config.ts";
import { holdAttribute } from "../heldAttribute.ts";
import { whenPrintEnds } from "../printEnd.ts";
import { errorNameForLog } from "../textTransforms.ts";
import NearView from "./NearView.ts";

const LOOK_EVERY_MS = 50;
// Why: A diagram that waits here needs its library or an answer of the PlantUML server; one that waits for the user's consent has another class.
const LOADING_SELECTOR = ".mermaid-loading, .plantuml-loading";

/** @purity pure */
const pageRule = (size: string) => `@page { size: ${size}; }`;

/** Summary: The type shall hold what the class asks of the application; takeEditsIn settles with false when an edit stays open. */
type PrintSteps = {
  takeEditsIn: () => Promise<boolean>;
  documentText: () => string;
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
   * @param waitLimitMs - how long the pictures of the document may hold the print window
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

  /**
   * Spec: INV-116 (4).
   * Summary: The method shall open the window when the document is ready, on the paper chosen last, and not at all when another document came or an edit stayed open.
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
   * Why: The user can open a block or another document while the pictures arrive, so both are looked at again right before the window opens.
   * @returns true: the whole document is ready for the paper
   * @purity non-pure
   */
  async _prepare(): Promise<boolean> {
    if (!(await this._steps.takeEditsIn())) return false;
    const chosen = this._steps.shownDocument();
    for (;;) {
      await this._steps.rendered();
      await this._steps.drawAllDiagrams();
      await this._picturesArrived();
      if (this._steps.shownDocument() !== chosen) return false;
      const waitedFor = this._steps.documentText();
      if (!(await this._steps.takeEditsIn())) return false;
      if (this._steps.documentText() === waitedFor) break;
    }
    await this._steps.rendered(); // Why: A block that was open without a change shows its own content again.
    return true;
  }

  /**
   * Spec: 5.24.7.
   * Summary: The method shall return the width of the text on the paper of the print that starts now.
   * Why: No page can read the paper that the user chooses in the browser's own print window, so that one counts as the usual paper; a diagram as wide as this is whole on every wider paper too.
   * @purity semi-pure-mutable
   */
  textWidthPx(): number {
    return CONFIG.print.textWidthPx[this._paper.textContent === "" ? CONFIG.print.usualPaper : this._size];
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
   * Summary: The method shall settle when every picture that the paper shows has arrived or failed, or when the time is over.
   * Why: The browser gets a lazy image only when it comes near the screen, so the ones far away are asked for here.
   * @purity non-pure
   */
  async _picturesArrived(): Promise<void> {
    const lazy = this._missingImages().filter((img) => img.loading === "lazy");
    const back = lazy.map((img) => holdAttribute(img, "loading"));
    for (const img of lazy) img.loading = "eager";
    const end = performance.now() + this._waitLimitMs;
    while (this._arePicturesMissing() && performance.now() < end) await new Promise((go) => setTimeout(go, LOOK_EVERY_MS));
    for (const step of back) step();
  }

  /** @purity semi-pure-mutable */
  _missingImages(): HTMLImageElement[] {
    return [...this._preview.querySelectorAll("img")].filter((img) => !img.complete && NearView.isRendered(img));
  }

  /** @purity semi-pure-mutable */
  _arePicturesMissing(): boolean {
    return this._missingImages().length > 0 || [...this._preview.querySelectorAll(LOADING_SELECTOR)].some(NearView.isRendered);
  }
}

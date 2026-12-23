import NearView from "./NearView.ts";

const LOOK_EVERY_MS = 50;
// Why: A diagram that waits here needs an image or an answer of the PlantUML server; one that waits for the user's consent has another class.
const LOADING_SELECTOR = ".mermaid-loading, .plantuml-loading";

type DrawingSteps = {
  rendered: () => Promise<void>;
  drawAllDiagrams: () => Promise<void>;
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
  declare _steps: DrawingSteps;
  declare _paper: HTMLStyleElement;
  declare _isWaiting: boolean;

  /**
   * @param waitLimitMs - how long the pictures of the document may hold the print window
   * @purity non-pure
   */
  constructor(win: Window, preview: HTMLElement, waitLimitMs: number, steps: DrawingSteps) {
    this._win = win;
    this._preview = preview;
    this._waitLimitMs = waitLimitMs;
    this._steps = steps;
    this._isWaiting = false;
    this._paper = win.document.head.appendChild(win.document.createElement("style"));
    // Why: The next print may be the browser's own (Ctrl+P), where the user chooses the paper (PB-8).
    win.addEventListener("afterprint", () => this._setPaper(null));
  }

  /**
   * Spec: INV-116 (4).
   * @param size - as the CSS descriptor size names it, e.g. "A4 landscape"
   * @purity non-pure
   */
  async print(size: string): Promise<void> {
    if (this._isWaiting) return; // Why: The first press opens the window soon, and a second window would follow it.
    this._isWaiting = true;
    try {
      await this._steps.rendered();
      await this._steps.drawAllDiagrams();
      await this._picturesArrived();
    } finally {
      this._isWaiting = false;
    }
    this._setPaper(size);
    this._win.print();
  }

  /** @purity non-pure */
  _setPaper(size: string | null) {
    this._paper.textContent = size === null ? "" : `@page { size: ${size}; }`;
  }

  /**
   * Summary: The method shall settle when every picture of the document has arrived or failed, or when the time is over.
   * @purity non-pure
   */
  async _picturesArrived(): Promise<void> {
    const end = performance.now() + this._waitLimitMs;
    while (this._arePicturesMissing() && performance.now() < end) await new Promise((go) => setTimeout(go, LOOK_EVERY_MS));
  }

  /** @purity semi-pure-mutable */
  _arePicturesMissing(): boolean {
    const isImageMissing = [...this._preview.querySelectorAll("img")].some((img) => !img.complete);
    return isImageMissing || [...this._preview.querySelectorAll(LOADING_SELECTOR)].some(NearView.isRendered);
  }
}

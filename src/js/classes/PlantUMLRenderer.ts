import DiagramRenderer from "./DiagramRenderer.ts";
import { CONFIG } from "../config.ts";
import { replaceCodeBlock, queryAllIn } from "../utils.ts";
import { errorNameForLog } from "../textTransforms.ts";

export type PlantUmlEncoder = { encode(text: string): string };
type PendingEntry = { code: string; theme: string };
type WaitingEntry = { code: string; theme: string; later: "consent" | "render" };

const PLANTUML_SELECTOR = "code.language-plantuml, code.language-puml";

/**
 * @purity pure
 * @param keepRender - theme -> sources
 */
function isKeptForRender(keepRender: Map<string, Set<string>> | null, code: string, theme: string): boolean {
  return keepRender?.get(theme)?.has(code) ?? false;
}

export default class PlantUMLRenderer extends DiagramRenderer {
  declare preview: HTMLElement;
  declare encoder: PlantUmlEncoder | null;
  declare _pending: WeakMap<Element, PendingEntry>;
  declare _waiting: WeakMap<Element, WaitingEntry>;

  /**
   * Spec: 11-g, INV-81 (3).
   * Why: Owner ruling AQ7: the encoder is then ready or failed, never awaited.
   * Summary: Before that (loading), hold() shows "Loading diagram..." and runWaiting() deals with those boxes once, in answering (its one dialog comes before the page is settled).
   * @param plantumlEncoder - null until the encoder has run (useLibrary)
   * @purity non-pure
   */
  constructor(preview: HTMLElement, plantumlEncoder: PlantUmlEncoder | null) {
    super();
    this.preview = preview;
    this.encoder = plantumlEncoder;
    // Spec: INV-23.
    // Why: Only the placeholders created here ({ code, theme }) are in this map, so a
    // user-written .plantuml-pending element is never taken for one and never sends.
    this._pending = new WeakMap();
    // Why: Only the loading boxes made by hold() ({ code, theme, later: "consent" | "render" })
    // are in this map, so a user-written .plantuml-loading element is not taken for one.
    this._waiting = new WeakMap();
  }

  /**
   * Spec: INV-02, INV-23, 11-g.
   * Summary: Mode "consent" (full render) asks one confirm, then sends, and mode "placeholder" (partial render after an edit) sends nothing and shows a pending box with a [Render] button instead, and without the encoder every block shows the encoding error with no dialog.
   * Why: Diagrams in keepRender keep waiting for [Render] in any mode, because a KaTeX redraw of a committed block must not send them.
   * @purity non-pure
   */
  async render(
    theme: string,
    root: ParentNode | ParentNode[] = this.preview,
    mode: "consent" | "placeholder" = "consent",
    keepRender: Map<string, Set<string>> | null = null,
  ) {
    try {
      const blocks = queryAllIn(root, PLANTUML_SELECTOR) as HTMLElement[];
      if (blocks.length === 0) return;

      if (!this.encoder) {
        for (const block of blocks) replaceCodeBlock(block, this._encodingFailedElement());
        return;
      }

      const asked = [];
      for (const block of blocks) {
        if (mode === "placeholder" || isKeptForRender(keepRender, block.textContent, theme)) {
          replaceCodeBlock(block, this.createPendingElement(block.textContent, theme));
        } else {
          asked.push(block);
        }
      }
      if (asked.length === 0) return;

      if (!this.askConsent()) {
        /** @purity non-pure */
        asked.forEach((block) => replaceCodeBlock(block, this._canceledElement()));
        return;
      }
      await Promise.allSettled(asked.map((block) => this._send(block, block.textContent, theme)));
    } catch (error) {
      console.error("PlantUML rendering error:", errorNameForLog(error));
    }
  }

  /**
   * Spec: 11-g, INV-23, INV-02.
   * Summary: Each PlantUML block under root shows "Loading diagram..." (no dialog, nothing sent, not awaited), and the box remembers its source, theme and what comes later: the dialog ("consent") or a [Render] box ("placeholder").
   * Why: A diagram in keepRender stays a [Render] one, so the redraw after KaTeX never turns a committed diagram into one the dialog sends.
   * @purity non-pure
   */
  hold(
    theme: string,
    root: ParentNode | ParentNode[] = this.preview,
    mode: "consent" | "placeholder" = "consent",
    keepRender: Map<string, Set<string>> | null = null,
  ) {
    for (const block of queryAllIn(root, PLANTUML_SELECTOR) as HTMLElement[]) {
      const code = block.textContent;
      const later = mode === "placeholder" || isKeptForRender(keepRender, code, theme) ? "render" : "consent";
      const box = document.createElement("div");
      box.className = "plantuml-loading";
      box.textContent = CONFIG.messages.diagram.loading;
      this._waiting.set(box, { code, theme, later });
      replaceCodeBlock(block, box);
    }
  }

  /**
   * Why: It is read before a KaTeX redraw, because the redraw replaces the blocks of the boxes.
   * @returns theme -> sources
   * @purity semi-pure-mutable
   */
  heldForRender(): Map<string, Set<string>> {
    const kept: Map<string, Set<string>> = new Map();
    /** @purity non-pure */
    const keep = ({ code, theme }: PendingEntry) => {
      if (!kept.has(theme)) kept.set(theme, new Set());
      (kept.get(theme) as Set<string>).add(code);
    };
    for (const box of this.preview.querySelectorAll(".plantuml-loading")) {
      const entry = this._waiting.get(box);
      if (entry?.later === "render") keep(entry);
    }
    for (const box of this.preview.querySelectorAll(".plantuml-pending")) {
      const entry = this._pending.get(box);
      if (entry) keep(entry);
    }
    return kept;
  }

  /**
   * Spec: 11-g, INV-03, INV-23.
   * Summary: The "consent" boxes get one dialog (OK sends them, Cancel shows "not sent") and the "render" ones become [Render] boxes, and without the encoder every box shows the encoding error with no dialog; the boxes are taken, the dialog asked and the requests started before the first await.
   * @returns false when no held box was there
   * @purity non-pure
   */
  async runWaiting(): Promise<boolean> {
    const boxes = this._waitingBoxes();
    if (boxes.length === 0) return false;
    const asked = this._releaseHeld(boxes, "consent");
    if (asked.length === 0) return true;
    if (!this.askConsent()) {
      for (const { box } of asked) box.replaceWith(this._canceledElement());
      return true;
    }
    await Promise.allSettled(asked.map(({ box, code, theme }) => this._send(box, code, theme)));
    return true;
  }

  /**
   * Spec: INV-23.
   * Summary: Without the encoder each box shows the encoding error, otherwise a "render" box becomes a [Render] box, and so does a "consent" box when consentBoxes is "render", while with "consent" those boxes are left in place and returned, to be asked about.
   * Why: runWaiting() and turnHeldToRender() share it, so the rules for the boxes are in one place.
   * @param boxes - from _waitingBoxes()
   * @param consentBoxes - what the "consent" boxes wait for now
   * @returns the boxes still to be asked about
   * @purity non-pure
   */
  _releaseHeld(boxes: HTMLElement[], consentBoxes: "consent" | "render"): { box: HTMLElement; code: string; theme: string }[] {
    const asked: { box: HTMLElement; code: string; theme: string }[] = [];
    for (const box of boxes) {
      const { code, theme, later } = this._waiting.get(box) as WaitingEntry;
      this._waiting.delete(box);
      if (!this.encoder) box.replaceWith(this._encodingFailedElement());
      else if (later === "consent" && consentBoxes === "consent") asked.push({ box, code, theme });
      else box.replaceWith(this.createPendingElement(code, theme));
    }
    return asked;
  }

  /**
   * Summary: User-written .plantuml-loading elements are not among the held boxes.
   * @purity semi-pure-mutable
   */
  _waitingBoxes(): HTMLElement[] {
    return ([...this.preview.querySelectorAll(".plantuml-loading")] as HTMLElement[]).filter((box) => this._waiting.has(box));
  }

  /**
   * Spec: 11-g, INV-23.
   * Summary: Without the encoder it shows the encoding error.
   * Why: A held box that an editor had kept aside missed runWaiting(), so it becomes a [Render] box without a dialog.
   * @purity non-pure
   */
  turnHeldToRender() {
    this._releaseHeld(this._waitingBoxes(), "render");
  }

  /** @purity non-pure */
  useLibrary(name: string, library: PlantUmlEncoder) {
    if (name === "plantuml") this.encoder = library;
  }

  /**
   * Why: This is the only place that makes the server's image.
   * Summary: A code block, with its <pre>, or a box is replaced by the diagram.
   * @purity non-pure
   */
  _send(target: HTMLElement, code: string, theme: string): Promise<boolean> {
    let img;
    try {
      img = this.createImage(this.applyTheme(code, theme));
    } catch (error) {
      console.error("PlantUML encoding error:", errorNameForLog(error));
      replaceCodeBlock(target, this._encodingFailedElement());
      return Promise.resolve(false);
    }
    replaceCodeBlock(target, this.createWrapper(img));
    return this.waitForImageLoad(img, CONFIG.plantuml.imageLoadTimeout);
  }

  /** @purity non-pure */
  _canceledElement(): HTMLDivElement {
    return this.createErrorElement(CONFIG.messages.plantuml.canceled);
  }

  /** @purity non-pure */
  _encodingFailedElement(): HTMLDivElement {
    return this.createErrorElement(CONFIG.messages.plantuml.encodingFailed);
  }

  /**
   * Spec: CON-04, INV-02.
   * @returns true when the user allows sending
   * @purity non-pure
   */
  askConsent(): boolean {
    return window.confirm(CONFIG.messages.plantuml.consent);
  }

  /**
   * Spec: INV-23.
   * @purity non-pure
   */
  createPendingElement(code: string, theme: string): HTMLDivElement {
    const box = document.createElement("div");
    box.className = "plantuml-pending";
    const label = document.createElement("span");
    label.textContent = CONFIG.messages.edit.plantumlPending;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = CONFIG.messages.edit.plantumlRenderButton;
    button.addEventListener("click", () => this.renderPending(box, theme));
    box.append(label, " ", button);
    this._pending.set(box, { code, theme });
    return box;
  }

  /**
   * Spec: INV-23, INV-02.
   * Summary: The dialog and the image request start synchronously, inside the click; Cancel keeps the box, and without the encoder (it could not run) the box shows the encoding error, with no dialog.
   * @purity non-pure
   */
  renderPending(placeholder: HTMLElement, theme?: string): Promise<boolean> {
    const entry = this._pending.get(placeholder);
    if (!entry || !placeholder.isConnected) return Promise.resolve(false);
    if (!this.encoder) {
      this._pending.delete(placeholder);
      placeholder.replaceWith(this._encodingFailedElement());
      return Promise.resolve(false);
    }
    if (!this.askConsent()) return Promise.resolve(false);
    this._pending.delete(placeholder);
    return this._send(placeholder, entry.code, theme ?? entry.theme);
  }

  /** @purity semi-pure-immutable */
  applyTheme(code: string, theme: string): string {
    if (theme === "dark" && !code.includes("!theme")) {
      return code.replace(
        /(@start\w+.*)/i,
        `$1\n!theme ${CONFIG.plantuml.darkTheme}`,
      );
    }
    return code;
  }

  /** @purity non-pure */
  createImage(code: string): HTMLImageElement {
    const encoded = (this.encoder as PlantUmlEncoder).encode(code);
    const img = document.createElement("img");
    img.src = `${CONFIG.plantuml.serverUrl}${encoded}`;
    img.alt = CONFIG.messages.plantuml.diagramAlt;
    img.className = "plantuml-diagram";
    img.title = CONFIG.messages.diagram.tooltip;
    img.style.maxWidth = "100%";
    return img;
  }

  /** @purity non-pure */
  createWrapper(img: HTMLImageElement): HTMLDivElement {
    const wrapper = document.createElement("div");
    wrapper.className = "plantuml-wrapper";
    wrapper.appendChild(img);
    return wrapper;
  }

  /**
   * @param timeout - ms
   * @purity non-pure
   */
  async waitForImageLoad(img: HTMLImageElement, timeout: number): Promise<boolean> {
    /** @purity non-pure */
    return new Promise((resolve) => {
      /** @purity non-pure */
      const timer = setTimeout(() => {
        const errorDiv = this.createErrorElement(
          CONFIG.messages.plantuml.timeout(timeout / 1000),
        );
        img.replaceWith(errorDiv);
        resolve(false);
      }, timeout);

      /** @purity non-pure */
      img.onload = () => {
        clearTimeout(timer);
        resolve(true);
      };

      /** @purity non-pure */
      img.onerror = () => {
        clearTimeout(timer);
        const errorDiv = this.createErrorElement(
          CONFIG.messages.plantuml.serverError,
        );
        img.replaceWith(errorDiv);
        resolve(false);
      };
    });
  }

  /** @purity semi-pure-immutable */
  createErrorElement(message: string): HTMLDivElement {
    const div = document.createElement("div");
    div.className = "plantuml-error";
    div.textContent = message;
    return div;
  }
}

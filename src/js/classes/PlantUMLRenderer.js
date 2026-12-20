import DiagramRenderer from "./DiagramRenderer.js";
import { CONFIG } from "../config.js";
import { replaceCodeBlock, queryAllIn } from "../utils.js";
import { errorNameForLog } from "../textTransforms.js";

/** @typedef {{encode(text: string): string}} PlantUmlEncoder */
/** @typedef {{code: string, theme: string}} PendingEntry */
/** @typedef {{code: string, theme: string, later: "consent"|"render"}} WaitingEntry */

const PLANTUML_SELECTOR = "code.language-plantuml, code.language-puml";

/**
 * @purity pure
 * @param {Map<string, Set<string>>|null} keepRender - theme -> sources
 * @param {string} code
 * @param {string} theme
 * @returns {boolean}
 */
function isKeptForRender(keepRender, code, theme) {
  return keepRender?.get(theme)?.has(code) ?? false;
}

export default class PlantUMLRenderer extends DiagramRenderer {
  /**
   * Spec: 11-g, INV-81 (3).
   * Why: PlantUML is drawn only after the four libraries are settled (owner ruling AQ7), so the encoder is then ready or failed, never awaited.
   * Summary: While the page is loading, hold() shall show "Loading diagram...", and runWaiting() deals with those boxes once, in answering (its one dialog comes before the page is settled).
   * @param {HTMLElement} preview
   * @param {PlantUmlEncoder|null} plantumlEncoder - null until the encoder has run (useLibrary)
   * @purity non-pure
   */
  constructor(preview, plantumlEncoder) {
    super();
    this.preview = preview;
    this.encoder = plantumlEncoder;
    // Spec: INV-23.
    // Why: Only the placeholders created here ({ code, theme }) are in this map, so a
    // user-written .plantuml-pending element is never taken for one and never sends.
    /** @type {WeakMap<Element, PendingEntry>} */
    this._pending = new WeakMap();
    // Why: Only the loading boxes made by hold() ({ code, theme, later: "consent" | "render" })
    // are in this map, so a user-written .plantuml-loading element is not taken for one.
    /** @type {WeakMap<Element, WaitingEntry>} */
    this._waiting = new WeakMap();
  }

  /**
   * Spec: INV-02, INV-23, 11-g.
   * Summary: In mode "consent" (full render) the method shall ask one confirm and then send, and in mode "placeholder" (partial render after an edit) it sends nothing and shows a [Render] box, while without the encoder every block shows the encoding error with no dialog.
   * Why: Diagrams in keepRender keep waiting for [Render] in any mode, because a KaTeX redraw of a committed block must not send them.
   * @param {string} theme
   * @param {ParentNode|ParentNode[]} [root]
   * @param {"consent"|"placeholder"} [mode]
   * @param {Map<string, Set<string>>|null} [keepRender]
   * @purity non-pure
   */
  async render(theme, root = this.preview, mode = "consent", keepRender = null) {
    try {
      const blocks = /** @type {HTMLElement[]} */ (queryAllIn(root, PLANTUML_SELECTOR));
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
   * Summary: The method shall show "Loading diagram..." for each PlantUML block under root (no dialog, nothing sent, not awaited), in a box that remembers its source, theme and what comes later: the dialog ("consent") or a [Render] box ("placeholder").
   * Why: A diagram in keepRender stays a [Render] one, so the redraw after KaTeX never turns a committed diagram into one the dialog sends.
   * @param {string} theme
   * @param {ParentNode|ParentNode[]} [root]
   * @param {"consent"|"placeholder"} [mode]
   * @param {Map<string, Set<string>>|null} [keepRender]
   * @purity non-pure
   */
  hold(theme, root = this.preview, mode = "consent", keepRender = null) {
    for (const block of /** @type {HTMLElement[]} */ (queryAllIn(root, PLANTUML_SELECTOR))) {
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
   * Why: The diagrams that wait for [Render] are read before a KaTeX redraw, because the redraw replaces their blocks.
   * @returns {Map<string, Set<string>>} theme -> sources
   * @purity semi-pure-mutable
   */
  heldForRender() {
    /** @type {Map<string, Set<string>>} */
    const kept = new Map();
    /**
     * @purity non-pure
     * @param {PendingEntry} entry
     */
    const keep = ({ code, theme }) => {
      if (!kept.has(theme)) kept.set(theme, new Set());
      /** @type {Set<string>} */ (kept.get(theme)).add(code);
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
   * Summary: The method shall take the boxes, ask one dialog for the "consent" ones (OK sends them, Cancel shows "not sent") and start the requests before the first await, turn the "render" ones into [Render] boxes, and without the encoder show the encoding error in every box with no dialog.
   * @returns {Promise<boolean>} false when no held box was there
   * @purity non-pure
   */
  async runWaiting() {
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
   * Summary: The method shall turn a "render" box into a [Render] box, and so a "consent" box when consentBoxes is "render", return the "consent" boxes left in place otherwise, to be asked about, and without the encoder show the encoding error in each box.
   * Why: runWaiting() and turnHeldToRender() share it, so the rules for the boxes are in one place.
   * @param {HTMLElement[]} boxes - from _waitingBoxes()
   * @param {"consent"|"render"} consentBoxes - what the "consent" boxes wait for now
   * @returns {{box: HTMLElement, code: string, theme: string}[]} the boxes still to be asked about
   * @purity non-pure
   */
  _releaseHeld(boxes, consentBoxes) {
    /** @type {{box: HTMLElement, code: string, theme: string}[]} */
    const asked = [];
    for (const box of boxes) {
      const { code, theme, later } = /** @type {WaitingEntry} */ (this._waiting.get(box));
      this._waiting.delete(box);
      if (!this.encoder) box.replaceWith(this._encodingFailedElement());
      else if (later === "consent" && consentBoxes === "consent") asked.push({ box, code, theme });
      else box.replaceWith(this.createPendingElement(code, theme));
    }
    return asked;
  }

  /**
   * Summary: The method shall leave user-written .plantuml-loading elements out.
   * @returns {HTMLElement[]}
   * @purity semi-pure-mutable
   */
  _waitingBoxes() {
    return /** @type {HTMLElement[]} */ ([...this.preview.querySelectorAll(".plantuml-loading")]).filter((box) => this._waiting.has(box));
  }

  /**
   * Spec: 11-g, INV-23.
   * Why: A held box that an editor had kept aside missed runWaiting(), so it becomes a [Render] box without a dialog.
   * Summary: Without the encoder, the method shall show the encoding error in the box.
   * @purity non-pure
   */
  turnHeldToRender() {
    this._releaseHeld(this._waitingBoxes(), "render");
  }

  /**
   * @param {string} name
   * @param {PlantUmlEncoder} library
   * @purity non-pure
   */
  useLibrary(name, library) {
    if (name === "plantuml") this.encoder = library;
  }

  /**
   * Why: This is the only place that makes the server's image, so every caller must have the user's consent for the diagram first.
   * Summary: The method shall put the diagram in place of target, which is a code block (with its <pre>) or a box.
   * @param {HTMLElement} target
   * @param {string} code
   * @param {string} theme
   * @returns {Promise<boolean>}
   * @purity non-pure
   */
  _send(target, code, theme) {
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

  /**
   * @returns {HTMLDivElement}
   * @purity non-pure
   */
  _canceledElement() {
    return this.createErrorElement(CONFIG.messages.plantuml.canceled);
  }

  /**
   * @returns {HTMLDivElement}
   * @purity non-pure
   */
  _encodingFailedElement() {
    return this.createErrorElement(CONFIG.messages.plantuml.encodingFailed);
  }

  /**
   * Spec: CON-04, INV-02.
   * @returns {boolean} true when the user allows sending
   * @purity non-pure
   */
  askConsent() {
    return window.confirm(CONFIG.messages.plantuml.consent);
  }

  /**
   * Spec: INV-23.
   * @param {string} code
   * @param {string} theme
   * @returns {HTMLDivElement}
   * @purity non-pure
   */
  createPendingElement(code, theme) {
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
   * Summary: The method shall start the dialog and the image request synchronously, inside the click, keep the box on Cancel, and without the encoder (it could not run) show the encoding error with no dialog.
   * @param {HTMLElement} placeholder
   * @param {string} [theme]
   * @returns {Promise<boolean>}
   * @purity non-pure
   */
  renderPending(placeholder, theme) {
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

  /**
   * @param {string} code
   * @param {string} theme
   * @returns {string}
   * @purity semi-pure-immutable
   */
  applyTheme(code, theme) {
    if (theme === "dark" && !code.includes("!theme")) {
      return code.replace(
        /(@start\w+.*)/i,
        `$1\n!theme ${CONFIG.plantuml.darkTheme}`,
      );
    }
    return code;
  }

  /**
   * @param {string} code
   * @returns {HTMLImageElement}
   * @purity non-pure
   */
  createImage(code) {
    const encoded = /** @type {PlantUmlEncoder} */ (this.encoder).encode(code);
    const img = document.createElement("img");
    img.src = `${CONFIG.plantuml.serverUrl}${encoded}`;
    img.alt = CONFIG.messages.plantuml.diagramAlt;
    img.className = "plantuml-diagram";
    img.title = CONFIG.messages.diagram.tooltip;
    img.style.maxWidth = "100%";
    return img;
  }

  /**
   * @param {HTMLImageElement} img
   * @returns {HTMLDivElement}
   * @purity non-pure
   */
  createWrapper(img) {
    const wrapper = document.createElement("div");
    wrapper.className = "plantuml-wrapper";
    wrapper.appendChild(img);
    return wrapper;
  }

  /**
   * @param {HTMLImageElement} img
   * @param {number} timeout ms
   * @returns {Promise<boolean>}
   * @purity non-pure
   */
  async waitForImageLoad(img, timeout) {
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

  /**
   * @param {string} message
   * @returns {HTMLDivElement}
   * @purity semi-pure-immutable
   */
  createErrorElement(message) {
    const div = document.createElement("div");
    div.className = "plantuml-error";
    div.textContent = message;
    return div;
  }
}

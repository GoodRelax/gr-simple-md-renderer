import { CONFIG } from "../config.ts";
import { attemptEach } from "../attemptEach.ts";
import { placeIn, replaceCodeBlock, queryAllIn } from "../utils.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { clearMediaHeight, movePlantUmlHeight, PLANTUML_BOX_SELECTOR, PLANTUML_SELECTOR } from "../domMediaHeights.ts";
import type { DiagramFormat, DiagramSource, PlantUmlDrawingPort, SentDiagram } from "../consentPorts.ts";
import type { PlantUmlEncoderPort } from "../libraryPorts.ts";
import type { LibraryTakerPort } from "../renderingPorts.ts";

export default class PlantUMLRenderer implements PlantUmlDrawingPort, LibraryTakerPort {
  declare preview: HTMLElement;
  declare encoder: PlantUmlEncoderPort | null;

  /**
   * Spec: 11-g, INV-81 (3).
   * Why: PlantUML is drawn only after the four libraries are settled (owner ruling AQ7), so the encoder is then ready or failed, never awaited.
   * @param encoder - null until the encoder has run (useLibrary)
   * @purity non-pure
   */
  constructor(preview: HTMLElement, encoder: PlantUmlEncoderPort | null) {
    this.preview = preview;
    this.encoder = encoder;
  }

  // Section: semi-pure-immutable

  /** @purity semi-pure-immutable */
  _addThemeLine(code: string, theme: string): string {
    if (theme === "dark" && !code.includes("!theme")) {
      return code.replace(
        /(@start\w+.*)/i,
        `$1\n!theme ${CONFIG.plantuml.darkTheme}`,
      );
    }
    return code;
  }

  /** @purity semi-pure-immutable */
  _createErrorElement(message: string): HTMLDivElement {
    const div = document.createElement("div");
    div.className = "plantuml-error";
    div.textContent = message;
    return div;
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  canEncode(): boolean {
    return Boolean(this.encoder);
  }

  /** @purity semi-pure-mutable */
  sourcesIn(root: ParentNode | ParentNode[] = this.preview): DiagramSource[] {
    return queryAllIn(root, PLANTUML_SELECTOR).map((place) => ({ place, code: place.textContent }));
  }

  /** @purity semi-pure-mutable */
  boxesOf(kind: "loading" | "unsent"): HTMLElement[] {
    return [...this.preview.querySelectorAll<HTMLElement>(kind === "loading" ? ".plantuml-loading" : ".plantuml-pending")];
  }

  /** @purity semi-pure-mutable */
  isOnPage(box: HTMLElement): boolean {
    return box.isConnected;
  }

  /** @purity semi-pure-mutable */
  positionOf(place: HTMLElement | null): string {
    return placeIn(this.preview, PLANTUML_BOX_SELECTOR, place);
  }

  // Section: non-pure

  /** @purity non-pure */
  useLibrary(name: string, library: PlantUmlEncoderPort) {
    if (name === "plantuml") this.encoder = library;
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  showLoading(place: HTMLElement): HTMLElement {
    const box = document.createElement("div");
    box.className = "plantuml-loading";
    box.textContent = CONFIG.messages.diagram.loading;
    this._put(place, box);
    return box;
  }

  /**
   * Spec: INV-23.
   * @purity non-pure
   */
  showRenderBox(place: HTMLElement, press: (box: HTMLElement) => void): HTMLElement {
    const box = document.createElement("div");
    box.className = "plantuml-pending";
    const label = document.createElement("span");
    label.textContent = CONFIG.messages.edit.plantumlPending;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = CONFIG.messages.edit.plantumlRenderButton;
    button.addEventListener("click", () => press(box));
    box.append(label, " ", button);
    this._put(place, box);
    return box;
  }

  /**
   * Spec: INV-03.
   * @purity non-pure
   */
  showNotSent(place: HTMLElement) {
    this._put(place, this._createErrorElement(CONFIG.messages.plantuml.canceled));
  }

  /** @purity non-pure */
  showEncodingFailed(place: HTMLElement) {
    this._put(place, this._createErrorElement(CONFIG.messages.plantuml.encodingFailed));
  }

  /**
   * Why: Only this method and refetchDiagram() call the server, so every caller must have the user's consent for the diagram first.
   * Summary: The method shall put the diagram in place of a code block (with its <pre>) or of a box.
   * @purity non-pure
   */
  send(place: HTMLElement, code: string, theme: string): SentDiagram {
    let img;
    try {
      img = this._createImage(this._addThemeLine(code, theme));
    } catch (error) {
      const where = this.positionOf(place);
      console.error(`PlantUML encoding of diagram ${where} failed:`, errorNameForLog(error));
      this._put(place, this._createErrorElement(CONFIG.messages.plantuml.encodingFailed));
      return { box: null, hasImage: Promise.resolve(false) };
    }
    const box = this._createWrapper(img);
    this._put(place, box);
    return { box, hasImage: this._waitForImageLoad(box, img, CONFIG.plantuml.imageLoadTimeout) };
  }

  /**
   * Spec: INV-02 (4) and (8), FS-09.
   * @purity non-pure
   */
  async refetchDiagram(box: HTMLElement, format: DiagramFormat): Promise<Blob | null> {
    const img = box.querySelector<HTMLImageElement>("img.plantuml-diagram");
    if (!img) return null;
    const url = format === "png" ? img.src.replace("/plantuml/svg/", "/plantuml/png/") : img.src;
    const answer = await fetch(url);
    const contentType = answer.headers.get("content-type");
    // Why: The server returns a syntax-error image with HTTP 400.
    if (contentType === null || !contentType.toLowerCase().startsWith("image/")) {
      await answer.body?.cancel();
      throw new TypeError("The answer is no picture.");
    }
    const maxBytes = CONFIG.fileDrop.maxBytes;
    if (Number(answer.headers.get("content-length")) > maxBytes) {
      await answer.body?.cancel();
      throw new RangeError(`PlantUML copy response exceeds ${maxBytes} bytes.`);
    }

    const chunks = await this._readDiagramChunks(answer.body, maxBytes);
    if (format === "png") return new Blob(chunks, { type: contentType });

    const decoder = new TextDecoder("utf-8");
    const svg = chunks.map((chunk) => decoder.decode(chunk, { stream: true })).join("") + decoder.decode();
    return new Blob([svg], { type: "image/svg+xml" });
  }

  // Section: non-pure: internals

  /** @purity non-pure */
  async _readDiagramChunks(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Uint8Array<ArrayBuffer>[]> {
    if (body === null) return [];

    const reader = body.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let sizeBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return chunks;

        sizeBytes += value.byteLength;
        if (sizeBytes > maxBytes) {
          await reader.cancel();
          throw new RangeError(`PlantUML copy response exceeds ${maxBytes} bytes.`);
        }
        chunks.push(new Uint8Array(value));
      }
    } finally {
      reader.releaseLock();
    }
  }

  /**
   * Summary: The method shall put an element in place of a code block (with its <pre>) or of a box.
   * Why: A box can stand in a <pre> that the document wrote around the block, which stays.
   * @purity non-pure
   */
  _put(place: HTMLElement, element: HTMLElement) {
    movePlantUmlHeight(place, element);
    if (place.matches(PLANTUML_SELECTOR)) replaceCodeBlock(place, element);
    else place.replaceWith(element);
  }

  /** @purity non-pure */
  _createImage(code: string): HTMLImageElement {
    const encoded = (this.encoder as PlantUmlEncoderPort).encode(code);
    const img = document.createElement("img");
    img.src = `${CONFIG.plantuml.serverUrl}${encoded}`;
    img.alt = CONFIG.messages.plantuml.diagramAlt;
    img.className = "plantuml-diagram";
    img.title = CONFIG.messages.diagram.tooltip;
    img.style.maxWidth = "100%";
    return img;
  }

  /** @purity non-pure */
  _createWrapper(img: HTMLImageElement): HTMLDivElement {
    const wrapper = document.createElement("div");
    wrapper.className = "plantuml-wrapper";
    wrapper.appendChild(img);
    return wrapper;
  }

  /**
   * Spec: INV-10, INV-120 (6).
   * @param timeout - ms
   * @purity non-pure
   */
  async _waitForImageLoad(box: HTMLElement, img: HTMLImageElement, timeout: number): Promise<boolean> {
    /** @purity non-pure */
    return new Promise((resolve) => {
      /** @purity non-pure */
      const finish = (message: string | null) => {
        clearTimeout(timer);
        img.onload = null;
        img.onerror = null;
        try {
          const errors = attemptEach([
            () => message !== null && img.replaceWith(this._createErrorElement(message)),
            () => clearMediaHeight(box),
          ]);
          for (const error of errors) {
            const where = this.positionOf(box);
            console.error(`PlantUML image completion at diagram ${where} failed:`, errorNameForLog(error));
          }
        } finally {
          resolve(message === null);
        }
      };
      const timer = setTimeout(() => finish(CONFIG.messages.plantuml.timeout(timeout / 1000)), timeout);
      img.onload = () => finish(null);
      img.onerror = () => finish(CONFIG.messages.plantuml.serverError);
    });
  }
}

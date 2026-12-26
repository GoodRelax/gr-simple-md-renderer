import { CONFIG } from "../config.ts";
import { placeIn, replaceCodeBlock, queryAllIn } from "../utils.ts";
import { errorNameForLog } from "../textTransforms.ts";
import NearView from "./NearView.ts";
import type { DiagramDrawer, Drawing } from "../libraryPorts.ts";
import { GANTT_SELECTOR } from "../ganttDates.ts";
import type { MermaidDrawingPort } from "../renderingPorts.ts";

type Drawn = { box: HTMLElement; source: string; drawing: Drawing };

export default class MermaidRenderer implements MermaidDrawingPort {
  declare preview: HTMLElement;
  declare mermaid: DiagramDrawer | null;
  declare nearView: NearView | null;
  declare _loading: WeakMap<Element, string>;
  declare _isLibraryMissing: boolean;
  declare _heights: Map<string, number>;
  declare _drawnSources: WeakMap<Element, string>;

  /**
   * @param mermaid - what draws with mermaid (5.28), or null until it has run (useLibrary, INV-81)
   * @param nearView - null: every diagram is drawn at once
   * @purity non-pure
   */
  constructor(preview: HTMLElement, mermaid: DiagramDrawer | null, nearView: NearView | null = null) {
    this.preview = preview;
    this.mermaid = mermaid;
    this.nearView = nearView;
    this._heights = new Map(); // Summary: The field shall hold the height of each diagram drawn, by its source (INV-132 (2)).
    // Why: The map holds the loading boxes made here with their diagram source, so a user-written .mermaid-loading element is not in it and is never drawn.
    this._loading = new WeakMap();
    this._drawnSources = new WeakMap(); // Summary: The field shall hold the source of each box that shows its diagram.
    this._isLibraryMissing = false;
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 11-g.
   * Summary: The method shall count no user-written .mermaid-loading as a loading box made here.
   * @purity semi-pure-mutable
   */
  hasLoadingBoxes(): boolean {
    return [...this.preview.querySelectorAll(".mermaid-loading")].some((box) => this._loading.has(box));
  }

  /**
   * Spec: INV-120 (4).
   * Summary: The method shall return the heights of the diagrams on screen, in their order, for render() to keep.
   * @purity semi-pure-mutable
   */
  diagramHeights(): number[] {
    return Array.from(this.preview.querySelectorAll(".mermaid"), (box) => box.getBoundingClientRect().height);
  }

  /**
   * Spec: INV-81.
   * Summary: The method shall return ["mermaid"] when a render since the last forgetMissingLibraries drew loading boxes, and an empty list otherwise.
   * @purity semi-pure-mutable
   */
  missingLibraries(): string[] {
    return this._isLibraryMissing ? ["mermaid"] : [];
  }

  /**
   * Summary: The method shall return the boxes made here that still wait, in their order.
   * @purity semi-pure-mutable
   */
  _waitingIn(element: Element): HTMLElement[] {
    return ([...element.querySelectorAll(".mermaid-loading")] as HTMLElement[]).filter((box) => this._loading.has(box));
  }

  // Section: non-pure

  /** @purity non-pure */
  useLibrary(name: string, library: DiagramDrawer) {
    if (name === "mermaid") this.mermaid = library;
  }

  /**
   * Spec: INV-81.
   * @purity non-pure
   */
  forgetMissingLibraries() {
    this._isLibraryMissing = false;
  }

  /**
   * Spec: INV-81 (3), INV-132 (1).
   * Summary: When mermaid has run, the method shall draw the diagrams on screen.
   * @purity non-pure
   */
  async renderLoading(theme: string) {
    await this._drawShown(theme, this._waitingIn(this.preview));
  }

  /**
   * Spec: INV-81 (3), 5.28 (6).
   * @purity non-pure
   */
  showLoadFailed() {
    for (const box of this._waitingIn(this.preview)) this._letGo(box, `${CONFIG.messages.diagram.loadFailed}\n\n${this._loading.get(box)}`);
  }

  /**
   * Spec: INV-42, INV-120 (4), INV-132 (1)(2).
   * Summary: The method shall make a waiting box of each diagram under root, which is the whole preview by default and the replaced blocks in a partial render, and draw the ones on screen.
   * @param heights - from diagramHeights() before the blocks were drawn again; another number of them than of boxes is not used
   * @param onPlaced - called when the boxes have their heights, to bring the view to its place before the ones on screen are chosen
   * @purity non-pure
   */
  async render(theme: string, root: ParentNode | ParentNode[] = this.preview, heights: number[] = [], onPlaced: () => void = () => {}) {
    const blocks = queryAllIn(root, "code.language-mermaid") as HTMLElement[];
    if (root === this.preview) this._forgetOtherHeights(blocks);
    if (blocks.length === 0) return;
    const isSame = heights.length === blocks.length;
    /** @purity non-pure */
    const boxes = blocks.map((block, i) => {
      const box = this.convertCodeBlockToContainer(block);
      this._showLoading(box, isSame ? heights[i] : null);
      return box;
    });
    // Why: Mermaid has not arrived yet, so the boxes show loading, and renderLoading draws the diagrams when mermaid has run.
    if (!this.mermaid) this._isLibraryMissing = true;
    // Why: The copy buttons above the diagrams come with a MutationObserver, right after this turn, and take room too.
    await null;
    onPlaced();
    await this._drawShown(theme, boxes);
  }

  /**
   * Spec: INV-132 (1)(4).
   * Summary: The method shall draw the waiting diagrams on screen, or, without one, the nearest one, when one is near.
   * @returns false when there was none to draw
   * @purity non-pure
   */
  async drawNearest(theme: string): Promise<boolean> {
    const boxes = this.nearView?.nearest() ?? [];
    if (boxes.length === 0 || !this.mermaid) return false;
    await this._draw(theme, boxes as HTMLElement[]);
    return true;
  }

  /**
   * Spec: INV-132 (5).
   * Why: A diagram in a closed details has no size to draw with, so it waits until the details opens.
   * @returns false when no diagram shown in element waited
   * @purity non-pure
   */
  async drawIn(theme: string, element: Element): Promise<boolean> {
    const boxes = this._waitingIn(element).filter(NearView.isRendered);
    if (boxes.length === 0 || !this.mermaid) return false;
    await this._draw(theme, boxes);
    return true;
  }

  /**
   * Spec: INV-132 (6).
   * Summary: The method shall draw every waiting diagram before it returns.
   * Why: Firefox lays out the paper as soon as the events before a print have run, without the promise jobs, and a box that still waits then shows its source there (data-waiting-source, style.css).
   * @purity non-pure
   */
  async drawAll(theme: string) {
    if (!this.mermaid) return;
    await this._draw(theme, this._waitingIn(this.preview).filter(NearView.isRendered));
  }

  /**
   * Spec: INV-139, 5.24.7.
   * Summary: The method shall show the diagrams as the paper needs them before it returns: a Gantt chart as wide as the text on the paper, and each diagram in light colors when the screen is dark.
   * Why: The pictures of the screen are kept and come back as they were, with their zoom.
   * @returns the step that brings them back
   * @purity non-pure
   */
  showOnPaper(isScreenDark: boolean, textWidthPx: number): () => void {
    /** @purity semi-pure-mutable */
    const isToRedraw = (box: Element) => {
      const isOnPaper = !this._loading.has(box as HTMLElement) && NearView.isRendered(box);
      return isOnPaper && (isScreenDark || box.querySelector(GANTT_SELECTOR) !== null);
    };
    const screenWidth = parseFloat(getComputedStyle(this.preview).width);
    /** @purity semi-pure-mutable */
    const places = [...this.preview.querySelectorAll<HTMLElement>(".mermaid")].filter(isToRedraw).map((box) => ({ box, left: box.scrollLeft, top: box.scrollTop, width: textWidthPx - (screenWidth - box.getBoundingClientRect().width) }));
    const swaps: Array<() => void> = [];
    for (const { box, left, top, width } of places) {
      const screen = box.querySelector(":scope > svg");
      const paper = this._drawnForPaper(box, width);
      if (!screen || !paper) continue;
      screen.replaceWith(paper);
      /** @purity non-pure */
      const swapBack = () => {
        paper.replaceWith(screen);
        Object.assign(box, { scrollLeft: left, scrollTop: top }); // Why: The picture of the paper is not zoomed, so the box lost the place that the user moved a zoomed one to.
      };
      swaps.push(swapBack);
    }
    /** @purity non-pure */
    return () => {
      for (const swapBack of swaps) swapBack();
    };
  }

  /** @purity non-pure */
  convertCodeBlockToContainer(block: HTMLElement): HTMLElement {
    const container = document.createElement("div");
    container.className = "mermaid";
    container.textContent = block.textContent;
    container.title = CONFIG.messages.diagram.tooltip;

    replaceCodeBlock(block, container);
    return container;
  }

  /**
   * @returns null when the diagram cannot be drawn at once
   * @purity non-pure
   */
  _drawnForPaper(box: HTMLElement, width: number): Element | null {
    const source = this._drawnSources.get(box);
    if (source === undefined) return null;
    const drawing = this.mermaid?.draw(source, box, width, "light");
    if (!drawing || drawing instanceof Promise) return null;
    return drawing.content?.querySelector("svg") ?? null;
  }

  /**
   * Summary: The method shall draw the boxes that are on screen until none of them waits, and all boxes without a NearView.
   * Why: A diagram drawn lower than its waiting box brings the next one on screen, so the boxes are looked at again.
   * Why: The place is read once for all of them, because each read makes the browser work out the style of the page again (WebKit: 0.9 s with 118,000 elements).
   * @purity non-pure
   */
  async _drawShown(theme: string, boxes: HTMLElement[]) {
    const { nearView } = this;
    if (!this.mermaid || boxes.length === 0) return;
    if (!nearView) return this._draw(theme, boxes);
    /** @purity semi-pure-mutable */
    const isWaiting = (box: HTMLElement) => this._loading.has(box) && this.preview.contains(box);
    /** @purity semi-pure-mutable */
    const shown = () => boxes.filter((box) => isWaiting(box) && nearView.isShown(box));
    for (let next = shown(); next.length > 0; next = shown()) await this._draw(theme, next);
  }

  /**
   * Spec: INV-132 (3)(4), 5.28 (5)(6).
   * Summary: The method shall draw waiting boxes and put them into the page together.
   * Why: Each change of the page makes the browser work out its layout again, and the changes of one task do so once.
   * Why: A drawing is waited for only when mermaid or, for a diagram with formulas, KaTeX is not ready yet, so that drawAll() ends before it returns. The diagrams that need not wait are shown first.
   * @purity non-pure
   */
  async _draw(theme: string, boxes: HTMLElement[]) {
    /** @purity non-pure */
    const taken = boxes.filter((box) => this._loading.has(box)).map((box) => {
      const source = this._loading.get(box) as string;
      this._loading.delete(box);
      this.nearView?.unwatch(box);
      return { box, source, width: box.getBoundingClientRect().width };
    });
    const drawn: Drawn[] = [];
    const later: { box: HTMLElement; source: string; drawing: Promise<Drawing> }[] = [];
    for (const { box, source, width } of taken) {
      if (!this.preview.contains(box)) {
        this._wait(box, source); // Why: An open editor keeps a block aside, and it can come back.
        continue;
      }
      const drawing = (this.mermaid as DiagramDrawer).draw(source, box, width, theme);
      if (drawing instanceof Promise) later.push({ box, source, drawing });
      else drawn.push({ box, source, drawing });
    }
    this._show(theme, drawn);
    if (later.length > 0) await this._showLater(theme, later);
  }

  /**
   * Summary: The method shall show the drawings that had to wait, all together.
   * Why: The document can change while they wait, and a block that an open editor keeps aside can come back.
   * @purity non-pure
   */
  async _showLater(theme: string, later: { box: HTMLElement; source: string; drawing: Promise<Drawing> }[]) {
    const drawings = await Promise.all(later.map(({ drawing }) => drawing));
    const drawn = later.map(({ box, source }, index) => ({ box, source, drawing: drawings[index] }));
    for (const { box, source } of drawn) if (!this.preview.contains(box)) this._wait(box, source);
    this._show(theme, drawn.filter(({ box }) => this.preview.contains(box)));
  }

  /**
   * Spec: INV-132 (3)(7), 5.28 (4)(6).
   * Summary: The method shall put drawings into their boxes, note the heights they have now, and bring the view back to its place.
   * @purity non-pure
   */
  _show(theme: string, drawn: Drawn[]) {
    if (drawn.length === 0) return;
    const scroll = this.nearView?.scroll;
    const place = scroll?.keepPlace();
    for (const { box, source, drawing } of drawn) {
      const { content, held, error } = drawing;
      if (error) {
        const place = placeIn(this.preview, ".mermaid", box);
        console.error(`Mermaid drawing of diagram ${place} failed:`, errorNameForLog(error));
      }
      this._letGo(box, content ?? `${CONFIG.messages.diagram.drawFailed}\n\n${source}`);
      if (content) {
        box.classList.remove("mermaid-loading");
        this._drawnSources.set(box, source);
      }
      if (held) box.after(held((placeholder) => this._drawAgain(theme, box, source, placeholder)));
    }
    if (place) scroll?.returnTo(place);
    if (!scroll) return;
    for (const { box, source } of drawn) {
      const { height } = box.getBoundingClientRect();
      if (height > 0) this._heights.set(source, height);
    }
  }

  /**
   * Summary: The method shall end the waiting of a box with what it shows from now on.
   * @purity non-pure
   */
  _letGo(box: HTMLElement, content: DocumentFragment | string) {
    box.replaceChildren(content);
    box.style.minHeight = "";
    delete box.dataset.waitingSource;
  }

  /**
   * Spec: 5.28 (4).
   * Summary: When the consent has come, the method shall make a waiting box of a drawn diagram, and draw it when it is on screen or comes near.
   * @purity non-pure
   */
  _drawAgain(theme: string, box: HTMLElement, source: string, placeholder: HTMLElement) {
    placeholder.remove();
    const { height } = box.getBoundingClientRect();
    box.textContent = source;
    this._showLoading(box, height);
    void this._drawShown(theme, [box]);
  }

  /**
   * Why: The heights are kept for a reload of a changed document (INV-132 (2)), so the diagrams of another document are let go.
   * @purity non-pure
   */
  _forgetOtherHeights(blocks: HTMLElement[]) {
    const sources = new Set(blocks.map((block) => block.textContent as string));
    for (const source of this._heights.keys()) if (!sources.has(source)) this._heights.delete(source);
  }

  /**
   * Spec: INV-132 (2).
   * Why: The box shows "Loading diagram..." while it waits (owner ruling 2026-10-25), and its source is kept for the drawing.
   * Why: The attribute is what a print shows of a diagram that was not drawn in time (style.css, INV-132 (6)).
   * @param height - the height to take, or null for the one the same source had, or else a fixed one
   * @purity non-pure
   */
  _showLoading(box: HTMLElement, height: number | null) {
    const source = box.textContent as string;
    box.classList.add("mermaid-loading");
    box.textContent = CONFIG.messages.diagram.loading;
    box.dataset.waitingSource = source;
    box.style.minHeight = `${height ?? this._heights.get(source) ?? CONFIG.rendering.waitingDiagramHeightPx}px`;
    this._wait(box, source);
  }

  /** @purity non-pure */
  _wait(box: HTMLElement, source: string) {
    this._loading.set(box, source);
    this.nearView?.watch(box);
  }
}

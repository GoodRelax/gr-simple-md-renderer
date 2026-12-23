import { CONFIG } from "../config.ts";
import { placeIn, replaceCodeBlock, queryAllIn } from "../utils.ts";
import { errorNameForLog } from "../textTransforms.ts";
import NearView from "./NearView.ts";
import type { DiagramDrawer, Drawing } from "./MermaidFrame.ts";
import type { MermaidDrawingPort } from "../renderingPorts.ts";

// Summary: The constant shall be how often the drawings that are ready are shown while another one does not end.
const SHOW_EVERY_MS = 100;

type Drawn = { box: HTMLElement; source: string; drawing: Drawing };

export default class MermaidRenderer implements MermaidDrawingPort {
  declare preview: HTMLElement;
  declare mermaid: DiagramDrawer | null;
  declare nearView: NearView | null;
  declare _loading: WeakMap<Element, string>;
  declare _isLibraryMissing: boolean;
  declare _heights: Map<string, number>;

  /**
   * @param mermaid - the frame mermaid runs in (5.28), or null until it has run (useLibrary, INV-81)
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
    this._isLibraryMissing = false;
  }

  /** @purity non-pure */
  useLibrary(name: string, library: DiagramDrawer) {
    if (name === "mermaid") this.mermaid = library;
  }

  /**
   * Spec: INV-81.
   * Summary: The method shall return ["mermaid"] once when a render since the last call drew loading boxes, and an empty list otherwise.
   * @purity non-pure
   */
  takeMissingLibraries(): string[] {
    const names = this._isLibraryMissing ? ["mermaid"] : [];
    this._isLibraryMissing = false;
    return names;
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall count no user-written .mermaid-loading as a loading box made here.
   * @purity semi-pure-mutable
   */
  hasLoadingBoxes(): boolean {
    return [...this.preview.querySelectorAll(".mermaid-loading")].some((box) => this._loading.has(box));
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
   * Spec: INV-120 (4).
   * Summary: The method shall return the heights of the diagrams on screen, in their order, for render() to keep.
   * @purity semi-pure-mutable
   */
  diagramHeights(): number[] {
    return Array.from(this.preview.querySelectorAll(".mermaid"), (box) => box.getBoundingClientRect().height);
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
   * Summary: The method shall draw every waiting diagram in this task, except the ones that wait for an image.
   * Why: The browser lays out the paper before the next task, and a box that still waits then shows its source there (data-waiting-source, style.css).
   * @purity non-pure
   */
  async drawAll(theme: string) {
    if (!this.mermaid) return;
    await this._draw(theme, this._waitingIn(this.preview).filter(NearView.isRendered));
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
    const shown = () => boxes.filter((box) => this._loading.has(box) && this.preview.contains(box) && nearView.isShown(box));
    for (let next = shown(); next.length > 0; next = shown()) await this._draw(theme, next);
  }

  /**
   * Spec: INV-132 (3)(4), 5.28 (5)(6).
   * Summary: The method shall draw waiting boxes and put them into the page together, and each one that waits for an image when that has arrived, which the promise does not wait for.
   * Why: Each style element put into the page makes the browser work out the style of all of it (WebKit: 0.2 s with 100 diagrams), and those of one task do so once.
   * Why: A drawing that ends takes no task, so the timer fires only while one does not end, and then shows the ones drawn before it.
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
    const timer = setInterval(() => this._show(theme, drawn.splice(0)), SHOW_EVERY_MS);
    for (const { box, source, width } of taken) {
      if (!this.preview.contains(box)) {
        this._wait(box, source); // Why: An open editor keeps a block aside, and it can come back.
        continue;
      }
      const drawing = await (this.mermaid as DiagramDrawer).draw(source, box, width, theme);
      if (drawing.again) void drawing.again().then((last) => this._show(theme, [{ box, source, drawing: last }]));
      else drawn.push({ box, source, drawing });
    }
    clearInterval(timer);
    this._show(theme, drawn);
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
      if (content) box.classList.remove("mermaid-loading");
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
   * Summary: The method shall return the boxes made here that still wait, in their order.
   * @purity semi-pure-mutable
   */
  _waitingIn(element: Element): HTMLElement[] {
    return ([...element.querySelectorAll(".mermaid-loading")] as HTMLElement[]).filter((box) => this._loading.has(box));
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

  /** @purity non-pure */
  convertCodeBlockToContainer(block: HTMLElement): HTMLElement {
    const container = document.createElement("div");
    container.className = "mermaid";
    container.textContent = block.textContent;
    container.title = CONFIG.messages.diagram.tooltip;

    replaceCodeBlock(block, container);
    return container;
  }
}

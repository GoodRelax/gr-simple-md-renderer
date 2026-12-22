import DiagramRenderer from "./DiagramRenderer.ts";
import { CONFIG } from "../config.ts";
import { placeIn, replaceCodeBlock, queryAllIn } from "../utils.ts";
import { errorNameForLog } from "../textTransforms.ts";
import NearView from "./NearView.ts";
import type { KeptPlace } from "./ScrollMemento.ts";
import type { Mermaid as MermaidApi } from "mermaid";

// Spec: INV-132 (6).
// Summary: The classes shall mark the preview while every diagram is drawn, and the block whose diagram is drawn (style.css).
const DRAWING_ALL_CLASS = "drawing-all";
const DRAWING_CLASS = "drawing";
// Summary: The constant shall be far more turns than the largest diagram takes, and about 0.1 s of them.
const MAX_TURNS = 1_000_000;

/**
 * Spec: INV-132 (6).
 * Summary: The function shall tell whether the work ends without waiting for a task (a request, a timer), and answer in this task too.
 * Why: Work that awaits promises only goes on by one turn while this loop does, so work that did not end in so many turns waits for something else.
 * @purity non-pure
 */
async function endsInThisTask(work: Promise<void>): Promise<boolean> {
  let hasEnded = false;
  /** @purity non-pure */
  void work.then(() => {
    hasEnded = true;
  });
  for (let turn = 0; turn < MAX_TURNS && !hasEnded; turn++) await null;
  return hasEnded;
}

export default class MermaidRenderer extends DiagramRenderer {
  declare preview: HTMLElement;
  declare mermaid: MermaidApi | null;
  declare nearView: NearView | null;
  declare _loading: WeakMap<Element, string>;
  declare _missing: boolean;
  declare _heights: Map<string, number>;
  declare _drawing: Map<HTMLElement, string>;
  declare _running: Promise<void>;

  /**
   * @param mermaid - null until mermaid has run (useLibrary, INV-81)
   * @param nearView - null: every diagram is drawn at once
   * @purity non-pure
   */
  constructor(preview: HTMLElement, mermaid: MermaidApi | null, nearView: NearView | null = null) {
    super();
    this.preview = preview;
    this.mermaid = mermaid;
    this.nearView = nearView;
    this._heights = new Map(); // Summary: The field shall hold the height of each diagram drawn, by its source (INV-132 (2)).
    this._drawing = new Map(); // Summary: The field shall hold the boxes whose drawing began and has not ended, with their sources.
    this._running = Promise.resolve(); // Summary: The field shall settle when the last drawing asked for has ended (mermaid draws one after the other).
    // Why: The map holds the loading boxes made here with their diagram source, so a user-written .mermaid-loading element is not in it and is never drawn.
    this._loading = new WeakMap();
    this._missing = false;
  }

  /** @purity non-pure */
  useLibrary(name: string, library: MermaidApi) {
    if (name === "mermaid") this.mermaid = library;
  }

  /**
   * Spec: INV-81.
   * Summary: The method shall return ["mermaid"] once when a render since the last call drew loading boxes, and an empty list otherwise.
   * @purity non-pure
   */
  takeMissingLibraries(): string[] {
    const names = this._missing ? ["mermaid"] : [];
    this._missing = false;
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
   * @purity non-pure
   */
  showLoadFailed() {
    for (const box of this._waitingIn(this.preview)) {
      box.textContent = CONFIG.messages.diagram.loadFailed;
      delete box.dataset.waitingSource;
      box.style.minHeight = "";
    }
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
    if (!this.mermaid) this._missing = true;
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
   * Summary: The method shall draw every waiting diagram, and stop at one that waits for a request, unless waits is given.
   * @param waits - true: go on after such a diagram, so that all are drawn when the promise settles (not for beforeprint, which waits for nothing)
   * @purity non-pure
   */
  async drawAll(theme: string, waits = false) {
    if (!this.mermaid) return;
    do {
      await this._drawInThisTask(theme);
      if (waits) await this._running;
    } while (waits && (this._drawing.size > 0 || this._waitingIn(this.preview).some(NearView.isRendered)));
  }

  /**
   * Spec: INV-132 (6).
   * Summary: The method shall draw the waiting diagrams until one does not end in this task, with the other blocks out of the layout meanwhile, and put everything back before the task ends.
   * Why: Each diagram brings a style element, and the browser then works out the style of every element shown again (WebKit: 0.2 s with 100 diagrams), so only the block being drawn is shown, and the style elements of the drawn ones are put back at the end.
   * Why: A diagram with an image shape awaits the image. The browser lays out the paper meanwhile, so nothing may be left hidden, and mermaid draws no other diagram before that one.
   * Summary: What is not drawn then shall show its source on paper (data-waiting-source, style.css).
   * @purity non-pure
   */
  async _drawInThisTask(theme: string) {
    const styles: { svg: Element; style: Element }[] = [];
    /** @purity non-pure */
    const takeStyles = (element: Element) => {
      for (const style of element.querySelectorAll(".mermaid > svg > style:first-child")) {
        styles.push({ svg: style.parentElement as Element, style });
        style.remove();
      }
    };
    const boxes = this._waitingIn(this.preview).filter(NearView.isRendered);
    const drawn: HTMLElement[] = [];
    if (boxes.length > 0) {
      const place = this.nearView?.scroll.keepPlace();
      this.initializeMermaid(theme);
      this.preview.classList.add(DRAWING_ALL_CLASS);
      takeStyles(this.preview);
      try {
        for (const box of boxes) {
          let block: Element = box;
          while (block.parentElement !== this.preview) block = block.parentElement as Element;
          block.classList.add(DRAWING_CLASS);
          this._begin(box);
          const run = this.renderMermaid([box]);
          const hasEnded = await endsInThisTask(run);
          block.classList.remove(DRAWING_CLASS);
          if (!hasEnded) {
            /** @purity non-pure */
            this._running = run.then(() => this._end([box]));
            break;
          }
          takeStyles(block);
          drawn.push(box);
        }
      } finally {
        for (const { svg, style } of styles) svg.prepend(style);
        this.preview.classList.remove(DRAWING_ALL_CLASS);
      }
      this._end(drawn, place);
    }
    for (const [box, source] of this._drawing) box.dataset.waitingSource = source;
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
    const shown = () => boxes.filter((box) => this._loading.has(box) && nearView.isShown(box));
    for (let next = shown(); next.length > 0; next = shown()) await this._draw(theme, next);
  }

  /**
   * Spec: INV-120 (4), INV-132 (3)(7).
   * Summary: The method shall draw waiting boxes one after the other and let go of their heights together, or, when a diagram waits for a request, those of the ones drawn before it in the meantime.
   * @purity non-pure
   */
  _draw(theme: string, boxes: HTMLElement[]): Promise<void> {
    /** @purity non-pure */
    const draw = async () => {
      let drawn: HTMLElement[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      /** @purity non-pure */
      const endDrawn = () => {
        clearTimeout(timer);
        timer = undefined;
        const ended = drawn;
        drawn = [];
        if (ended.length > 0) this._end(ended);
      };
      try {
        this.initializeMermaid(theme);
      } catch (error) {
        const place = placeIn(this.preview, ".mermaid", boxes[0]);
        console.error(`Mermaid setup before diagram ${place} failed:`, errorNameForLog(error));
      }
      for (const box of boxes) {
        if (!this._loading.has(box)) continue; // Why: A print can have drawn it while an earlier one waited.
        this._begin(box);
        await this.renderMermaid([box]);
        drawn.push(box);
        timer ??= setTimeout(endDrawn, 0);
      }
      endDrawn();
    };
    this._running = draw();
    return this._running;
  }

  /**
   * Spec: INV-132 (3)(7).
   * Summary: When its drawing begins, the box shall get its source, keep its height as it is, and wait no more, also when mermaid finds an error in it.
   * Why: With a fixed height nothing outside the box moves before _end(), however long the drawing takes.
   * @purity non-pure
   */
  _begin(box: HTMLElement) {
    const source = this._loading.get(box) as string;
    this._loading.delete(box);
    this._drawing.set(box, source);
    this.nearView?.unwatch(box);
    box.classList.remove("mermaid-loading");
    delete box.dataset.waitingSource;
    box.textContent = source;
    box.style.height = box.style.minHeight;
    box.style.overflow = "hidden";
  }

  /**
   * Spec: INV-132 (3).
   * Summary: The method shall let go of the heights of drawn boxes, note the ones they have now, and bring the view back to its place.
   * @param place - read right before the heights go, unless the caller read it before it hid the blocks
   * @purity non-pure
   */
  _end(boxes: HTMLElement[], place: KeptPlace | null | undefined = this.nearView?.scroll.keepPlace()) {
    for (const box of boxes) {
      box.style.minHeight = "";
      box.style.height = "";
      box.style.overflow = "";
      delete box.dataset.waitingSource;
    }
    if (place) this.nearView?.scroll.returnTo(place);
    for (const box of boxes) {
      const height = this.nearView ? box.getBoundingClientRect().height : 0;
      if (height > 0) this._heights.set(this._drawing.get(box) as string, height);
      this._drawing.delete(box);
    }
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

  /** @purity non-pure */
  initializeMermaid(theme: string) {
    (this.mermaid as MermaidApi).initialize({
      startOnLoad: false,
      theme: theme === "dark" ? "dark" : "default",
      // Spec: CON-12, INV-19.
      // Why: Mermaid inserts labels itself (even for text measurement), out of reach of the external image gate, so <img> in labels is dropped; "style" is mermaid's own default.
      dompurifyConfig: { FORBID_TAGS: ["style", "img"] },
      // Why: The list holds mermaid's default secure keys plus dompurifyConfig, so that an %%{init}%% directive in the document cannot loosen it.
      secure: [
        "secure",
        "securityLevel",
        "startOnLoad",
        "maxTextSize",
        "suppressErrorRendering",
        "maxEdges",
        "dompurifyConfig",
      ],
    });
  }

  /**
   * @param containers - the .mermaid elements to draw
   * @purity non-pure
   */
  async renderMermaid(containers: HTMLElement[]) {
    try {
      await (this.mermaid as MermaidApi).run({
        nodes: containers,
      });
    } catch (error) {
      const place = placeIn(this.preview, ".mermaid", containers[0]);
      console.error(`Mermaid drawing of diagram ${place} failed:`, errorNameForLog(error));
    }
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
    this._loading.set(box, source);
    box.classList.add("mermaid-loading");
    box.textContent = CONFIG.messages.diagram.loading;
    box.dataset.waitingSource = source;
    box.style.minHeight = `${height ?? this._heights.get(source) ?? CONFIG.rendering.waitingDiagramHeightPx}px`;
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

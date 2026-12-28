import { CONFIG } from "../config.ts";
import { nextZoomScale, zoomStyle } from "../diagramZoom.ts";
import { zoomKeyStep } from "../keyInput.ts";

const DIAGRAM_BOXES = ".mermaid, .plantuml-wrapper";

export default class DiagramZoomController {
  declare preview: HTMLElement;
  declare scales: WeakMap<HTMLElement | SVGElement, number>;
  declare baseWidths: WeakMap<HTMLElement | SVGElement, number>;
  declare origMaxWidths: WeakMap<HTMLElement | SVGElement, string>;

  /** @purity non-pure */
  constructor(preview: HTMLElement) {
    this.preview = preview;
    this.scales = new WeakMap();
    this.baseWidths = new WeakMap();
    this.origMaxWidths = new WeakMap();
    this.setupListeners();
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  findDiagramAt(target: Element): SVGSVGElement | HTMLImageElement | HTMLElement | null {
    const mermaidContainer = target.closest(".mermaid");
    if (mermaidContainer) {
      if (mermaidContainer.classList.contains("mermaid-loading")) return null; // Spec: INV-132 (7).
      return mermaidContainer.querySelector("svg") ?? (mermaidContainer as HTMLElement);
    }
    return target.closest(".plantuml-diagram") as HTMLImageElement | null;
  }

  // Section: non-pure

  /** @purity non-pure */
  setupListeners() {
    this.preview.addEventListener(
      "wheel",
      /** @purity non-pure */
      (e) => {
        if (!e.ctrlKey) return;
        const diagram = this.findDiagramAt(e.target as Element);
        if (!diagram) return;
        e.preventDefault();
        this.zoom(diagram, e.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );

    /** @purity non-pure */
    this.preview.addEventListener("dblclick", (e) => {
      const diagram = this.findDiagramAt(e.target as Element);
      if (!diagram) return;
      this.resetZoom(diagram);
    });
    this._listenForKeys();
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _listenForKeys() {
    /** Spec: INV-14, INV-117. @purity non-pure */
    this.preview.addEventListener("keydown", (event) => {
      const step = zoomKeyStep(event);
      const box = event.target;
      const hasFocus = box instanceof HTMLElement && box === this.preview.ownerDocument.activeElement && box.matches(DIAGRAM_BOXES);
      if (step === null || !hasFocus) return;
      const diagram = this._drawnDiagramOf(box);
      if (!diagram) return;
      event.preventDefault();
      if (step === "reset") this.resetZoom(diagram);
      else this.zoom(diagram, step === "in" ? 1 : -1);
    });
    /** Spec: INV-14, INV-117. @purity non-pure */
    this.preview.addEventListener("load", (event) => {
      if (event.target instanceof HTMLImageElement) this._updateDiagramTab(event.target.closest(DIAGRAM_BOXES));
    }, true);
    this._updateDiagramTabsIn(this.preview);
    /** Spec: INV-14, INV-117. @purity non-pure */
    const observer = new MutationObserver((records) => {
      for (const { target, addedNodes } of records) {
        if (target instanceof Element) this._updateDiagramTab(target.closest(DIAGRAM_BOXES));
        for (const node of addedNodes) {
          if (node instanceof Element && this.preview.contains(node)) this._updateDiagramTabsIn(node);
        }
      }
    });
    observer.observe(this.preview, { childList: true, subtree: true });
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _updateDiagramTabsIn(root: Element) {
    if (root.matches(DIAGRAM_BOXES)) this._updateDiagramTab(root);
    for (const box of root.querySelectorAll(DIAGRAM_BOXES)) this._updateDiagramTab(box);
  }

  /** Spec: INV-14, INV-117. @purity non-pure */
  _updateDiagramTab(box: Element | null) {
    if (!box || !this.preview.contains(box)) return;
    if (this._drawnDiagramOf(box)) box.setAttribute("tabindex", "0");
    else box.removeAttribute("tabindex");
  }

  /** Spec: INV-14, INV-117. @purity semi-pure-mutable */
  _drawnDiagramOf(box: Element): SVGSVGElement | HTMLImageElement | null {
    if (box.matches(".mermaid:not(.mermaid-loading)")) return box.querySelector(":scope > svg");
    const image = box.querySelector<HTMLImageElement>(":scope > img.plantuml-diagram");
    return image && image.naturalWidth > 0 ? image : null;
  }

  /**
   * @param direction - +1 = zoom in, -1 = zoom out
   * @purity non-pure
   */
  zoom(el: HTMLElement | SVGElement, direction: number) {
    if (!this.baseWidths.has(el)) {
      this.baseWidths.set(el, el.getBoundingClientRect().width);
      this.origMaxWidths.set(el, el.style.maxWidth);
    }

    const current = this.scales.get(el) ?? 1.0;
    const next = nextZoomScale(current, direction, CONFIG.zoom);

    this.scales.set(el, next);
    this.applyScale(el, next);
  }

  /** @purity non-pure */
  resetZoom(el: HTMLElement | SVGElement) {
    if (!this.baseWidths.has(el)) return;
    this.applyScale(el, 1.0);
    this.scales.delete(el);
    this.baseWidths.delete(el);
    this.origMaxWidths.delete(el);
  }

  /** @purity non-pure */
  applyScale(el: HTMLElement | SVGElement, scale: number) {
    const style = zoomStyle(scale, this.baseWidths.get(el) ?? null, this.origMaxWidths.get(el) ?? null, el.tagName);
    if (style) Object.assign(el.style, style);
  }
}

import { CONFIG } from "../config.ts";
import { nextZoomScale, zoomStyle } from "../diagramZoom.ts";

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

import { CONFIG } from "../config.ts";

type ZoomLimits = { step: number; min: number; max: number };
type ZoomStyle = { maxWidth: string; width: string; height: string; flexShrink: string };

/**
 * Summary: The function shall return the scale one step in or out from the current one, kept inside the limits and rounded to hundredths.
 * @param direction - +1 = zoom in, -1 = zoom out
 * @purity pure
 */
export function nextZoomScale(current: number, direction: number, limits: ZoomLimits): number {
  const raw = current + direction * limits.step;
  return Math.round(Math.max(limits.min, Math.min(limits.max, raw)) * 100) / 100;
}

/**
 * Summary: The function shall return the styles of a diagram at the scale, or null when a scale other than 1 has no base width.
 * @purity pure
 */
export function zoomStyle(
  scale: number,
  baseWidth: number | null,
  origMaxWidth: string | null,
  tagName: string,
): ZoomStyle | null {
  if (scale === 1.0) {
    return { maxWidth: origMaxWidth ?? (tagName === "IMG" ? "100%" : ""), width: "", height: "", flexShrink: "" };
  }
  if (baseWidth === null) return null;
  return { maxWidth: "none", width: `${Math.round(baseWidth * scale)}px`, height: "auto", flexShrink: "0" };
}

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

  /** @purity semi-pure-mutable */
  findDiagramAt(target: Element): SVGSVGElement | HTMLImageElement | HTMLElement | null {
    const mermaidContainer = target.closest(".mermaid");
    if (mermaidContainer) {
      if (mermaidContainer.classList.contains("mermaid-loading")) return null; // Spec: INV-132 (7).
      return mermaidContainer.querySelector("svg") ?? (mermaidContainer as HTMLElement);
    }
    return target.closest(".plantuml-diagram") as HTMLImageElement | null;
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

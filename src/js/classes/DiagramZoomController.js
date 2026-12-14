import { CONFIG } from "../config.js";

export default class DiagramZoomController {
  /**
   * @param {HTMLElement} preview
   * @purity non-pure
   */
  constructor(preview) {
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
        const diagram = this.findDiagramAt(/** @type {Element} */ (e.target));
        if (!diagram) return;
        e.preventDefault();
        this.zoom(diagram, e.deltaY < 0 ? 1 : -1);
      },
      { passive: false },
    );

    /** @purity non-pure */
    this.preview.addEventListener("dblclick", (e) => {
      const diagram = this.findDiagramAt(/** @type {Element} */ (e.target));
      if (!diagram) return;
      this.resetZoom(diagram);
    });
  }

  /**
   * @param {Element} target
   * @returns {SVGSVGElement|HTMLImageElement|HTMLElement|null}
   * @purity semi-pure-mutable
   */
  findDiagramAt(target) {
    const mermaidContainer = target.closest(".mermaid");
    if (mermaidContainer) {
      return mermaidContainer.querySelector("svg") ?? /** @type {HTMLElement} */ (mermaidContainer);
    }
    return /** @type {HTMLImageElement|null} */ (target.closest(".plantuml-diagram"));
  }

  /**
   * @param {HTMLElement|SVGElement} el
   * @param {number} direction +1 = zoom in, -1 = zoom out
   * @purity non-pure
   */
  zoom(el, direction) {
    if (!this.baseWidths.has(el)) {
      this.baseWidths.set(el, el.getBoundingClientRect().width);
      this.origMaxWidths.set(el, el.style.maxWidth);
    }

    const current = this.scales.get(el) ?? 1.0;
    const raw = current + direction * CONFIG.zoom.step;
    const next =
      Math.round(
        Math.max(CONFIG.zoom.min, Math.min(CONFIG.zoom.max, raw)) * 100,
      ) / 100;

    this.scales.set(el, next);
    this.applyScale(el, next);
  }

  /**
   * @param {HTMLElement|SVGElement} el
   * @purity non-pure
   */
  resetZoom(el) {
    if (!this.baseWidths.has(el)) return;
    this.applyScale(el, 1.0);
    this.scales.delete(el);
    this.baseWidths.delete(el);
    this.origMaxWidths.delete(el);
  }

  /**
   * @param {HTMLElement|SVGElement} el
   * @param {number} scale
   * @purity non-pure
   */
  applyScale(el, scale) {
    if (scale === 1.0) {
      el.style.width = "";
      el.style.height = "";
      el.style.flexShrink = "";
      el.style.maxWidth =
        this.origMaxWidths.get(el) ??
        (el.tagName === "IMG" ? "100%" : "");
    } else {
      const baseWidth = this.baseWidths.get(el);
      if (baseWidth === undefined) return;
      el.style.maxWidth = "none";
      el.style.height = "auto";
      el.style.width = `${Math.round(baseWidth * scale)}px`;
      el.style.flexShrink = "0";
    }
  }
}

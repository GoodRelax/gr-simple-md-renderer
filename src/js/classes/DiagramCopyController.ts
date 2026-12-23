import { CONFIG } from "../config.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { SVG_NAMESPACE, placeIn } from "../utils.ts";

const DIAGRAM_SELECTOR = ".mermaid, .plantuml-wrapper";
const D = CONFIG.messages.diagram;

const COPIED_STYLE_PROPERTIES = [
  "fill", "fill-opacity", "stroke", "stroke-width",
  "font-family", "font-size", "font-weight", "font-style",
  "text-anchor", "dominant-baseline", "opacity", "visibility",
];

type Box = { x: number; y: number; width: number; height: number };
type LabelLayout = { x: number; y: number; lineHeight: number; lines: string[] };
type Label = { box: Box; text: string; fontSize: string; fontFamily: string; fill: string };

/**
 * Summary: The function shall return where the SVG text that stands in for a foreignObject goes: centred in the box, with several lines centred as one block.
 * @param text - not empty
 * @purity pure
 */
export function labelLayout(box: Box, text: string, fontSize: string): LabelLayout {
  const lines = text.split(/[\n\r]+/).map((l) => l.trim()).filter(Boolean);
  const x = box.x + box.width / 2;
  const middle = box.y + box.height / 2;
  if (lines.length === 1) return { x, y: middle, lineHeight: 0, lines };
  const lineHeight = parseFloat(fontSize) * 1.2;
  return { x, y: middle - ((lines.length - 1) * lineHeight) / 2, lineHeight, lines };
}

/**
 * Summary: The function shall read what a foreignObject shows, or return null when it shows no text.
 * @purity semi-pure-mutable
 */
function readLabel(foreignObject: Element): Label | null {
  const text = (foreignObject.textContent || "").trim().replace(/\s+/g, " ");
  if (!text) return null;
  const s = getComputedStyle(foreignObject.querySelector("span, p, div") || foreignObject);
  /** @purity semi-pure-mutable */
  const numberOf = (name: string) => parseFloat((foreignObject.getAttribute(name) || 0) as string);
  return {
    box: { x: numberOf("x"), y: numberOf("y"), width: numberOf("width"), height: numberOf("height") },
    text,
    fontSize: s.getPropertyValue("font-size") || "14px",
    fontFamily: s.getPropertyValue("font-family") || "sans-serif",
    fill: s.getPropertyValue("color") || "#000000",
  };
}

/**
 * Summary: The function shall return the SVG text element of a label.
 * @purity semi-pure-immutable
 */
function svgTextOf({ box, text, fontSize, fontFamily, fill }: Label): Element {
  const textEl = document.createElementNS(SVG_NAMESPACE, "text");
  textEl.setAttribute("text-anchor", "middle");
  textEl.setAttribute("dominant-baseline", "middle");
  textEl.setAttribute("font-size", fontSize);
  textEl.setAttribute("font-family", fontFamily);
  textEl.setAttribute("fill", fill);

  const { x, y, lineHeight, lines } = labelLayout(box, text, fontSize);
  textEl.setAttribute("x", String(x));
  textEl.setAttribute("y", String(y));
  if (lines.length === 1) {
    textEl.textContent = lines[0];
  } else {
    /** @purity non-pure */
    lines.forEach((line, j) => {
      const tspan = document.createElementNS(SVG_NAMESPACE, "tspan");
      tspan.setAttribute("x", String(x));
      tspan.setAttribute("dy", j === 0 ? "0" : String(lineHeight));
      tspan.textContent = line;
      textEl.appendChild(tspan);
    });
  }
  return textEl;
}

export default class DiagramCopyController {
  declare preview: HTMLElement;
  declare observer: MutationObserver;
  declare _bars: WeakMap<Element, HTMLElement>;

  /** @purity non-pure */
  constructor(preview: HTMLElement) {
    this.preview = preview;
    this._bars = new WeakMap(); // Summary: The field shall hold the bar of each diagram container.
    // Why: Only the added nodes are searched, because a scan of the whole preview on every change of a large document (a commit, highlighting) costs ~10 ms.
    this.observer = new MutationObserver((records) => this.attachBarsIn(records));
    this.observer.observe(this.preview, { childList: true, subtree: true });
  }

  /**
   * Why: main.ts keeps the one controller for the page's life and never calls dispose, so only a caller that drops a controller calls it.
   * @purity non-pure
   */
  dispose() {
    this.observer.disconnect();
  }

  /**
   * Summary: The method shall leave each diagram that the records touch with its own bar right before it, and take away the bar of a diagram that left the preview without it.
   * Why: A bar put in place gives a record of its own, which finds the bar in place and changes nothing, so the observer does not loop.
   * @purity non-pure
   */
  attachBarsIn(records: MutationRecord[]) {
    for (const { addedNodes, removedNodes, nextSibling } of records) {
      for (const node of removedNodes) this._removeLeftBar(node);
      for (const node of addedNodes) {
        if (!(node instanceof Element) || !this.preview.contains(node)) continue;
        if (node.matches(DIAGRAM_SELECTOR)) this._attachOnce(node);
        node.querySelectorAll(DIAGRAM_SELECTOR).forEach((container) => this._attachOnce(container));
      }
      const isDiagramNext = nextSibling instanceof Element && nextSibling.matches(DIAGRAM_SELECTOR) && this.preview.contains(nextSibling);
      if (isDiagramNext) this._attachOnce(nextSibling); // Why: What was added can stand between the next diagram and its bar.
    }
  }

  /**
   * Why: A bar and its diagram that left together (an open editor keeps them aside) stay together, so only a bar still in the preview goes.
   * @purity non-pure
   */
  _removeLeftBar(node: Node) {
    const bar = this._bars.get(node as Element);
    const isBarLeftAlone = bar && this.preview.contains(bar) && !this.preview.contains(node);
    if (isBarLeftAlone) bar.remove();
  }

  /**
   * Why: The bar is looked up by its diagram, because a bar that stands before the diagram can be another diagram's, whose buttons copy that one.
   * @purity non-pure
   */
  _attachOnce(container: Element) {
    const bar = this._bars.get(container);
    if (!bar) this.attachBar(container);
    else if (container.previousElementSibling !== bar) container.before(bar);
  }

  /** @purity non-pure */
  attachBars() {
    this.preview.querySelectorAll(DIAGRAM_SELECTOR).forEach((container) => this._attachOnce(container));
  }

  /** @purity non-pure */
  attachBar(container: Element) {
    const bar = document.createElement("div");
    bar.className = "diagram-copy-bar";

    const svgBtn = document.createElement("button");
    svgBtn.className = "diagram-copy-btn";
    svgBtn.textContent = D.copySvg;
    /** @purity non-pure */
    svgBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.copyAsSvg(container, svgBtn);
    });

    const pngBtn = document.createElement("button");
    pngBtn.className = "diagram-copy-btn";
    pngBtn.textContent = D.copyPng;
    /** @purity non-pure */
    pngBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.copyAsPng(container, pngBtn);
    });

    bar.appendChild(svgBtn);
    bar.appendChild(pngBtn);
    (container.parentElement as HTMLElement).insertBefore(bar, container);
    this._bars.set(container, bar);
  }

  /**
   * Summary: The method shall read the styles of every element first and write them to the clone after.
   * @purity semi-pure-mutable
   */
  inlineSvgStyles(svg: SVGSVGElement): SVGSVGElement {
    // Consistency: one synchronous run over the drawn SVG, read whole before the clone is written.
    /** @purity semi-pure-mutable */
    const styles = [...svg.querySelectorAll("*")].map((orig) => {
      const s = getComputedStyle(orig);
      return COPIED_STYLE_PROPERTIES.map((p) => [p, s.getPropertyValue(p)]);
    });
    const clone = svg.cloneNode(true) as SVGSVGElement;
    const cloneEls = [...clone.querySelectorAll("*")];
    /** @purity non-pure */
    styles.forEach((values, i) => {
      for (const [p, v] of values) if (v) cloneEls[i].setAttribute(p, v);
    });
    return clone;
  }

  /** @purity non-pure */
  convertForeignObjects(svgClone: SVGSVGElement, svgOrig: SVGSVGElement) {
    // Consistency: one synchronous run over the drawn SVG, read whole before the clone is written.
    /** @purity semi-pure-mutable */
    const labels = [...svgOrig.querySelectorAll("foreignObject")].map((origFO) => readLabel(origFO));
    const cloneFOs = [...svgClone.querySelectorAll("foreignObject")];

    /** @purity non-pure */
    labels.forEach((label, i) => {
      const cloneFO = cloneFOs[i];
      if (!cloneFO) return;
      if (!label) { cloneFO.remove(); return; }
      (cloneFO.parentElement as HTMLElement).replaceChild(svgTextOf(label), cloneFO);
    });
  }

  /** @purity semi-pure-mutable */
  prepareSvg(svg: SVGSVGElement): SVGSVGElement {
    const clone = this.inlineSvgStyles(svg);
    this.convertForeignObjects(clone, svg);
    if (!clone.getAttribute("xmlns"))
      clone.setAttribute("xmlns", SVG_NAMESPACE);
    const bbox = svg.getBoundingClientRect();
    clone.setAttribute("width", String(bbox.width));
    clone.setAttribute("height", String(bbox.height));
    return clone;
  }

  /** @purity non-pure */
  showFeedback(btn: HTMLButtonElement, msg: string, reset: string, ms: number = CONFIG.ui.copyFeedbackDuration) {
    btn.textContent = msg;
    /** @purity non-pure */
    setTimeout(() => { btn.textContent = reset; }, ms);
  }

  /** @purity non-pure */
  async copyAsSvg(container: Element, btn: HTMLButtonElement) {
    try {
      let blob;
      if (container.classList.contains("mermaid")) {
        const svg = container.querySelector("svg");
        if (!svg) return;
        const svgText = new XMLSerializer().serializeToString(this.prepareSvg(svg));
        blob = new Blob([svgText], { type: "image/svg+xml" });
      } else {
        const img = container.querySelector("img.plantuml-diagram") as HTMLImageElement | null;
        if (!img) return;
        const svgText = await (await fetch(img.src)).text();
        blob = new Blob([svgText], { type: "image/svg+xml" });
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/svg+xml": blob })]);
      this.showFeedback(btn, D.copied, D.copySvg);
    } catch (err) {
      const place = placeIn(this.preview, DIAGRAM_SELECTOR, container);
      console.error(`SVG copy of diagram ${place} failed:`, errorNameForLog(err));
      this.showFeedback(btn, D.copyFailed, D.copySvg, CONFIG.ui.copyFeedbackDuration * 4);
    }
  }

  /** @purity non-pure */
  async copyAsPng(container: Element, btn: HTMLButtonElement) {
    try {
      let pngBlob: Blob | null;
      if (container.classList.contains("mermaid")) {
        const svg = container.querySelector("svg");
        if (!svg) return;
        const prepared = this.prepareSvg(svg);
        const svgText = new XMLSerializer().serializeToString(prepared);
        const url = URL.createObjectURL(new Blob([svgText], { type: "image/svg+xml" }));
        const scale = 2;
        const w = parseFloat(prepared.getAttribute("width") as string) * scale;
        const h = parseFloat(prepared.getAttribute("height") as string) * scale;
        const img = new Image();
        try {
          /** @purity non-pure */
          await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
        } finally {
          URL.revokeObjectURL(url); // Why: An image that fails to load must not keep the blob URL alive.
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        pngBlob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
      } else {
        const img = container.querySelector("img.plantuml-diagram") as HTMLImageElement | null;
        if (!img) return;
        const pngUrl = img.src.replace("/plantuml/svg/", "/plantuml/png/");
        pngBlob = await (await fetch(pngUrl)).blob();
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob as Blob })]);
      this.showFeedback(btn, D.copied, D.copyPng);
    } catch (err) {
      const place = placeIn(this.preview, DIAGRAM_SELECTOR, container);
      console.error(`PNG copy of diagram ${place} failed:`, errorNameForLog(err));
      this.showFeedback(btn, D.copyFailed, D.copyPng, CONFIG.ui.copyFeedbackDuration * 4);
    }
  }
}

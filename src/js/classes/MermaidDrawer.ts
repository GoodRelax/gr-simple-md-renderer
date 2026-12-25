import { dropOwnClasses } from "../documentConfine.ts";
import { GANTT_SELECTOR, thinGanttDates } from "../ganttDates.ts";
import { APP_ID_PREFIX } from "../libraryNames.ts";
import type ExternalImageGate from "./ExternalImageGate.ts";
import type { DiagramDrawer, DiagramSanitizerPort, Drawing, FormulaPort, MermaidLibrary } from "../libraryPorts.ts";

const HREFS = ["href", "xlink:href"];
const FORMULA_MARK = "$$";

/**
 * Why: The text of a diagram in a list or a quote keeps its indent, and mermaid's own run() takes the common one off, which renderSync() does not.
 * @purity pure
 */
export function preparedSource(source: string): string {
  const text = source.replace(/\n[\t ]*$/, "");
  const indents = (text.match(/\n(?:[\t ]+|\S)/g) ?? []).map((start) => start.match(/[\t ]/g)?.length ?? 0);
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  return text.replace(new RegExp(`\n[\t ]{${common}}`, "g"), "\n").trim().replace(/<br\s*\/?>/gi, "<br/>");
}

/**
 * Spec: 5.28.
 * Summary: The class shall draw with mermaid and give each diagram as a cleaned fragment for the page.
 * Why: Mermaid makes its picture as a text and puts nothing into a document, so nothing of a diagram is in the page before it was cleaned.
 */
export default class MermaidDrawer implements DiagramDrawer {
  declare gate: ExternalImageGate;
  declare _sanitizer: DiagramSanitizerPort;
  declare _mermaid: MermaidLibrary;
  declare _nextId: number;
  declare _isReady: boolean;
  declare _loadFormulas: (() => Promise<FormulaPort>) | null;
  declare _formulasLoad: Promise<void> | null;
  declare _areFormulasSettled: boolean;

  /**
   * @param loadFormulas - what gives the port of KaTeX when KaTeX is there (5.28.6); without it, a formula is shown as its source
   * @purity non-pure
   */
  constructor(mermaid: MermaidLibrary, sanitizer: DiagramSanitizerPort, gate: ExternalImageGate, loadFormulas: (() => Promise<FormulaPort>) | null = null) {
    this.gate = gate;
    this._sanitizer = sanitizer;
    this._mermaid = mermaid;
    this._nextId = Date.now(); // Why: Diagrams of one page need ids of their own that no heading has.
    this._isReady = false;
    this._loadFormulas = loadFormulas;
    this._formulasLoad = null; // Why: KaTeX is asked for once, by the first diagram with a formula.
    this._areFormulasSettled = loadFormulas === null;
    /** @purity non-pure */
    const noteReady = () => void (this._isReady = true);
    /** @purity pure */
    const ignore = () => {};
    mermaid.ready.then(noteReady, ignore); // Why: draw() shows the failure itself.
  }

  /**
   * Spec: 5.28 (6)(7)(10)(12).
   * Summary: The method shall draw one diagram, at once when mermaid is ready (and KaTeX, for a diagram with formulas) and else when it gets ready, and never throw or reject.
   * Why: The box is not needed, because mermaid measures its texts without a document, and only a Gantt chart takes the width, which its text can still set.
   * @purity non-pure
   */
  draw(source: string, _box: HTMLElement, width: number, theme: string): Drawing | Promise<Drawing> {
    const isWithoutFormulas = !source.includes(FORMULA_MARK);
    const areLibrariesReady = this._isReady && (this._areFormulasSettled || isWithoutFormulas);
    if (areLibrariesReady) return this._drawNow(source, width, theme);
    /** @purity non-pure */
    const drawLater = () => this._drawNow(source, width, theme);
    /** @purity pure */
    const showFailure = (error: unknown): Drawing => ({ content: null, error });
    const ready = isWithoutFormulas ? this._mermaid.ready : Promise.all([this._mermaid.ready, this._formulasReady()]);
    return ready.then(drawLater, showFailure);
  }

  /**
   * Summary: The method shall wait for what draws the formulas, and give it to mermaid.
   * Why: When KaTeX cannot run, the diagram is still drawn, and its formulas are shown as their source.
   * @purity non-pure
   */
  _formulasReady(): Promise<void> {
    /** @purity non-pure */
    const take = (formulas: FormulaPort) => this._mermaid.useFormulas(formulas);
    /** @purity pure */
    const ignore = () => {};
    /** @purity non-pure */
    const noteSettled = () => void (this._areFormulasSettled = true);
    this._formulasLoad ??= (this._loadFormulas?.().then(take, ignore) ?? Promise.resolve()).then(noteSettled);
    return this._formulasLoad;
  }

  /** @purity non-pure */
  _drawNow(source: string, width: number, theme: string): Drawing {
    const id = `mermaid-${this._nextId++}`;
    let markup = "";
    let error: unknown;
    try {
      try {
        markup = this._mermaid.renderSync(preparedSource(source), { id, config: { theme: theme === "dark" ? "dark" : "default", ...(width > 0 && { gantt: { useWidth: width } }) } }).svg;
      } catch (failure) {
        error = failure;
        markup = this._mermaid.renderErrorSvg(failure);
      }
      const content = this._sanitizer.sanitize(markup);
      const held = this._putImages(this._clean(content));
      const chart = content.querySelector(GANTT_SELECTOR);
      if (chart) thinGanttDates(chart);
      return { content: content.childElementCount > 0 ? content : null, error, ...(held.length > 0 && { held: (redraw) => this.gate.placeholderOf(held, redraw) }) };
    } catch (failure) {
      return { content: null, error: failure };
    }
  }

  /**
   * Spec: 5.28 (3), INV-19, INV-81 (5).
   * Summary: The method shall take out of a drawing what can fetch, run or lead away, and return its images with their URLs, which they no longer hold.
   * @purity non-pure
   */
  _clean(root: ParentNode): Map<Element, string> {
    const images = new Map<Element, string>();
    for (const node of root.querySelectorAll("*")) {
      if (node.getAttribute("id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      // Spec: INV-140 (5).
      // Why: The source of a diagram can name classes too, and mermaid gives its picture the class by which GRSMD finds the box around it. No color of a diagram hangs on a class (5.28).
      dropOwnClasses(node);
      if (node.localName === "image") this._takeUrl(node, images);
      // Why: Without noopener the page that a link opens could lead this tab away, and a target that is no "_blank" names a window of its own.
      if (node.localName === "a" && node.hasAttribute("target")) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener");
      }
      this.gate.neutralize(node);
    }
    return images;
  }

  /**
   * Summary: The method shall take the URL off an image and note it in images.
   * @purity non-pure
   */
  _takeUrl(image: Element, images: Map<Element, string>) {
    for (const name of HREFS) {
      const url = image.getAttribute(name);
      image.removeAttribute(name);
      // Why: An image that names a part of its document (#id) shows nothing, and the browser would read the page for it.
      if (url !== null && !url.startsWith("#")) images.set(image, url);
    }
  }

  /**
   * Spec: 5.28 (4)(5).
   * @returns the URLs that wait for the consent
   * @purity non-pure
   */
  _putImages(images: Map<Element, string>): string[] {
    const held = new Set<string>();
    for (const [image, url] of images) {
      const address = this.gate.addressOf(url);
      if (address === null) held.add(url);
      else {
        image.setAttribute("href", address);
        // Why: Mermaid does not read images, so one without a size of its own gets a square, which it would be stretched to.
        image.setAttribute("preserveAspectRatio", "xMidYMid meet");
      }
    }
    return [...held];
  }
}

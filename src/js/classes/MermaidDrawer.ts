import { APP_ID_PREFIX } from "../libraryNames.ts";
import type ExternalImageGate from "./ExternalImageGate.ts";
import type { MermaidLibrary } from "../libraryNames.ts";
import type { DOMPurify } from "dompurify";
import type { MermaidError } from "mermaid";

/** Summary: The type shall be what one drawing gives: the content of the box (null: nothing could be drawn). */
export type Drawing = {
  content: DocumentFragment | null;
  /** Summary: The field shall make the placeholder of the images that wait for the consent. */
  held?: (redraw: (placeholder: HTMLElement) => void) => HTMLElement;
  error?: unknown;
};

/** Summary: The port shall be what MermaidRenderer draws with. */
export interface DiagramDrawer {
  draw: (source: string, box: HTMLElement, width: number, theme: string) => Promise<Drawing>;
}

const HREFS = ["href", "xlink:href"];
/**
 * Spec: 5.28 (3), CON-12.
 * Why: Mermaid's pictures hold SVG only and, with colors written as values, no style sheet, so nothing of HTML and no style is let in.
 */
const SVG_CONFIG = {
  ADD_ATTR: ["dominant-baseline", "target"], // Why: Without its target, a link of a label opens in the place of GRSMD.
  FORBID_TAGS: ["img", "foreignobject", "foreignObject", "style"],
  RETURN_DOM_FRAGMENT: true as const,
};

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
  declare _purify: DOMPurify;
  declare _mermaid: MermaidLibrary;
  declare _nextId: number;

  /** @purity non-pure */
  constructor(mermaid: MermaidLibrary, purify: DOMPurify, gate: ExternalImageGate) {
    this.gate = gate;
    this._purify = purify(window);
    this._mermaid = mermaid;
    this._nextId = Date.now(); // Why: Diagrams of one page need ids of their own that no heading has.
  }

  /**
   * Spec: 5.28 (6)(7)(10).
   * Summary: The method shall draw one diagram and never reject.
   * Why: The box is not needed, because mermaid measures its texts without a document, and only a Gantt chart takes the width, which its text can still set.
   * @purity non-pure
   */
  async draw(source: string, _box: HTMLElement, width: number, theme: string): Promise<Drawing> {
    const id = `mermaid-${this._nextId++}`;
    let markup = "";
    let error: unknown;
    try {
      await this._mermaid.ready;
      try {
        markup = this._mermaid.renderSync(preparedSource(source), { id, config: { theme: theme === "dark" ? "dark" : "default", ...(width > 0 && { gantt: { useWidth: width } }) } }).svg;
      } catch (failure) {
        error = failure;
        markup = this._mermaid.renderErrorSvg(failure as MermaidError);
      }
      const content = this._purify.sanitize(markup, SVG_CONFIG) as DocumentFragment;
      const held = this._putImages(this._clean(content));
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
      node.classList.remove("mermaid"); // Why: Mermaid gives its picture the class by which GRSMD finds the box around it.
      if (node.localName === "image") {
        for (const name of HREFS) {
          const url = node.getAttribute(name);
          node.removeAttribute(name);
          // Why: An image that names a part of its document (#id) shows nothing, and the browser would read the page for it.
          if (url !== null && !url.startsWith("#")) images.set(node, url);
        }
      }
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

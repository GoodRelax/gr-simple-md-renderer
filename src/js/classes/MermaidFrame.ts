import { canCssValueFetch, canStyleSheetFetch } from "../cssFetch.ts";
import { APP_ID_PREFIX } from "../libraryNames.ts";
import { indexRange } from "../ranges.ts";
import { canAttributeFetch } from "./ExternalImageGate.ts";
import type ExternalImageGate from "./ExternalImageGate.ts";
import type { Library, MermaidLibrary } from "../libraryNames.ts";
import type { DOMPurify } from "dompurify";
import type { MermaidError } from "mermaid";

type FrameWindow = Window & typeof globalThis;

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
const LOAD_LIMIT_MS = 5000; // Summary: The constant shall be the time that mermaid gets to make its diagram kinds ready.
const FRAME_POLICY = "img-src 'none'; connect-src 'none'; ";
// Why: These two of the page's own policy are left out of the frame's, because Chromium logs a second one of a name as an error.
const REPLACED_DIRECTIVES = /(?:img|connect)-src[^;]*;?\s*/g;
// Why: The type of a rule is the same number in every window, and its class is not.
const KEYFRAMES_RULE = 7;
// Why: Mermaid's pictures hold SVG only (CON-12), so nothing of HTML is let in.
const SVG_CONFIG = {
  ADD_ATTR: ["dominant-baseline", "target"], // Why: Without its target, a link of a label opens in the place of GRSMD.
  FORBID_TAGS: ["img", "foreignobject"],
  RETURN_DOM_FRAGMENT: true as const,
};
/**
 * Spec: 5.28 (6)(7).
 * Why: The text of a diagram cannot change any of these. "strict" binds no callback and drops the targets that run a script.
 * Why: Colors written as values stay the same in a copied SVG, and no property of the page reaches the picture.
 * Why: The drawing cannot be stopped while it runs, so its size is limited: these are the limits of mermaid 11, and the others are mermaid's own.
 */
export const MERMAID_CONFIG = Object.freeze({
  startOnLoad: false,
  securityLevel: "strict" as const,
  output: { cssVariables: false },
  maxTextSize: 50_000,
  maxEdges: 500,
});

/**
 * Spec: 5.28 (3).
 * Summary: The function shall tell whether each selector of a list starts with this id.
 * Why: A rule with an escape is dropped anyway (cssFetch.ts), so a quote, a bracket or a parenthesis is always what it looks like, and the commas left are those between the selectors.
 * @purity pure
 */
function isWithin(id: string, selectors: string): boolean {
  let bare = selectors.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "");
  for (let before = ""; before !== bare; ) {
    before = bare;
    bare = bare.replace(/\([^()]*\)/g, "");
  }
  return bare.split(",").every((selector) => selector.trim().match(/^#([\w-]+)/)?.[1] === id);
}

/**
 * Spec: 5.28 (3).
 * Summary: The function shall return the text of a style sheet without the rules that can make the browser fetch something and without those that are not for the element with this id or what is in it.
 * Why: Mermaid writes a style sheet only for a theme that follows the system, and a text that loses no rule stays as mermaid wrote it.
 * @purity semi-pure-immutable
 */
function cleanSheet(text: string, id: string): string {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  let isWhole = true;
  /** @purity non-pure */
  const isKept = (rule: CSSRule): boolean => {
    const { selectorText, cssRules } = rule as CSSStyleRule;
    if (selectorText !== undefined) {
      if (cssRules?.length || !isWithin(id, selectorText)) return false; // Why: Mermaid nests no rules in one of its own.
    } else if (rule.type !== KEYFRAMES_RULE) {
      if (!cssRules) return false;
      clean(rule as CSSGroupingRule);
    }
    return !canStyleSheetFetch(rule.cssText);
  };
  /** @purity non-pure */
  const clean = (owner: CSSStyleSheet | CSSGroupingRule) => {
    for (const i of indexRange(0, owner.cssRules.length).reverse()) {
      if (isKept(owner.cssRules[i])) continue;
      owner.deleteRule(i);
      isWhole = false;
    }
  };
  clean(sheet);
  // Why: A sheet made from a text has no rule for an @import, so the text can hold more than the rules.
  const rest = isWhole && !canStyleSheetFetch(text) ? text : Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n");
  return canStyleSheetFetch(rest) ? "" : rest;
}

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
 * Summary: The class shall run mermaid in a hidden frame that loads nothing, and give each diagram as a cleaned fragment for the page.
 * Why: Mermaid 13 makes its picture as a text and puts nothing into a document, so the frame only keeps its script apart from the page, and the page only gets what was cleaned.
 */
export default class MermaidFrame implements DiagramDrawer {
  declare gate: ExternalImageGate;
  declare _purify: DOMPurify;
  declare _mermaid: MermaidLibrary;
  declare _nextId: number;

  /**
   * @param code - mermaid's script
   * @throws {Error} the frame could not be made or mermaid did not run
   * @purity non-pure
   */
  constructor(code: string, purify: DOMPurify, gate: ExternalImageGate) {
    this.gate = gate;
    this._purify = purify(window);
    this._nextId = Date.now(); // Why: Diagrams of one page need ids of their own that no heading has.
    const element = document.createElement("iframe");
    try {
      this._mermaid = this._start(element, code);
    } catch (error) {
      element.remove(); // Why: A frame that did not start is no use, so it does not stay in the page.
      throw error;
    }
  }

  /**
   * Spec: 5.28 (6)(7).
   * Summary: The method shall draw one diagram and never reject.
   * Why: The box is not needed, because mermaid measures its texts without a document, and only a Gantt chart takes the width, which its text can still set.
   * @purity non-pure
   */
  async draw(source: string, _box: HTMLElement, width: number, theme: string): Promise<Drawing> {
    const id = `mermaid-${this._nextId++}`;
    let markup = "";
    let error: unknown;
    try {
      if (!this._mermaid.isReady()) await this._whenReady();
      try {
        markup = this._mermaid.renderSync(preparedSource(source), { id, config: { theme: theme === "dark" ? "dark" : "default", ...(width > 0 && { gantt: { useWidth: width } }) } }).svg;
      } catch (failure) {
        error = failure;
        markup = this._mermaid.renderErrorSvg(failure as MermaidError);
      }
      const content = this._purify.sanitize(markup, SVG_CONFIG) as DocumentFragment;
      const images = this._clean(content, id);
      const held = this._putImages(images);
      return { content: content.childElementCount > 0 ? content : null, error, ...(held.length > 0 && { held: (redraw) => this.gate.placeholderOf(held, redraw) }) };
    } catch (failure) {
      return { content: null, error: failure };
    }
  }

  /**
   * Spec: 5.28 (10).
   * Why: WebKit runs the promise jobs of the frame of a file: page in a later task, so the page looks again and does not wait for a promise of the frame.
   * @throws {Error} after LOAD_LIMIT_MS
   * @purity non-pure
   */
  async _whenReady() {
    const start = performance.now();
    await null; // Why: The other browsers run the jobs of the frame with those of the page.
    while (!this._mermaid.isReady()) {
      if (performance.now() - start > LOAD_LIMIT_MS) throw new Error("mermaid is not ready");
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  /**
   * Spec: 5.28 (1)(2).
   * Why: The guards stand before mermaid runs, never after.
   * @throws {Error} the frame could not be made or mermaid did not run
   * @purity non-pure
   */
  _start(element: HTMLIFrameElement, code: string): MermaidLibrary {
    element.setAttribute("aria-hidden", "true");
    element.tabIndex = -1;
    element.setAttribute("sandbox", "allow-same-origin allow-scripts");
    element.style.cssText = "position:absolute;left:-99999px;top:0;border:0;height:600px;pointer-events:none";
    document.body.append(element);
    const win = element.contentWindow as FrameWindow;
    const doc = win.document;
    const selector = 'meta[http-equiv="Content-Security-Policy"]';
    const policy = FRAME_POLICY + (document.querySelector<HTMLMetaElement>(selector)?.content ?? "").replace(REPLACED_DIRECTIVES, "");
    doc.open();
    doc.write(`<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body></body></html>`);
    doc.close();
    if (doc.compatMode !== "CSS1Compat" || doc.head.querySelector<HTMLMetaElement>(selector)?.content !== policy) throw new Error("no frame for the diagrams");
    this._guard(win);
    let mermaid = null as MermaidLibrary | null;
    /** @purity non-pure */
    const provide = (_name: string, library: Library) => void (mermaid = library as MermaidLibrary);
    Object.assign(win, { __grsmdBoot: { provide } });
    const script = doc.createElement("script");
    script.textContent = code;
    doc.head.append(script);
    if (!mermaid) throw new Error("mermaid did not run");
    (mermaid as MermaidLibrary).initialize(MERMAID_CONFIG);
    return mermaid;
  }

  /**
   * Spec: 5.28 (2).
   * Why: Firefox does not apply the policy to file: images, so there these setters are the only guard of the frame.
   * Why: Mermaid 13 puts no markup into a document, so markup is refused whole.
   * @purity non-pure
   */
  _guard(win: FrameWindow) {
    const element = win.Element.prototype;
    const { setAttribute, setAttributeNS } = element;
    /** @purity non-pure */
    element.setAttribute = function (name, value) {
      if (!canAttributeFetch(this, name.toLowerCase(), String(value))) setAttribute.call(this, name, value);
    };
    /** @purity non-pure */
    element.setAttributeNS = function (namespace: string | null, name: string, value: string) {
      if (!canAttributeFetch(this, name.toLowerCase(), String(value))) setAttributeNS.call(this, namespace, name, value);
    };
    /** @purity non-pure */
    function refuse(): never {
      throw new Error("no markup in the frame");
    }
    Object.defineProperty(element, "innerHTML", { set: refuse });
    Object.defineProperty(element, "outerHTML", { set: refuse });
    element.insertAdjacentHTML = refuse;
    const style = win.CSSStyleDeclaration.prototype;
    const { setProperty } = style;
    /** @purity non-pure */
    style.setProperty = function (name, value, priority) {
      if (!canCssValueFetch(String(value))) setProperty.call(this, name, value, priority ?? "");
    };
    win.Image = refuse as unknown as typeof Image;
  }

  /**
   * Spec: 5.28 (3), INV-19, INV-81 (5).
   * Summary: The method shall take out of a drawing what can fetch, run or lead away, and return its images with their URLs, which they no longer hold.
   * @param id - of the diagram
   * @purity non-pure
   */
  _clean(root: ParentNode, id: string): Map<Element, string> {
    const images = new Map<Element, string>();
    for (const node of root.querySelectorAll("*")) {
      if (node.getAttribute("id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      node.classList.remove("mermaid"); // Why: Mermaid gives its picture the class by which GRSMD finds the box around it.
      if (node.localName === "style" && node.childElementCount === 0) node.textContent = cleanSheet(node.textContent as string, id);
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
   * Spec: 5.28 (4).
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

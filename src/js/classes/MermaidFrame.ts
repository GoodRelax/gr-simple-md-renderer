import { canCssValueFetch, canStyleSheetFetch } from "../cssFetch.ts";
import { APP_ID_PREFIX } from "../libraryNames.ts";
import { indexRange } from "../ranges.ts";
import { canAttributeFetch } from "./ExternalImageGate.ts";
import { SVG_NAMESPACE } from "../utils.ts";
import type ExternalImageGate from "./ExternalImageGate.ts";
import type { Library } from "../libraryNames.ts";
import type { DOMPurify } from "dompurify";
import type { Marked } from "marked";
import type { Mermaid as MermaidApi } from "mermaid";

/** Summary: The type shall be the packages of the core that mermaid uses (vite.config.js, SHARED_PACKAGES). */
type SharedPackages = { dompurify: DOMPurify; marked: Pick<Marked, "lexer"> };
type FrameWindow = Window & typeof globalThis;
type Size = [width: number, height: number];
/** Summary: The type shall map the URL of an image that the page has read to its size, or to null when it could not be read. */
type Sizes = Map<string, Size | null>;
/** Summary: The type shall be what one drawing collects: the URLs of its images by their numbers, the sizes it has, and the URLs whose size it lacks. */
type Collected = { images: string[]; sizes: Sizes; unread: Set<string> };

/** Summary: The type shall be what one drawing gives: the content of the box (null: nothing could be drawn), and, with again, a drawing that waits for the sizes of its images. */
export type Drawing = {
  content: DocumentFragment | null;
  /** Summary: The field shall make the placeholder of the images that wait for the consent. */
  held?: (redraw: (placeholder: HTMLElement) => void) => HTMLElement;
  error?: unknown;
  again?: () => Promise<Drawing>;
};

/** Summary: The port shall be what MermaidRenderer draws with. */
export interface DiagramDrawer {
  draw: (source: string, box: HTMLElement, width: number, theme: string) => Promise<Drawing>;
}

const HREFS = ["href", "xlink:href"];
/** Summary: The attribute shall hold the number of the image in the drawing, which stands for the URL while the diagram is in the frame. */
const IMAGE_ATTR = `data-${APP_ID_PREFIX}image`;
const HELD_SIZE: Size = [80, 60];
const LIMIT_MS = 5000; // Summary: The constant shall be the time that one drawing gets, and one image.
// Spec: 5.28 (10).
// Why: WebKit gives each file: document a queue of promise jobs of its own, which it empties only in a later task, or before a script that the parser meets; so writing this empties it.
const RUN_JOBS = "<script></script>";
const FRAME_POLICY = "img-src 'none'; connect-src 'none'; ";
// Why: These two of the page's own policy are left out of the frame's, because Chromium logs a second one of a name as an error.
const REPLACED_DIRECTIVES = /(?:img|connect)-src[^;]*;?\s*/g;
// Why: The type of a rule is the same number in every window, and its class is not.
const KEYFRAMES_RULE = 7;
// Why: These are mermaid's own settings for the SVG it returns, but for the target, and labels never hold an <img> (CON-12).
const SVG_CONFIG = {
  ADD_TAGS: ["foreignobject"],
  ADD_ATTR: ["dominant-baseline", "target"], // Why: Without its target, a link of a label opens in the place of GRSMD.
  HTML_INTEGRATION_POINTS: { foreignobject: true },
  FORBID_TAGS: ["img"],
  RETURN_DOM_FRAGMENT: true as const,
};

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
 * Summary: The function shall return the text of a style sheet without the rules that can make the browser fetch something and, with id, without those that are not for that element or what is in it.
 * Why: A text that loses no rule stays as mermaid wrote it, so a copied SVG does too.
 * @param id - of the diagram, or null for a sheet that stays in the frame
 * @purity semi-pure-immutable
 */
function cleanSheet(text: string, id: string | null): string {
  if (id === null && !canStyleSheetFetch(text)) return text;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(text);
  let isWhole = true;
  /** @purity non-pure */
  const isKept = (rule: CSSRule): boolean => {
    const { selectorText, cssRules } = rule as CSSStyleRule;
    if (selectorText !== undefined) {
      if (id !== null && (cssRules?.length || !isWithin(id, selectorText))) return false; // Why: Mermaid nests no rules in one of its own.
    } else if (rule.type !== KEYFRAMES_RULE) {
      if (!cssRules) return id === null && !canStyleSheetFetch(rule.cssText);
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
 * Why: mermaid.run prepares the text of a diagram this way (ts-dedent, then these two), and mermaid.render does not.
 * @purity pure
 */
export function preparedSource(source: string): string {
  const text = source.replace(/\n[\t ]*$/, "");
  const indents = (text.match(/\n(?:[\t ]+|\S)/g) ?? []).map((start) => start.match(/[\t ]/g)?.length ?? 0);
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  return text.replace(new RegExp(`\n[\t ]{${common}}`, "g"), "\n").trim().replace(/<br\s*\/?>/gi, "<br/>");
}

/**
 * Spec: 5.28 (5).
 * Why: The page reads the image, because the frame loads none, and an answer that never comes must not keep the diagram waiting.
 * @purity non-pure
 */
async function readSize(address: string): Promise<Size | null> {
  const image = new Image();
  image.src = address;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** @purity non-pure */
  const limit = new Promise((_resolve, reject) => {
    timer = setTimeout(reject, LIMIT_MS);
  });
  try {
    await Promise.race([image.decode(), limit]);
    return [image.naturalWidth, image.naturalHeight];
  } catch {
    image.src = "";
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Spec: 5.28.
 * Summary: The class shall run mermaid in a hidden frame that loads nothing, and give each diagram as a cleaned fragment for the page.
 * Why: Mermaid measures its labels in a live document, so it gets one of its own, whose policy and setters let nothing load, and the page only gets what was cleaned.
 */
export default class MermaidFrame implements DiagramDrawer {
  declare gate: ExternalImageGate;
  declare _code: string;
  declare _shared: SharedPackages;
  declare _purify: DOMPurify;
  declare _element: HTMLIFrameElement | null;
  declare _mermaid: MermaidApi | null;
  declare _queue: Promise<unknown>;
  declare _nextId: number;
  declare _collected: Collected;
  /** Summary: The field shall tell whether the promise jobs of the frame run with those of the page, when RUN_JOBS is written, or, in a frame made before the load event, only in later tasks. */
  declare _jobs: "shared" | "own" | "late";

  /**
   * @param code - mermaid's script, kept for a new frame after a drawing that never ended
   * @param shared - what mermaid uses of the core's packages, so the file keeps one copy of each
   * @throws {Error} the frame could not be made or mermaid did not run
   * @purity non-pure
   */
  constructor(code: string, shared: SharedPackages, gate: ExternalImageGate) {
    this.gate = gate;
    this._code = code;
    this._shared = shared;
    this._purify = shared.dompurify(window);
    this._element = null;
    this._queue = Promise.resolve();
    this._nextId = Date.now(); // Why: Diagrams of one page need ids of their own that no heading has.
    this._open();
  }

  /**
   * Spec: 5.28 (6)(7).
   * Summary: The method shall draw one diagram after the other, and never reject.
   * @param box - the frame draws in a copy of its place, so the page's styles apply
   * @purity non-pure
   */
  draw(source: string, box: HTMLElement, width: number, theme: string, sizes: Sizes = new Map()): Promise<Drawing> {
    const drawing = this._queue.then(() => this._draw(source, box, width, theme, sizes));
    this._queue = drawing;
    return drawing;
  }

  /**
   * Spec: 5.28 (1)(2)(6).
   * Why: A frame that did not start is no use, so it does not stay in the page.
   * @throws {Error} the frame could not be made or mermaid did not run
   * @purity non-pure
   */
  _open() {
    this._element?.remove();
    this._mermaid = null;
    const element = document.createElement("iframe");
    this._element = element;
    try {
      this._start(element);
    } catch (error) {
      this._mermaid = null;
      element.remove();
      throw error;
    }
  }

  /**
   * Spec: 5.28 (1)(2).
   * Why: The guards stand before mermaid runs, never after.
   * @purity non-pure
   */
  _start(element: HTMLIFrameElement) {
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
    let hasOwnJobs = false;
    // Why: The other browsers run the jobs of the frame with those of the page, so there this one waits.
    void win.Promise.resolve().then(/** @purity non-pure */ () => void (hasOwnJobs = true));
    doc.write(`<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body>${RUN_JOBS}</body></html>`);
    // Why: A document that still takes markup keeps the load event of the page waiting, so before that event it is closed.
    this._jobs = !hasOwnJobs ? "shared" : document.readyState === "complete" ? "own" : "late";
    if (this._jobs !== "own") doc.close();
    if (doc.compatMode !== "CSS1Compat" || doc.head.querySelector<HTMLMetaElement>(selector)?.content !== policy) throw new Error("no frame for the diagrams");
    this._guard(win);
    for (const style of document.querySelectorAll("head style")) doc.head.append(doc.importNode(style, true));
    /** @purity non-pure */
    const provide = (_name: string, library: Library) => void (this._mermaid = library as MermaidApi);
    Object.assign(win, { __grsmdBoot: { shared: this._shared, provide } });
    const script = doc.createElement("script");
    script.textContent = this._code;
    doc.head.append(script);
    if (!this._mermaid) throw new Error("mermaid did not run");
  }

  /**
   * Spec: 5.28 (2)(4)(9).
   * Why: Firefox does not apply the policy to file: images, so there these setters are the only guard of the frame.
   * Why: A drawing that was given up can still go on in its old frame, so each frame collects into an object of its own.
   * @purity non-pure
   */
  _guard(win: FrameWindow) {
    const frame = this;
    const collected: Collected = { images: [], sizes: new Map(), unread: new Set() };
    this._collected = collected;
    const inert = document.implementation.createHTMLDocument("");
    const element = win.Element.prototype;
    const { setAttribute, setAttributeNS } = element;
    const html = Object.getOwnPropertyDescriptor(element, "innerHTML") as Required<PropertyDescriptor>;
    /** @purity non-pure */
    element.setAttribute = function (name, value) {
      if (frame._isPassed(this, name, value, collected)) setAttribute.call(this, name, value);
    };
    /** @purity non-pure */
    element.setAttributeNS = function (namespace: string | null, name: string, value: string) {
      if (frame._isPassed(this, name, value, collected)) setAttributeNS.call(this, namespace, name, value);
    };
    Object.defineProperty(element, "innerHTML", {
      ...html,
      /** @purity non-pure */
      set(this: Element, value: unknown) {
        let text = String(value);
        if (this.localName === "style") text = cleanSheet(text, null);
        else if (text.includes("<")) {
          const copy = inert.importNode(this, false);
          copy.innerHTML = text;
          frame._clean(copy, null, collected);
          text = copy.innerHTML;
        }
        html.set.call(this, text);
      },
    });
    const style = win.CSSStyleDeclaration.prototype;
    const { setProperty } = style;
    /** @purity non-pure */
    style.setProperty = function (name, value, priority) {
      if (!canCssValueFetch(String(value))) setProperty.call(this, name, value, priority ?? "");
    };
    win.Image = class {
      size: Size | null = null;
      /** @purity non-pure */
      set src(url: string) {
        this.size = frame._sizeOf(url, collected);
      }
      /** @purity semi-pure-mutable */
      decode() {
        // Why: A promise of the page would make the frame wait for a later task (5.28 (10)).
        return this.size ? win.Promise.resolve() : win.Promise.reject(new Error("the image could not be read"));
      }
      /** @purity semi-pure-mutable */
      get naturalWidth() {
        return this.size?.[0];
      }
      /** @purity semi-pure-mutable */
      get naturalHeight() {
        return this.size?.[1];
      }
    } as unknown as typeof Image;
    // Why: WebKit gives an SVG text of only a zero width space no box, and mermaid's event modeling diagram then fails.
    const graphics = win.SVGGraphicsElement.prototype;
    const { getBBox } = graphics;
    /** @purity non-pure */
    graphics.getBBox = function (options) {
      const box = getBBox.call(this, options);
      if (box.width || box.height || this.textContent !== "\u200b") return box;
      const text = this.querySelector("tspan") ?? this;
      text.textContent = "\u00a0";
      const { x, y, height } = getBBox.call(this, options);
      text.textContent = "\u200b";
      return new win.DOMRect(x, y, 0, height);
    };
  }

  /**
   * Summary: The method shall tell whether an attribute may get this value in the frame, and give an image its number in place of a URL.
   * @purity non-pure
   */
  _isPassed(node: Element, name: string, value: unknown, { images }: Collected): boolean {
    const attribute = name.toLowerCase();
    if (node.localName !== "image" || !HREFS.includes(attribute)) return !canAttributeFetch(node, attribute, String(value));
    this._number(node, String(value), images);
    return false;
  }

  /**
   * Why: An image that names a part of its document (#id) shows nothing, and the browser would read the page for it.
   * @purity non-pure
   */
  _number(image: Element, url: string, images: string[]) {
    if (url.startsWith("#")) return;
    if (!images.includes(url)) images.push(url);
    image.setAttribute(IMAGE_ATTR, String(images.indexOf(url)));
  }

  /**
   * Spec: 5.28 (4)(5).
   * @returns null for an image that could not be read
   * @purity non-pure
   */
  _sizeOf(url: string, { sizes, unread }: Collected): Size | null {
    if (this.gate.addressOf(url) === null) return HELD_SIZE;
    if (sizes.has(url)) return sizes.get(url) as Size | null;
    unread.add(url);
    return HELD_SIZE;
  }

  /**
   * Spec: 5.28 (3), INV-19, INV-81 (5).
   * @param id - of the diagram, or null for what stays in the frame
   * @purity non-pure
   */
  _clean(root: ParentNode, id: string | null, { images }: Collected) {
    for (const node of root.querySelectorAll("*")) {
      if (node.getAttribute("id")?.toLowerCase().startsWith(APP_ID_PREFIX)) node.removeAttribute("id");
      if (node.localName === "style" && node.childElementCount === 0) node.textContent = cleanSheet(node.textContent as string, id);
      if (node.localName === "image") this._numberAddresses(node, images);
      // Why: Without noopener the page that a link opens could lead this tab away, and a target that is no "_blank" names a window of its own.
      if (node.localName === "a" && node.hasAttribute("target")) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener");
      }
      this.gate.neutralize(node);
    }
  }

  /**
   * Summary: The method shall take the addresses off an image of a drawing and keep each under a number.
   * @purity non-pure
   */
  _numberAddresses(image: Element, images: Collected["images"]) {
    for (const name of HREFS) {
      const url = image.getAttribute(name);
      image.removeAttribute(name);
      if (url !== null) this._number(image, url, images);
    }
  }

  /**
   * Spec: 5.28 (10).
   * Summary: The method shall tell whether a new frame can run its promise jobs, which this one cannot.
   * Why: When the reader stops the loading of the page (Esc), WebKit stops the parser of the frame too; its document then says "loading" for good and takes no markup.
   * Why: Markup written into a document that was closed takes the place of all that is in it.
   * Why: The markup itself is looked for, not a promise job: WebKit queues the job of a function that ran about 100 times with the page's.
   * @purity non-pure
   */
  _isOutOfUse(): boolean {
    if (this._jobs === "late") return document.readyState === "complete";
    if (this._jobs !== "own") return false;
    const doc = this._element?.contentDocument as Document;
    if (doc.readyState !== "loading") return true;
    doc.body.replaceChildren();
    doc.write(RUN_JOBS);
    return doc.body.childElementCount === 0;
  }

  /** @purity non-pure */
  async _draw(source: string, box: HTMLElement, width: number, theme: string, sizes: Sizes): Promise<Drawing> {
    const id = `mermaid-${this._nextId++}`;
    let markup = "";
    let error: unknown;
    try {
      if (this._isOutOfUse()) this._open();
      const { _collected: collected } = this;
      collected.images = [];
      collected.sizes = sizes;
      collected.unread = new Set();
      const host = this._placeLike(box, width);
      try {
        markup = await this._render(source, id, host, theme);
      } catch (failure) {
        error = failure;
        markup = host.innerHTML; // Summary: The value shall be mermaid's picture of an error, when it made one.
      }
      const { unread } = collected;
      if (unread.size > 0) return { content: null, again: () => this._drawAgain(source, box, width, theme, sizes, unread) };
      const content = this._purify.sanitize(markup, SVG_CONFIG) as DocumentFragment;
      this._clean(content, id, collected);
      const held = this._putImages(content, collected.images);
      this._putTooltips(content);
      return { content: content.childElementCount > 0 ? content : null, error, ...(held.length > 0 && { held: (redraw) => this.gate.placeholderOf(held, redraw) }) };
    } catch (failure) {
      return { content: null, error: failure };
    } finally {
      this._element?.contentDocument?.body.replaceChildren();
    }
  }

  /**
   * Spec: 5.28 (5).
   * Why: The other diagrams are drawn while the images arrive.
   * Why: The consent can come while an image is read, and the drawing then has more of them to read.
   * @purity non-pure
   */
  async _drawAgain(source: string, box: HTMLElement, width: number, theme: string, sizes: Sizes, unread: Set<string>): Promise<Drawing> {
    await Promise.all([...unread].map(async (url) => sizes.set(url, await readSize(this.gate.addressOf(url) ?? ""))));
    const drawing = await this.draw(source, box, width, theme, sizes);
    return drawing.again ? drawing.again() : drawing;
  }

  /**
   * Summary: The method shall put a box into the frame with the elements around it that the page's box has.
   * @purity non-pure
   */
  _placeLike(box: HTMLElement, width: number): HTMLElement {
    const doc = this._element?.contentDocument as Document;
    (this._element as HTMLElement).style.width = `${document.documentElement.clientWidth}px`;
    doc.documentElement.lang = document.documentElement.lang;
    doc.body.className = document.body.className;
    const host = doc.createElement("div");
    host.className = "mermaid";
    host.style.width = `${width}px`;
    // Spec: 5.28 (11).
    // Why: Mermaid puts a div of its own in here and draws a Gantt chart as wide as that div; in the page's flex box the div would shrink to 300 px.
    host.style.display = "block";
    let top: Element = host;
    for (let outer = box.parentElement; outer && outer !== document.body; outer = outer.parentElement) {
      const copy = doc.importNode(outer, false);
      copy.append(top);
      top = copy;
      if (outer.id === "preview") break;
    }
    doc.body.replaceChildren(top);
    return host;
  }

  /**
   * Spec: 5.28 (6)(7)(10).
   * @throws mermaid's error, or one after LIMIT_MS
   * @purity non-pure
   */
  async _render(source: string, id: string, host: HTMLElement, theme: string): Promise<string> {
    const mermaid = this._mermaid;
    if (!mermaid) throw new Error("mermaid did not run");
    // Why: Without it, a theme that a document broke stays broken for the next diagram.
    mermaid.mermaidAPI.reset();
    mermaid.initialize({
      startOnLoad: false,
      theme: theme === "dark" ? "dark" : "default",
      // Spec: CON-12, INV-19.
      // Why: "style" is mermaid's own default.
      dompurifyConfig: { FORBID_TAGS: ["style", "img"] },
      // Why: The list holds mermaid's default secure keys plus dompurifyConfig, so that an %%{init}%% directive in the document cannot loosen it.
      secure: ["secure", "securityLevel", "startOnLoad", "maxTextSize", "suppressErrorRendering", "maxEdges", "dompurifyConfig"],
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** @purity non-pure */
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(/** @purity non-pure */ () => {
        host.replaceChildren();
        // Why: Mermaid draws nothing more behind a drawing that never ends, so it gets a new frame; without one, every later diagram says that it could not be drawn.
        try {
          this._open();
        } catch {
          // Why: _render() says so for each diagram from now on.
        }
        // Why: WebKit goes on with the next drawing while the script of the new frame runs, so this one ends after it.
        reject(new Error("the drawing did not end"));
      }, LIMIT_MS);
    });
    // Why: A reaction added after the jobs of the frame ran would wait for a later task.
    const markup = new Promise<string>(/** @purity non-pure */ (resolve, reject) => {
      mermaid.render(id, preparedSource(source), host).then(/** @purity non-pure */ ({ svg }) => resolve(svg), reject);
    });
    try {
      if (this._jobs === "own" && host.ownerDocument.readyState === "loading") host.ownerDocument.write(RUN_JOBS);
      return await Promise.race([markup, limit]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Spec: 5.28 (4)(5).
   * @returns the URLs that wait for the consent
   * @purity non-pure
   */
  _putImages(content: DocumentFragment, images: string[]): string[] {
    const held = new Set<string>();
    for (const image of content.querySelectorAll(`image[${IMAGE_ATTR}]`)) {
      const url = images[Number(image.getAttribute(IMAGE_ATTR))];
      image.removeAttribute(IMAGE_ATTR);
      if (url === undefined) continue; // Why: The document can write the attribute itself.
      const address = this.gate.addressOf(url);
      if (address === null) held.add(url);
      else image.setAttribute("href", address);
    }
    return [...held];
  }

  /**
   * Spec: 5.28 (8).
   * Summary: The method shall turn the tooltip of a node into text that the browser itself shows.
   * @purity non-pure
   */
  _putTooltips(content: DocumentFragment) {
    const doc = content.ownerDocument;
    for (const node of content.querySelectorAll("[title]")) {
      if (node.namespaceURI !== SVG_NAMESPACE) continue;
      const reader = doc.createElement("div");
      reader.innerHTML = (node.getAttribute("title") as string).replace(/<br\s*\/?>/gi, "\n");
      const title = doc.createElementNS(SVG_NAMESPACE, "title");
      title.textContent = reader.textContent;
      node.removeAttribute("title");
      node.prepend(title);
    }
  }
}

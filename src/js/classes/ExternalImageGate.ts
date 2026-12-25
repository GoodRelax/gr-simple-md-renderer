import { CONFIG } from "../config.ts";
import { canCssValueFetch } from "../cssFetch.ts";
import { markSrcsetForReload, markUrlForReload } from "../imageReloadMark.ts";
import { srcsetCandidates } from "../srcset.ts";
import { trimUrlWhitespace } from "../urlEnds.ts";
import { SVG_NAMESPACE, attributeBeforeCleaning } from "../utils.ts";

// Spec: INV-19.
// Why: Only these schemes are guaranteed not to touch the network, so a local URL starts with data: or blob: after trimUrlWhitespace (the characters URL parsing strips).
// Why: Everything else is external (http(s), protocol-relative "//host", and
// relative paths), because the document is pasted or dropped, so a relative path
// would resolve against the host serving this app, which is a request the author
// of the .md controls.
// Why: URL parsing strips only C0 controls and SPACE, so a candidate that starts with U+00A0 or U+3000 is a relative URL.
const LOCAL_URL = /^(?:data|blob):/i;

const PENDING_SRC = "data-external-src";
const PENDING_SRCSET = "data-external-srcset";
const PLACEHOLDER_CLASS = "external-image-placeholder";

// Why: DOMPurify keeps these attributes (other than <img src/srcset>) by default, and they make the browser fetch a URL as soon as the element is rendered (<video src/poster>, <audio src>, <source src/srcset>, <track src>, <input type=image src>, <table background>).
// Why: They are removed for good rather than gated, because they are rare in
// Markdown, have no natural placeholder, and media is blocked by the CSP anyway
// (no media-src).
const FETCHING_ATTRS = ["src", "srcset", "poster", "background"];

// Why: The browser parses these attributes as CSS, where url(...) or image-set(...) can fetch a remote resource, so only same-document fragments (url(#id)) and raster images in a data: URL survive (cssFetch.ts).
const CSS_ATTRS = [
  "style",
  "fill",
  "stroke",
  "filter",
  "mask",
  "clip-path",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
];
const HREFS = ["href", "xlink:href"];
const GATED_ATTRS = [...FETCHING_ATTRS, ...HREFS, ...CSS_ATTRS];

/** @purity pure */
function isLocalUrl(value: string) {
  return LOCAL_URL.test(trimUrlWhitespace(value));
}

/**
 * Spec: INV-19, INV-110 (4).
 * @purity pure
 */
function srcsetUrls(srcset: string): string[] {
  return srcsetCandidates(srcset).map((candidate) => candidate.url);
}

/**
 * Spec: INV-19.
 * Why: A second reading keeps an external URL held even where srcsetUrls and the browser's parser disagree
 * @purity pure
 */
function approximateSrcsetUrls(srcset: string): string[] {
  return srcset
    .split(/,\s*/)
    .map((candidate) => candidate.trim().split(/\s+/)[0])
    .filter(Boolean);
}

/**
 * Spec: INV-19, INV-110 (4).
 * @purity pure
 */
function isLocalSrcset(srcset: string): boolean {
  return srcsetUrls(srcset).every(isLocalUrl) && approximateSrcsetUrls(srcset).every(isLocalUrl);
}

/**
 * Spec: INV-19.
 * Summary: The function shall tell whether an attribute (a lowercase name) with this value can make the browser fetch something.
 * Why: SVG elements such as <image> and <feImage> load their href, while links (<a>) only navigate. An element that takes its definition from an href opens a data: URL as a document of its own, which can fetch, so a data: URL stays in <image> only, where it is a picture.
 * @purity pure
 */
function canAttributeFetch(node: Element, name: string, value: string): boolean {
  if (FETCHING_ATTRS.includes(name)) return name === "srcset" ? !isLocalSrcset(value) : !isLocalUrl(value);
  if (HREFS.includes(name)) {
    const tag = node.nodeName.toLowerCase();
    const isOnlyFollowed = node.namespaceURI !== SVG_NAMESPACE || tag === "a" || trimUrlWhitespace(value).startsWith("#");
    if (isOnlyFollowed) return false;
    return tag !== "image" || !isLocalUrl(value);
  }
  return CSS_ATTRS.includes(name) && canCssValueFetch(value);
}

/**
 * @returns host name for display, or the raw value if unparsable
 * @purity semi-pure-immutable
 */
function hostOf(url: string): string {
  try {
    return new URL(url, document.baseURI).host || url;
  } catch (_) {
    return url;
  }
}

/**
 * Spec: CON-12, INV-19, INV-04.
 * Summary: The class shall hold back images from other sites until window.confirm gives consent (the same UI as PlantUML), which it keeps in memory only, for the document that is on screen when the user gives it, and revokes on Clear or when a new file is dropped: neutralize() is the DOMPurify hook, and apply() puts in the placeholders or loads the images.
 */
export default class ExternalImageGate {
  declare preview: HTMLElement;
  declare _currentDocument: number;
  declare _shownDocument: number;
  declare _grantedDocument: number | null;
  declare _reloadMark: string | null;
  declare _held: WeakMap<HTMLElement, (placeholder: HTMLElement) => void>;

  /** @purity non-pure */
  constructor(preview: HTMLElement) {
    this.preview = preview;
    this._currentDocument = 0; // Summary: The field shall hold a number that goes up with each document that needs a consent of its own (INV-43).
    this._shownDocument = 0; // Summary: The field shall hold the number of the document whose blocks are on screen.
    this._grantedDocument = null; // Summary: The field shall hold the number of the document that the consent is for, or null for none.
    /** Summary: The field shall hold the reload mark of the shown document (INV-110), or null. */
    this._reloadMark = null;
    this._held = new WeakMap();

    /** @purity non-pure */
    preview.addEventListener("click", (e) => {
      if (!this._findPlaceholderOf(e.target)) return;
      // Why: The image may sit inside a link (badges), and the click must not follow it.
      e.preventDefault();
      this.requestConsent();
    });
    /** @purity non-pure */
    preview.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (!this._findPlaceholderOf(e.target)) return;
      e.preventDefault();
      this.requestConsent();
    });
  }

  // Section: Queries

  /**
   * Spec: INV-19, INV-110 (1).
   * @returns the URL to load an image of the document from now, or null while it waits for the consent
   * @purity semi-pure-mutable
   */
  addressOf(url: string): string | null {
    if (isLocalUrl(url)) return url;
    return this._isGranted() ? markUrlForReload(url, this._reloadMark, document.baseURI) : null;
  }

  /**
   * Spec: INV-19 (4), INV-43 (5).
   * @purity semi-pure-mutable
   */
  _isGranted(): boolean {
    return this._grantedDocument === this._shownDocument;
  }

  // Section: Commands

  /**
   * Summary: The method shall run as the DOMPurify afterSanitizeAttributes hook.
   * Why: It runs on every element of the sanitized fragment, before it is
   * inserted into the live document, so no request can start from the attributes it removes.
   * @purity non-pure
   */
  neutralize(node: Element) {
    if (node.nodeType !== 1) return;
    const tag = node.nodeName.toLowerCase();

    // Why: Only this class may write these markers, so the document's own are never trusted.
    node.removeAttribute(PENDING_SRC);
    node.removeAttribute(PENDING_SRCSET);

    if (tag === "img" && node.namespaceURI !== SVG_NAMESPACE) {
      this._holdAttribute(node, "src", PENDING_SRC);
      this._holdAttribute(node, "srcset", PENDING_SRCSET);
    }

    for (const name of GATED_ATTRS) {
      const value = attributeBeforeCleaning(node, name);
      if (value !== null && canAttributeFetch(node, name, value)) node.removeAttribute(name);
    }
  }

  /**
   * Spec: INV-43.
   * Summary: The method shall turn the pending images under root (the whole preview by default, the replaced block in a partial render) into placeholders, or load them right away when consent is active.
   * @purity non-pure
   */
  apply(root: ParentNode = this.preview) {
    const pending = root.querySelectorAll(`img[${PENDING_SRC}], img[${PENDING_SRCSET}]`) as NodeListOf<HTMLImageElement>;
    /** @purity non-pure */
    pending.forEach((img) => {
      if (this._isGranted()) {
        this._restoreImage(img);
      } else {
        img.replaceWith(this._placeholderOfImage(img));
      }
    });
  }

  /**
   * Summary: On OK, the method shall keep the consent for later renders of the document on screen and load the pending images.
   * @returns true if consent was given
   * @purity non-pure
   */
  requestConsent(): boolean {
    const placeholders = [
      ...this.preview.querySelectorAll(`.${PLACEHOLDER_CLASS}`),
    ] as HTMLElement[];
    if (placeholders.length === 0) return false;

    // Why: The sentence is fixed (owner ruling R14), so the placeholders name the hosts.
    if (!window.confirm(CONFIG.messages.externalImage.consent)) return false;

    this._grantedDocument = this._shownDocument;
    /** @purity non-pure */
    placeholders.forEach((placeholder) => this._held.get(placeholder)?.(placeholder));
    return true;
  }

  /**
   * Spec: INV-43 (2)(5).
   * Summary: The method shall end the consent, and let no consent for the document still on screen count for the next one.
   * @purity non-pure
   */
  revoke() {
    this._currentDocument++;
    this._grantedDocument = null;
  }

  /**
   * Spec: INV-43 (5).
   * Summary: The method shall take the current document as the one on screen, from the moment its blocks are there.
   * Why: The blocks of the document before can stay for seconds after revoke(), and the user can still click them.
   * @purity non-pure
   */
  noteDocumentShown() {
    this._shownDocument = this._currentDocument;
  }

  /**
   * Spec: INV-110 (1)(5).
   * Summary: The method shall put this mark on the images loaded from now on, while null loads them as written.
   * @purity non-pure
   */
  setReloadMark(mark: string | null) {
    this._reloadMark = mark;
  }

  // Section: Internals

  /**
   * @param name - "src" | "srcset"
   * @purity non-pure
   */
  _holdAttribute(img: Element, name: string, pendingName: string) {
    const value = img.getAttribute(name);
    if (value === null) return;
    const isLocal = name === "srcset" ? isLocalSrcset(value) : isLocalUrl(value);
    if (isLocal) return;
    img.setAttribute(pendingName, value);
    img.removeAttribute(name);
  }

  /** @purity non-pure */
  _restoreImage(img: HTMLImageElement) {
    const srcset = img.getAttribute(PENDING_SRCSET);
    if (srcset !== null) {
      img.setAttribute("srcset", markSrcsetForReload(srcset, this._reloadMark, document.baseURI));
      img.removeAttribute(PENDING_SRCSET);
    }
    const src = img.getAttribute(PENDING_SRC);
    if (src !== null) {
      img.setAttribute("src", markUrlForReload(src, this._reloadMark, document.baseURI));
      img.removeAttribute(PENDING_SRC);
    }
  }

  /** @purity non-pure */
  _placeholderOfImage(img: HTMLImageElement): HTMLSpanElement {
    const urls = [];
    const src = img.getAttribute(PENDING_SRC);
    if (src !== null) urls.push(src);
    const srcset = img.getAttribute(PENDING_SRCSET);
    if (srcset !== null) {
      const external = srcsetUrls(srcset).filter((u) => !isLocalUrl(u));
      urls.push(...(external.length > 0 ? external : approximateSrcsetUrls(srcset)));
    }
    /** @purity non-pure */
    return this.placeholderOf(urls, (placeholder) => {
      this._restoreImage(img);
      placeholder.replaceWith(img);
    }, img.getAttribute("alt")?.trim());
  }

  /**
   * Spec: INV-19, 5.28 (4).
   * @param show - called after the consent, with the placeholder in its place
   * @purity non-pure
   */
  placeholderOf(urls: string[], show: (placeholder: HTMLElement) => void, alt?: string): HTMLSpanElement {
    const hosts = [...new Set(urls.filter((u) => !isLocalUrl(u)).map(hostOf))];

    // Why: A span, not a <button>, because badges are often wrapped in <a>, and a button
    // inside a link is invalid HTML.
    const placeholder = document.createElement("span");
    placeholder.className = PLACEHOLDER_CLASS;
    placeholder.setAttribute("role", "button");
    placeholder.tabIndex = 0;
    placeholder.textContent = CONFIG.messages.externalImage.placeholder(alt ?? "", hosts.join(", "));
    placeholder.title = CONFIG.messages.externalImage.placeholderTitle;

    this._held.set(placeholder, show);
    return placeholder;
  }

  /** @purity semi-pure-mutable */
  _findPlaceholderOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    const placeholder = target.closest(`.${PLACEHOLDER_CLASS}`) as HTMLElement | null;
    return placeholder && this.preview.contains(placeholder)
      ? placeholder
      : null;
  }
}

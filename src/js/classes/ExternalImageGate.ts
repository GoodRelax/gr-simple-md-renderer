import { CONFIG } from "../config.ts";
import { markSrcsetForReload, markUrlForReload } from "../imageReloadMark.ts";
import { SVG_NAMESPACE, attributeBeforeCleaning } from "../utils.ts";
import { FETCHING_ATTRS, CSS_ATTRS, HREFS, isLocalUrl, srcsetUrls, approximateSrcsetUrls, isLocalSrcset, canAttributeFetch } from "../attributeFetches.ts";

const PENDING_SRC = "data-external-src";
const PENDING_SRCSET = "data-external-srcset";
const PLACEHOLDER_CLASS = "external-image-placeholder";
const GATED_ATTRS = [...FETCHING_ATTRS, ...HREFS, ...CSS_ATTRS];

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

// Section: non-pure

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

  // Section: semi-pure-mutable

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

  // Section: semi-pure-mutable: internals

  /** @purity semi-pure-mutable */
  _findPlaceholderOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null;
    const placeholder = target.closest(`.${PLACEHOLDER_CLASS}`) as HTMLElement | null;
    return placeholder && this.preview.contains(placeholder)
      ? placeholder
      : null;
  }

  // Section: non-pure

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

  // Section: non-pure: internals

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
}

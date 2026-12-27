import { CONFIG } from "../config.ts";
import { markSrcsetForReload, markUrlForReload } from "../imageReloadMark.ts";
import { isLocalUrl, srcsetUrls, approximateSrcsetUrls } from "../attributeFetches.ts";
import { PENDING_SRC, PENDING_SRCSET } from "../attributeRemoval.ts";
import type { ImagePlaceholderPort, ImageReloadMarkPort } from "../consentPorts.ts";
import type AskToLoadImages from "./AskToLoadImages.ts";

const PLACEHOLDER_CLASS = "external-image-placeholder";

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
 * Spec: CON-12, INV-19.
 * Summary: The class shall put placeholders in the place of the images from other sites until AskToLoadImages allows them, and then the images.
 */
export default class DomImagePlaceholder implements ImagePlaceholderPort, ImageReloadMarkPort {
  declare preview: HTMLElement;
  declare _reloadMark: string | null;
  declare _images: Pick<AskToLoadImages, "isAllowed" | "ask">;
  declare _held: WeakMap<HTMLElement, (placeholder: HTMLElement) => void>;

  /** @purity non-pure */
  constructor(preview: HTMLElement, images: Pick<AskToLoadImages, "isAllowed" | "ask">) {
    this.preview = preview;
    this._images = images;
    /** Summary: The field shall hold the reload mark of the shown document (INV-110), or null. */
    this._reloadMark = null;
    this._held = new WeakMap();

    /** @purity non-pure */
    preview.addEventListener("click", (e) => {
      if (!this._findPlaceholderOf(e.target)) return;
      // Why: The image may sit inside a link (badges), and the click must not follow it.
      e.preventDefault();
      this._images.ask(this);
    });
    /** @purity non-pure */
    preview.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      if (!this._findPlaceholderOf(e.target)) return;
      e.preventDefault();
      this._images.ask(this);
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
    return this._images.isAllowed() ? markUrlForReload(url, this._reloadMark, document.baseURI) : null;
  }

  /** @purity semi-pure-mutable */
  placeholders(): HTMLElement[] {
    return [...this.preview.querySelectorAll<HTMLElement>(`.${PLACEHOLDER_CLASS}`)];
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
   * Spec: INV-43.
   * Summary: The method shall turn the pending images under root (the whole preview by default, the replaced block in a partial render) into placeholders, or load them right away when consent is active.
   * @purity non-pure
   */
  applyImageConsentIn(root: ParentNode = this.preview) {
    const pending = root.querySelectorAll(`img[${PENDING_SRC}], img[${PENDING_SRCSET}]`) as NodeListOf<HTMLImageElement>;
    /** @purity non-pure */
    pending.forEach((img) => {
      if (this._images.isAllowed()) {
        this._restoreImage(img);
      } else {
        img.replaceWith(this._createPlaceholderOfImage(img));
      }
    });
  }

  /**
   * Spec: INV-19 (3).
   * Summary: The method shall put the image of each placeholder back, and leave a placeholder that the document itself wrote.
   * @purity non-pure
   */
  showImages(placeholders: HTMLElement[]) {
    for (const placeholder of placeholders) this._held.get(placeholder)?.(placeholder);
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
  createPlaceholder(urls: string[], show: (placeholder: HTMLElement) => void, alt?: string): HTMLSpanElement {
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
  _createPlaceholderOfImage(img: HTMLImageElement): HTMLSpanElement {
    const urls = [];
    const src = img.getAttribute(PENDING_SRC);
    if (src !== null) urls.push(src);
    const srcset = img.getAttribute(PENDING_SRCSET);
    if (srcset !== null) {
      const external = srcsetUrls(srcset).filter((u) => !isLocalUrl(u));
      urls.push(...(external.length > 0 ? external : approximateSrcsetUrls(srcset)));
    }
    /** @purity non-pure */
    return this.createPlaceholder(urls, (placeholder) => {
      this._restoreImage(img);
      placeholder.replaceWith(img);
    }, img.getAttribute("alt")?.trim());
  }
}

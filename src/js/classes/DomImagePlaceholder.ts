import { CONFIG } from "../config.ts";
import { markSrcsetForReload, markUrlForReload } from "../imageReloadMark.ts";
import { shownFolderOf } from "../documentFolder.ts";
import { srcsetWithAddresses } from "../srcset.ts";
import { isLocalUrl, srcsetUrls, approximateSrcsetUrls } from "../attributeFetches.ts";
import { PENDING_SRC, PENDING_SRCSET } from "../attributeRemoval.ts";
import type { ImagePlaceholderPort, ImageReloadMarkPort } from "../consentPorts.ts";
import type AskToLoadImages from "./AskToLoadImages.ts";

const PLACEHOLDER_CLASS = "external-image-placeholder";

/** Summary: The type shall hold what a placeholder waits with: the addresses that need a consent, and what puts the image back. */
type HeldImage = { addresses: string[]; show: (placeholder: HTMLElement) => void };

/** Summary: The type shall hold the use case that the class asks. */
type ImageConsent = Pick<AskToLoadImages, "isAllowed" | "pictureOf" | "ask">;

/** @purity pure */
const outsideOf = (urls: string[]) => urls.filter((url) => !isLocalUrl(url));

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
 * Spec: CON-12, INV-19, INV-143.
 * Summary: The class shall put placeholders in the place of the images from other sites and other folders until AskToLoadImages allows them, and then the images.
 */
export default class DomImagePlaceholder implements ImagePlaceholderPort, ImageReloadMarkPort {
  declare preview: HTMLElement;
  declare _reloadMark: string | null;
  declare _images: ImageConsent;
  declare _held: WeakMap<HTMLElement, HeldImage>;

  /** @purity non-pure */
  constructor(preview: HTMLElement, images: ImageConsent) {
    this.preview = preview;
    this._images = images;
    /** Summary: The field shall hold the reload mark of the shown document (INV-110), or null. */
    this._reloadMark = null;
    this._held = new WeakMap();

    /** @purity non-pure */
    preview.addEventListener("click", (e) => {
      const pressed = this._findPlaceholderOf(e.target);
      if (!pressed) return;
      // Why: The image may sit inside a link (badges), and the click must not follow it.
      e.preventDefault();
      this._images.ask(this, pressed);
    });
    /** @purity non-pure */
    preview.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const pressed = this._findPlaceholderOf(e.target);
      if (!pressed) return;
      e.preventDefault();
      this._images.ask(this, pressed);
    });
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-19, INV-110 (1), INV-143.
   * @returns the URL to load an image of the document from now, or null while it waits for the consent
   * @purity semi-pure-mutable
   */
  addressOf(url: string): string | null {
    return this._images.isAllowed(outsideOf([url])) ? this._loadedAddress(url) : null;
  }

  /** @purity semi-pure-mutable */
  placeholders(): HTMLElement[] {
    return [...this.preview.querySelectorAll<HTMLElement>(`.${PLACEHOLDER_CLASS}`)];
  }

  /**
   * Spec: INV-143 (3).
   * @returns null for a placeholder that the document itself wrote
   * @purity semi-pure-mutable
   */
  addressesOf(placeholder: HTMLElement): string[] | null {
    return this._held.get(placeholder)?.addresses ?? null;
  }

  // Section: semi-pure-mutable: internals

  /**
   * Spec: INV-110 (1), INV-143 (2).
   * Summary: The method shall return the address that the browser loads a URL of the document from.
   * @purity semi-pure-mutable
   */
  _loadedAddress(url: string): string {
    if (isLocalUrl(url)) return url;
    return markUrlForReload(this._images.pictureOf(url).address, this._reloadMark, document.baseURI);
  }

  /**
   * Summary: The method shall return the URLs outside the document that an image waits with, in both readings of its srcset.
   * @purity semi-pure-mutable
   */
  _pendingUrls(img: HTMLImageElement): string[] {
    const src = img.getAttribute(PENDING_SRC);
    const srcset = img.getAttribute(PENDING_SRCSET) ?? "";
    return outsideOf([...(src === null ? [] : [src]), ...srcsetUrls(srcset), ...approximateSrcsetUrls(srcset)]);
  }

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
   * Summary: The method shall turn the pending images under root (the whole preview by default, the replaced block in a partial render) into placeholders, or load them right away when nothing about them must be asked.
   * @purity non-pure
   */
  applyImageConsentIn(root: ParentNode = this.preview) {
    const pending = root.querySelectorAll(`img[${PENDING_SRC}], img[${PENDING_SRCSET}]`) as NodeListOf<HTMLImageElement>;
    /** @purity non-pure */
    pending.forEach((img) => {
      if (this._images.isAllowed(this._pendingUrls(img))) {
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
    for (const placeholder of placeholders) this._held.get(placeholder)?.show(placeholder);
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
   * Spec: INV-19, INV-143 (4), 5.28 (4).
   * @param urls - the ones that the text names
   * @param show - called after the consent, with the placeholder in its place
   * @param held - all that the consent must cover, or the URLs of the text when it is left out
   * @purity non-pure
   */
  createPlaceholder(urls: string[], show: (placeholder: HTMLElement) => void, alt?: string, held: string[] = urls): HTMLSpanElement {
    const { externalImage, otherFolderImage } = CONFIG.messages;
    const pictures = outsideOf(urls).filter((url) => !this._images.isAllowed([url])).map((url) => this._images.pictureOf(url));
    const hosts = pictures.filter(({ place }) => place === "elsewhere").map(({ address }) => hostOf(address));
    const folders = pictures.filter(({ place }) => place === "otherFolder").map(({ address }) => shownFolderOf(address));
    const isOnlyFolders = hosts.length === 0 && folders.length > 0;
    const [texts, sources] = isOnlyFolders ? [otherFolderImage, folders] : [externalImage, hosts];

    // Why: A span, not a <button>, because badges are often wrapped in <a>, and a button
    // inside a link is invalid HTML.
    const placeholder = document.createElement("span");
    placeholder.className = PLACEHOLDER_CLASS;
    placeholder.setAttribute("role", "button");
    placeholder.tabIndex = 0;
    placeholder.textContent = texts.placeholder(alt ?? "", [...new Set(sources)].join(", "));
    placeholder.title = texts.placeholderTitle;

    this._held.set(placeholder, { addresses: outsideOf(held), show });
    return placeholder;
  }

  /** @purity non-pure */
  _restoreImage(img: HTMLImageElement) {
    const srcset = img.getAttribute(PENDING_SRCSET);
    if (srcset !== null) {
      const placed = srcsetWithAddresses(srcset, (url) => this._images.pictureOf(url).address);
      img.setAttribute("srcset", markSrcsetForReload(placed, this._reloadMark, document.baseURI));
      img.removeAttribute(PENDING_SRCSET);
    }
    const src = img.getAttribute(PENDING_SRC);
    if (src !== null) {
      img.setAttribute("src", this._loadedAddress(src));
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
      const read = outsideOf(srcsetUrls(srcset));
      urls.push(...(this._images.isAllowed(read) ? approximateSrcsetUrls(srcset) : read));
    }
    /** @purity non-pure */
    return this.createPlaceholder(urls, (placeholder) => {
      this._restoreImage(img);
      placeholder.replaceWith(img);
    }, img.getAttribute("alt")?.trim(), this._pendingUrls(img));
  }
}

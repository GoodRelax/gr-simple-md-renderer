import { CONFIG } from "../config.ts";
import { markSrcsetForReload, markUrlForReload } from "../imageReloadMark.ts";
import { shownFolderOf } from "../documentFolder.ts";
import { srcsetCandidates, srcsetWithAddresses } from "../srcset.ts";
import { isLocalUrl, srcsetUrls, approximateSrcsetUrls } from "../attributeFetches.ts";
import { PENDING_SRC, PENDING_SRCSET } from "../attributeRemoval.ts";
import { noteImagePlaceholder } from "../domMediaHeights.ts";
import type { ImagePlaceholderPort, ImageReloadMarkPort } from "../consentPorts.ts";
import type AskToLoadImages from "./AskToLoadImages.ts";

const PLACEHOLDER_CLASS = "external-image-placeholder";

/** Summary: The type shall hold what a placeholder waits with: the addresses that need a consent, what puts the image back, and the alt and the addresses that its text names. */
type HeldImage = { addresses: string[]; show: (placeholder: HTMLElement) => void; alt: string; namedUrls: () => string[] };

/** Summary: The type shall hold the use case that the class asks. */
type ImageConsent = Pick<AskToLoadImages, "isAllowed" | "laterCheckFor" | "pictureOf" | "ask">;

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
  declare _retryGeneration: number;
  declare _images: ImageConsent;
  declare _held: WeakMap<HTMLElement, HeldImage>;
  declare _writtenUrls: WeakMap<Element, string>;

  /** @purity non-pure */
  constructor(preview: HTMLElement, images: ImageConsent) {
    this.preview = preview;
    this._images = images;
    /** Summary: The field shall hold the reload mark of the shown document (INV-110), or null. */
    this._reloadMark = null;
    this._retryGeneration = 0;
    this._held = new WeakMap();
    /** Summary: The field shall hold the URL of each image of a diagram as the document writes it (INV-143 (6)). */
    this._writtenUrls = new WeakMap();

    /** @purity non-pure */
    const press = (e: MouseEvent) => {
      const pressed = this._findPlaceholderOf(e.target);
      if (!pressed) return;
      // Spec: INV-124 (4).
      e.preventDefault();
      this._askAbout(pressed);
    };
    preview.addEventListener("click", press);
    /** @purity non-pure */
    preview.addEventListener("auxclick", (e) => {
      if (e.button === 1) press(e);
    });
    /** @purity non-pure */
    preview.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      const pressed = this._findPlaceholderOf(e.target);
      if (!pressed) return;
      e.preventDefault();
      this._askAbout(pressed);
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

  /**
   * Spec: INV-143 (6).
   * @returns the URL of an image of a diagram as the document writes it, or null for an image that noteWrittenUrl() did not name
   * @purity semi-pure-mutable
   */
  writtenUrlOf(image: Element): string | null {
    return this._writtenUrls.get(image) ?? null;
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

  /**
   * Spec: INV-19, INV-143 (4).
   * Summary: The method shall return the texts of a placeholder, which name each place that the user must still allow.
   * @purity semi-pure-mutable
   */
  _textsOf({ alt, namedUrls }: HeldImage): { text: string; title: string } {
    const { externalImage, otherFolderImage } = CONFIG.messages;
    const pictures = outsideOf(namedUrls()).filter((url) => !this._images.isAllowed([url])).map((url) => this._images.pictureOf(url));
    const isOnlyFolders = pictures.length > 0 && pictures.every(({ place }) => place === "otherFolder");
    const texts = isOnlyFolders ? otherFolderImage : externalImage;
    const sources = pictures.map(({ place, address }) => (place === "otherFolder" ? shownFolderOf(address) : hostOf(address)));
    return { text: texts.placeholder(alt, [...new Set(sources)].join(", ")), title: texts.placeholderTitle };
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
   * Spec: INV-110 (1)(5)(8).
   * Summary: The method shall use the mark for new requests and end retries for the previous document when the mark is cleared.
   * @purity non-pure
   */
  setReloadMark(mark: string | null) {
    this._reloadMark = mark;
    if (mark === null) this._retryGeneration++;
  }

  /**
   * Spec: INV-143 (6).
   * Summary: The method shall keep the URL of an image of a diagram as the document writes it, because the image itself holds the address that it loads from.
   * Summary: An image of a diagram that got the reload mark shall be retried as _retryOnce() does (INV-110 (8)).
   * @purity non-pure
   */
  noteWrittenUrl(image: Element, url: string) {
    this._writtenUrls.set(image, url);
    if (this._reloadMark === null || isLocalUrl(url)) return;
    const unmarked = this._images.pictureOf(url).address;
    if (image.getAttribute("href") === unmarked) return;
    /** @purity non-pure */
    this._retryOnce(image, [url], () => image.setAttribute("href", unmarked));
  }

  /**
   * Spec: INV-19, INV-143 (4), 5.28 (4).
   * @param urls - the ones that wait for a consent
   * @param show - called after the consent, with the placeholder in its place
   * @purity non-pure
   */
  createPlaceholder(urls: string[], show: (placeholder: HTMLElement) => void): HTMLSpanElement {
    /** @purity pure */
    return this._createPlaceholderFor({ addresses: outsideOf(urls), show, alt: "", namedUrls: () => urls });
  }

  // Section: non-pure: internals

  /**
   * Spec: INV-19 (3), INV-143 (3)(4).
   * Summary: The method shall ask about the pressed placeholder, and make the text of each placeholder that still waits name what the user must still allow.
   * @purity non-pure
   */
  _askAbout(pressed: HTMLElement) {
    this._images.ask(this, pressed);
    for (const placeholder of this.placeholders()) {
      const held = this._held.get(placeholder);
      // Why: A diagram that waits for nothing more keeps its placeholder until it is drawn again.
      if (held && !this._images.isAllowed(held.addresses)) this._writeTexts(placeholder, held);
    }
  }

  /** @purity non-pure */
  _writeTexts(placeholder: HTMLElement, held: HeldImage) {
    const { text, title } = this._textsOf(held);
    if (placeholder.textContent === text) return;
    placeholder.textContent = text;
    placeholder.title = title;
  }

  /** @purity non-pure */
  _createPlaceholderFor(held: HeldImage): HTMLSpanElement {
    // Why: A span, not a <button>, because badges are often wrapped in <a>, and a button
    // inside a link is invalid HTML.
    const placeholder = document.createElement("span");
    placeholder.className = PLACEHOLDER_CLASS;
    placeholder.setAttribute("role", "button");
    placeholder.tabIndex = 0;
    this._writeTexts(placeholder, held);
    this._held.set(placeholder, held);
    return placeholder;
  }

  /** @purity non-pure */
  _restoreImage(img: HTMLImageElement) {
    const srcset = img.getAttribute(PENDING_SRCSET);
    const src = img.getAttribute(PENDING_SRC);
    const addresses = this._pendingUrls(img);
    const unmarked: [string, string][] = [];
    let isMarked = false;
    if (srcset !== null) {
      const placed = srcsetWithAddresses(srcset, (url) => this._images.pictureOf(url).address);
      img.setAttribute("srcset", markSrcsetForReload(placed, this._reloadMark, document.baseURI));
      img.removeAttribute(PENDING_SRCSET);
      unmarked.push(["srcset", placed]);
      /** @purity semi-pure-mutable */
      isMarked = srcsetCandidates(placed).some(({ url }) => markUrlForReload(url, this._reloadMark, document.baseURI) !== url);
    }
    if (src !== null) {
      const address = isLocalUrl(src) ? src : this._images.pictureOf(src).address;
      const loaded = this._loadedAddress(src);
      img.setAttribute("src", loaded);
      img.removeAttribute(PENDING_SRC);
      unmarked.push(["src", address]);
      isMarked ||= loaded !== address;
    }
    if (!isMarked) return;
    /** @purity non-pure */
    this._retryOnce(img, addresses, () => {
      for (const [name, value] of unmarked) img.setAttribute(name, value);
    });
  }

  /**
   * Spec: INV-110 (8), INV-19.
   * Summary: When the first load of a marked image fails, the method shall call restore once, and only while the consent still holds for the same document.
   * Why: A server that signs with a name that isSignedUrl does not know refuses the marked URL.
   * @purity non-pure
   */
  _retryOnce(image: Element, addresses: string[], restore: () => void) {
    const generation = this._retryGeneration;
    const mayStillLoad = this._images.laterCheckFor(addresses);
    /** @purity non-pure */
    const forget = () => {
      image.removeEventListener("load", forget);
      image.removeEventListener("error", onError);
    };
    /** @purity non-pure */
    const onError = () => {
      forget();
      if (generation === this._retryGeneration && mayStillLoad()) restore();
    };
    image.addEventListener("load", forget);
    image.addEventListener("error", onError);
  }

  /** @purity non-pure */
  _createPlaceholderOfImage(img: HTMLImageElement): HTMLSpanElement {
    const src = img.getAttribute(PENDING_SRC);
    const srcset = img.getAttribute(PENDING_SRCSET) ?? "";
    const read = outsideOf(srcsetUrls(srcset));
    /** @purity semi-pure-mutable */
    const namedUrls = () => [...(src === null ? [] : [src]), ...(this._images.isAllowed(read) ? approximateSrcsetUrls(srcset) : read)];
    /** @purity non-pure */
    const show = (placeholder: HTMLElement) => {
      this._restoreImage(img);
      placeholder.replaceWith(img);
    };
    const placeholder = this._createPlaceholderFor({ addresses: this._pendingUrls(img), show, alt: img.getAttribute("alt")?.trim() ?? "", namedUrls });
    noteImagePlaceholder(placeholder);
    return placeholder;
  }
}

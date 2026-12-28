import MarkdownTextOps from "./MarkdownTextOps.ts";
import { folderUrlOf, picturePlaceOf } from "../documentFolder.ts";
import type { AskedPlace, ImageConsentPort, ImagePlaceholderPort } from "../consentPorts.ts";
import type { PicturePlace } from "../documentFolder.ts";
import type { DrawnBlock } from "../renderingPorts.ts";

/** Summary: The type shall hold what belongs to one document: the folder it came from (null: not known), and the places whose images the user allowed for it. */
type DocumentImages = { folderUrl: string | null; allowed: Set<AskedPlace> };

/**
 * Spec: CON-12, INV-04, INV-19, INV-43, INV-143.
 * Summary: The class shall load the images in the folder of the document at once, and those from other sites and from other folders only when the user allows them, for one document, and keep the consents in memory only.
 */
export default class AskToLoadImages {
  declare _question: ImageConsentPort;
  declare _currentDocument: DocumentImages;
  declare _shownDocument: DocumentImages;

  /** @purity non-pure */
  constructor(question: ImageConsentPort) {
    this._question = question;
    this._currentDocument = { folderUrl: null, allowed: new Set() }; // Summary: The field shall hold a new object for each document that needs a consent of its own (INV-43).
    this._shownDocument = this._currentDocument; // Summary: The field shall hold the object of the document whose blocks are on screen.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-19 (4), INV-43 (5), INV-143 (2)(3).
   * Summary: The method shall return true while the document on screen may load all of these addresses without a question.
   * @param addresses - as written in the document, without the ones that load nothing from outside of it
   * @purity semi-pure-mutable
   */
  isAllowed(addresses: string[]): boolean {
    return this._placesToAsk(addresses).length === 0;
  }

  /**
   * Spec: INV-143 (2).
   * Summary: The method shall tell where an image of the document on screen stands, and the address to load it from.
   * @param address - as written in the document
   * @purity semi-pure-mutable
   */
  pictureOf(address: string): PicturePlace {
    return picturePlaceOf(address, this._shownDocument.folderUrl);
  }

  /**
   * Spec: INV-110 (8).
   * Summary: The method shall return a check, for a later time, that returns true while the document now on screen is still the current one and may load these addresses.
   * @param addresses - as isAllowed() takes them
   * @purity semi-pure-mutable
   */
  laterCheckFor(addresses: string[]): () => boolean {
    const asked = this._shownDocument;
    /** @purity semi-pure-mutable */
    return () => asked === this._currentDocument && this.isAllowed(addresses);
  }

  // Section: semi-pure-mutable: internals

  /**
   * Spec: INV-143 (2)(3).
   * Summary: The method shall return the places that the user must still allow before these addresses load.
   * @purity semi-pure-mutable
   */
  _placesToAsk(addresses: string[]): AskedPlace[] {
    const asked = new Set<AskedPlace>();
    for (const address of addresses) {
      const { place } = this.pictureOf(address);
      if (place !== "inside" && !this._shownDocument.allowed.has(place)) asked.add(place);
    }
    return [...asked];
  }

  // Section: non-pure

  /**
   * Spec: INV-19 (3)(5), INV-143 (3).
   * Summary: When an image waits, the method shall ask the user for each place that the pressed placeholder waits for, and on OK keep the consent for the document on screen and show each image that waits for nothing more.
   * Why: A consent for other folders must load nothing from the web, and the other way round. The consent is there before the images come back, because a diagram that is drawn again asks for it.
   * @param pressed - asks for other sites when it holds no image
   * @purity non-pure
   */
  ask(images: ImagePlaceholderPort, pressed: DrawnBlock) {
    const placeholders = images.placeholders();
    if (placeholders.length === 0) return;
    const held = images.addressesOf(pressed);
    for (const place of held === null ? (["elsewhere"] as const) : this._placesToAsk(held)) {
      if (!this._question.confirmImageLoading(place)) break;
      this._shownDocument.allowed.add(place);
    }
    /** @purity semi-pure-mutable */
    const isReady = (placeholder: DrawnBlock) => {
      const addresses = images.addressesOf(placeholder);
      return addresses !== null && this.isAllowed(addresses);
    };
    images.showImages(placeholders.filter(isReady));
  }

  /**
   * Spec: INV-43 (2)(5), INV-143 (1).
   * Summary: The method shall end the consents, and let neither a consent nor the folder of the document still on screen count for the next one.
   * @param fullPath - of the next document, from the launcher only (INV-105), or null when it is not known
   * @purity non-pure
   */
  endConsent(fullPath: string | null = null) {
    this._shownDocument.allowed.clear();
    this._currentDocument = { folderUrl: folderUrlOf(fullPath), allowed: new Set() };
  }

  /**
   * Spec: INV-43 (6).
   * Summary: When after took the place of most of before, the method shall end the consent, as for another document.
   * Why: A comparison that fails ends the consent too, so an error never lets the next text load images without a question.
   * @purity non-pure
   */
  endConsentIfOtherText(before: string, after: string) {
    let isOther = true;
    try {
      isOther = MarkdownTextOps.isMostlyReplaced(before, after);
    } finally {
      if (isOther) this.endConsent();
    }
  }

  /**
   * Spec: INV-43 (5).
   * Summary: The method shall take the current document as the one on screen, from the moment its blocks are there.
   * Why: The blocks of the document before can stay for seconds after endConsent(), and the user can still click them.
   * @purity non-pure
   */
  noteDocumentShown() {
    this._shownDocument = this._currentDocument;
  }
}

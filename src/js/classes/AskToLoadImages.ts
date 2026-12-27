import MarkdownTextOps from "./MarkdownTextOps.ts";
import type { ImageConsentPort, ImagePlaceholderPort } from "../consentPorts.ts";

/**
 * Spec: CON-12, INV-04, INV-19, INV-43.
 * Summary: The class shall load the images from other sites only when the user allows them, for one document, and keep the consent in memory only.
 */
export default class AskToLoadImages {
  declare _question: ImageConsentPort;
  declare _currentDocument: number;
  declare _shownDocument: number;
  declare _allowedDocument: number | null;

  /** @purity non-pure */
  constructor(question: ImageConsentPort) {
    this._question = question;
    this._currentDocument = 0; // Summary: The field shall hold a number that goes up with each document that needs a consent of its own (INV-43).
    this._shownDocument = 0; // Summary: The field shall hold the number of the document whose blocks are on screen.
    this._allowedDocument = null; // Summary: The field shall hold the number of the document that the consent is for, or null for none.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-19 (4), INV-43 (5).
   * Summary: The method shall return true while the images of the document on screen may load.
   * @purity semi-pure-mutable
   */
  isAllowed(): boolean {
    return this._allowedDocument === this._shownDocument;
  }

  // Section: non-pure

  /**
   * Spec: INV-19 (3)(5).
   * Summary: When an image waits, the method shall ask the user, and on OK keep the consent for the document on screen and show the images.
   * Why: The consent is there before the images come back, because a diagram that is drawn again asks for it.
   * @purity non-pure
   */
  ask(images: ImagePlaceholderPort) {
    const placeholders = images.placeholders();
    if (placeholders.length === 0) return;
    if (!this._question.confirmImageLoading()) return;
    this._allowedDocument = this._shownDocument;
    images.showImages(placeholders);
  }

  /**
   * Spec: INV-43 (2)(5).
   * Summary: The method shall end the consent, and let no consent for the document still on screen count for the next one.
   * @purity non-pure
   */
  endConsent() {
    this._currentDocument++;
    this._allowedDocument = null;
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

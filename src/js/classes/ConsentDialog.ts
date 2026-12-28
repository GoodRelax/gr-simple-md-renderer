import { CONFIG } from "../config.ts";
import type { AskedPlace, DiagramConsentPort, ImageConsentPort } from "../consentPorts.ts";

/**
 * Spec: CON-04, CON-12.
 * Summary: The class shall ask the user with window.confirm before the page loads images from other sites or other folders, or sends diagrams.
 */
export default class ConsentDialog implements ImageConsentPort, DiagramConsentPort {
  /**
   * Spec: INV-149.
   * @purity non-pure
   */
  askHigher(name: string): boolean {
    return window.confirm(CONFIG.messages.linkedDocuments.outsideFolder(name));
  }

  /**
   * Spec: INV-19, INV-143 (3).
   * Why: Each sentence is fixed (owner ruling R14), so the placeholders name the hosts and the folders.
   * @purity non-pure
   */
  confirmImageLoading(place: AskedPlace): boolean {
    const { externalImage, otherFolderImage } = CONFIG.messages;
    return window.confirm((place === "elsewhere" ? externalImage : otherFolderImage).consent);
  }

  /**
   * Spec: INV-02.
   * @purity non-pure
   */
  confirmDiagramSending(): boolean {
    return window.confirm(CONFIG.messages.plantuml.consent);
  }
}

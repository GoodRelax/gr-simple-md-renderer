import { CONFIG } from "../config.ts";
import type { DiagramConsentPort, ImageConsentPort } from "../consentPorts.ts";

/**
 * Spec: CON-04, CON-12.
 * Summary: The class shall ask the user with window.confirm before the page loads images from other sites or sends diagrams.
 */
export default class ConsentDialog implements ImageConsentPort, DiagramConsentPort {
  /**
   * Spec: INV-19.
   * Why: The sentence is fixed (owner ruling R14), so the placeholders name the hosts.
   * @purity non-pure
   */
  confirmImageLoading(): boolean {
    return window.confirm(CONFIG.messages.externalImage.consent);
  }

  /**
   * Spec: INV-02.
   * @purity non-pure
   */
  confirmDiagramSending(): boolean {
    return window.confirm(CONFIG.messages.plantuml.consent);
  }
}

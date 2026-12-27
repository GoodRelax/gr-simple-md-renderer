// Spec: 5.16.7, INV-02, INV-19.
// Summary: The module shall hold the ports of the consent use cases, types only, which the outer layers implement and main.ts wires.
// Why: Each answer comes at once, not as a promise, so what the user allowed starts inside the press that allowed it.

import type { DrawnBlock } from "./renderingPorts.ts";

/**
 * Spec: INV-19.
 * Summary: ConsentDialog shall implement the port.
 */
export interface ImageConsentPort {
  /** Summary: The method shall return true when the user allows the images from other sites. */
  confirmImageLoading(): boolean;
}

/**
 * Spec: INV-19.
 * Summary: DomImagePlaceholder shall implement the port.
 */
export interface ImagePlaceholderPort {
  /** Summary: The method shall return the placeholders of the images that wait on the page. */
  placeholders(): DrawnBlock[];
  /** Summary: The method shall put the images back in the place of these placeholders. */
  showImages(placeholders: DrawnBlock[]): void;
}

/**
 * Spec: INV-110.
 * Summary: DomImagePlaceholder shall implement the port.
 */
export interface ImageReloadMarkPort {
  /** Summary: The method shall put this mark on the images loaded from now on, while null loads them as written. */
  setReloadMark(mark: string | null): void;
}

/**
 * Spec: INV-02.
 * Summary: ConsentDialog shall implement the port.
 */
export interface DiagramConsentPort {
  /** Summary: The method shall return true when the user allows sending the sources of the diagrams to the PlantUML server. */
  confirmDiagramSending(): boolean;
}

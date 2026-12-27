// Spec: 5.16.7, INV-02, INV-19.
// Summary: The module shall hold the ports of the consent use cases, types only, which the outer layers implement and main.ts wires.
// Why: Each answer comes at once, not as a promise, so what the user allowed starts inside the press that allowed it.

import type { PicturePlace } from "./documentFolder.ts";
import type { DrawnBlock } from "./renderingPorts.ts";

/**
 * Spec: INV-143 (3).
 * Summary: The type shall name the two consents for images: for other sites, and for other folders.
 */
export type AskedPlace = Exclude<PicturePlace["place"], "inside">;

/** Summary: The type shall hold a PlantUML diagram that the page shows as code: its place, and its source. */
export type DiagramSource = { place: DrawnBlock; code: string };

/** Summary: The type shall hold a PlantUML diagram that was sent: the box of its image, or null when its source could not be encoded, and whether the image came. */
export type SentDiagram = { box: DrawnBlock | null; hasImage: Promise<boolean> };

/** Spec: FS-09. */
export type DiagramFormat = "svg" | "png";

/**
 * Spec: INV-19.
 * Summary: ConsentDialog shall implement the port.
 */
export interface ImageConsentPort {
  /** Summary: The method shall return true when the user allows the images from this place. */
  confirmImageLoading(place: AskedPlace): boolean;
}

/**
 * Spec: INV-19.
 * Summary: DomImagePlaceholder shall implement the port.
 */
export interface ImagePlaceholderPort {
  /** Summary: The method shall return the placeholders of the images that wait on the page. */
  placeholders(): DrawnBlock[];
  /** Summary: The method shall return the addresses outside the document that a placeholder waits with, or null for a placeholder that holds no image. */
  addressesOf(placeholder: DrawnBlock): string[] | null;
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

/**
 * Spec: INV-02, INV-23.
 * Summary: PlantUMLRenderer shall implement the port, which shows one state of a diagram in the place of the code block or the box before it.
 */
export interface PlantUmlDrawingPort {
  /** Summary: The method shall return true when the encoder has run, so a diagram can be sent. */
  canEncode(): boolean;
  /** Summary: The method shall return the diagrams that root still shows as code, where a root that is left out is the whole preview. */
  sourcesIn(root?: DrawnBlock | DrawnBlock[]): DiagramSource[];
  /** Summary: The method shall return the boxes on the page that look so, in the order of the page, with the ones that the document wrote. */
  boxesOf(kind: "loading" | "unsent"): DrawnBlock[];
  isOnPage(box: DrawnBlock): boolean;
  /** Summary: The method shall name the place of a diagram for a console line. */
  positionOf(place: DrawnBlock | null): string;
  /** @returns the new box */
  showLoading(place: DrawnBlock): DrawnBlock;
  /**
   * @param press - is called with the box inside the click of [Render]
   * @returns the new box
   */
  showRenderBox(place: DrawnBlock, press: (box: DrawnBlock) => void): DrawnBlock;
  showNotSent(place: DrawnBlock): void;
  showEncodingFailed(place: DrawnBlock): void;
  /**
   * Summary: The method shall send the diagram to the PlantUML server and show its image.
   * Why: This method asks nothing, so the caller has the consent of the user for this diagram.
   */
  send(place: DrawnBlock, code: string, theme: string): SentDiagram;
  /**
   * Spec: INV-02 (4).
   * Summary: The method shall fetch the diagram in the box from the PlantUML server again, as a picture for a copy.
   * @returns the picture, or null when the box shows no image
   */
  refetchDiagram(box: DrawnBlock, format: DiagramFormat): Promise<object | null>;
}

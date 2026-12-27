// Spec: 5.16.7, INV-02, INV-19.
// Summary: The module shall hold the ports of the questions before something leaves or enters the page, types only, which ConsentDialog implements and main.ts wires.
// Why: Each answer comes at once, not as a promise, so what the user allowed starts inside the press that allowed it.

/** Spec: INV-19. */
export interface ImageConsentPort {
  /** Summary: The method shall return true when the user allows the images from other sites. */
  confirmImageLoading(): boolean;
}

/** Spec: INV-02. */
export interface DiagramConsentPort {
  /** Summary: The method shall return true when the user allows sending the sources of the diagrams to the PlantUML server. */
  confirmDiagramSending(): boolean;
}

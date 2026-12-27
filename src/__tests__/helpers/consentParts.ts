import ConsentDialog from "../../js/classes/ConsentDialog.ts";
import ExternalImageGate from "../../js/classes/ExternalImageGate.ts";
import PlantUMLRenderer from "../../js/classes/PlantUMLRenderer.ts";
import type { PlantUmlEncoderPort } from "../../js/libraryPorts.ts";

/** Summary: The function shall make the gate of the images with the dialog of the page, as main.ts does. */
export function imageGateOf(preview: HTMLElement): ExternalImageGate {
  return new ExternalImageGate(preview, new ConsentDialog());
}

/**
 * Summary: The function shall make the renderer of PlantUML with the dialog of the page, as main.ts does.
 * @param encoder - null for a page where the encoder has not run
 */
export function plantUmlRendererOf(preview: HTMLElement, encoder: PlantUmlEncoderPort | null): PlantUMLRenderer {
  return new PlantUMLRenderer(preview, encoder, new ConsentDialog());
}

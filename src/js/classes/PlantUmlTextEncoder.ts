// Spec: 5.16.7, INV-81.
// Why: The data block of plantuml-encoder holds this class (src/js/lazy/plantuml.ts), so the core does not carry the package.
import plantumlEncoder from "plantuml-encoder";
import type { PlantUmlEncoderPort } from "../libraryPorts.ts";

/** Summary: The class shall be the only code that calls plantuml-encoder. */
export default class PlantUmlTextEncoder implements PlantUmlEncoderPort {
  /** @purity pure */
  encode(text: string): string {
    return plantumlEncoder.encode(text);
  }
}

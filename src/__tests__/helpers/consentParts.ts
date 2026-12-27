import AskToLoadImages from "../../js/classes/AskToLoadImages.ts";
import ConsentDialog from "../../js/classes/ConsentDialog.ts";
import DomImagePlaceholder from "../../js/classes/DomImagePlaceholder.ts";
import PlantUMLRenderer from "../../js/classes/PlantUMLRenderer.ts";
import type MarkdownRenderer from "../../js/classes/MarkdownRenderer.ts";
import type { PlantUmlEncoderPort } from "../../js/libraryPorts.ts";

/** Summary: The function shall make the placeholders of the images and the consent for them with the dialog of the page, as main.ts does. */
export function imagePartsOf(preview: HTMLElement): { placeholders: DomImagePlaceholder; images: AskToLoadImages } {
  const images = new AskToLoadImages(new ConsentDialog());
  return { placeholders: new DomImagePlaceholder(preview, images), images };
}

/** Summary: The function shall return the consent that a renderer of markdownRendererOf() tells which document is shown. */
export function imagesOf(renderer: Pick<MarkdownRenderer, "images">): AskToLoadImages {
  return renderer.images as AskToLoadImages;
}

/**
 * Summary: The function shall make the renderer of PlantUML with the dialog of the page, as main.ts does.
 * @param encoder - null for a page where the encoder has not run
 */
export function plantUmlRendererOf(preview: HTMLElement, encoder: PlantUmlEncoderPort | null): PlantUMLRenderer {
  return new PlantUMLRenderer(preview, encoder, new ConsentDialog());
}

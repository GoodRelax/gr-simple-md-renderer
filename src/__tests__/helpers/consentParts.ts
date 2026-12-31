import { vi } from "vitest";
import AskToLoadImages from "../../js/classes/AskToLoadImages.ts";
import AskToSendDiagrams from "../../js/classes/AskToSendDiagrams.ts";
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
 * Summary: The function shall make the renderer of PlantUML, as main.ts does.
 * @param encoder - null for a page where the encoder has not run
 */
export function plantUmlRendererOf(preview: HTMLElement, encoder: PlantUmlEncoderPort | null): PlantUMLRenderer {
  return new PlantUMLRenderer(preview, encoder);
}

/** Summary: The function shall make the renderer of PlantUML and the consent for it with the dialog of the page, for a page without a loader, whose queue and place of reading do nothing. */
export function plantUmlPartsOf(preview: HTMLElement, encoder: PlantUmlEncoderPort | null): { renderer: PlantUMLRenderer; sending: AskToSendDiagrams } {
  const renderer = plantUmlRendererOf(preview, encoder);
  const sending = new AskToSendDiagrams(new ConsentDialog(), renderer, null, {
    body: { getGeneration: () => 0 },
    queue: { enqueue: async (_step, task) => void (await task()) },
    place: { keepPlaceWhile: (draw) => draw(() => {}) },
  });
  return { renderer, sending };
}

/** Summary: The function shall let each image of the server come at once, and return the sources that the renderer sends from now on. */
export function sentBy(renderer: PlantUMLRenderer): string[] {
  const sent: string[] = [];
  const send = renderer.send.bind(renderer);
  vi.spyOn(renderer, "send").mockImplementation((place, code, theme) => {
    const answer = send(place, code, theme);
    sent.push(code);
    for (const image of renderer.preview.querySelectorAll("img.plantuml-diagram")) image.dispatchEvent(new Event("load"));
    return answer;
  });
  return sent;
}

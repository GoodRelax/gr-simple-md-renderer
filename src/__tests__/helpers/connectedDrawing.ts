import { createDrawingSide } from "../../js/drawingSide.ts";
import ConsentDialog from "../../js/classes/ConsentDialog.ts";
import { imagePartsOf } from "./consentParts.ts";
import type ApplicationState from "../../js/classes/ApplicationState.ts";
import type AskToLoadImages from "../../js/classes/AskToLoadImages.ts";
import type DomImagePlaceholder from "../../js/classes/DomImagePlaceholder.ts";
import type EventTurn from "../../js/classes/EventTurn.ts";
import type { PlantUmlDrawingPort } from "../../js/consentPorts.ts";
import type { DrawingSide } from "../../js/drawingSide.ts";
import type { CodeDrawingPort, LibraryPort, LibraryTakerPort, MarkdownDrawingPort, MermaidDrawingPort, ScrollPort, ViewPort } from "../../js/renderingPorts.ts";

/**
 * Summary: The function shall connect the parts of the drawing side as main.ts does, with the dialog of the page and with the consent and the placeholders that the renderer of Markdown has.
 * @param markdownRenderer - a stand-in without them gets parts of its own
 */
export function connectedDrawing(
  state: ApplicationState,
  markdownRenderer: MarkdownDrawingPort,
  mermaidRenderer: MermaidDrawingPort,
  plantumlRenderer: PlantUmlDrawingPort & LibraryTakerPort,
  scrollManager: ScrollPort,
  view: ViewPort,
  sourceFileRenderer: CodeDrawingPort,
  turn: EventTurn,
  libraries: LibraryPort | null = null,
): DrawingSide {
  const given = markdownRenderer as { images?: AskToLoadImages; placeholders?: DomImagePlaceholder };
  const own = imagePartsOf(document.createElement("div"));
  const { images = own.images, placeholders = own.placeholders } = given;
  return createDrawingSide(state, markdownRenderer, mermaidRenderer, plantumlRenderer, scrollManager, view, sourceFileRenderer, turn, { images, placeholders, question: new ConsentDialog() }, libraries);
}

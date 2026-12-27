import AskToLoadImages from "../../js/classes/AskToLoadImages.ts";
import ConsentDialog from "../../js/classes/ConsentDialog.ts";
import { createDrawingSide } from "../../js/drawingSide.ts";
import type ApplicationState from "../../js/classes/ApplicationState.ts";
import type EventTurn from "../../js/classes/EventTurn.ts";
import type { DrawingSide } from "../../js/drawingSide.ts";
import type { CodeDrawingPort, LibraryPort, MarkdownDrawingPort, MermaidDrawingPort, PlantUmlDrawingPort, ScrollPort, ViewPort } from "../../js/renderingPorts.ts";

/**
 * Summary: The function shall connect the parts of the drawing side as main.ts does, with the consent that the renderer of Markdown has.
 * @param markdownRenderer - a stand-in without images gets a consent of its own
 */
export function connectedDrawing(
  state: ApplicationState,
  markdownRenderer: MarkdownDrawingPort,
  mermaidRenderer: MermaidDrawingPort,
  plantumlRenderer: PlantUmlDrawingPort,
  scrollManager: ScrollPort,
  view: ViewPort,
  sourceFileRenderer: CodeDrawingPort,
  turn: EventTurn,
  libraries: LibraryPort | null = null,
): DrawingSide {
  const images = (markdownRenderer as { images?: object }).images ?? new AskToLoadImages(new ConsentDialog());
  return createDrawingSide(state, markdownRenderer, mermaidRenderer, plantumlRenderer, scrollManager, view, sourceFileRenderer, turn, { images: images as AskToLoadImages }, libraries);
}

// Spec: 3.1, 3.2, 5.14.3.
// Summary: The module shall make the parts of the drawing side, the use cases that hold the Markdown text, change it and draw it, and connect them.
// Why: main.ts and the tests make the same parts in the same way, so a part that is not connected fails in both.
import { CONFIG } from "./config.ts";
import AskToSendDiagrams from "./classes/AskToSendDiagrams.ts";
import ChangeTheme from "./classes/ChangeTheme.ts";
import DrawDiagrams from "./classes/DrawDiagrams.ts";
import EditMarkdownBody from "./classes/EditMarkdownBody.ts";
import KeepReadingPlace from "./classes/KeepReadingPlace.ts";
import MarkdownBody from "./classes/MarkdownBody.ts";
import RedrawWithLibraries from "./classes/RedrawWithLibraries.ts";
import RenderDocument from "./classes/RenderDocument.ts";
import RenderQueue from "./classes/RenderQueue.ts";
import SwitchViewKind from "./classes/SwitchViewKind.ts";
import type ApplicationState from "./classes/ApplicationState.ts";
import type AskToLoadImages from "./classes/AskToLoadImages.ts";
import type { TextChangeListener } from "./classes/EditMarkdownBody.ts";
import type EventTurn from "./classes/EventTurn.ts";
import type { DrawingListener } from "./classes/RenderDocument.ts";
import type { DiagramConsentPort, ImageReloadMarkPort, PlantUmlDrawingPort } from "./consentPorts.ts";
import type { CodeDrawingPort, LibraryPort, LibraryTakerPort, MarkdownDrawingPort, MermaidDrawingPort, ScrollPort, ViewPort } from "./renderingPorts.ts";

/** Summary: The type shall hold the parts of the drawing side, and the two ports that a caller uses without a part between. */
export type DrawingSide = {
  theme: ChangeTheme;
  body: MarkdownBody;
  queue: RenderQueue;
  place: KeepReadingPlace;
  diagrams: DrawDiagrams;
  sending: AskToSendDiagrams;
  rendering: RenderDocument;
  editing: EditMarkdownBody;
  viewKind: SwitchViewKind;
  redrawing: RedrawWithLibraries;
  codeView: Pick<CodeDrawingPort, "showText" | "takeSavedFile" | "currentMeta">;
  images: Pick<AskToLoadImages, "endConsent" | "endConsentIfOtherText">;
};

/** Summary: The type shall hold who is told what happens to the document and its drawing. */
export type DrawingSideListener = TextChangeListener & DrawingListener;

/**
 * Spec: 3.1, 3.2.
 * @param turn - the page's queue of events
 * @param consent - images and placeholders: what asks the user before images load, and the placeholders of the images, the same parts that the renderer of Markdown has; question: what asks before diagrams are sent
 * @param libraries - the libraries that run on demand (INV-81); null: the renderers have them
 * @purity non-pure
 */
export function createDrawingSide(
  state: ApplicationState,
  markdownRenderer: MarkdownDrawingPort,
  mermaidRenderer: MermaidDrawingPort,
  plantumlRenderer: PlantUmlDrawingPort & LibraryTakerPort,
  scrollManager: ScrollPort,
  view: ViewPort,
  sourceFileRenderer: CodeDrawingPort,
  turn: Pick<EventTurn, "transit" | "take">,
  { images, placeholders, question }: { images: DrawingSide["images"]; placeholders: ImageReloadMarkPort; question: DiagramConsentPort },
  libraries: LibraryPort | null = null,
): DrawingSide {
  const theme = new ChangeTheme(state, view);
  const body = new MarkdownBody((src) => markdownRenderer.lex(src), CONFIG.edit.undoMaxSteps);
  const queue = new RenderQueue(body);
  const place = new KeepReadingPlace(scrollManager, markdownRenderer, view, body);
  const diagrams = new DrawDiagrams(state, markdownRenderer, mermaidRenderer, libraries, body);
  const sending = new AskToSendDiagrams(question, plantumlRenderer, libraries, { body, queue, place });
  const ports = { markdownRenderer, mermaidRenderer, plantumlRenderer, scrollManager, view, sourceFileRenderer, libraries, placeholders };
  const rendering = new RenderDocument(state, ports, { theme, body, queue, place, diagrams, sending });
  const editing = new EditMarkdownBody(state, markdownRenderer, body, place, rendering);
  const viewKind = new SwitchViewKind(state, turn, ports, { theme, body, place, rendering, images });
  const redrawing = new RedrawWithLibraries(state, ports, { queue, place, diagrams, sending, rendering, viewKind });
  return { theme, body, queue, place, diagrams, sending, rendering, editing, viewKind, redrawing, codeView: sourceFileRenderer, images };
}

/**
 * Spec: 5.14.3, INV-121.
 * Summary: The function shall make one listener hear of each change of the text and of a drawing that failed.
 * @purity non-pure
 */
export function listenToDrawingSide({ editing, rendering }: Pick<DrawingSide, "editing" | "rendering">, listener: DrawingSideListener | null) {
  editing.setListener(listener);
  rendering.setListener(listener);
}

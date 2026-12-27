import type KeepReadingPlace from "./KeepReadingPlace.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type RenderQueue from "./RenderQueue.ts";
import type { DiagramSendingPort, DrawnBlock, KeptForRender, LibraryPort, PlantUmlDrawingPort, PlantUmlMode, PlantUmlStepInput } from "../renderingPorts.ts";

/** Summary: The type shall hold the parts of the drawing side that the class uses. */
type SendingParts = { body: Pick<MarkdownBody, "getGeneration">; queue: Pick<RenderQueue, "enqueue">; place: Pick<KeepReadingPlace, "keepPlaceWhile"> };

/**
 * Spec: CON-04, INV-02, INV-03, INV-23, 11-g.
 * Summary: The class shall send the PlantUML diagrams only when the user allows it: it runs the PlantUML step of a render, and deals with the diagrams that waited for the libraries.
 * Why: LibraryLoader holds the state of the startup, and this class does what it decides for PlantUML (DiagramSendingPort).
 */
export default class AskToSendDiagrams implements DiagramSendingPort {
  declare _drawing: PlantUmlDrawingPort;
  declare _libraries: Pick<LibraryPort, "dispatchPage"> | null;
  declare _body: SendingParts["body"];
  declare _queue: SendingParts["queue"];
  declare _place: SendingParts["place"];
  declare _shownGeneration: number;

  /**
   * @param libraries - null: the renderers have their libraries
   * @purity non-pure
   */
  constructor(drawing: PlantUmlDrawingPort, libraries: Pick<LibraryPort, "dispatchPage"> | null, { body, queue, place }: SendingParts) {
    this._drawing = drawing;
    this._libraries = libraries;
    this._body = body;
    this._queue = queue;
    this._place = place;
    this._shownGeneration = 0; // Summary: The field shall hold the generation whose blocks are on screen.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-23.
   * Summary: The method shall return the diagrams that wait for [Render], which a drawing of their blocks again would lose.
   * @purity semi-pure-mutable
   */
  sourcesHeldForRender(): KeptForRender {
    return this._drawing.heldForRender();
  }

  /**
   * Spec: INV-02 (6).
   * Summary: The method shall tell whether another document took the place of the one that is still on screen.
   * @purity semi-pure-mutable
   */
  _isShownReplaced(): boolean {
    return this._shownGeneration !== this._body.getGeneration();
  }

  // Section: non-pure

  /**
   * Spec: INV-02 (6).
   * Summary: The method shall note the generation whose blocks are on screen now.
   * @purity non-pure
   */
  noteShown(generation: number) {
    this._shownGeneration = generation;
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall run the PlantUML step of a render (plantUmlStepReached): held while the page is loading (in answering a "consent" step too), run when it is settled.
   * Why: Without a loader the renderers have their libraries and the page counts as settled.
   * Summary: While the document before is still on screen, the step shall ask nothing and show [Render] boxes, because the new document is drawn next (INV-02 (6)).
   * Summary: keepRender shall name the diagrams that wait for [Render] and keep waiting for it, and a root left out stands for the whole preview.
   * @purity non-pure
   */
  takePlantUmlStep(
    theme: string,
    wantedMode: PlantUmlMode,
    root?: DrawnBlock | DrawnBlock[],
    keepRender: KeptForRender | null = null,
  ): Promise<unknown> {
    const mode = this._isShownReplaced() ? "placeholder" : wantedMode;
    if (!this._libraries) return this.runPlantUmlStep({ theme, root, mode, keepRender });
    return this._libraries.dispatchPage("plantUmlStepReached", { theme, root, mode, keepRender });
  }

  // Section: non-pure: Actions of the page startup (11-g)

  /**
   * Spec: 11-g.
   * Summary: As holdPlantUml, the method shall make the PlantUML step only show "Loading diagram..." (no dialog, nothing sent, not awaited) before the held boxes are dealt with (loading, and a "consent" step in answering).
   * @purity non-pure
   */
  holdPlantUml({ theme, root, mode, keepRender = null }: PlantUmlStepInput) {
    this._drawing.hold(theme, root, mode, keepRender);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  runPlantUmlStep({ theme, root, mode, keepRender = null }: PlantUmlStepInput): Promise<void> {
    return this._drawing.render(theme, root, mode, keepRender);
  }

  /**
   * Spec: 11-g.
   * Summary: As runWaitingPlantUml, the method shall deal with the held PlantUML boxes once in the render queue when the libraries are settled (answering), and the place being read stays.
   * @purity non-pure
   */
  runWaitingPlantUml() {
    this._queue.enqueue("waiting PlantUML", () => this._answerWaiting());
  }

  /**
   * Spec: 11-g, INV-23.
   * Summary: As turnHeldPlantUmlToRender, the method shall turn a held box that an editor kept aside into a [Render] box when the page is settled and the editor gave its block back.
   * @purity non-pure
   */
  turnHeldPlantUmlToRender() {
    this._drawing.turnHeldToRender();
  }

  // Section: non-pure: internals

  /**
   * Spec: 11-g.
   * Summary: The method shall let runWaiting take every held box and ask before its first await, and then the page leaves answering (waitingPlantUmlAnswered).
   * Why: When Clear, another document or the code view took the boxes away, nothing else is done because runWaiting finds none.
   * Summary: While the document before is still on screen, the method shall ask nothing, and turn its boxes into [Render] boxes (INV-02 (6)).
   * @purity non-pure
   */
  async _answerWaiting() {
    /** @purity non-pure */
    await this._place.keepPlaceWhile(() => {
      let answering = Promise.resolve(false);
      if (this._isShownReplaced()) this._drawing.turnHeldToRender();
      else answering = this._drawing.runWaiting();
      this._libraries?.dispatchPage("waitingPlantUmlAnswered");
      return answering;
    });
  }
}

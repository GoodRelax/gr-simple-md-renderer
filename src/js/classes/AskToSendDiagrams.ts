import { errorNameForLog } from "../textTransforms.ts";
import type KeepReadingPlace from "./KeepReadingPlace.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type RenderQueue from "./RenderQueue.ts";
import type { DiagramConsentPort, DiagramFormat, DiagramSource, PlantUmlDrawingPort } from "../consentPorts.ts";
import type { DiagramSendingPort, DrawnBlock, KeptForRender, LibraryPort, PlantUmlMode, PlantUmlStepInput } from "../renderingPorts.ts";

/** Summary: The type shall hold the parts of the drawing side that the class uses. */
type SendingParts = { body: Pick<MarkdownBody, "getGeneration">; queue: Pick<RenderQueue, "enqueue">; place: Pick<KeepReadingPlace, "keepPlaceWhile"> };

type DiagramText = { code: string; theme: string };

/** Summary: The type shall hold a diagram that waits for the libraries, and what comes after them: the question, or a [Render] box. */
type WaitingDiagram = DiagramText & { later: "consent" | "render" };

/**
 * Spec: INV-23.
 * Summary: The function shall tell whether a diagram of this step waits for [Render], as each one of a partial render does.
 * Why: A diagram in keepRender keeps waiting for [Render] in any mode, because a KaTeX redraw of a committed block must not send it.
 * @purity pure
 */
const isLeftForRender = ({ theme, mode, keepRender }: PlantUmlStepInput, code: string): boolean =>
  mode === "placeholder" || (keepRender?.get(theme)?.has(code) ?? false);

/**
 * Spec: CON-04, INV-02, INV-03, INV-23, 11-g.
 * Summary: The class shall send the PlantUML diagrams only when the user allows it: it runs the PlantUML step of a render, and deals with the diagrams that waited for the libraries.
 * Why: LibraryLoader holds the state of the startup, and this class does what it decides for PlantUML (DiagramSendingPort).
 */
export default class AskToSendDiagrams implements DiagramSendingPort {
  declare _question: DiagramConsentPort;
  declare _drawing: PlantUmlDrawingPort;
  declare _libraries: Pick<LibraryPort, "dispatchPage"> | null;
  declare _body: SendingParts["body"];
  declare _queue: SendingParts["queue"];
  declare _place: SendingParts["place"];
  declare _shownGeneration: number;
  declare _waiting: WeakMap<DrawnBlock, WaitingDiagram>;
  declare _unsent: WeakMap<DrawnBlock, DiagramText>;
  declare _sent: WeakSet<DrawnBlock>;

  /**
   * @param libraries - null: the renderers have their libraries
   * @purity non-pure
   */
  constructor(question: DiagramConsentPort, drawing: PlantUmlDrawingPort, libraries: Pick<LibraryPort, "dispatchPage"> | null, { body, queue, place }: SendingParts) {
    this._question = question;
    this._drawing = drawing;
    this._libraries = libraries;
    this._body = body;
    this._queue = queue;
    this._place = place;
    this._shownGeneration = 0; // Summary: The field shall hold the generation whose blocks are on screen.
    // Spec: INV-23.
    // Why: Only the boxes that this class asked for are in the three lists, so a box that the document wrote is never taken for one, never sends and is never fetched again.
    this._waiting = new WeakMap(); // Summary: The field shall hold the diagrams that wait for the libraries, by their box.
    this._unsent = new WeakMap(); // Summary: The field shall hold the diagrams that wait for [Render], by their box.
    this._sent = new WeakSet(); // Summary: The field shall hold the boxes of the diagrams that the user allowed.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-23.
   * Summary: The method shall return the diagrams on the page that wait for [Render], now or after the libraries.
   * Why: They are read before a KaTeX redraw, because the redraw replaces their blocks.
   * @purity semi-pure-mutable
   */
  sourcesHeldForRender(): KeptForRender {
    const kept: KeptForRender = new Map();
    const waiting = this._waitingBoxes().map((box) => this._waiting.get(box) as WaitingDiagram).filter(({ later }) => later === "render");
    const unsent = this._drawing.boxesOf("unsent").flatMap((box) => this._unsent.get(box) ?? []);
    for (const { code, theme } of [...waiting, ...unsent]) kept.set(theme, (kept.get(theme) ?? new Set()).add(code));
    return kept;
  }

  /**
   * Spec: INV-02 (6).
   * Summary: The method shall tell whether another document took the place of the one that is still on screen.
   * @purity semi-pure-mutable
   */
  _isShownReplaced(): boolean {
    return this._shownGeneration !== this._body.getGeneration();
  }

  /**
   * Spec: INV-23.
   * Summary: The method shall return the boxes on the page whose diagram waits for the libraries, without the ones that the document wrote.
   * @purity semi-pure-mutable
   */
  _waitingBoxes(): DrawnBlock[] {
    return this._drawing.boxesOf("loading").filter((box) => this._waiting.has(box));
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

  /**
   * Spec: INV-02 (4), INV-02 (5), FS-09.
   * Summary: The method shall fetch a diagram that this class sent again, without a question, for the copy that the user asked for, and fetch nothing for any other one.
   * @param diagram - the box of the image of the diagram
   * @returns the picture, or null when there is none
   * @purity non-pure
   */
  refetchDiagram(diagram: DrawnBlock, format: DiagramFormat): Promise<object | null> {
    return this._sent.has(diagram) ? this._drawing.refetchDiagram(diagram, format) : Promise.resolve(null);
  }

  // Section: non-pure: Actions of the page startup (11-g)

  /**
   * Spec: 11-g, INV-23, INV-02.
   * Summary: As holdPlantUml, the method shall make the PlantUML step only show "Loading diagram..." (no dialog, nothing sent, not awaited) before the held boxes are dealt with (loading, and a "consent" step in answering).
   * Summary: Each box shall remember its source, its theme and what comes later, so the redraw after KaTeX never turns a committed diagram into one that the dialog sends.
   * @purity non-pure
   */
  holdPlantUml(step: PlantUmlStepInput) {
    for (const { place, code } of this._drawing.sourcesIn(step.root)) {
      const later = isLeftForRender(step, code) ? "render" : "consent";
      this._waiting.set(this._drawing.showLoading(place), { code, theme: step.theme, later });
    }
  }

  /**
   * Spec: 11-g, INV-02, INV-03, INV-23.
   * Summary: As runPlantUmlStep, the method shall ask once for all the diagrams of a full render and send them on OK, and in a partial render send nothing and show [Render] boxes.
   * Summary: While the encoder cannot run, the method shall show that in place of each diagram and ask nothing.
   * @purity non-pure
   */
  async runPlantUmlStep(step: PlantUmlStepInput): Promise<void> {
    const { mode, theme } = step;
    let drawn: DrawnBlock | null = null;
    try {
      const sources = this._drawing.sourcesIn(step.root);
      if (sources.length === 0) return;
      if (!this._drawing.canEncode()) {
        for ({ place: drawn } of sources) this._drawing.showEncodingFailed(drawn);
        return;
      }
      const asked: DiagramSource[] = [];
      for (const source of sources) {
        drawn = source.place;
        if (isLeftForRender(step, source.code)) this._showRenderBox(drawn, { code: source.code, theme });
        else asked.push(source);
      }
      if (asked.length === 0) return;
      if (!this._question.confirmDiagramSending()) {
        for ({ place: drawn } of asked) this._drawing.showNotSent(drawn);
        return;
      }
      await Promise.allSettled(asked.map((source) => this._send((drawn = source.place), { code: source.code, theme })));
    } catch (error) {
      const place = this._drawing.positionOf(drawn);
      console.error(`PlantUML ${mode} step failed at diagram ${place}:`, errorNameForLog(error));
    }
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
   * Why: The box missed the one question for the diagrams that waited, so it gets no question before the user presses [Render].
   * @purity non-pure
   */
  turnHeldPlantUmlToRender() {
    this._releaseWaiting(this._waitingBoxes(), "render");
  }

  // Section: non-pure: internals

  /**
   * Spec: 11-g.
   * Summary: The method shall take every held box and ask before the first await, and then the page leaves answering (waitingPlantUmlAnswered).
   * Why: When Clear, another document or the code view took the boxes away, nothing else is done because none is found.
   * Summary: While the document before is still on screen, the method shall ask nothing, and turn its boxes into [Render] boxes (INV-02 (6)).
   * @purity non-pure
   */
  async _answerWaiting() {
    /** @purity non-pure */
    await this._place.keepPlaceWhile(() => {
      let answering = Promise.resolve(false);
      if (this._isShownReplaced()) this.turnHeldPlantUmlToRender();
      else answering = this._askForWaiting();
      this._libraries?.dispatchPage("waitingPlantUmlAnswered");
      return answering;
    });
  }

  /**
   * Spec: 11-g, INV-03, INV-23.
   * Summary: The method shall ask once for the held diagrams that a full render left, send them on OK and show "not sent" on Cancel, and turn the ones of a partial render into [Render] boxes.
   * Why: The requests start before the first await, so the page counts as answered only after them.
   * @returns false when no held box was there
   * @purity non-pure
   */
  async _askForWaiting(): Promise<boolean> {
    const boxes = this._waitingBoxes();
    if (boxes.length === 0) return false;
    const asked = this._releaseWaiting(boxes, "consent");
    if (asked.length === 0) return true;
    if (!this._question.confirmDiagramSending()) {
      for (const { box } of asked) this._drawing.showNotSent(box);
      return true;
    }
    await Promise.allSettled(asked.map(({ box, code, theme }) => this._send(box, { code, theme })));
    return true;
  }

  /**
   * Spec: INV-23.
   * Summary: The method shall turn a "render" box into a [Render] box, and so a "consent" box when consentBoxes is "render", and return the "consent" boxes otherwise, which stay in place to be asked about.
   * Summary: While the encoder cannot run, the method shall show that in each box and return none.
   * @param boxes - from _waitingBoxes()
   * @param consentBoxes - what the "consent" boxes wait for now
   * @purity non-pure
   */
  _releaseWaiting(boxes: DrawnBlock[], consentBoxes: "consent" | "render"): (DiagramText & { box: DrawnBlock })[] {
    const asked: (DiagramText & { box: DrawnBlock })[] = [];
    for (const box of boxes) {
      const { code, theme, later } = this._waiting.get(box) as WaitingDiagram;
      this._waiting.delete(box);
      if (!this._drawing.canEncode()) this._drawing.showEncodingFailed(box);
      else if (later === "consent" && consentBoxes === "consent") asked.push({ box, code, theme });
      else this._showRenderBox(box, { code, theme });
    }
    return asked;
  }

  /**
   * Spec: INV-23.
   * @purity non-pure
   */
  _showRenderBox(place: DrawnBlock, diagram: DiagramText) {
    /** @purity non-pure */
    const box = this._drawing.showRenderBox(place, (pressed) => this._askForOne(pressed));
    this._unsent.set(box, diagram);
  }

  /**
   * Spec: INV-23, INV-02.
   * Summary: When the user presses [Render], the method shall ask for this diagram, send it on OK and keep the box on Cancel, and show without a question that the encoder cannot run.
   * Why: The question and the request start synchronously, inside the click.
   * @returns true when the image came
   * @purity non-pure
   */
  _askForOne(box: DrawnBlock): Promise<boolean> {
    const diagram = this._unsent.get(box);
    if (!diagram || !this._drawing.isOnPage(box)) return Promise.resolve(false);
    if (!this._drawing.canEncode()) {
      this._unsent.delete(box);
      this._drawing.showEncodingFailed(box);
      return Promise.resolve(false);
    }
    if (!this._question.confirmDiagramSending()) return Promise.resolve(false);
    this._unsent.delete(box);
    return this._send(box, diagram);
  }

  /**
   * Spec: INV-02 (3), INV-02 (4).
   * Summary: The method shall send a diagram that the user allowed, and note the box of its image, which a copy may fetch again.
   * @returns true when the image came
   * @purity non-pure
   */
  _send(place: DrawnBlock, { code, theme }: DiagramText): Promise<boolean> {
    const { box, hasImage } = this._drawing.send(place, code, theme);
    if (box) this._sent.add(box);
    return hasImage;
  }
}

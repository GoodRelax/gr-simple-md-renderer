import type ApplicationState from "./ApplicationState.ts";
import type DrawDiagrams from "./DrawDiagrams.ts";
import type KeepReadingPlace from "./KeepReadingPlace.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type RenderDocument from "./RenderDocument.ts";
import type RenderQueue from "./RenderQueue.ts";
import type SwitchViewKind from "./SwitchViewKind.ts";
import type { CodeDrawingPort, CodeViewMeta, LibraryHost, LibraryPort, MarkdownDrawingPort, MermaidDrawingPort, OpaqueLibrary, PlantUmlDrawingPort, PlantUmlStepInput } from "../renderingPorts.ts";

/** Summary: The step shall be "full" or "partial" inside a render, which puts the view back by itself, and "loaded" from the render queue. */
type RedrawStep = "full" | "partial" | "loaded";

/**
 * Spec: 11-g.
 * Summary: The type shall hold what the drawing side does for one library: tell whether the screen shows something drawn without it, draw that again (true: blocks were replaced), and say on screen that it cannot run.
 */
type LibraryUse = {
  isShownWithout: () => boolean;
  redraw: (step: RedrawStep) => Promise<boolean>;
  showFailure?: () => void;
};

/** Summary: The type shall hold who is told that the code view got its colors later. */
export type RecolorListener = { onCodeViewRecolored?: (metadata: CodeViewMeta) => void };

/** Summary: The type shall hold the outer parts that use a library or tell of one. */
type LibraryPorts = {
  markdownRenderer: MarkdownDrawingPort;
  mermaidRenderer: MermaidDrawingPort;
  plantumlRenderer: PlantUmlDrawingPort;
  sourceFileRenderer: CodeDrawingPort;
  libraries: Pick<LibraryPort, "dispatchPage"> | null;
};

/** Summary: The type shall hold the parts of the drawing side that a later drawing uses. */
type LibraryParts = { queue: RenderQueue; place: KeepReadingPlace; diagrams: DrawDiagrams; rendering: RenderDocument; viewKind: SwitchViewKind };

/**
 * Spec: 11-g, INV-23, INV-81.
 * Summary: The class shall draw again what the screen shows without a library, when that library comes or fails.
 * Why: LibraryLoader holds the states of the libraries and of the startup, and this class is the drawing side that it calls (LibraryHost).
 */
export default class RedrawWithLibraries implements LibraryHost {
  declare state: ApplicationState;
  declare markdownRenderer: MarkdownDrawingPort;
  declare mermaidRenderer: MermaidDrawingPort;
  declare plantumlRenderer: PlantUmlDrawingPort;
  declare sourceFileRenderer: CodeDrawingPort;
  declare libraries: Pick<LibraryPort, "dispatchPage"> | null;
  declare _queue: RenderQueue;
  declare _place: KeepReadingPlace;
  declare _diagrams: DrawDiagrams;
  declare _rendering: RenderDocument;
  declare _viewKind: SwitchViewKind;
  declare _listener: RecolorListener | null;
  declare _libraryUses: Map<string, LibraryUse>;

  /** @purity non-pure */
  constructor(state: ApplicationState, ports: LibraryPorts, parts: LibraryParts) {
    this.state = state;
    this.markdownRenderer = ports.markdownRenderer;
    this.mermaidRenderer = ports.mermaidRenderer;
    this.plantumlRenderer = ports.plantumlRenderer;
    this.sourceFileRenderer = ports.sourceFileRenderer;
    this.libraries = ports.libraries;
    this._queue = parts.queue;
    this._place = parts.place;
    this._diagrams = parts.diagrams;
    this._rendering = parts.rendering;
    this._viewKind = parts.viewKind;
    this._listener = null;
    this._libraryUses = new Map(Object.entries(this._createLibraryUses()));
  }

  // Section: semi-pure-mutable

  /**
   * Spec: 11-g.
   * Summary: The method shall tell whether the screen shows something drawn without the library (guard isShownWithout), from the marks the renderers made themselves.
   * @purity semi-pure-mutable
   */
  isShownWithout(name: string): boolean {
    return this._libraryUses.get(name)?.isShownWithout() ?? false; // Why: PlantUML waits for the four libraries (answering), not for the encoder.
  }

  // Section: non-pure

  /** @purity non-pure */
  setListener(listener: RecolorListener | null) {
    this._listener = listener;
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  handToRenderers(name: string, library: OpaqueLibrary | null) {
    for (const renderer of [this.markdownRenderer, this.mermaidRenderer, this.plantumlRenderer, this.sourceFileRenderer]) {
      renderer.useLibrary(name, library);
    }
  }

  /**
   * Spec: 11-g.
   * Why: Inside a render step ("full" / "partial") it is done in that step, so no frame shows it without; otherwise it goes into the render queue and the place being read stays where it is.
   * @returns in a step: true when blocks were replaced (the math); null: it is queued
   * @purity non-pure
   */
  redrawShownWithout(name: string, step: "full" | "partial" | null): Promise<boolean> | null {
    if (step) return this._redrawShownWithout(name, step);
    this._queue.enqueue(`redraw for ${name}`, () => this._redrawShownWithout(name, "loaded"));
    return null;
  }

  /**
   * Spec: 11-g.
   * Summary: As showFailure, the method shall say where it can that a library cannot run: mermaid's boxes say so, the math stays TeX and the code plain, and PlantUML shows the encoding error at its step once the four libraries are settled (answering or settled).
   * @purity non-pure
   */
  showFailure(name: string) {
    this._libraryUses.get(name)?.showFailure?.();
  }

  /**
   * Spec: 11-g.
   * Summary: As holdPlantUml, the method shall make the PlantUML step only show "Loading diagram..." (no dialog, nothing sent, not awaited) before the held boxes are dealt with (loading, and a "consent" step in answering).
   * @purity non-pure
   */
  holdPlantUml({ theme, root, mode, keepRender = null }: PlantUmlStepInput) {
    this.plantumlRenderer.hold(theme, root, mode, keepRender);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  runPlantUmlStep({ theme, root, mode, keepRender = null }: PlantUmlStepInput): Promise<void> {
    return this.plantumlRenderer.render(theme, root, mode, keepRender);
  }

  /**
   * Spec: 11-g.
   * Summary: As runWaitingPlantUml, the method shall deal with the held PlantUML boxes once in the render queue when the libraries are settled (answering), and the place being read stays.
   * @purity non-pure
   */
  runWaitingPlantUml() {
    this._queue.enqueue("waiting PlantUML", () => this._runWaitingPlantUml());
  }

  /**
   * Spec: 11-g, INV-23.
   * Summary: As turnHeldPlantUmlToRender, the method shall turn a held box that an editor kept aside into a [Render] box when the page is settled and the editor gave its block back.
   * @purity non-pure
   */
  turnHeldPlantUmlToRender() {
    this.plantumlRenderer.turnHeldToRender();
  }

  // Section: non-pure: internals

  /**
   * Spec: 11-g.
   * Summary: The method shall let runWaiting take every held box and ask before its first await, and then the page leaves answering (waitingPlantUmlAnswered).
   * Why: When Clear, another document or the code view took the boxes away, nothing else is done because runWaiting finds none.
   * Summary: While the document before is still on screen, the method shall ask nothing, and turn its boxes into [Render] boxes (INV-02 (6)).
   * @purity non-pure
   */
  async _runWaitingPlantUml() {
    /** @purity non-pure */
    await this._place.keepPlaceWhile(() => {
      let answering = Promise.resolve(false);
      if (this._diagrams.isShownReplaced()) this.plantumlRenderer.turnHeldToRender();
      else answering = this.plantumlRenderer.runWaiting();
      this.libraries?.dispatchPage("waitingPlantUmlAnswered");
      return answering;
    });
  }

  /**
   * Summary: The step shall be "full" or "partial" inside a render (which puts the view back by itself), and "loaded" from the render queue.
   * @returns true when blocks were replaced (the math)
   * @purity non-pure
   */
  _redrawShownWithout(name: string, step: RedrawStep): Promise<boolean> {
    return this._libraryUses.get(name)?.redraw(step) ?? Promise.resolve(false);
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall return what the drawing side does for each library that runs on demand, by its name.
   * Why: The states of a library ask here only, so a renderer with a library of its own adds one row.
   * @purity non-pure
   */
  _createLibraryUses(): Record<string, LibraryUse> {
    return {
      katex: {
        isShownWithout: () => this.markdownRenderer.hasPendingMath(),
        redraw: (step) => this._redrawPendingMath(step),
      },
      mermaid: {
        isShownWithout: () => this.mermaidRenderer.hasLoadingBoxes(),
        redraw: () => this._drawLoadingBoxes(),
        showFailure: () => this.mermaidRenderer.showLoadFailed(),
      },
      hljs: {
        isShownWithout: () => this.markdownRenderer.hasPendingHighlight() || Boolean(this.sourceFileRenderer.isWaitingForHljs?.()),
        redraw: () => this._colorPlainCode(),
      },
    };
  }

  /**
   * Spec: INV-23.
   * @returns true when blocks were replaced
   * @purity non-pure
   */
  async _redrawPendingMath(step: RedrawStep): Promise<boolean> {
    if (!this._rendering.getRenderedModel()) return false;
    /** @purity non-pure */
    return step === "loaded" ? this._place.keepPlaceWhile((goBack) => this._redrawMath(step, goBack)) : this._redrawMath(step);
  }

  /**
   * Spec: INV-81.
   * @returns false, because no block is replaced
   * @purity non-pure
   */
  async _drawLoadingBoxes(): Promise<boolean> {
    if (!this._rendering.getRenderedModel()) return false;
    await this.mermaidRenderer.renderLoading(this.state.currentThemeState);
    this._diagrams.drawNearDiagrams(); // Why: The boxes near the view came near before mermaid had run, and that is told once.
    return false;
  }

  /**
   * Spec: 5.17.3.
   * Why: The code view was shown plain after its wait, so it is colored now.
   * @returns false, because no block is replaced
   * @purity non-pure
   */
  async _colorPlainCode(): Promise<boolean> {
    if (this._viewKind.isCodeViewActive()) {
      const metadata = this.sourceFileRenderer.recolor();
      if (metadata) this._listener?.onCodeViewRecolored?.(metadata);
    } else if (this._rendering.getRenderedModel()) {
      this.markdownRenderer.highlightPending();
    }
    return false;
  }

  /**
   * Spec: INV-23, INV-02.
   * Summary: The method shall draw again the blocks that show a formula as TeX (KaTeX has run) and their diagrams unless the full render draws them next.
   * Why: PlantUML is never sent again without a dialog (owner ruling AQ7): from the render queue (no one acted) its step asks as a full render does (held while loading or answering, so the one dialog of runWaiting answers them all), and in a partial render it is [Render].
   * Why: The redraw must not turn a diagram that waited for [Render] (a commit put it there) into one that the dialog sends, so it still waits for [Render] (review N1).
   * @returns true when blocks were replaced
   * @purity non-pure
   */
  async _redrawMath(step: RedrawStep, goBack: () => void = () => {}): Promise<boolean> {
    const model = this._rendering.getRenderedModel() as MarkdownBlockModel;
    const keepRender = step === "loaded" ? this.plantumlRenderer.heldForRender() : null;
    const replaced = this.markdownRenderer.replaceBlocks(model, model, this._rendering.getHeldBlockId());
    if (replaced.length === 0) return false;
    if (step === "full") return true;
    const theme = this.state.currentThemeState;
    await this.mermaidRenderer.render(theme, replaced, [], goBack);
    await this._diagrams.requestMissingLibraries("partial");
    await this._diagrams.reachPlantUmlStep(theme, step === "loaded" ? "consent" : "placeholder", replaced, keepRender);
    return true;
  }
}

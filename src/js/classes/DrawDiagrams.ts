import { errorNameForLog } from "../textTransforms.ts";
import type ApplicationState from "./ApplicationState.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type { DrawnBlock, LibraryPort, MarkdownDrawingPort, MermaidDrawingPort } from "../renderingPorts.ts";

/**
 * Spec: INV-132, INV-139, 11-g.
 * Summary: The class shall draw the waiting diagrams of the document when they are near or needed on paper, and ask for the libraries that a render step lacked.
 */
export default class DrawDiagrams {
  declare state: ApplicationState;
  declare markdownRenderer: Pick<MarkdownDrawingPort, "missingLibraries" | "forgetMissingLibraries">;
  declare mermaidRenderer: MermaidDrawingPort;
  declare libraries: LibraryPort | null;
  declare _body: Pick<MarkdownBody, "getGeneration">;
  declare _isNearDrawingAsked: boolean;

  /** @purity non-pure */
  constructor(
    state: ApplicationState,
    markdownRenderer: Pick<MarkdownDrawingPort, "missingLibraries" | "forgetMissingLibraries">,
    mermaidRenderer: MermaidDrawingPort,
    libraries: LibraryPort | null,
    body: Pick<MarkdownBody, "getGeneration">,
  ) {
    this.state = state;
    this.markdownRenderer = markdownRenderer;
    this.mermaidRenderer = mermaidRenderer;
    this.libraries = libraries;
    this._body = body;
    this._isNearDrawingAsked = false; // Summary: The field shall be true from drawNearDiagrams until its drawing has ended.
  }

  // Section: non-pure: Diagrams that wait until they are near (INV-132)

  // Why: They are drawn outside the render queue, because the queue can wait 5 s for a PlantUML image and a print waits for nothing. Mermaid draws one diagram after the other by itself, and a box whose drawing began is not drawn twice.

  /**
   * Spec: INV-132 (1)(4).
   * Summary: The method shall draw the waiting diagrams near the view, the ones on screen first and then one by one, each time in a task of its own.
   * Why: The turn goes back to the browser between them, so scrolling, typing and a render that was asked for meanwhile come first.
   * @purity non-pure
   */
  drawNearDiagrams() {
    if (this._isNearDrawingAsked) return;
    this._isNearDrawingAsked = true;
    /** @purity non-pure */
    setTimeout(async () => {
      let isDrawn = false;
      const generation = this._body.getGeneration();
      try {
        isDrawn = await this.mermaidRenderer.drawNearest(this.state.currentThemeState);
      } catch (error) {
        console.error(`Drawing the diagrams near the view of render generation ${generation} failed:`, errorNameForLog(error));
      } finally {
        this._isNearDrawingAsked = false;
      }
      if (isDrawn) this.drawNearDiagrams();
    }, 0);
  }

  /**
   * Spec: INV-132 (6).
   * @purity non-pure
   */
  drawAllDiagrams(): Promise<void> {
    return this.mermaidRenderer.drawAll(this.state.currentThemeState);
  }

  /**
   * Spec: INV-132 (6), INV-139.
   * Summary: The method shall draw every diagram, and show all as the paper needs them, before it returns.
   * @returns the step that shows them as the screen needs them again
   * @purity non-pure
   */
  showDiagramsForPaper(textWidthPx: number): () => void {
    void this.drawAllDiagrams();
    return this.mermaidRenderer.showOnPaper(this.state.currentThemeState === "dark", textWidthPx);
  }

  /**
   * Spec: INV-132 (5).
   * @returns true when a diagram in element waited and is drawn now
   * @purity non-pure
   */
  drawDiagramsIn(element: DrawnBlock): Promise<boolean> {
    return this.mermaidRenderer.drawIn(this.state.currentThemeState, element);
  }

  // Section: non-pure: Steps of a render (11-g)

  /**
   * Spec: 11-g.
   * Summary: After a render step, the method shall send libraryRequested to each library it lacked and resolve true when blocks were drawn again (a block passed to it may have left the page).
   * Why: An arrived library runs now and is drawn again inside this step, so no frame shows the page without it; a notArrived one is drawn again when it is ready, and a failed one says so at once.
   * @purity non-pure
   */
  async requestMissingLibraries(step: "full" | "partial"): Promise<boolean> {
    if (!this.libraries) return false;
    let redrawn = false;
    const names = new Set([...this.markdownRenderer.missingLibraries(), ...this.mermaidRenderer.missingLibraries()]);
    // Why: They are forgotten before the first request, because a request can draw again, and what that drawing lacks is asked for by the next call.
    this.markdownRenderer.forgetMissingLibraries();
    this.mermaidRenderer.forgetMissingLibraries();
    for (const name of names) redrawn = (await this.libraries.dispatch(name, "libraryRequested", { step })) || redrawn;
    return redrawn;
  }
}

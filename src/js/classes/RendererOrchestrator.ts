import { CONFIG } from "../config.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { CODE, MARKDOWN, UNRENDERED, viewStateMachine } from "../viewKindTransitions.ts";
import ChangeTheme from "./ChangeTheme.ts";
import DrawDiagrams from "./DrawDiagrams.ts";
import EditMarkdownBody from "./EditMarkdownBody.ts";
import KeepReadingPlace from "./KeepReadingPlace.ts";
import MarkdownBody from "./MarkdownBody.ts";
import RenderDocument from "./RenderDocument.ts";
import RenderQueue from "./RenderQueue.ts";
import type { Transition } from "../stateTable.ts";
import type { ViewInputAction, ViewInputName } from "../viewKindTransitions.ts";
import type ApplicationState from "./ApplicationState.ts";
import type { InsertPlace, TablePlan } from "./EditMarkdownBody.ts";
import type { CapturedAnchor } from "./KeepReadingPlace.ts";
import type { NewDocument } from "./MarkdownBody.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type { BlockChange } from "./MarkdownBlockModel.ts";
import type {
  CodeDrawingPort,
  CodeViewMeta,
  DrawnBlock,
  LibraryHost,
  LibraryPort,
  MarkdownDrawingPort,
  MarkdownLexers,
  MermaidDrawingPort,
  OpaqueLibrary,
  PlantUmlDrawingPort,
  PlantUmlStepInput,
  ScrollPort,
  Theme,
  ViewPort,
} from "../renderingPorts.ts";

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

type ModelChangedPort = {
  onModelChanged: (change: BlockChange) => void;
  onBlockSplitFailed: () => void;
  onDrawFailed: () => void;
  onCodeViewRecolored?: (metadata: CodeViewMeta) => void;
};

/** Summary: The type shall hold what the events of 11-i carry (a Markdown text or a code file). */
type ViewInput = { text?: string; theme?: Theme; isReload?: boolean; file?: File };

/**
 * Spec: 5.14.3, INV-47.
 * Summary: The class shall coordinate the full rendering pipeline and own all renderer instances, the view state, the scroll manager and the block model of the Markdown document.
 * Why: ViewModeChrome owns the UI chrome and the DOM classList changes, so this class does not touch them.
 * Why: The class knows the outer parts by their ports only (renderingPorts.ts), and what is on screen as values it never looks into.
 * Summary: On a commit, insert, undo or redo, the class shall update the model synchronously inside the caller's event handler and tell the ModelChangedPort, and put only the DOM work into one serial render queue.
 * Summary: Each render shall go from the last rendered model to the model current at that time, and a new document (or none) starts a new generation, so renders and anchors queued for an older generation are dropped.
 */
export default class RendererOrchestrator implements LibraryHost {
  declare state: ApplicationState;
  declare theme: ChangeTheme;
  declare markdownBody: MarkdownBody;
  declare renderQueue: RenderQueue;
  declare place: KeepReadingPlace;
  declare diagrams: DrawDiagrams;
  declare rendering: RenderDocument;
  declare editing: EditMarkdownBody;
  declare markdownRenderer: MarkdownDrawingPort;
  declare mermaidRenderer: MermaidDrawingPort;
  declare plantumlRenderer: PlantUmlDrawingPort;
  declare scrollManager: ScrollPort;
  declare view: ViewPort;
  declare sourceFileRenderer: CodeDrawingPort;
  declare _libraryUses: Map<string, LibraryUse>;
  declare _turn: Pick<EventTurn, "transit" | "take">;
  declare _currentViewState: string;
  declare _modelChangedListener: ModelChangedPort | null;
  declare _lastImageReloadMark: number;
  declare libraries: LibraryPort | null;

  /**
   * @param turn - the page's queue of events
   * @param libraries - the libraries that run on demand (INV-81); null: the renderers have them
   * @purity non-pure
   */
  constructor(
    state: ApplicationState,
    markdownRenderer: MarkdownDrawingPort,
    mermaidRenderer: MermaidDrawingPort,
    plantumlRenderer: PlantUmlDrawingPort,
    scrollManager: ScrollPort,
    view: ViewPort,
    sourceFileRenderer: CodeDrawingPort,
    turn: Pick<EventTurn, "transit" | "take">,
    libraries: LibraryPort | null = null,
  ) {
    this.state = state;
    this.theme = new ChangeTheme(state, view);
    this.markdownBody = new MarkdownBody((src) => this.markdownRenderer.lex(src), CONFIG.edit.undoMaxSteps);
    this.renderQueue = new RenderQueue(this.markdownBody);
    this.place = new KeepReadingPlace(scrollManager, markdownRenderer, view, this.markdownBody);
    this.diagrams = new DrawDiagrams(state, markdownRenderer, mermaidRenderer, plantumlRenderer, libraries, this.markdownBody);
    const { theme, markdownBody, renderQueue, place, diagrams } = this;
    this.rendering = new RenderDocument(
      state,
      { markdownRenderer, mermaidRenderer, scrollManager, view, sourceFileRenderer, libraries },
      { theme, body: markdownBody, queue: renderQueue, place, diagrams },
    );
    this.editing = new EditMarkdownBody(state, markdownRenderer, markdownBody, place, this.rendering);
    this.markdownRenderer = markdownRenderer;
    this.mermaidRenderer = mermaidRenderer;
    this.plantumlRenderer = plantumlRenderer;
    this.scrollManager = scrollManager;
    this.view = view;
    this.sourceFileRenderer = sourceFileRenderer;
    this._turn = turn;
    this._currentViewState = UNRENDERED; // Spec: 11-i.
    this._modelChangedListener = null;
    this._lastImageReloadMark = 0; // Spec: INV-110 (2).
    this.libraries = libraries;
    this._libraryUses = new Map(Object.entries(this._createLibraryUses()));
  }

  // Section: semi-pure-mutable: LibraryHost (spec 11-g, INV-81): the drawing side of the library and the page startup state machines (LibraryLoader holds the states)

  /**
   * Spec: 11-g.
   * Summary: The method shall tell whether the screen shows something drawn without the library (guard isShownWithout), from the marks the renderers made themselves.
   * @purity semi-pure-mutable
   */
  isShownWithout(name: string): boolean {
    return this._libraryUses.get(name)?.isShownWithout() ?? false; // Why: PlantUML waits for the four libraries (answering), not for the encoder.
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  isInitialState(): boolean {
    return this._currentViewState === UNRENDERED;
  }

  /** @purity semi-pure-mutable */
  isCodeViewActive(): boolean {
    return this._currentViewState === CODE;
  }

  /**
   * Spec: 5.14.3.
   * @purity semi-pure-mutable
   */
  getModel(): MarkdownBlockModel | null {
    return this.markdownBody.getModel();
  }

  /**
   * Spec: 5.14.3.
   * @purity semi-pure-mutable
   */
  getBody(): string {
    return this.markdownBody.getBody();
  }

  /**
   * Spec: INV-47.
   * @purity semi-pure-mutable
   */
  getBodyRevision(): number {
    return this.markdownBody.getBodyRevision();
  }

  /**
   * Spec: INV-55.
   * @purity semi-pure-mutable
   */
  getDocumentId(): number | null {
    return this.markdownBody.getDocumentId();
  }

  /**
   * Spec: INV-48.
   * @purity semi-pure-mutable
   */
  canUndo(): boolean {
    return this.markdownBody.canUndo();
  }

  /**
   * Spec: INV-48.
   * @purity semi-pure-mutable
   */
  canRedo(): boolean {
    return this.markdownBody.canRedo();
  }

  /**
   * Spec: INV-55, 5.14.11.
   * @purity semi-pure-mutable
   */
  prepareDocument(body: string, documentId: number | null): NewDocument {
    return this.markdownBody.prepareDocument(body, documentId);
  }

  /**
   * Spec: INV-47, INV-116.
   * @purity semi-pure-mutable
   */
  rendered(): Promise<void> {
    return this.renderQueue.rendered();
  }

  /**
   * Spec: INV-81 (3).
   * Why: Another file or a Markdown document opened while it read or waited makes the view stale, so it must not be shown (M1).
   * @returns whether the code view is still the current document
   * @purity semi-pure-mutable
   */
  createCodeViewCheck(): () => boolean {
    const generation = this.markdownBody.getGeneration();
    return () => generation === this.markdownBody.getGeneration() && this.isCodeViewActive();
  }

  /**
   * Spec: INV-21 (16).
   * Summary: The method shall return what the file info shows of the code file, or null when there is none.
   * @purity semi-pure-mutable
   */
  codeFileMeta(): CodeViewMeta | null {
    return this.sourceFileRenderer.currentMeta();
  }

  /**
   * Spec: INV-46 (20), INV-80 (5).
   * @purity semi-pure-mutable
   */
  offsetsToHold(offset: number): number[] {
    return this.place.offsetsToHold(offset);
  }

  /**
   * Spec: INV-42, INV-62.
   * @purity semi-pure-mutable
   */
  planTableReplace(blockId: number, newRaw: string, base?: MarkdownBlockModel | null): TablePlan | null {
    return this.editing.planTableReplace(blockId, newRaw, base);
  }

  /**
   * Spec: INV-67, INV-71.
   * @purity semi-pure-mutable
   */
  textLexers(): MarkdownLexers {
    return this.editing.textLexers();
  }

  /**
   * Spec: INV-61.
   * @purity semi-pure-mutable
   */
  formatTableText(text: string): string {
    return this.editing.formatTableText(text);
  }

  /**
   * Spec: INV-74.
   * @purity semi-pure-mutable
   */
  readBlocksSource(firstId: number, lastId: number): string | null {
    return this.markdownBody.getModel()?.rangeSource(firstId, lastId) ?? null;
  }

  // Section: non-pure: LibraryHost (spec 11-g, INV-81): the drawing side of the library and the page startup state machines (LibraryLoader holds the states)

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
    this.renderQueue.enqueue(`redraw for ${name}`, () => this._redrawShownWithout(name, "loaded"));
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
    this.renderQueue.enqueue("waiting PlantUML", () => this._runWaitingPlantUml());
  }

  /**
   * Spec: 11-g, INV-23.
   * Summary: As turnHeldPlantUmlToRender, the method shall turn a held box that an editor kept aside into a [Render] box when the page is settled and the editor gave its block back.
   * @purity non-pure
   */
  turnHeldPlantUmlToRender() {
    this.plantumlRenderer.turnHeldToRender();
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall let runWaiting take every held box and ask before its first await, and then the page leaves answering (waitingPlantUmlAnswered).
   * Why: When Clear, another document or the code view took the boxes away, nothing else is done because runWaiting finds none.
   * Summary: While the document before is still on screen, the method shall ask nothing, and turn its boxes into [Render] boxes (INV-02 (6)).
   * @purity non-pure
   */
  async _runWaitingPlantUml() {
    /** @purity non-pure */
    await this.place.keepPlaceWhile(() => {
      let answering = Promise.resolve(false);
      if (this.diagrams.isShownReplaced()) this.plantumlRenderer.turnHeldToRender();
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
    if (!this.rendering.getRenderedModel()) return false;
    /** @purity non-pure */
    return step === "loaded" ? this.place.keepPlaceWhile((goBack) => this._redrawMath(step, goBack)) : this._redrawMath(step);
  }

  /**
   * Spec: INV-81.
   * @returns false, because no block is replaced
   * @purity non-pure
   */
  async _drawLoadingBoxes(): Promise<boolean> {
    if (!this.rendering.getRenderedModel()) return false;
    await this.mermaidRenderer.renderLoading(this.state.currentThemeState);
    this.diagrams.drawNearDiagrams(); // Why: The boxes near the view came near before mermaid had run, and that is told once.
    return false;
  }

  /**
   * Spec: 5.17.3.
   * Why: The code view was shown plain after its wait, so it is colored now.
   * @returns false, because no block is replaced
   * @purity non-pure
   */
  async _colorPlainCode(): Promise<boolean> {
    if (this.isCodeViewActive()) {
      const metadata = this.sourceFileRenderer.recolor();
      if (metadata) this._modelChangedListener?.onCodeViewRecolored?.(metadata);
    } else if (this.rendering.getRenderedModel()) {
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
    const model = this.rendering.getRenderedModel() as MarkdownBlockModel;
    const keepRender = step === "loaded" ? this.plantumlRenderer.heldForRender() : null;
    const replaced = this.markdownRenderer.replaceBlocks(model, model, this.rendering.getHeldBlockId());
    if (replaced.length === 0) return false;
    if (step === "full") return true;
    const theme = this.state.currentThemeState;
    await this.mermaidRenderer.render(theme, replaced, [], goBack);
    await this.diagrams.requestMissingLibraries("partial");
    await this.diagrams.reachPlantUmlStep(theme, step === "loaded" ? "consent" : "placeholder", replaced, keepRender);
    return true;
  }

  // Section: non-pure

  /**
   * Spec: 11-i, 5.11.
   * Summary: The method shall take an input when it means something in the kind of view shown now, and run what it means after the transition.
   * Why: What it means starts transitions of other parts, and of this one (a new document).
   * @purity non-pure
   * @param run - does what the input means
   * @returns true when the input was taken
   */
  takeInput(name: ViewInputName, press: Press, run: (action: ViewInputAction) => void): boolean {
    let meant: string | null = null;
    /** @purity non-pure */
    const find = () => {
      const next = viewStateMachine[name][this._currentViewState] as Transition | null;
      /** @purity non-pure */
      return next && (() => ([meant] = next.actions));
    };
    const isTaken = this._turn.take(find, press);
    if (meant) run(meant as ViewInputAction);
    return isTaken;
  }

  /**
   * Spec: 11-m.
   * @purity non-pure
   */
  requestTheme(theme: Theme) {
    this.theme.requestTheme(theme);
  }

  /**
   * @param listener - ModelChangedPort
   * @purity non-pure
   */
  setModelChangedListener(listener: ModelChangedPort | null) {
    this._modelChangedListener = listener;
    this.rendering.setListener(listener);
    this.editing.setListener(listener);
  }

  /**
   * Spec: INV-55, INV-47, 5.14.11.
   * @purity non-pure
   */
  takeDocument(next: NewDocument | null) {
    this.markdownBody.takeDocument(next);
  }

  /**
   * Spec: INV-110 (1)(5).
   * Summary: The method shall show a body in the Markdown view: the document just taken when it has this body, else a new model of it.
   * @param text - markdown body
   * @param theme - 'light' | 'dark'
   * @param options - isReload: [Reload] read the text again
   * @purity non-pure
   */
  async loadMarkdown(text: string, theme: string, { isReload = false }: { isReload?: boolean } = {}) {
    await this._dispatchView("markdownLoadRequested", { text, theme: theme as Theme, isReload });
  }

  /**
   * Spec: INV-43.
   * Summary: For a new document from another source, the method shall make GRSMD ask again before contacting the image hosts it names, while a reload and theme switches keep the consent.
   * @purity non-pure
   */
  resetExternalImageConsent() {
    this.markdownRenderer.resetExternalImageConsent();
  }

  /**
   * Spec: INV-31.
   * @returns settles when the full render is done
   * @purity non-pure
   */
  startEmptyDocument(): Promise<void> {
    return this._dispatchView("emptyDocumentRequested") as Promise<void>;
  }

  /**
   * Summary: The method shall load a non-.md file into code view, force the dark theme on first load, and return CodeViewMeta for UIController to display in #fileInfo, or null when another document was opened meanwhile (nothing was shown).
   * @param text - the decoded LF text (INV-89)
   * @purity non-pure
   */
  async renderCodeView(file: File, text: string): Promise<CodeViewMeta | null> {
    return await (this._dispatchView("codeViewRequested", { file, text }) as Promise<CodeViewMeta | null>);
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall drop the Markdown document: no model, no undo or redo record, and queued partial renders and anchors are discarded, and no full render is queued.
   * @purity non-pure
   */
  clearDocument() {
    this.takeDocument(null);
    this.rendering.forgetRendered();
    this.state.setMarkdownText("");
  }

  /**
   * Summary: The method shall destroy the code or markdown view and return to the initial state.
   * Why: The caller clears the editor textarea, restores the system theme and calls setViewMode('unrendered'), so this method does none of them.
   * @purity non-pure
   */
  clear() {
    this._dispatchView("viewClearRequested");
  }

  /**
   * Spec: 5.8.
   * Summary: The method shall reload the current code view and return CodeViewMeta for UIController to update #fileInfo, or null when there is no file to reload or another document was opened meanwhile.
   * @param fileHandle - the file that the document is saved to, or null for none
   * @param readText - (file) => Promise of the decoded LF text (INV-89)
   * @param canReplace - whether the text read may still take the place of the text shown, asked right before it is drawn (INV-21 (14-d))
   * @purity non-pure
   */
  async reloadCodeView(fileHandle: FileSystemFileHandle | null, readText: (file: File) => Promise<string | null>, canReplace: () => boolean): Promise<CodeViewMeta | null> {
    const isCurrent = this.createCodeViewCheck();
    const metadata = await this.sourceFileRenderer.reload(
      fileHandle,
      () => isCurrent() && canReplace(),
      readText,
    );
    this._requestCodeViewLibraries();
    return metadata;
  }

  /**
   * Spec: SC-27.
   * Summary: The method shall show another text of the code file where the view is (the edited text when edit mode ends).
   * @param text - LF text
   * @purity non-pure
   */
  showCodeText(text: string): CodeViewMeta | null {
    return this.sourceFileRenderer.showText(text);
  }

  /**
   * Spec: INV-90.
   * Summary: When the code file was saved, the method shall take the name of the written file for the view, and return its name, size and date for the file info.
   * @purity non-pure
   */
  showSavedCodeFile(file: File): CodeViewMeta | null {
    return this.sourceFileRenderer.takeSavedFile(file);
  }

  /**
   * Spec: 5.14.4.
   * @param body - left out: that of the document just taken, else state.markdownText
   * @purity non-pure
   */
  renderAll(body?: string): Promise<void> {
    return this.rendering.renderAll(body);
  }

  /**
   * Spec: 5.8.
   * @purity non-pure
   */
  reRender(theme: Theme): Promise<void> {
    return this.rendering.reRender(theme);
  }

  /**
   * Spec: 5.14.3.
   * @purity non-pure
   */
  holdBlock(blockId: number) {
    this.rendering.holdBlock(blockId);
  }

  /**
   * Spec: 11-g.
   * @purity non-pure
   */
  releaseBlock() {
    this.rendering.releaseBlock();
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   */
  writeHeldInterior(blockId: number, write: () => void): boolean {
    return this.rendering.writeHeldInterior(blockId, write);
  }

  /**
   * Spec: INV-132.
   * @purity non-pure
   */
  drawNearDiagrams() {
    this.diagrams.drawNearDiagrams();
  }

  /**
   * Spec: INV-132 (6).
   * @purity non-pure
   */
  drawAllDiagrams(): Promise<void> {
    return this.diagrams.drawAllDiagrams();
  }

  /**
   * Spec: INV-132 (6), INV-139.
   * @purity non-pure
   */
  showDiagramsForPaper(textWidthPx: number): () => void {
    return this.diagrams.showDiagramsForPaper(textWidthPx);
  }

  /**
   * Spec: INV-132 (5).
   * @purity non-pure
   */
  drawDiagramsIn(element: DrawnBlock): Promise<boolean> {
    return this.diagrams.drawDiagramsIn(element);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  prepareBlock(blockId: number, newRaw: string) {
    this.editing.prepareBlock(blockId, newRaw);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  prepareInsert(raw: string, at: InsertPlace) {
    this.editing.prepareInsert(raw, at);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  takePreparedBody() {
    this.editing.takePreparedBody();
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  takeTableBody(change: TablePlan) {
    this.editing.takeTableBody(change);
  }

  /**
   * Spec: 11-c, INV-47.
   * @purity non-pure
   */
  finishTakenBody() {
    this.editing.finishTakenBody();
  }

  /**
   * Spec: 5.14.3, INV-48.
   * @purity non-pure
   */
  commitBlock(blockId: number, newRaw: string, anchor?: CapturedAnchor | null): Promise<void> {
    return this.editing.commitBlock(blockId, newRaw, anchor);
  }

  /**
   * Spec: INV-74.
   * @purity non-pure
   */
  deleteBlocks(firstId: number, lastId: number): Promise<void> {
    return this.editing.deleteBlocks(firstId, lastId);
  }

  /**
   * Spec: INV-80.
   * @purity non-pure
   */
  replaceBody(body: string, offset: number, newOffset?: number): Promise<void> {
    return this.editing.replaceBody(body, offset, newOffset);
  }

  /**
   * Spec: INV-62.
   * @purity non-pure
   */
  replaceTableBlock(blockId: number, change: TablePlan | null): Promise<void> {
    return this.editing.replaceTableBlock(blockId, change);
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   */
  insertBlock(raw: string, at: InsertPlace): ReturnType<EditMarkdownBody["insertBlock"]> {
    return this.editing.insertBlock(raw, at);
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  undoLastCommit(): Promise<void> {
    return this.editing.undoLastCommit();
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  redoLastCommit(): Promise<void> {
    return this.editing.redoLastCommit();
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   */
  insertAfter(blockId: number | null, raw: string): Promise<void> {
    return this.insertBlock(raw, { afterBlockId: blockId }).rendering;
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  retargetPendingAnchor(blockId: number, offsetTop?: number) {
    this.place.retargetPendingAnchor(blockId, offsetTop);
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  keepJump(target: DrawnBlock, blockTop?: number) {
    this.place.keepJump(target, blockTop);
  }

  /**
   * Spec: 5.1, INV-46.
   * Summary: The method shall hold what the reader is looking at over a change of the page, only in the markdown view, and return the function that puts it back.
   * @purity non-pure
   */
  holdReadingPosition(): () => void {
    /** @purity pure */
    const stay = () => {};
    return this._currentViewState === MARKDOWN ? this.place.holdReadingPosition() : stay;
  }

  /**
   * Spec: 11-i, 3.3.
   * Summary: The method shall run the transition at once, and throw when it is called in the middle of another one (EventTurn.transit).
   * Why: The callers need the promise of the drawing, so each calls it in a piece of work of its own, where nothing else is in the middle.
   * Why: The state moves before the actions, with no await between, so that all they start belongs to the new kind of view.
   * Why: An action that throws stops none of the rest, because the document is the new one by then and must be drawn; while the drawing goes on, the errors are only logged, or the caller would take it as failed.
   * @returns what the last action returned
   * @purity non-pure
   */
  _dispatchView(event: string, input: ViewInput = {}): unknown {
    const next = viewStateMachine[event][this._currentViewState] as Transition;
    let result: unknown;
    /** @purity non-pure */
    this._turn.transit(() => {
      this._currentViewState = next.to;
      /** @purity non-pure */
      const steps = next.actions.map((action) => () => {
        result = this._runViewAction(action, input, result);
      });
      const errors = attemptEach(steps);
      if (result === undefined) throwFirst(errors, "a change of the view");
      this.rendering.logBesideDrawing(errors);
    });
    return result;
  }

  /**
   * Spec: 11-i.
   * @param before - what the action before it returned
   * @returns the promise of the drawing, from an action that draws
   * @purity non-pure
   */
  _runViewAction(action: string, input: ViewInput, before: unknown): unknown {
    const { text, isReload, file } = input;
    switch (action) {
      case "setReloadMark": // Spec: INV-110 (1).
        this.markdownRenderer.setImageReloadMark(isReload ? this._nextImageReloadMark() : null);
        break;
      case "clearReloadMark": // Spec: INV-110 (5).
        this.markdownRenderer.setImageReloadMark(null);
        break;
      case "keepTextAndTheme":
        this.state.setMarkdownText(text as string);
        this.requestTheme(input.theme as Theme);
        if (!isReload) this.rendering.noteFromElsewhere();
        break;
      case "keepEmptyText":
        this.state.setMarkdownText("");
        break;
      case "renderAll":
        return this.renderAll(text ?? "");
      case "clearDocument":
        this.clearDocument();
        break;
      case "applyCodeTheme":
        this.requestTheme(CONFIG.codeView.defaultTheme as Theme);
        break;
      case "renderCodeFile":
        return this.sourceFileRenderer.render(
          file as File,
          this.createCodeViewCheck(),
          text as string,
        );
      case "settleCodeView":
        /** @purity non-pure */
        return (before as Promise<CodeViewMeta | null> | undefined)?.then((metadata) => {
          this._requestCodeViewLibraries();
          return metadata;
        });
      case "resetImageConsent":
        this.markdownRenderer.resetExternalImageConsent();
        break;
      case "destroyCodeView":
        this.sourceFileRenderer.destroy();
        break;
      default:
        throw new Error(`Unknown view action: ${action}`);
    }
    return undefined;
  }

  /**
   * Spec: INV-110 (2).
   * Why: Two reloads in the same millisecond would share one mark, and the second one would show the cached image
   * @purity non-pure
   */
  _nextImageReloadMark(): string {
    this._lastImageReloadMark = Math.max(Date.now(), this._lastImageReloadMark + 1);
    return String(this._lastImageReloadMark);
  }

  /**
   * Spec: 11-g.
   * Summary: When the code view was shown plain (highlight.js did not come within its wait), the method shall send libraryRequested and color the view when highlight.js is ready (redrawShownWithout, in the render queue).
   * @purity non-pure
   */
  _requestCodeViewLibraries() {
    if (!this.libraries) return;
    for (const name of this.sourceFileRenderer.takeMissingLibraries?.() ?? []) this.libraries.dispatch(name, "libraryRequested");
  }
}

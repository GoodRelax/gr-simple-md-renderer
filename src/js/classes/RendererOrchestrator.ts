import { CONFIG } from "../config.ts";
import MarkdownBlockModel from "./MarkdownBlockModel.ts";
import MarkdownTable from "./MarkdownTable.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { clearCommitMark, markCommitStart } from "../commitMeasure.ts";
import { CODE, MARKDOWN, UNRENDERED, viewStateMachine } from "../viewKindTransitions.ts";
import ChangeTheme from "./ChangeTheme.ts";
import DrawDiagrams from "./DrawDiagrams.ts";
import KeepReadingPlace from "./KeepReadingPlace.ts";
import MarkdownBody from "./MarkdownBody.ts";
import RenderDocument from "./RenderDocument.ts";
import RenderQueue from "./RenderQueue.ts";
import type { Transition } from "../stateTable.ts";
import type { ViewInputAction, ViewInputName } from "../viewKindTransitions.ts";
import type ApplicationState from "./ApplicationState.ts";
import type { CapturedAnchor } from "./KeepReadingPlace.ts";
import type { NewDocument } from "./MarkdownBody.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type { BlockChange, BlockInsertChange, TableReplacePlan } from "./MarkdownBlockModel.ts";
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

type TablePlan = TableReplacePlan & { base: MarkdownBlockModel };
/** Summary: The type shall hold the id of the block on screen and the id of the block that comes back for it (null: none is left). */
type HeldPair = [shownId: number | null, comingId: number | null];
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

/** Summary: The type shall be where a block goes in: after a block (null: at the end), or at a body offset. */
type InsertPlace = { afterBlockId: number | null } | { offset: number; scroll?: CapturedAnchor | null; anchorOffset?: number; removeBefore?: number };
/** Summary: The type shall hold a change that is made but not in the document yet, and the place, the text and the model it is for. */
type PreparedChange = { place: string; raw: string; model: MarkdownBlockModel; change: BlockChange };

/** @purity pure */
const placeOfInsert = (at: InsertPlace) => ("afterBlockId" in at ? `after ${at.afterBlockId}` : `at ${at.offset}, ${at.anchorOffset}, ${at.removeBefore ?? 0}`);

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
  declare markdownRenderer: MarkdownDrawingPort;
  declare mermaidRenderer: MermaidDrawingPort;
  declare plantumlRenderer: PlantUmlDrawingPort;
  declare scrollManager: ScrollPort;
  declare view: ViewPort;
  declare sourceFileRenderer: CodeDrawingPort;
  declare _libraryUses: Map<string, LibraryUse>;
  declare _turn: Pick<EventTurn, "transit" | "take">;
  declare _currentViewState: string;
  declare _heldPairs: WeakMap<MarkdownBlockModel, HeldPair>;
  declare _modelChangedListener: ModelChangedPort | null;
  declare _prepared: PreparedChange | null;
  declare _unfinished: { before: MarkdownBlockModel; change: BlockChange } | null;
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
    this.markdownRenderer = markdownRenderer;
    this.mermaidRenderer = mermaidRenderer;
    this.plantumlRenderer = plantumlRenderer;
    this.scrollManager = scrollManager;
    this.view = view;
    this.sourceFileRenderer = sourceFileRenderer;
    this._turn = turn;
    this._currentViewState = UNRENDERED; // Spec: 11-i.
    this._heldPairs = new WeakMap(); // Summary: The field shall hold, for a model in the undo or the redo record whose unit is a replace, the block to keep in place when it comes back.
    this._modelChangedListener = null;
    this._prepared = null; // Summary: The field shall hold the change made before its editor closes (prepareBlock, prepareInsert), or null.
    this._unfinished = null; // Summary: The field shall hold the change whose text is in the body already but whose rest is still to come, or null.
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
   * Spec: INV-74.
   * @purity semi-pure-mutable
   */
  readBlocksSource(firstId: number, lastId: number): string | null {
    return this.markdownBody.getModel()?.rangeSource(firstId, lastId) ?? null;
  }

  /**
   * Spec: INV-42, INV-62, 11-c.
   * Summary: The method shall return the change a table block's new text would make, on base (the current model by default; a table operation after a cell commit plans on the cell commit's model), or null without a model.
   * Summary: The method shall apply nothing (guard canKeepTableId), so that replaceTableBlock() applies the change as it is, with isIdKept telling that the table keeps its id.
   * @purity semi-pure-mutable
   */
  planTableReplace(blockId: number, newRaw: string, base: MarkdownBlockModel | null = this.markdownBody.getModel()): TablePlan | null {
    if (!base) return null;
    return { ...base.planTableReplace(blockId, newRaw, this.markdownBody.lexBlocks, CONFIG.edit.diffMaxCells), base };
  }

  /**
   * Spec: INV-67, INV-71.
   * Summary: The method shall return the lexers the block editor's text edits use: blocks only (as the model), inline tokens with the document's reference definitions, blocks and inline tokens, and marked.walkTokens.
   * @purity semi-pure-mutable
   */
  textLexers(): MarkdownLexers {
    const renderer = this.markdownRenderer;
    return {
      lexBlocks: this.markdownBody.lexBlocks,
      lexInline: (src) => renderer.lexInline(src, this.markdownBody.getModel()?.links),
      lexFull: (src) => renderer.lexFull(src),
      walkTokens: (tokens, fn) => renderer.walkTokens(tokens, fn),
    };
  }

  /**
   * Spec: INV-61.
   * Summary: The method shall return the edited text of a table block with its tables aligned, lexing the text alone with the same lexer as the model.
   * @purity semi-pure-mutable
   */
  formatTableText(text: string): string {
    return MarkdownTable.formatTablesIn(text, this.markdownBody.lexBlocks);
  }

  /**
   * Summary: The method shall return the model that a commit or an insert starts from: the one before the change when takePreparedBody() took its text already, else the current one.
   * @purity semi-pure-mutable
   */
  _modelBefore(): MarkdownBlockModel | null {
    return this._unfinished?.change.model === this.markdownBody.getModel() ? (this._unfinished?.before ?? null) : this.markdownBody.getModel();
  }

  /** @purity semi-pure-mutable */
  _insertChange(model: MarkdownBlockModel, raw: string, at: InsertPlace): BlockInsertChange {
    const maxCells = CONFIG.edit.diffMaxCells;
    if (!("afterBlockId" in at)) return model.insertAt(at.offset, raw, this.markdownBody.lexBlocks, maxCells, { anchorOffset: at.anchorOffset, removeBefore: at.removeBefore ?? 0 });
    const isKnown = at.afterBlockId !== null && model.findIndexById(at.afterBlockId) >= 0;
    return model.insertAfter(isKnown ? at.afterBlockId : null, raw, this.markdownBody.lexBlocks, maxCells);
  }

  // Section: semi-pure-mutable: internals

  /**
   * Spec: INV-46 (21).
   * Summary: The method shall return the block to keep in place over the Undo or the Redo of a replace, as it is shown and as it comes back: the one the replace kept when it starts in what is shown, else the first that starts there and comes back as it is, else the first that starts there when the number of blocks stays, else the one the replace kept.
   * Why: A replace changes the text of blocks and seldom their number, so with the same number of blocks each comes back at its own place in the order.
   * @purity semi-pure-mutable
   */
  _heldPairNow(pair: HeldPair, current: MarkdownBlockModel, restored: MarkdownBlockModel): HeldPair {
    const id = this.place.blockIdToHold(pair[0], restored);
    if (id !== pair[0]) return [id, id];
    const shown = this.place.shownBlockIds();
    const blocks = restored.getBlocks();
    const index = shown.includes(id) || blocks.length !== current.getBlocks().length ? -1 : current.findIndexById(shown[0] as number);
    return index >= 0 ? [shown[0], blocks[index].id] : pair;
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
   * Summary: The method shall make the model that commitBlock() with the same arguments takes, and change nothing yet.
   * Why: The caller closes its editor only when the text can go into the document.
   * @purity non-pure
   */
  prepareBlock(blockId: number, newRaw: string) {
    const model = this.markdownBody.getModel();
    if (!model || model.findIndexById(blockId) < 0) return;
    markCommitStart();
    this._prepared = { place: `block ${blockId}`, raw: newRaw, model, change: model.replaceBlock(blockId, newRaw, this.markdownBody.lexBlocks, CONFIG.edit.diffMaxCells) };
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: The method shall make the model that insertBlock() with the same text and place takes, and change nothing yet.
   * @purity non-pure
   */
  prepareInsert(raw: string, at: InsertPlace) {
    const model = this.markdownBody.getModel();
    if (model) this._prepared = { place: placeOfInsert(at), raw, model, change: this._insertChange(model, raw, at) };
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: The method shall put the text of the prepared change into the body, and leave all that follows it (the undo record, the notices, the drawing) to commitBlock() or insertBlock().
   * Why: The caller closes its editor right after this, so from here on the typed text is in the document whatever throws.
   * @purity non-pure
   */
  takePreparedBody() {
    const prepared = this._prepared;
    if (prepared && prepared.model === this.markdownBody.getModel()) this._takeFirst(prepared.model, prepared.change);
  }

  /**
   * Spec: 11-c, INV-47, INV-62.
   * Summary: The method shall put the text of a planned table change into the body, as takePreparedBody() does, and leave the rest to replaceTableBlock().
   * @purity non-pure
   */
  takeTableBody(change: TablePlan) {
    if (change.base === this.markdownBody.getModel()) this._takeFirst(change.base, change);
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: When a commit threw between taking the body and the rest of its change, the method shall do the rest (the undo record, the notices, the drawing), and otherwise nothing.
   * @purity non-pure
   */
  finishTakenBody() {
    const unfinished = this._unfinished;
    this._unfinished = null; // Why: When the rest throws again nothing asks for it any more, and the model before the change must not come back with a later one.
    if (unfinished?.change.model === this.markdownBody.getModel()) void this._applyUnit(unfinished.before, unfinished.change, null, unfinished.change.anchorBlockId);
  }

  /**
   * Spec: 5.14.3, INV-48, AT-ORC-18, INV-46, INV-84.
   * Summary: The method shall commit the text of one block, and an unknown id or an unchanged text changes nothing.
   * @param newRaw - editor text
   * @param anchor - the
   *   scroll anchor of the block, measured by the caller; left out, it is
   *   measured here (INV-46). line: the editor's caret line, kept instead (INV-84)
   * @returns settles when the render is done
   * @purity non-pure
   */
  commitBlock(
    blockId: number,
    newRaw: string,
    anchor?: CapturedAnchor | null,
  ): Promise<void> {
    const model = this._modelBefore();
    if (!model || model.findIndexById(blockId) < 0) return Promise.resolve();
    const prepared = this._takePrepared(`block ${blockId}`, newRaw, model);
    if (!prepared) markCommitStart();
    const scroll = anchor !== undefined ? anchor : this.place.captureElementAnchor(this.markdownRenderer.getBlockElement(blockId));
    const change = prepared ?? model.replaceBlock(blockId, newRaw, this.markdownBody.lexBlocks, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    return this._applyUnit(model, change, scroll, change.anchorBlockId);
  }

  /**
   * Spec: INV-74, INV-48, INV-46.
   * Summary: The method shall delete the blocks from firstId to lastId as one undoable change, and the block that comes into the place of the first one gone keeps that place on screen.
   * Why: Ids not in the current model (a newer render or an undo removed them) change nothing, so a stale range does no harm.
   * @returns settles when the render is done
   * @purity non-pure
   */
  deleteBlocks(firstId: number, lastId: number): Promise<void> {
    const model = this.markdownBody.getModel();
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.removeRange(firstId, lastId, this.markdownBody.lexBlocks, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const scroll = this.place.captureElementAnchor(this.markdownRenderer.getBlockElement(firstId));
    return this._applyUnit(model, change, scroll, change.anchorBlockId);
  }

  /**
   * Spec: INV-80, INV-42, INV-46.
   * Summary: The method shall replace the whole body as one undoable change (search and replace), where blocks whose text did not change keep their ids, so the render is partial, and the block at offset keeps its place on screen.
   * @param offset - a body offset in that block
   * @param newOffset - for a replace of all: the same place in the new body; without it the block at offset is held also when it does not start in what is shown (INV-46 (2))
   * @returns settles when the render is done
   * @purity non-pure
   */
  replaceBody(body: string, offset: number, newOffset?: number): Promise<void> {
    const model = this.markdownBody.getModel();
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.withBody(body, this.markdownBody.lexBlocks, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const idAtOffset = model.blockIdAt(offset);
    const id = newOffset === undefined ? idAtOffset : this.place.blockIdToHold(idAtOffset, change.model); // Why: The view can have moved since the caller chose the place (a slow regular expression), and a block that does not change needs no newOffset.
    const scroll = this.place.captureElementAnchor(this.markdownRenderer.getBlockElement(id));
    const newId = change.model.blockIdAfterChange(id, newOffset ?? offset);
    this._heldPairs.set(model, [newId, id]);
    return this._applyUnit(model, change, scroll, newId);
  }

  /**
   * Spec: INV-46, INV-47, INV-48, INV-51.
   * Summary: The method shall apply a planned table change (commitBlock for a table edited by cell or by a table operation) as one undoable unit, synchronously, and a plan made on another model than the current one changes nothing.
   * Summary: While the table is held, the queued partial render shall keep its DOM (writeHeldInterior writes inside it).
   * Why: No scroll anchor is taken, because only the held table's inside changes so nothing above it moves, and reading the layout of a big table here costs a layout of it; an anchor still pending from an earlier commit stays.
   * @purity non-pure
   * @param blockId - the table block
   * @param change - from planTableReplace()
   * @returns settles when the render is done
   */
  replaceTableBlock(blockId: number, change: TablePlan | null): Promise<void> {
    // Why: The body has the change already when takeTableBody() took it.
    const isOfCurrent = change?.base === this.markdownBody.getModel() || change?.model === this.markdownBody.getModel();
    if (!change?.isChanged || !isOfCurrent) return Promise.resolve();
    void blockId; // Why: blockId is unused, because the table is identified by the plan (anchorBlockId).
    markCommitStart();
    return this.place.keepWaitingAnchor(() => this._applyUnit(change.base, change, null, change.anchorBlockId));
  }

  /**
   * Spec: INV-52.
   * @purity non-pure
   */
  insertAfter(blockId: number | null, raw: string): Promise<void> {
    return this.insertBlock(raw, { afterBlockId: blockId }).rendering;
  }

  /**
   * Spec: INV-48, INV-52, INV-46.
   * Summary: The method shall insert a block as one undoable change of its own, after a block (afterBlockId; null or unknown: at the end; that block keeps its place on screen) or at a body offset (a line boundary; inside a block it cuts the block in two).
   * Summary: With an offset, the method shall keep the block at anchorOffset in the new model at the place of scroll, the anchor the caller measured (without scroll, no anchor is taken), and removeBefore counts the characters right before the offset that go in the same change.
   * @returns blockId: the new
   *   block (the first one when raw has more blocks); lastBlockId: its last block
   * @purity non-pure
   */
  insertBlock(raw: string, at: InsertPlace): { rendering: Promise<void>; blockId: number | null; lastBlockId: number | null } {
    const model = this._modelBefore();
    if (!model) return { rendering: Promise.resolve(), blockId: null, lastBlockId: null };
    const change = this._takePrepared<BlockInsertChange>(placeOfInsert(at), raw, model) ?? this._insertChange(model, raw, at);
    let scroll;
    let anchorBlockId;
    if ("afterBlockId" in at) {
      const known = at.afterBlockId !== null && model.findIndexById(at.afterBlockId) >= 0;
      scroll = known ? this.place.captureElementAnchor(this.markdownRenderer.getBlockElement(at.afterBlockId)) : null;
      anchorBlockId = known ? at.afterBlockId : change.anchorBlockId;
    } else {
      scroll = at.scroll ?? null;
      anchorBlockId = change.anchorBlockId;
    }
    const rendering = this._applyUnit(model, change, scroll, anchorBlockId);
    return { rendering, blockId: change.insertedBlockId, lastBlockId: change.lastInsertedBlockId };
  }

  /**
   * Spec: INV-48, 5.14.9.
   * @purity non-pure
   */
  undoLastCommit(): Promise<void> {
    const current = this.markdownBody.getModel();
    const recorded = this.markdownBody.lastUndoModel();
    if (!current || !recorded) return Promise.resolve();
    /** @purity non-pure */
    const record = () => this.markdownBody.moveUndoToRedo(current);
    return this._restoreModel(recorded, current, record);
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  redoLastCommit(): Promise<void> {
    const current = this.markdownBody.getModel();
    const recorded = this.markdownBody.lastRedoModel();
    if (!current || !recorded) return Promise.resolve();
    /** @purity non-pure */
    const record = () => this.markdownBody.moveRedoToUndo(current);
    return this._restoreModel(recorded, current, record);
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

  /** @purity non-pure */
  _takeFirst(before: MarkdownBlockModel, change: BlockChange) {
    if (!change.isChanged) return;
    this.markdownBody.takeChange(change);
    this._unfinished = { before, change };
  }

  /**
   * Summary: The method shall give the change made beforehand once, or null when it is of another change or of another model.
   * @purity non-pure
   */
  _takePrepared<Change extends BlockChange>(place: string, raw: string, model: MarkdownBlockModel): Change | null {
    const prepared = this._prepared;
    this._prepared = null; // Why: It holds a model, which the page would keep in memory.
    const isForThisChange = prepared && prepared.place === place && prepared.raw === raw && prepared.model === model;
    return isForThisChange ? (prepared.change as Change) : null;
  }

  // Section: non-pure: internals

  /**
   * Spec: INV-48, INV-42, INV-46.
   * Summary: The method shall make a recorded model current again (Undo or Redo), numbered from the current counter so no id comes back, with the partial render.
   * Summary: The anchor shall be the first block that comes back, or, when only blocks go, the block that now takes the place of the first one gone, or, for a replace, the block of _heldPairNow.
   * @param left - the record of the model that goes, for the way back
   * @param record - moves the two models between the records, once the body is the recorded one
   * @purity non-pure
   */
  _restoreModel(recorded: MarkdownBlockModel, left: MarkdownBlockModel, record: () => void): Promise<void> {
    const current = this.markdownBody.getModel() as MarkdownBlockModel;
    const restored = this.markdownBody.renumbered(recorded);
    const restoredBlocks = restored.getBlocks();
    const pair = this._heldPairs.get(recorded);
    if (pair) {
      const [shownId, comingId] = this._heldPairNow(pair, current, restored);
      this._heldPairs.set(left, [comingId, shownId]);
      const scroll = this.place.captureElementAnchor(this.markdownRenderer.getBlockElement(shownId) ?? this.markdownRenderer.getBlockElement(comingId));
      return this._applyChange(current, { model: restored, isChanged: true, anchorBlockId: comingId }, { scroll, anchorBlockId: comingId, record, force: true });
    }
    let index = restoredBlocks.findIndex((b) => current.findIndexById(b.id) < 0);
    if (index < 0) {
      const removed = current.getBlocks().findIndex((b) => restored.findIndexById(b.id) < 0);
      index = Math.min(Math.max(removed, 0), restoredBlocks.length - 1);
    }
    const anchorBlockId = restoredBlocks.length === 0 ? null : restoredBlocks[index].id;
    let element = null;
    if (anchorBlockId !== null) {
      element = this.markdownRenderer.getBlockElement(anchorBlockId);
      if (!element) {
        const same = current.getBlocks()[index];
        element = same ? this.markdownRenderer.getBlockElement(same.id) : null;
      }
    }
    const scroll = this.place.captureElementAnchor(element);
    const change = { model: restored, isChanged: true, anchorBlockId };
    return this._applyChange(current, change, { scroll, anchorBlockId, record, force: true });
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall apply a new change of the user, with the model before it on the undo record.
   * Why: Typed text is in the body already, and is kept also without its record; any other change (a deletion, a replace) does not happen without it, because Undo is the only way back.
   * @param before - the model that the change was made on
   * @purity non-pure
   */
  _applyUnit(before: MarkdownBlockModel, change: BlockChange, scroll: CapturedAnchor | null, anchorBlockId: number | null): Promise<void> {
    if (this.markdownBody.getModel() === change.model) return this._applyChange(before, change, { scroll, anchorBlockId, record: () => this.markdownBody.record(before) });
    const whole = { ...change, body: change.body ?? change.model.toBody() }; // Why: What can throw comes before the record.
    this.markdownBody.record(before);
    return this._applyChange(before, whole, { scroll, anchorBlockId });
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall put the change into the body (unless takePreparedBody or takeTableBody did), and then go through each step and have the new model drawn also after a step that threw, and then throw the first error.
   * Why: The document has the new text by then, so #editor and the screen must follow it; an old #editor would come back into the document with the next key typed there.
   * Why: The records of undo and redo follow the body, so that an error before the body changes takes no version out of them.
   * Why: force draws a model that comes back whatever was drawn last, because a cell is written in place outside the queue (writeHeldInterior), so the difference to the model last rendered does not tell what is on screen.
   * @param before - the model before the change
   * @purity non-pure
   */
  _applyChange(
    before: MarkdownBlockModel,
    change: BlockChange,
    { scroll, anchorBlockId, record, force = false }: { scroll: CapturedAnchor | null; anchorBlockId: number | null; record?: () => void; force?: boolean },
  ): Promise<void> {
    this._unfinished = null; // Why: It holds a model, which the page would keep in memory.
    if (this.markdownBody.getModel() !== change.model) this.markdownBody.takeChange(change);
    this.place.waitWith(scroll, anchorBlockId);
    const errors = attemptEach([
      () => record?.(),
      () => this.state.setMarkdownText(this.markdownBody.getBody()),
      () => this.place.letGoOfPlace(),
      () => this._modelChangedListener?.onModelChanged(change),
      () => this.rendering.noticeWholeDocument(before, change.model),
    ]);
    const rendering = this.rendering.drawChange(force, anchorBlockId);
    throwFirst(errors, "a change of the document");
    return rendering;
  }
}

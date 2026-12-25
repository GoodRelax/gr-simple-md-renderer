import { CONFIG } from "../config.ts";
import MarkdownBlockModel from "./MarkdownBlockModel.ts";
import BlockDiff from "./BlockDiff.ts";
import MarkdownTable from "./MarkdownTable.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { firstIndexIn } from "../ranges.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { cell, row } from "../stateTable.ts";
import type { TableEntry, Transition } from "../stateTable.ts";
import type ApplicationState from "./ApplicationState.ts";
import type EventTurn from "./EventTurn.ts";
import type { Press } from "./EventTurn.ts";
import type { BlockChange, BlockInsertChange, TableReplacePlan } from "./MarkdownBlockModel.ts";
import type {
  CodeDrawingPort,
  CodeViewMeta,
  DrawnBlock,
  KeptForRender,
  LibraryHost,
  LibraryPort,
  LinePlace,
  MarkdownDrawingPort,
  MarkdownLexers,
  MermaidDrawingPort,
  OpaqueLibrary,
  PlaceHold,
  PlantUmlDrawingPort,
  PlantUmlMode,
  PlantUmlStepInput,
  ScrollPort,
  ShownPlace,
  Theme,
  ViewPort,
} from "../renderingPorts.ts";

type TablePlan = TableReplacePlan & { base: MarkdownBlockModel };
export type CapturedAnchor = { offsetTop: number; line?: { offset: number; sourceOffset: number } };
/** Summary: The type shall hold the id of the block on screen and the id of the block that comes back for it (null: none is left). */
type HeldPair = [shownId: number | null, comingId: number | null];
type PendingAnchor = {
  scroll: CapturedAnchor | null;
  blockId: number;
  found?: { element: DrawnBlock; place: LinePlace | null };
};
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

/** Summary: The type shall name the inputs whose meaning depends on the kind of view (11-i). */
export type ViewInputName = "scrollKeyPressed" | "renderRequested" | "editRequested" | "fileSaveRequested" | "reloadRequested" | "textPasted" | "pagePressed" | "pageDoubleClicked";
/** Summary: The type shall name what an input means in the kind of view that takes it. */
export type ViewInputAction =
  | "startScroll"
  | "startDocumentFromTopEditor"
  | "renderTopEditor"
  | "changeCodeTheme"
  | "startEditing"
  | "toggleEditMode"
  | "toggleCodeEditMode"
  | "saveMarkdown"
  | "saveCode"
  | "reloadMarkdownFile"
  | "reloadCodeFile"
  | "startPastedDocument"
  | "focusTopEditor"
  | "startEmptyDocument"
  | "openDoubleClicked";
/** Summary: The type shall be where a block goes in: after a block (null: at the end), or at a body offset. */
type InsertPlace = { afterBlockId: number | null } | { offset: number; scroll?: CapturedAnchor | null; anchorOffset?: number; removeBefore?: number };
/** Summary: The type shall hold a change that is made but not in the document yet, and the place, the text and the model it is for. */
type PreparedChange = { place: string; raw: string; model: MarkdownBlockModel; change: BlockChange };

/** @purity pure */
const placeOfInsert = (at: InsertPlace) => ("afterBlockId" in at ? `after ${at.afterBlockId}` : `at ${at.offset}, ${at.anchorOffset}, ${at.removeBefore ?? 0}`);

type StateTable = Readonly<Record<string, Readonly<Record<string, TableEntry | null>>>>;
/** Summary: The type shall hold a body with the session it belongs to and its model, made before it takes the place of the document shown. */
export type NewDocument = { documentId: number | null; body: string; model: MarkdownBlockModel; nextBlockId: number };

/** Summary: The type shall hold what the events of 11-i carry (a Markdown text or a code file). */
type ViewInput = { text?: string; theme?: Theme; isReload?: boolean; file?: File };

const UNRENDERED = "unrendered";
const MARKDOWN = "markdown";
const CODE = "code";
const VIEW_STATES = [UNRENDERED, MARKDOWN, CODE];
/**
 * Why: The next kind of view depends on the event only.
 * @purity pure
 */
const view = (to: string, actions: string[]) => row(VIEW_STATES, VIEW_STATES.map(() => cell(to, actions)));
/**
 * Why: An input changes no kind of view by itself; what it starts sends the events that do.
 * @purity pure
 * @param actions - what the input means in each state, or null when it means nothing there
 */
const viewInput = (...actions: (ViewInputAction | null)[]) => row(VIEW_STATES, VIEW_STATES.map((state, i) => (actions[i] ? cell(state, [actions[i]]) : null)));

/** Spec: 11-i. */
export const viewStateMachine: StateTable = Object.freeze({
  markdownLoadRequested: view(MARKDOWN, ["setReloadMark", "keepTextAndTheme", "renderAll"]),
  emptyDocumentRequested: view(MARKDOWN, ["clearReloadMark", "keepEmptyText", "renderAll"]),
  codeViewRequested: view(CODE, ["clearDocument", "applyCodeTheme", "renderCodeFile", "settleCodeView"]),
  viewClearRequested: view(UNRENDERED, ["clearDocument", "resetImageConsent", "clearReloadMark", "destroyCodeView"]),
  // Spec: 5.11.
  scrollKeyPressed: viewInput(null, "startScroll", "startScroll"),
  renderRequested: viewInput("startDocumentFromTopEditor", "renderTopEditor", "changeCodeTheme"),
  editRequested: viewInput("startEditing", "toggleEditMode", "toggleCodeEditMode"),
  fileSaveRequested: viewInput(null, "saveMarkdown", "saveCode"),
  reloadRequested: viewInput(null, "reloadMarkdownFile", "reloadCodeFile"),
  textPasted: viewInput("startPastedDocument", null, null),
  pagePressed: viewInput("focusTopEditor", null, null),
  pageDoubleClicked: viewInput("startEmptyDocument", "openDoubleClicked", null),
});

const THEMES = ["light", "dark"];
/** @purity pure */
const themeRow = (to: Theme) => row(THEMES, THEMES.map(() => cell(to, ["showTheme"])));

/** Spec: 11-m. */
export const themeStateMachine: StateTable = Object.freeze({
  lightThemeRequested: themeRow("light"),
  darkThemeRequested: themeRow("dark"),
});

// Spec: PRT-U25, 5.14.3.
// Summary: The measure shall run from the start of a commit to the DOM swap of its partial render, with only the last one kept and nothing leaving the page.
const COMMIT_MARK = "grsmd-commit-start";
const COMMIT_MEASURE = "grsmd-commit";

/**
 * @purity semi-pure-mutable
 * @returns the User Timing API is there
 */
function canMeasure(): boolean {
  return typeof performance !== "undefined" && typeof performance.mark === "function" && typeof performance.measure === "function";
}

/**
 * Summary: The function shall start (or restart) the commit mark, so that at most one mark exists.
 * @purity non-pure
 */
function markCommitStart() {
  if (!canMeasure()) return;
  performance.clearMarks(COMMIT_MARK);
  performance.mark(COMMIT_MARK);
}

/**
 * @purity non-pure
 */
function clearCommitMark() {
  if (canMeasure()) performance.clearMarks(COMMIT_MARK);
}

/**
 * @purity non-pure
 */
function measureCommit() {
  if (!canMeasure() || performance.getEntriesByName(COMMIT_MARK, "mark").length === 0) return;
  performance.clearMeasures(COMMIT_MEASURE);
  performance.measure(COMMIT_MEASURE, COMMIT_MARK);
  performance.clearMarks(COMMIT_MARK);
}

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
  declare markdownRenderer: MarkdownDrawingPort;
  declare mermaidRenderer: MermaidDrawingPort;
  declare plantumlRenderer: PlantUmlDrawingPort;
  declare scrollManager: ScrollPort;
  declare view: ViewPort;
  declare sourceFileRenderer: CodeDrawingPort;
  declare _libraryUses: Map<string, LibraryUse>;
  declare _turn: Pick<EventTurn, "transit" | "take">;
  declare _currentViewState: string;
  declare _currentModel: MarkdownBlockModel | null;
  declare _currentBody: string;
  declare _bodyRevision: number;
  declare _currentDocumentId: number | null;
  declare _taken: { next: NewDocument; previous: MarkdownBlockModel | null } | null;
  declare _renderedModel: MarkdownBlockModel | null;
  declare _undoModels: MarkdownBlockModel[];
  declare _redoModels: MarkdownBlockModel[];
  declare _heldPairs: WeakMap<MarkdownBlockModel, HeldPair>;
  declare _renderQueue: Promise<unknown>;
  declare _generation: number;
  declare _shownGeneration: number;
  declare _pendingAnchor: PendingAnchor | null;
  declare _renderingAnchor: PendingAnchor | null;
  declare _nextBlockId: number;
  declare _modelChangedListener: ModelChangedPort | null;
  declare _prepared: PreparedChange | null;
  declare _unfinished: { before: MarkdownBlockModel; change: BlockChange } | null;
  declare _heldBlockId: number | null;
  declare _lastImageReloadMark: number;
  declare _isFullRedrawDue: boolean;
  declare _hasFullRenderFailed: boolean;
  declare _lexer: MarkdownLexers["lexBlocks"];
  declare libraries: LibraryPort | null;
  declare _isNearDrawingAsked: boolean;
  declare _isFromElsewhere: boolean;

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
    this.markdownRenderer = markdownRenderer;
    this.mermaidRenderer = mermaidRenderer;
    this.plantumlRenderer = plantumlRenderer;
    this.scrollManager = scrollManager;
    this.view = view;
    this.sourceFileRenderer = sourceFileRenderer;
    this._turn = turn;
    this._currentViewState = UNRENDERED; // Spec: 11-i.
    // Spec: INV-47, INV-48.
    this._currentModel = null;
    this._currentBody = ""; // Summary: The field shall hold the body of _currentModel, joined once and set wherever that is set (5.16.5).
    this._bodyRevision = 0; // Summary: The field shall go up with each new body, so that another part can tell with one comparison whether its copy is of the body now (INV-47).
    this._currentDocumentId = null; // Summary: The field shall hold the id of the DocumentSession that the body belongs to (INV-55), or null without one.
    this._taken = null; // Summary: The field shall hold the document just taken (takeDocument) until its full render is asked for, and the model before it.
    this._renderedModel = null;
    this._undoModels = []; // Summary: The field shall hold the undo record, the models before each unit, oldest first (INV-48).
    this._redoModels = []; // Summary: The field shall hold the redo record, the models an undo left, oldest first.
    this._heldPairs = new WeakMap(); // Summary: The field shall hold, for a model in the undo or the redo record whose unit is a replace, the block to keep in place when it comes back.
    this._renderQueue = Promise.resolve();
    this._generation = 0; // Summary: The field shall hold a number that goes up when the document is rebuilt or dropped.
    this._shownGeneration = 0; // Summary: The field shall hold the generation whose blocks are on screen.
    this._pendingAnchor = null; // Summary: The field shall hold the { scroll, blockId } of the latest request.
    this._renderingAnchor = null; // Summary: The field shall hold the anchor of the partial render in progress.
    this._nextBlockId = 1; // Summary: The field shall hold the app-wide block id counter, which never goes back.
    this._modelChangedListener = null;
    this._prepared = null; // Summary: The field shall hold the change made before its editor closes (prepareBlock, prepareInsert), or null.
    this._unfinished = null; // Summary: The field shall hold the change whose text is in the body already but whose rest is still to come, or null.
    this._heldBlockId = null; // Summary: The field shall hold the block with an open editor, whose wrapper is kept (Q-d1), or null.
    this._lastImageReloadMark = 0; // Spec: INV-110 (2).
    // Spec: INV-121 (1).
    // Summary: The field shall be true from a partial render that failed until the next render that does not, which draws every block again.
    this._isFullRedrawDue = false;
    this._hasFullRenderFailed = false; // Summary: The field shall be true from a full render whose blocks could not be drawn until one whose blocks could, so that the next change draws the whole document.
    this._lexer = (src) => this.markdownRenderer.lex(src);
    this.libraries = libraries;
    this._libraryUses = new Map(Object.entries(this._createLibraryUses()));
    this._isNearDrawingAsked = false; // Summary: The field shall be true from drawNearDiagrams until its drawing has ended.
    this._isFromElsewhere = false; // Summary: The field shall be true from the opening of another document until its full render (INV-120 (2)).
  }

  // Section: LibraryHost (spec 11-g, INV-81): the drawing side of the library and the page startup state machines (LibraryLoader holds the states)

  /**
   * Spec: 11-g.
   * Summary: The method shall tell whether the screen shows something drawn without the library (guard isShownWithout), from the marks the renderers made themselves.
   * @purity semi-pure-mutable
   */
  isShownWithout(name: string): boolean {
    return this._libraryUses.get(name)?.isShownWithout() ?? false; // Why: PlantUML waits for the four libraries (answering), not for the encoder.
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
    this._enqueue(`redraw for ${name}`, () => this._redrawShownWithout(name, "loaded"));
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
    this._enqueue("waiting PlantUML", () => this._runWaitingPlantUml());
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
    await this._keepPlaceWhile(() => {
      let answering = Promise.resolve(false);
      if (this._isShownReplaced()) this.plantumlRenderer.turnHeldToRender();
      else answering = this.plantumlRenderer.runWaiting();
      this.libraries?.dispatchPage("waitingPlantUmlAnswered");
      return answering;
    });
  }

  /**
   * Spec: INV-78.
   * Summary: When draw drew something, the method shall wait until the page is stable and put the view back at the place being read before, or at the user's last place when the user moved the view meanwhile.
   * @param draw - resolves true when it drew something; goBack brings the view back at once, for draw to call before it chooses what is on screen
   * @returns what draw resolved to
   * @purity non-pure
   */
  async _keepPlaceWhile(draw: (goBack: () => void) => Promise<boolean>): Promise<boolean> {
    const place = this.scrollManager.captureReadingAnchor();
    const userMoves = this.scrollManager.watchUserMoves();
    /** @purity non-pure */
    const goBack = () => this.scrollManager.restoreReadingAnchor(userMoves.place() ?? place);
    try {
      if (!(await draw(goBack))) return false;
      await this.view.waitForStable();
      goBack();
      return true;
    } finally {
      userMoves.stop();
    }
  }

  /**
   * Spec: INV-02 (6).
   * Summary: The method shall tell whether another document took the place of the one that is still on screen.
   * @purity semi-pure-mutable
   */
  _isShownReplaced(): boolean {
    return this._shownGeneration !== this._generation;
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
   * Summary: The method shall run the PlantUML step of a render (plantUmlStepReached): held while the page is loading (in answering a "consent" step too), run when it is settled.
   * Why: Without a loader the renderers have their libraries and the page counts as settled.
   * Summary: While the document before is still on screen, the step shall ask nothing and show [Render] boxes, because the new document is drawn next (INV-02 (6)).
   * Summary: keepRender shall name the diagrams that wait for [Render] and keep waiting for it, and a root left out stands for the whole preview.
   * @purity non-pure
   */
  _plantUmlStep(
    theme: string,
    root: DrawnBlock | DrawnBlock[] | undefined,
    wantedMode: PlantUmlMode,
    keepRender: KeptForRender | null = null,
  ): Promise<unknown> {
    const mode = this._isShownReplaced() ? "placeholder" : wantedMode;
    if (!this.libraries) return this.plantumlRenderer.render(theme, root, mode, keepRender);
    return this.libraries.dispatchPage("plantUmlStepReached", { theme, root, mode, keepRender });
  }

  /**
   * Spec: 11-g.
   * Summary: After a render step, the method shall send libraryRequested to each library it lacked and resolve true when blocks were drawn again (a block passed to it may have left the page).
   * Why: An arrived library runs now and is drawn again inside this step, so no frame shows the page without it; a notArrived one is drawn again when it is ready, and a failed one says so at once.
   * @purity non-pure
   */
  async _requestMissingLibraries(step: "full" | "partial"): Promise<boolean> {
    if (!this.libraries) return false;
    let redrawn = false;
    const names = new Set([...this.markdownRenderer.takeMissingLibraries(), ...this.mermaidRenderer.takeMissingLibraries()]);
    for (const name of names) redrawn = (await this.libraries.dispatch(name, "libraryRequested", { step })) || redrawn;
    return redrawn;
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
    if (!this._renderedModel) return false;
    /** @purity non-pure */
    return step === "loaded" ? this._keepPlaceWhile((goBack) => this._redrawMath(step, goBack)) : this._redrawMath(step);
  }

  /**
   * Spec: INV-81.
   * @returns false, because no block is replaced
   * @purity non-pure
   */
  async _drawLoadingBoxes(): Promise<boolean> {
    if (!this._renderedModel) return false;
    await this.mermaidRenderer.renderLoading(this.state.currentThemeState);
    this.drawNearDiagrams(); // Why: The boxes near the view came near before mermaid had run, and that is told once.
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
    } else if (this._renderedModel) {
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
    const model = this._renderedModel as MarkdownBlockModel;
    const keepRender = step === "loaded" ? this.plantumlRenderer.heldForRender() : null;
    const replaced = this.markdownRenderer.replaceBlocks(model, model, this._heldBlockId);
    if (replaced.length === 0) return false;
    if (step === "full") return true;
    const theme = this.state.currentThemeState;
    await this.mermaidRenderer.render(theme, replaced, [], goBack);
    await this._requestMissingLibraries("partial");
    await this._plantUmlStep(theme, replaced, step === "loaded" ? "consent" : "placeholder", keepRender);
    return true;
  }

  // Section: State queries (CQS: pure queries, no side effects)

  /** @purity semi-pure-mutable */
  isPreRenderState(): boolean {
    return this._currentViewState === UNRENDERED;
  }

  /** @purity semi-pure-mutable */
  isCodeViewActive(): boolean {
    return this._currentViewState === CODE;
  }

  /**
   * @returns the current model (an immutable value)
   * @purity semi-pure-mutable
   */
  getModel(): MarkdownBlockModel | null {
    return this._currentModel;
  }

  /**
   * @returns the current body ("" without a document)
   * @purity semi-pure-mutable
   */
  getBody(): string {
    return this._currentBody;
  }

  /**
   * Spec: INV-47.
   * Why: Two bodies are compared by their numbers, because a comparison of long texts at each key is slow.
   * @returns a number that goes up with each new body
   * @purity semi-pure-mutable
   */
  getBodyRevision(): number {
    return this._bodyRevision;
  }

  /**
   * Spec: INV-55.
   * Summary: The method shall return the id of the session that the body belongs to, so that a save can compare the two.
   * @purity semi-pure-mutable
   */
  getDocumentId(): number | null {
    return this._currentDocumentId;
  }

  /**
   * @returns true when the last change can be undone (INV-48)
   * @purity semi-pure-mutable
   */
  canUndo(): boolean {
    return this._undoModels.length > 0;
  }

  /**
   * @returns true when the last undo can be redone (INV-48)
   * @purity semi-pure-mutable
   */
  canRedo(): boolean {
    return this._redoModels.length > 0;
  }

  // Section: Commands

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
      this._logBesideDrawing(errors);
    });
    return result;
  }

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
   * Spec: CON-03.
   * Why: The document is the new one and its drawing goes on, so the caller must not take such an error as a document that did not change.
   * @purity non-pure
   */
  _logBesideDrawing(errors: readonly unknown[]) {
    const generation = this._generation;
    for (const error of errors) console.error(`A step beside the drawing of render generation ${generation} failed:`, errorNameForLog(error));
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
        if (!isReload) this._isFromElsewhere = true;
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
   * Spec: 11-m.
   * Summary: The method shall be the only one that changes the theme, so the diagrams are drawn in the theme that the page shows, and the last request wins.
   * @purity non-pure
   */
  requestTheme(theme: Theme) {
    const next = themeStateMachine[`${theme}ThemeRequested`][this.state.currentThemeState] as Transition;
    const to = next.to as Theme;
    this.state.setTheme(to);
    if (next.actions.includes("showTheme")) this.view.applyTheme(to);
  }

  /**
   * @param listener - ModelChangedPort
   * @purity non-pure
   */
  setModelChangedListener(listener: ModelChangedPort | null) {
    this._modelChangedListener = listener;
  }

  /**
   * Spec: INV-55, 5.14.11.
   * Summary: The method shall make the model of a new body, and change nothing yet.
   * @param documentId - of the session the body belongs to
   * @purity non-pure
   */
  prepareDocument(body: string, documentId: number | null): NewDocument {
    const model = MarkdownBlockModel.fromBody(body, this._lexer, this._nextBlockId);
    return { documentId, body, model, nextBlockId: model.getNextBlockId() };
  }

  /**
   * Spec: INV-55, INV-47, 5.14.11.
   * Summary: The method shall put a prepared document, or none (null), in the place of the current one: the body, its model, the id of its session, empty undo and redo records and a new generation.
   * Why: The caller changes the session right beside it, so the two must change together; nothing here is called, so nothing can throw between them.
   * @purity non-pure
   */
  takeDocument(next: NewDocument | null) {
    this._taken = next && { next, previous: this._currentModel };
    this._unfinished = null;
    this._generation++;
    this._pendingAnchor = null;
    this._undoModels = [];
    this._redoModels = [];
    this._currentDocumentId = next?.documentId ?? null;
    this._bodyRevision = (next?.body ?? "") === this._currentBody ? this._bodyRevision : this._bodyRevision + 1; // Why: The code view leaves the document twice, and a copy of the same body is not old.
    this._currentBody = next?.body ?? "";
    this._currentModel = next?.model ?? null;
    this._nextBlockId = next && next.nextBlockId > this._nextBlockId ? next.nextBlockId : this._nextBlockId;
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
   * Spec: INV-110 (2).
   * Why: Two reloads in the same millisecond would share one mark, and the second one would show the cached image
   * @purity non-pure
   */
  _nextImageReloadMark(): string {
    this._lastImageReloadMark = Math.max(Date.now(), this._lastImageReloadMark + 1);
    return String(this._lastImageReloadMark);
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
   * Spec: INV-81 (3).
   * Why: Another file or a Markdown document opened while it read or waited makes the view stale, so it must not be shown (M1).
   * @returns whether the code view is still the current document
   * @purity semi-pure-mutable
   */
  createCodeViewCheck(): () => boolean {
    const generation = this._generation;
    return () => generation === this._generation && this.isCodeViewActive();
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

  /**
   * Spec: INV-47.
   * Summary: The method shall drop the Markdown document: no model, no undo or redo record, and queued partial renders and anchors are discarded, and no full render is queued.
   * @purity non-pure
   */
  clearDocument() {
    this.takeDocument(null);
    this._renderedModel = null;
    this.sourceFileRenderer.stopColoring?.(); // Spec: INV-127 (3).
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
   * Summary: UIController shall call this facade when it renders the #editor text into the same document, which is drawn also when the theme cannot be shown.
   * @purity non-pure
   */
  async reRender(theme: 'light' | 'dark') {
    this._logBesideDrawing(attemptEach([() => this.requestTheme(theme)]));
    await this.renderAll();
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
   * Spec: INV-21 (16).
   * Summary: The method shall return what the file info shows of the code file, or null when there is none.
   * @purity semi-pure-mutable
   */
  codeFileMeta(): CodeViewMeta | null {
    return this.sourceFileRenderer.currentMeta();
  }

  /**
   * Spec: 5.14.4.
   * Summary: The method shall do a full render of the body (left out: that of the document just taken, else state.markdownText): the model is rebuilt synchronously (new generation, empty undo and redo records) unless the document just taken has this body, and the drawing by block (PlantUML with its consent dialog) runs in the render queue.
   * Why: The model is made before anything changes, so only a body that cannot be split throws, and it leaves the document as it was.
   * @returns settles when the render is done
   * @purity non-pure
   */
  renderAll(body: string = this._taken?.next.body ?? this.state.markdownText): Promise<void> {
    if (this._taken?.next.body !== body) this.takeDocument(this.prepareDocument(body, this._currentDocumentId));
    const { next, previous } = this._taken as NonNullable<RendererOrchestrator["_taken"]>;
    this._taken = null; // Why: It holds a model, which the page would keep in memory.
    const errors = attemptEach([
      () => this.sourceFileRenderer.stopColoring?.(), // Spec: INV-127 (3).
      () => this._noticeWholeDocument(previous, next.model),
    ]);
    const generation = this._generation;
    const rendering = this._enqueue("full render", () => this._renderDocument(generation));
    this._logBesideDrawing(errors);
    return rendering;
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: The method shall make the model that commitBlock() with the same arguments takes, and change nothing yet.
   * Why: The caller closes its editor only when the text can go into the document.
   * @purity non-pure
   */
  prepareBlock(blockId: number, newRaw: string) {
    const model = this._currentModel;
    if (!model || model.findIndexById(blockId) < 0) return;
    markCommitStart();
    this._prepared = { place: `block ${blockId}`, raw: newRaw, model, change: model.replaceBlock(blockId, newRaw, this._lexer, CONFIG.edit.diffMaxCells) };
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: The method shall make the model that insertBlock() with the same text and place takes, and change nothing yet.
   * @purity non-pure
   */
  prepareInsert(raw: string, at: InsertPlace) {
    const model = this._currentModel;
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
    if (prepared && prepared.model === this._currentModel) this._takeFirst(prepared.model, prepared.change);
  }

  /**
   * Spec: 11-c, INV-47, INV-62.
   * Summary: The method shall put the text of a planned table change into the body, as takePreparedBody() does, and leave the rest to replaceTableBlock().
   * @purity non-pure
   */
  takeTableBody(change: TablePlan) {
    if (change.base === this._currentModel) this._takeFirst(change.base, change);
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: When a commit threw between taking the body and the rest of its change, the method shall do the rest (the undo record, the notices, the drawing), and otherwise nothing.
   * @purity non-pure
   */
  finishTakenBody() {
    const unfinished = this._unfinished;
    this._unfinished = null; // Why: When the rest throws again nothing asks for it any more, and the model before the change must not come back with a later one.
    if (unfinished?.change.model === this._currentModel) void this._applyUnit(unfinished.before, unfinished.change, null, unfinished.change.anchorBlockId);
  }

  /** @purity non-pure */
  _takeFirst(before: MarkdownBlockModel, change: BlockChange) {
    if (!change.isChanged) return;
    this._takeBody(change);
    this._unfinished = { before, change };
  }

  /**
   * Summary: The method shall return the model that a commit or an insert starts from: the one before the change when takePreparedBody() took its text already, else the current one.
   * @purity semi-pure-mutable
   */
  _modelBefore(): MarkdownBlockModel | null {
    return this._unfinished?.change.model === this._currentModel ? (this._unfinished?.before ?? null) : this._currentModel;
  }

  /**
   * Why: The body is joined before the first assignment, so an error leaves the old body with the old model.
   * @purity non-pure
   */
  _takeBody(change: BlockChange) {
    const body = change.body ?? change.model.toBody();
    this._nextBlockId = Math.max(this._nextBlockId, change.model.getNextBlockId());
    this._currentBody = body;
    this._bodyRevision++;
    this._currentModel = change.model;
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

  /** @purity semi-pure-mutable */
  _insertChange(model: MarkdownBlockModel, raw: string, at: InsertPlace): BlockInsertChange {
    const maxCells = CONFIG.edit.diffMaxCells;
    if (!("afterBlockId" in at)) return model.insertAt(at.offset, raw, this._lexer, maxCells, { anchorOffset: at.anchorOffset, removeBefore: at.removeBefore ?? 0 });
    const isKnown = at.afterBlockId !== null && model.findIndexById(at.afterBlockId) >= 0;
    return model.insertAfter(isKnown ? at.afterBlockId : null, raw, this._lexer, maxCells);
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
    const scroll = anchor !== undefined ? anchor : this._captureElementAnchor(this.markdownRenderer.getBlockElement(blockId));
    const change = prepared ?? model.replaceBlock(blockId, newRaw, this._lexer, CONFIG.edit.diffMaxCells);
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
    const model = this._currentModel;
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.removeRange(firstId, lastId, this._lexer, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const scroll = this._captureElementAnchor(this.markdownRenderer.getBlockElement(firstId));
    return this._applyUnit(model, change, scroll, change.anchorBlockId);
  }

  /**
   * Spec: INV-46 (20)(21).
   * Summary: The method shall return the ids of the blocks that start in what is shown, in their order.
   * @purity semi-pure-mutable
   */
  _shownBlockIds(): (number | null)[] {
    const top = this.scrollManager.shownTopEdge();
    return this.scrollManager.captureShownBlocks().filter((place) => place.offsetTop >= top).map((place) => this.markdownRenderer.findBlockIdAt(place.element));
  }

  /**
   * Spec: INV-46 (20)(21).
   * Summary: The method shall return id when its block starts in what is shown, else the first block that starts there and is in the model too, or id without one.
   * Why: A replace of all changes blocks above the view too, and with a block out of the view held the text being read would move by all the heights between.
   * @purity semi-pure-mutable
   */
  _blockIdToHold(id: number | null, model: MarkdownBlockModel): number | null {
    const shown = this._shownBlockIds();
    return shown.includes(id) ? id : (shown.find((other) => model.findIndexById(other as number) >= 0) ?? id);
  }

  /**
   * Spec: INV-46 (20), INV-80 (5).
   * Summary: The method shall return the places that a replace of all can keep on screen, best first: offset when its block starts in what is shown, else the start of each block that starts there.
   * Why: A block committed just before is on screen with its old id still, which the model does not have.
   * @param offset - the current match, a body offset
   * @purity semi-pure-mutable
   */
  offsetsToHold(offset: number): number[] {
    const model = this._currentModel as MarkdownBlockModel;
    const shown = this._shownBlockIds();
    return shown.includes(model.blockIdAt(offset)) ? [offset] : shown.map((id) => model.startOffsetOf(id as number)).filter((start) => start >= 0);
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
    const model = this._currentModel;
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.withBody(body, this._lexer, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const idAtOffset = model.blockIdAt(offset);
    const id = newOffset === undefined ? idAtOffset : this._blockIdToHold(idAtOffset, change.model); // Why: The view can have moved since the caller chose the place (a slow regular expression), and a block that does not change needs no newOffset.
    const scroll = this._captureElementAnchor(this.markdownRenderer.getBlockElement(id));
    const newId = change.model.blockIdAfterChange(id, newOffset ?? offset);
    this._heldPairs.set(model, [newId, id]);
    return this._applyUnit(model, change, scroll, newId);
  }

  /**
   * Spec: INV-74.
   * @purity semi-pure-mutable
   */
  readBlocksSource(firstId: number, lastId: number): string | null {
    return this._currentModel ? this._currentModel.rangeSource(firstId, lastId) : null;
  }

  /**
   * Spec: INV-42, INV-62, 11-c.
   * Summary: The method shall return the change a table block's new text would make, on base (the current model by default; a table operation after a cell commit plans on the cell commit's model), or null without a model.
   * Summary: The method shall apply nothing (guard canKeepTableId), so that replaceTableBlock() applies the change as it is, with isIdKept telling that the table keeps its id.
   * @purity semi-pure-mutable
   */
  planTableReplace(blockId: number, newRaw: string, base: MarkdownBlockModel | null = this._currentModel): TablePlan | null {
    if (!base) return null;
    return { ...base.planTableReplace(blockId, newRaw, this._lexer, CONFIG.edit.diffMaxCells), base };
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
    const isOfCurrent = change?.base === this._currentModel || change?.model === this._currentModel;
    if (!change?.isChanged || !isOfCurrent) return Promise.resolve();
    void blockId; // Why: blockId is unused, because the table is identified by the plan (anchorBlockId).
    markCommitStart();
    const pending = this._pendingAnchor;
    try {
      return this._applyUnit(change.base, change, null, change.anchorBlockId);
    } finally {
      this._pendingAnchor = pending;
    }
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall write inside the held block only (a cell's children, or its table element after a table operation), outside the render queue, and afterwards the block counts as showing the current model; when it is not held (or not on screen), nothing is written.
   * Why: Nothing sanitizes the block after write(), so write() must put in marked + DOMPurify output (and run the image gate on it) or the nodes saved when a cell opened.
   * @purity non-pure
   * @returns true when written
   */
  writeHeldInterior(blockId: number, write: () => void): boolean {
    if (this._heldBlockId !== blockId || !this.markdownRenderer.getBlockElement(blockId)) return false;
    write();
    const model = this._currentModel;
    const index = model ? model.findIndexById(blockId) : -1;
    if (index >= 0) this.markdownRenderer.markWrittenInPlace((model as MarkdownBlockModel).getBlocks()[index], (model as MarkdownBlockModel).links);
    return true;
  }

  /**
   * Spec: INV-67, INV-71.
   * Summary: The method shall return the lexers the block editor's text edits use: blocks only (as the model), inline tokens with the document's reference definitions, blocks and inline tokens, and marked.walkTokens.
   * @purity semi-pure-mutable
   */
  textLexers(): MarkdownLexers {
    const renderer = this.markdownRenderer;
    return {
      lexBlocks: this._lexer,
      lexInline: (src) => renderer.lexInline(src, this._currentModel?.links),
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
    return MarkdownTable.formatTablesIn(text, this._lexer);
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
      scroll = known ? this._captureElementAnchor(this.markdownRenderer.getBlockElement(at.afterBlockId)) : null;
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
    const current = this._currentModel;
    if (!current || this._undoModels.length === 0) return Promise.resolve();
    /** @purity non-pure */
    const record = () => {
      this._undoModels.pop();
      this._redoModels.push(current);
    };
    return this._restoreModel(this._undoModels.at(-1) as MarkdownBlockModel, current, record);
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  redoLastCommit(): Promise<void> {
    const current = this._currentModel;
    if (!current || this._redoModels.length === 0) return Promise.resolve();
    /** @purity non-pure */
    const record = () => {
      this._redoModels.pop();
      this._undoModels.push(current);
    };
    return this._restoreModel(this._redoModels.at(-1) as MarkdownBlockModel, current, record);
  }

  /**
   * Summary: Partial renders shall keep the wrapper of the block with an open editor even when its HTML changed (Q-d1), and redraw it when released.
   * @purity non-pure
   */
  holdBlock(blockId: number) {
    this._heldBlockId = blockId;
  }

  /**
   * Spec: 11-g.
   * Summary: When the editor closed and gave its block back, the method shall turn a PlantUML box it kept aside while the page answered the held boxes into [Render] (blockReleased) and redraw the held block if a render skipped it.
   * @purity non-pure
   */
  releaseBlock() {
    const id = this._heldBlockId;
    this._heldBlockId = null;
    this.libraries?.dispatchPage("blockReleased");
    if (id === null || !this.markdownRenderer.isStale(id)) return;
    const generation = this._generation;
    this._enqueue("released block", () => this._renderChange(generation, true, id));
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall make the block just opened, or just jumped to (keepJump), the anchor of the partial render of the commit before it, queued or already running, and change nothing without such an anchor.
   * Why: With a mouse the commit happens at pointerdown, and its render can be waiting for the DOM when pointerup opens the block.
   * @param offsetTop - the top the block is wanted at; left out, the one it has
   * @purity non-pure
   */
  retargetPendingAnchor(blockId: number, offsetTop?: number) {
    if (!this._pendingAnchor && !this._renderingAnchor) return;
    const element = this.markdownRenderer.getBlockElement(blockId);
    if (!element) return;
    const anchor = { scroll: offsetTop === undefined ? this.scrollManager.captureAnchor(element) : { offsetTop }, blockId };
    if (this._pendingAnchor) this._pendingAnchor = anchor;
    if (this._renderingAnchor) this._renderingAnchor = anchor;
  }

  /**
   * Spec: INV-46, INV-77 (3), INV-80 (4), INV-113 (5), INV-126 (3).
   * Summary: After a jump of the view, the method shall make the block of the target the anchor of the partial render still to end.
   * @purity non-pure
   */
  keepJump(target: DrawnBlock, blockTop?: number) {
    const blockId = this.markdownRenderer.findBlockIdAt(target);
    if (blockId !== null) this.retargetPendingAnchor(blockId, blockTop);
  }

  /**
   * Spec: 5.1, PRT-X08, INV-46.
   * Summary: The method shall note what the reader is looking at before a change (edit mode on or off), only in the markdown view, and return the function that puts it back where it was after the change.
   * Why: Edit mode shows the hidden bands and the empty block (the tables' tabs take no room), and a browser without scroll anchoring would let the text move.
   * Why: The anchor of a render still to come (a block committed as edit mode is left) was measured in the layout before the change, so it follows its place, or that render would move the text back.
   * @purity non-pure
   */
  holdReadingPosition(): () => void {
    /** @purity pure */
    const stay = () => {};
    if (this._currentViewState !== MARKDOWN) return stay;
    const memento = this.scrollManager;
    const saved = memento.captureReadingAnchor();
    const anchors = [...new Set([this._pendingAnchor, this._renderingAnchor])].filter((a) => a && a.scroll) as Array<PendingAnchor & { scroll: CapturedAnchor }>;
    const places = anchors.map((a) => memento.capturePlaceAt(a.scroll.offsetTop));
    /** @purity non-pure */
    return () => {
      memento.restoreReadingAnchor(saved);
      for (const [i, anchor] of anchors.entries()) {
        const moved = memento.movedBy(places[i]);
        if (moved !== 0) anchor.scroll = { ...anchor.scroll, offsetTop: anchor.scroll.offsetTop + moved };
      }
    };
  }

  // Section: Diagrams that wait until they are near (INV-132)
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
      const generation = this._generation;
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
   * Spec: INV-47, INV-116.
   * Summary: The method shall settle when the renders asked for so far have ended.
   * @purity semi-pure-mutable
   */
  async rendered(): Promise<void> {
    await this._renderQueue;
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

  // Section: internals

  /**
   * Spec: INV-48.
   * Summary: The method shall record a new change of the model: the model before it goes on the undo record (the oldest beyond CONFIG.edit.undoMaxSteps goes) and the redo record is emptied.
   * Why: A model holds no joined body text (1 MB each for a 1 MB document); it shares the blocks with the models around it.
   * @purity non-pure
   */
  _recordUnit(before: MarkdownBlockModel) {
    this._undoModels.push(before);
    const extra = this._undoModels.length - CONFIG.edit.undoMaxSteps;
    if (extra > 0) this._undoModels.splice(0, extra);
    this._redoModels = [];
  }

  /**
   * Spec: INV-48, INV-42, INV-46.
   * Summary: The method shall make a recorded model current again (Undo or Redo), numbered from the current counter so no id comes back, with the partial render.
   * Summary: The anchor shall be the first block that comes back, or, when only blocks go, the block that now takes the place of the first one gone, or, for a replace, the block of _heldPairNow.
   * @param left - the record of the model that goes, for the way back
   * @param record - moves the two models between the records, once the body is the recorded one
   * @purity non-pure
   */
  _restoreModel(recorded: MarkdownBlockModel, left: MarkdownBlockModel, record: () => void): Promise<void> {
    const current = this._currentModel as MarkdownBlockModel;
    const restored = recorded.withNextBlockId(this._nextBlockId);
    const restoredBlocks = restored.getBlocks();
    const pair = this._heldPairs.get(recorded);
    if (pair) {
      const [shownId, comingId] = this._heldPairNow(pair, current, restored);
      this._heldPairs.set(left, [comingId, shownId]);
      const scroll = this._captureElementAnchor(this.markdownRenderer.getBlockElement(shownId) ?? this.markdownRenderer.getBlockElement(comingId));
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
    const scroll = this._captureElementAnchor(element);
    const change = { model: restored, isChanged: true, anchorBlockId };
    return this._applyChange(current, change, { scroll, anchorBlockId, record, force: true });
  }

  /**
   * Spec: INV-46 (21).
   * Summary: The method shall return the block to keep in place over the Undo or the Redo of a replace, as it is shown and as it comes back: the one the replace kept when it starts in what is shown, else the first that starts there and comes back as it is, else the first that starts there when the number of blocks stays, else the one the replace kept.
   * Why: A replace changes the text of blocks and seldom their number, so with the same number of blocks each comes back at its own place in the order.
   * @purity semi-pure-mutable
   */
  _heldPairNow(pair: HeldPair, current: MarkdownBlockModel, restored: MarkdownBlockModel): HeldPair {
    const id = this._blockIdToHold(pair[0], restored);
    if (id !== pair[0]) return [id, id];
    const shown = this._shownBlockIds();
    const blocks = restored.getBlocks();
    const index = shown.includes(id) || blocks.length !== current.getBlocks().length ? -1 : current.findIndexById(shown[0] as number);
    return index >= 0 ? [shown[0], blocks[index].id] : pair;
  }

  /** @purity non-pure */
  _captureElementAnchor(element: DrawnBlock | null): CapturedAnchor | null {
    return element ? this.scrollManager.captureAnchor(element) : null;
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall apply a new change of the user, with the model before it on the undo record.
   * Why: Typed text is in the body already, and is kept also without its record; any other change (a deletion, a replace) does not happen without it, because Undo is the only way back.
   * @param before - the model that the change was made on
   * @purity non-pure
   */
  _applyUnit(before: MarkdownBlockModel, change: BlockChange, scroll: CapturedAnchor | null, anchorBlockId: number | null): Promise<void> {
    if (this._currentModel === change.model) return this._applyChange(before, change, { scroll, anchorBlockId, record: () => this._recordUnit(before) });
    const whole = { ...change, body: change.body ?? change.model.toBody() }; // Why: What can throw comes before the record.
    this._recordUnit(before);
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
    if (this._currentModel !== change.model) this._takeBody(change);
    this._pendingAnchor = scroll && anchorBlockId !== null ? { scroll, blockId: anchorBlockId } : null;
    const errors = attemptEach([
      () => record?.(),
      () => this.state.setMarkdownText(this._currentBody),
      () => this.scrollManager.letGoOfPlace(),
      () => this._modelChangedListener?.onModelChanged(change),
      () => this._noticeWholeDocument(before, change.model),
    ]);
    const generation = this._generation;
    const rendering = this._enqueue("change", () => this._renderChange(generation, force, anchorBlockId));
    throwFirst(errors, "a change of the document");
    return rendering;
  }

  /**
   * Spec: INV-41.
   * Summary: When the model becomes whole (a body that could not be split into blocks, kept whole and never rewritten), the method shall log it and tell the user once.
   * @purity non-pure
   */
  _noticeWholeDocument(previous: MarkdownBlockModel | null, model: MarkdownBlockModel) {
    if (!model.isWholeDocument || previous?.isWholeDocument) return;
    console.error("Markdown block split failed: the document is edited as one block.");
    if (this._modelChangedListener) this._modelChangedListener.onBlockSplitFailed();
  }

  /**
   * Why: A failure is logged and the queue goes on, so one failed task does not stop the queue (Q11).
   * @param step - names the task in that line (CON-03: a fixed text, or the name of a library)
   * @purity non-pure
   */
  _enqueue(step: string, task: () => unknown): Promise<void> {
    const generation = this._generation;
    const run = this._renderQueue.then(task).catch(
      /** @purity non-pure */
      (error) => {
        console.error(`Render step "${step}" of render generation ${generation} failed:`, errorNameForLog(error));
      },
    ) as Promise<void>;
    this._renderQueue = run;
    return run;
  }

  /**
   * Spec: INV-121.
   * Summary: The method shall do a full render, do it once more when its blocks could not be drawn, and tell the listener when that fails too.
   * Why: The document is the new one already, so without a second try or a word the screen would show another document than the one that is saved.
   * Why: After the blocks are drawn only diagrams are left, which show their own failure, and a second try would ask for PlantUML twice.
   * @purity non-pure
   */
  async _renderDocument(generation: number): Promise<void> {
    try {
      await this._renderFull(generation);
    } catch (error) {
      if (generation === this._generation && this._renderedModel === this._currentModel) throw error;
      console.error(`Drawing the document of render generation ${generation} failed:`, errorNameForLog(error));
      if (generation !== this._generation) return;
      this._hasFullRenderFailed = true;
      try {
        await this._renderFull(generation);
      } catch (again) {
        console.error(`Drawing the document of render generation ${generation} again failed:`, errorNameForLog(again));
        if (this._hasFullRenderFailed && generation === this._generation) this._modelChangedListener?.onDrawFailed();
      }
    }
  }

  /**
   * Spec: 5.14.4, INV-02, INV-81 (3), 11-g.
   * Summary: The method shall do a full render by block, with PlantUML with consent when the page is settled and held while it is loading or answering, so that runWaiting's one dialog answers it.
   * Why: A full render queued for an older generation is skipped: the newer one draws the same model, and PlantUML asks once.
   * Summary: The method shall hold the view at the block being read from the first frame on when the new document has it too (INV-120), and put the scroll position back when it has none of the blocks shown: as soon as the diagrams have their heights, or at the end when the document has no diagram or is too short until then.
   * @purity non-pure
   */
  async _renderFull(generation: number): Promise<void> {
    if (generation !== this._generation) return;
    const model = this._currentModel;
    if (!model) return;
    const scrollTop = this.scrollManager.readScrollTop();
    // Spec: INV-78.
    const userMoves = this.scrollManager.watchUserMoves();
    // Spec: INV-120.
    const isSame = this._isSameDocument(this._renderedModel, model);
    const kept = isSame ? this.scrollManager.captureBlockPlace() : this._shownBlockIn(model);
    const heights = isSame && kept ? this.mermaidRenderer.diagramHeights() : [];
    this._isFromElsewhere = false;
    let hold: PlaceHold | null = null;
    let isBack = kept !== null;
    // Why: The diagrams on screen are chosen right after this, so the view must be where it stays.
    /** @purity non-pure */
    const goToPlace = () => {
      if (!isBack && !userMoves.place()) {
        this.scrollManager.restore(scrollTop);
        isBack = !this.scrollManager.isPulledBackFrom(scrollTop);
        // Why: At the head nothing is above the view, so it stays without a hold, and a read of the blocks makes jsdom slow down each removal after it (AT-PERF-12).
        if (isBack && scrollTop > 0) {
          hold?.stop();
          hold = this.scrollManager.holdPlace(this.scrollManager.captureBlockPlace());
        }
      }
      hold?.follow();
    };
    try {
      this.markdownRenderer.renderBlocks(model);
      this._renderedModel = model;
      this._shownGeneration = generation;
      this._isFullRedrawDue = false;
      this._hasFullRenderFailed = false;
      hold = this.scrollManager.holdPlace(kept);
      if (await this._requestMissingLibraries("full")) hold.follow();
      await this.mermaidRenderer.render(this.state.currentThemeState, undefined, heights, goToPlace);
      if (await this._requestMissingLibraries("full")) hold.follow();
      await this._plantUmlStep(this.state.currentThemeState, undefined, "consent");
      await this.view.waitForStable();
      hold.stop();
      const place = userMoves.place();
      if (place) this.scrollManager.restoreReadingAnchor(place);
      else if (!isBack) this.scrollManager.restore(scrollTop);
    } finally {
      hold?.stop();
      userMoves.stop();
    }
  }

  /**
   * Spec: INV-120 (2).
   * Summary: The method shall return the first block shown now that the changed document has too, with its number there and the top it has now, or null without one, at the head of the document, and for a document from elsewhere.
   * Why: Who reads the head sees what was added there.
   * @purity semi-pure-mutable
   */
  _shownBlockIn(model: MarkdownBlockModel): ShownPlace | null {
    const before = this._renderedModel?.getBlocks() ?? [];
    const after = model.getBlocks();
    const hasNoPlaceToKeep = this._isFromElsewhere || this.scrollManager.readScrollTop() <= 0 || before.length === 0;
    if (hasNoPlaceToKeep) return null;
    const shown = this.scrollManager.captureShownBlocks();
    if (shown.length === 0 || shown[0].count !== before.length) return null;
    const pairs = BlockDiff.diffBlocks(before, after, CONFIG.edit.diffMaxCells);
    const indexAfter = new Map(pairs.map(({ oldIndex, newIndex }) => [oldIndex, newIndex]));
    const place = shown.find(({ index }) => indexAfter.has(index));
    return place ? { ...place, index: indexAfter.get(place.index) as number, count: after.length } : null;
  }

  /**
   * Spec: INV-120 (2).
   * Summary: The method shall return true when both models have the same number of blocks and the text of at most one differs (the block an editor committed right before the redraw).
   * @purity pure
   */
  _isSameDocument(before: MarkdownBlockModel | null, after: MarkdownBlockModel): boolean {
    const old = before?.getBlocks() ?? [];
    const blocks = after.getBlocks();
    if (!before || old.length !== blocks.length) return false;
    /** @purity pure */
    const nextChange = (start: number) => firstIndexIn(start, blocks.length, (index) => blocks[index].raw !== old[index].raw);
    return nextChange(nextChange(0) + 1) >= blocks.length;
  }

  /**
   * Spec: INV-121.
   * Summary: The method shall show a change with a partial render, draw every block again once when that fails, and tell the listener when that fails too.
   * Why: The model holds the change already, so without a second try or a word the screen would show an older document than the one that is saved.
   * Why: When the document was replaced meanwhile, its own full render is in the queue, so nothing is tried or said.
   * @param blockId - the block of the change as it was asked for, for the console line: the anchors move on to other blocks meanwhile
   * @purity non-pure
   */
  async _renderChange(generation: number, force: boolean, blockId: number | null): Promise<void> {
    if (this._hasFullRenderFailed) return this._renderDocument(generation);
    const oldBlocks = this.markdownRenderer.keepShownBlocks();
    try {
      await this._renderPartial(generation, force);
    } catch (error) {
      const id = blockId ?? 0;
      console.error(`Drawing a change of render generation ${generation} at block ${id} failed:`, errorNameForLog(error));
      if (generation !== this._generation) return;
      this._isFullRedrawDue = true;
      const scrollTop = this.scrollManager.readScrollTop();
      const anchor = this._pendingAnchor ?? this._renderingAnchor;
      this._pendingAnchor = anchor;
      try {
        await this._renderPartial(generation, true, oldBlocks);
        if (!anchor && generation === this._generation) this.scrollManager.restore(scrollTop);
      } catch (again) {
        console.error(`Drawing every block of render generation ${generation} again failed:`, errorNameForLog(again));
        if (generation === this._generation) this._modelChangedListener?.onDrawFailed();
      }
    } finally {
      this._renderingAnchor = null;
    }
  }

  /**
   * Spec: 5.14.3, INV-23, 11-g.
   * Summary: The method shall do a partial render from the last rendered model to the current one, where PlantUML is never sent (placeholder mode), held as Loading boxes while the page is loading and [Render] boxes from answering on.
   * Why: force runs the render even when the model is the one last rendered, because a held block was released or an Undo or a Redo brought a model back (_applyChange).
   * @param oldBlocks - what was on screen before a first try that failed, put back when the blocks cannot be placed this time either
   * @purity non-pure
   */
  async _renderPartial(generation: number, force = false, oldBlocks: DrawnBlock[] | null = null): Promise<void> {
    if (generation !== this._generation) return;
    const target = this._currentModel;
    const before = this._renderedModel;
    const isNothingToDraw = !target || !before || (target === before && !force);
    if (isNothingToDraw) return;
    this._renderingAnchor = this._pendingAnchor;
    this._pendingAnchor = null;
    this.scrollManager.letGoOfPlace(true);
    let replaced: DrawnBlock[];
    try {
      replaced = this._isFullRedrawDue
        ? this.markdownRenderer.redrawBlocks(target, this._heldBlockId)
        : this.markdownRenderer.replaceBlocks(before, target, this._heldBlockId);
    } catch (error) {
      // Why: The old blocks are taken away before the new ones are in place, so without this the view would have holes or be empty.
      if (oldBlocks) this.markdownRenderer.putBackBlocks(oldBlocks);
      throw error;
    }
    measureCommit();
    this._renderedModel = target;
    const redrawn = await this._requestMissingLibraries("partial");
    // Why: Nothing above the anchor block moved when it is the only block that changed and the number of blocks is the same: its top is where it was, so the correction can wait for the one after DOM stability (a correction here forces a layout of the whole preview). A caret line (INV-84) moves inside the block, so it is corrected now.
    const line = Boolean(this._renderingAnchor?.scroll?.line);
    if (line || !this._isOnlyAnchorBlockReplaced(before, target, replaced)) this._restoreAnchor(this._renderingAnchor, generation);
    // Why: A block drawn again with its math (settled above) left the page, so only the blocks still in it are rendered.
    const shown = redrawn ? this.markdownRenderer.stillShown(replaced) : replaced;
    if (shown.length > 0) {
      const theme = this.state.currentThemeState;
      await this.mermaidRenderer.render(theme, shown, [], () => this._restoreAnchor(this._renderingAnchor, generation));
      await this._requestMissingLibraries("partial");
      await this._plantUmlStep(theme, shown, "placeholder");
    }
    await this.view.waitForStable();
    // Why: An editor opened meanwhile may have retargeted the anchor, so it is read again.
    this._restoreAnchor(this._renderingAnchor, generation);
    this._isFullRedrawDue = false;
  }

  /** @purity semi-pure-mutable */
  _isOnlyAnchorBlockReplaced(before: MarkdownBlockModel, target: MarkdownBlockModel, replaced: DrawnBlock[]): boolean {
    const anchor = this._renderingAnchor;
    if (!anchor || replaced.length !== 1) return false;
    if (before.getBlocks().length !== target.getBlocks().length) return false;
    return replaced[0] === this.markdownRenderer.getBlockElement(anchor.blockId);
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   */
  _restoreAnchor(anchor: PendingAnchor | null, generation: number) {
    if (!anchor || generation !== this._generation) return;
    const element = this.markdownRenderer.getBlockElement(anchor.blockId);
    this.scrollManager.restoreAnchor(this._lineAnchor(anchor, element), element);
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall return the anchor's scroll, with the caret line of a commit turned into the block's top: the line is found in the rendered block from the block's source as the editor shows it.
   * Why: The anchor is restored again when the DOM is stable, so the place found is noted on it (anchor.found), once per rendered block.
   * @purity non-pure
   */
  _lineAnchor(anchor: PendingAnchor, element: DrawnBlock | null): { offsetTop: number } | null {
    if (!anchor.scroll?.line) return anchor.scroll;
    const model = this._renderedModel;
    const index = model ? model.findIndexById(anchor.blockId) : -1;
    if (index < 0) return { offsetTop: anchor.scroll.offsetTop };
    if (!element) return anchor.scroll;
    if (anchor.found?.element !== element) {
      const block = (model as MarkdownBlockModel).getBlocks()[index];
      anchor.found = { element, place: this.view.placeOfLine(anchor.scroll.line, element, MarkdownBlockModel.toEditableText(block.raw), block.type) };
    }
    return this.view.anchorMovedToCaretLine(anchor.scroll, element, anchor.found.place);
  }
}

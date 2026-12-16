import { CONFIG } from "../config.js";
import { applyTheme, waitForDOMStability } from "../utils.js";
import MarkdownBlockModel from "./MarkdownBlockModel.js";
import MarkdownTable from "./MarkdownTable.js";
import BlockCaretMap from "./BlockCaretMap.js";
import { errorNameForLog } from "../textTransforms.js";

/** @typedef {import("./ApplicationState.js").default} ApplicationState */
/** @typedef {import("./MarkdownRenderer.js").default} MarkdownRenderer */
/** @typedef {import("./MermaidRenderer.js").default} MermaidRenderer */
/** @typedef {import("./PlantUMLRenderer.js").default} PlantUMLRenderer */
/** @typedef {import("./ScrollMemento.js").default} ScrollMemento */
/** @typedef {import("./SourceFileRenderer.js").default} SourceFileRenderer */
/** @typedef {import("./SourceFileRenderer.js").CodeViewMeta} CodeViewMeta */
/** @typedef {import("./LibraryLoader.js").default} LibraryLoader */
/** @typedef {import("./MarkdownBlockModel.js").BlockChange} BlockChange */
/** @typedef {import("./MarkdownBlockModel.js").TableReplacePlan & {base: MarkdownBlockModel}} TablePlan */
/** @typedef {{offsetTop: number, line?: {offset: number, sourceOffset: number}}} CapturedAnchor */
/** @typedef {{scroll: CapturedAnchor|null, blockId: number, found?: {element: Element, place: {count: number, afterSpace: boolean}|null}}} PendingAnchor */
/** @typedef {{onModelChanged: (change: BlockChange) => void, onBlockSplitFailed: () => void, onCodeViewRecolored?: (metadata: CodeViewMeta) => void}} ModelChangedPort */

// Spec: PRT-U25, 5.14.3.
// Why: The marker runs from the start of a commit to the DOM swap of its partial render; only the last measure is kept and nothing leaves the page.
const COMMIT_MARK = "grsmd-commit-start";
const COMMIT_MEASURE = "grsmd-commit";

/**
 * @purity semi-pure-mutable
 * @returns {boolean} the User Timing API is there
 */
function canMeasure() {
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
 * Why: The class does not manipulate DOM classList or UI chrome, so that work stays delegated to UIController.
 * Why: A commit, insert, undo or redo updates the model synchronously inside the caller's event handler and tells the ModelChangedPort, and only the DOM work goes into one serial render queue.
 * Why: Each render goes from the last rendered model to the model current at that time, and a new document (or none) starts a new generation, so renders and anchors queued for an older generation are dropped.
 */
export default class RendererOrchestrator {
  /**
   * @param {ApplicationState} state
   * @param {MarkdownRenderer} markdownRenderer
   * @param {MermaidRenderer} mermaidRenderer
   * @param {PlantUMLRenderer} plantumlRenderer
   * @param {ScrollMemento} scrollManager
   * @param {HTMLElement} preview
   * @param {SourceFileRenderer} sourceFileRenderer
   * @param {LibraryLoader|null} [libraries] - the libraries that run on demand (INV-81); null: the renderers have them
   * @purity non-pure
   */
  constructor(
    state,
    markdownRenderer,
    mermaidRenderer,
    plantumlRenderer,
    scrollManager,
    preview,
    sourceFileRenderer,
    libraries = null,
  ) {
    this.state = state;
    this.markdownRenderer = markdownRenderer;
    this.mermaidRenderer = mermaidRenderer;
    this.plantumlRenderer = plantumlRenderer;
    this.scrollManager = scrollManager;
    this.preview = preview;
    this.sourceFileRenderer = sourceFileRenderer;
    this._currentViewState = "unrendered"; // Spec: 11-i (unrendered, markdown or code).
    // Spec: INV-47, INV-48.
    /** @type {MarkdownBlockModel|null} */
    this._currentModel = null;
    /** @type {MarkdownBlockModel|null} */
    this._renderedModel = null;
    /** @type {MarkdownBlockModel[]} */
    this._undoModels = []; // Summary: Undo record: the models before each unit, oldest first (INV-48).
    /** @type {MarkdownBlockModel[]} */
    this._redoModels = []; // Summary: Redo record: the models an undo left, oldest first.
    /** @type {Promise<unknown>} */
    this._renderQueue = Promise.resolve();
    this._generation = 0; // Summary: Bumped when the document is rebuilt or dropped.
    /** @type {PendingAnchor|null} */
    this._pendingAnchor = null; // Summary: { scroll, blockId } of the latest request.
    /** @type {PendingAnchor|null} */
    this._renderingAnchor = null; // Summary: The anchor of the partial render in progress.
    this._nextBlockId = 1; // Summary: App-wide block id counter, never goes back.
    /** @type {ModelChangedPort|null} */
    this._modelChangedListener = null;
    /** @type {number|null} */
    this._heldBlockId = null; // Why: The block with an open editor keeps its wrapper (Q-d1).
    this._lastImageReloadMark = 0; // Spec: INV-110 (2).
    /** @type {(src: string) => import("marked").TokensList} */
    this._lexer = (src) => this.markdownRenderer.lex(src);
    this.libraries = libraries;
  }

  // Section: LibraryHost (spec 11-g, INV-81): the drawing side of the library and the page startup state machines (LibraryLoader holds the states)

  /**
   * Spec: 11-g.
   * Summary: The method shall tell whether the screen shows something drawn without the library (guard isShownWithout), from the marks the renderers made themselves.
   * @param {string} name
   * @returns {boolean}
   * @purity semi-pure-mutable
   */
  isShownWithout(name) {
    switch (name) {
      case "katex":
        return this.markdownRenderer.hasPendingMath();
      case "mermaid":
        return this.mermaidRenderer.hasLoadingBoxes();
      case "hljs":
        return this.markdownRenderer.hasPendingHighlight() || Boolean(this.sourceFileRenderer.isWaitingForHljs?.());
      default:
        return false; // Why: PlantUML waits for the four libraries (answering), not for the encoder.
    }
  }

  /**
   * Spec: 11-g.
   * @param {string} name
   * @param {import("../libraryNames.js").Library|null} library
   * @purity non-pure
   */
  handToRenderers(name, library) {
    for (const renderer of [this.markdownRenderer, this.mermaidRenderer, this.plantumlRenderer, this.sourceFileRenderer]) {
      /** @type {{useLibrary?: (name: string, library: import("../libraryNames.js").Library|null) => void}} */ (renderer).useLibrary?.(name, library);
    }
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, as redrawShownWithout, draw again what was drawn without the library.
   * Why: Inside a render step ("full" / "partial") it is done in that step, so no frame shows it without; otherwise it goes into the render queue and the place being read stays where it is.
   * @param {string} name
   * @param {"full"|"partial"|null} step
   * @returns {Promise<boolean>|undefined} in a step: true when blocks were replaced (the math)
   * @purity non-pure
   */
  redrawShownWithout(name, step) {
    if (step) return this._redrawShownWithout(name, step);
    this._enqueue(() => this._redrawShownWithout(name, "loaded"));
    return undefined;
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, as showFailure, say where it can that a library cannot run: mermaid's boxes say so, the math stays TeX and the code plain, and PlantUML shows the encoding error at its step once the four libraries are settled (answering or settled).
   * @param {string} name
   * @purity non-pure
   */
  showFailure(name) {
    if (name === "mermaid") this.mermaidRenderer.showLoadFailed();
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, as holdPlantUml, make the PlantUML step only show "Loading diagram..." (no dialog, nothing sent, not awaited) before the held boxes are dealt with (loading, and a "consent" step in answering).
   * @param {{theme: string, root: ParentNode|ParentNode[], mode: "consent"|"placeholder", keepRender?: Map<string, Set<string>>|null}} step
   * @purity non-pure
   */
  holdPlantUml({ theme, root, mode, keepRender = null }) {
    this.plantumlRenderer.hold(theme, root, mode, keepRender);
  }

  /**
   * Spec: 11-g.
   * @param {{theme: string, root: ParentNode|ParentNode[], mode: "consent"|"placeholder", keepRender?: Map<string, Set<string>>|null}} step
   * @returns {Promise<void>}
   * @purity non-pure
   */
  runPlantUmlStep({ theme, root, mode, keepRender = null }) {
    return this.plantumlRenderer.render(theme, root, mode, keepRender);
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, as runWaitingPlantUml, deal with the held PlantUML boxes once in the render queue when the libraries are settled (answering), and the place being read stays.
   * @purity non-pure
   */
  runWaitingPlantUml() {
    this._enqueue(() => this._runWaitingPlantUml());
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall let runWaiting take every held box and ask before its first await, and then the page leaves answering (waitingPlantUmlAnswered).
   * Why: When Clear, another document or the code view took the boxes away, nothing else is done because runWaiting finds none.
   * @purity non-pure
   */
  async _runWaitingPlantUml() {
    const place = this.scrollManager.captureReadingAnchor();
    const answering = this.plantumlRenderer.runWaiting();
    this.libraries?.dispatchPage("waitingPlantUmlAnswered");
    if (!(await answering)) return;
    await waitForDOMStability(this.preview);
    this.scrollManager.restoreReadingAnchor(place);
  }

  /**
   * Spec: 11-g, INV-23.
   * Summary: The method shall, as turnHeldPlantUmlToRender, turn a held box that an editor kept aside into a [Render] box when the page is settled and the editor gave its block back.
   * @purity non-pure
   */
  turnHeldPlantUmlToRender() {
    this.plantumlRenderer.turnHeldToRender();
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall run the PlantUML step of a render (plantUmlStepReached): held while the page is loading (in answering a "consent" step too), run when it is settled.
   * Why: Without a loader the renderers have their libraries and the page counts as settled.
   * Why: keepRender must hold the diagrams that wait for [Render], so they keep waiting for it.
   * @param {string} theme
   * @param {ParentNode|ParentNode[]} root
   * @param {"consent"|"placeholder"} mode
   * @param {Map<string, Set<string>>|null} [keepRender]
   * @returns {Promise<unknown>}
   * @purity non-pure
   */
  _plantUmlStep(theme, root, mode, keepRender = null) {
    if (!this.libraries) return this.plantumlRenderer.render(theme, root, mode, keepRender);
    return this.libraries.dispatchPage("plantUmlStepReached", { theme, root, mode, keepRender });
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, after a render step, give needed to each library it lacked and resolve true when blocks were drawn again (a block passed to it may have left the page).
   * Why: An arrived library runs now and is drawn again inside this step, so no frame shows the page without it; a notArrived one is drawn again when it is ready, and a failed one says so at once.
   * @param {"full"|"partial"} step
   * @returns {Promise<boolean>}
   * @purity non-pure
   */
  async _settleLibraries(step) {
    if (!this.libraries) return false;
    let redrawn = false;
    const names = new Set([...this.markdownRenderer.takeMissingLibraries(), ...this.mermaidRenderer.takeMissingLibraries()]);
    for (const name of names) redrawn = (await this.libraries.dispatch(name, "needed", { step })) || redrawn;
    return redrawn;
  }

  /**
   * Summary: The step is "full" or "partial" inside a render (which puts the view back by itself), and "loaded" from the render queue.
   * @param {string} name
   * @param {"full"|"partial"|"loaded"} step
   * @returns {Promise<boolean>} true when blocks were replaced (the math)
   * @purity non-pure
   */
  async _redrawShownWithout(name, step) {
    if (name === "hljs" && this._currentViewState === "code") {
      // Spec: 5.17.3.
      // Why: The code view was shown plain after its wait, so it is colored now.
      const metadata = this.sourceFileRenderer.recolor();
      if (metadata) this._modelChangedListener?.onCodeViewRecolored?.(metadata);
      return false;
    }
    if (!this._renderedModel) return false;
    if (name === "hljs") this.markdownRenderer.highlightPending();
    if (name === "mermaid") await this.mermaidRenderer.renderLoading(this.state.currentTheme);
    if (name !== "katex") return false;
    return this._redrawMath(step);
  }

  /**
   * Spec: INV-23, INV-02.
   * Summary: The method shall draw again the blocks that show a formula as TeX (KaTeX has run) and their diagrams unless the full render draws them next.
   * Why: PlantUML is never sent again without a dialog (owner ruling AQ7): from the render queue (no one acted) its step asks as a full render does (held while loading or answering, so the one dialog of runWaiting answers them all), and in a partial render it is [Render].
   * Why: A diagram that waited for [Render] (a commit put it there) still waits for it after the redraw, so PlantUML is not sent without a dialog (review N1); the place being read stays where it is.
   * @param {"full"|"partial"|"loaded"} step
   * @returns {Promise<boolean>} true when blocks were replaced
   * @purity non-pure
   */
  async _redrawMath(step) {
    const model = /** @type {MarkdownBlockModel} */ (this._renderedModel);
    const place = step === "loaded" ? this.scrollManager.captureReadingAnchor() : null;
    const keepRender = step === "loaded" ? this.plantumlRenderer.heldForRender() : null;
    const replaced = this.markdownRenderer.replaceBlocks(model, model, this._heldBlockId);
    if (replaced.length === 0) return false;
    if (step === "full") return true;
    const theme = this.state.currentTheme;
    await this.mermaidRenderer.render(theme, replaced);
    await this._settleLibraries("partial");
    await this._plantUmlStep(theme, replaced, step === "loaded" ? "consent" : "placeholder", keepRender);
    if (!place) return true;
    await waitForDOMStability(this.preview);
    this.scrollManager.restoreReadingAnchor(place);
    return true;
  }

  // Section: State queries (CQS: pure queries, no side effects)

  /**
   * @returns {boolean}
   * @purity semi-pure-mutable
   */
  isPreRenderState() {
    return this._currentViewState === "unrendered";
  }

  /**
   * @returns {boolean}
   * @purity semi-pure-mutable
   */
  isCodeViewActive() {
    return this._currentViewState === "code";
  }

  /**
   * @returns {MarkdownBlockModel|null} the current model (an immutable value)
   * @purity semi-pure-mutable
   */
  getModel() {
    return this._currentModel;
  }

  /**
   * @returns {string} the current body ("" without a document)
   * @purity semi-pure-mutable
   */
  getBody() {
    return this._currentModel ? this._currentModel.toBody() : "";
  }

  /**
   * @returns {boolean} true when the last change can be undone (INV-48)
   * @purity semi-pure-mutable
   */
  canUndo() {
    return this._undoModels.length > 0;
  }

  /**
   * @returns {boolean} true when the last undo can be redone (INV-48)
   * @purity semi-pure-mutable
   */
  canRedo() {
    return this._redoModels.length > 0;
  }

  // Section: Commands

  /**
   * @param {ModelChangedPort|null} listener - ModelChangedPort
   * @purity non-pure
   */
  setModelChangedListener(listener) {
    this._modelChangedListener = listener;
  }

  /**
   * @param {string} text - markdown body
   * @param {string} theme - 'light' | 'dark'
   * @param {{isReload?: boolean}} [options] - Spec: INV-110 (1)(5). isReload: [Reload] read the text again
   * @purity non-pure
   */
  async loadMarkdown(text, theme, { isReload = false } = {}) {
    this.markdownRenderer.setImageReloadMark(isReload ? this._nextImageReloadMark() : null);
    this._currentViewState = "markdown";
    this.state.setMarkdownText(text);
    this.state.setTheme(/** @type {"dark"|"light"} */ (theme));
    applyTheme(/** @type {"dark"|"light"} */ (theme));
    await this.renderAll();
  }

  /**
   * Spec: INV-110 (2). The time in milliseconds, and later than the mark before it.
   * Why: Two reloads in the same millisecond would share one mark, and the second one would show the cached image
   * @purity non-pure
   * @returns {string}
   */
  _nextImageReloadMark() {
    this._lastImageReloadMark = Math.max(Date.now(), this._lastImageReloadMark + 1);
    return String(this._lastImageReloadMark);
  }

  /**
   * Spec: INV-43.
   * Why: A new document from another source asks again before contacting the image hosts it names, while a reload and theme switches keep the consent.
   * @purity non-pure
   */
  resetExternalImageConsent() {
    this.markdownRenderer.resetExternalImageConsent();
  }

  /**
   * Spec: INV-31.
   * @returns {Promise<void>} settles when the full render is done
   * @purity non-pure
   */
  startEmptyDocument() {
    this.markdownRenderer.setImageReloadMark(null); // Spec: INV-110 (5).
    this._currentViewState = "markdown";
    this.state.setMarkdownText("");
    return this.renderAll();
  }

  /**
   * Summary: The method shall load a non-.md file into code view, force the dark theme on first load, and return CodeViewMeta for UIController to display in #fileInfo, or null when another document was opened meanwhile (nothing was shown).
   * @param {File} file
   * @param {FileSystemFileHandle|null} fileHandle
   * @param {string} [text] - the decoded LF text (INV-89); not given: the file is read as UTF-8
   * @returns {Promise<CodeViewMeta|null>}
   * @purity non-pure
   */
  async renderCodeView(file, fileHandle, text) {
    this.clearDocument();
    this._currentViewState = "code";
    applyTheme(/** @type {"dark"|"light"} */ (CONFIG.codeView.defaultTheme));
    this.state.setTheme(/** @type {"dark"|"light"} */ (CONFIG.codeView.defaultTheme));
    const metadata = await this.sourceFileRenderer.render(
      file,
      fileHandle,
      /** @type {"dark"|"light"} */ (CONFIG.codeView.defaultTheme),
      this._codeViewIsCurrent(),
      ...(text === undefined ? [] : [text]),
    );
    this._settleCodeView();
    return metadata;
  }

  /**
   * Spec: INV-81 (3).
   * Summary: The method shall return whether the code view asked for now is still the one to show.
   * Why: Another file or a Markdown document opened while it read or waited makes the view stale, so it must not be shown (M1).
   * @returns {() => boolean} whether the code view is still the current document
   * @purity semi-pure-mutable
   */
  _codeViewIsCurrent() {
    const generation = this._generation;
    return () => generation === this._generation && this._currentViewState === "code";
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, when the code view was shown plain (highlight.js did not come within its wait), send needed and color the view when highlight.js is ready (redrawShownWithout, in the render queue).
   * @purity non-pure
   */
  _settleCodeView() {
    if (!this.libraries) return;
    for (const name of this.sourceFileRenderer.takeMissingLibraries?.() ?? []) this.libraries.dispatch(name, "needed");
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall drop the Markdown document: no model, no undo or redo record, and queued partial renders and anchors are discarded, and no full render is queued.
   * @purity non-pure
   */
  clearDocument() {
    this._generation++;
    this._currentModel = null;
    this._renderedModel = null;
    this._forgetHistory();
    this._pendingAnchor = null;
    this.state.setMarkdownText("");
  }

  /**
   * Summary: The method shall destroy the code or markdown view and return to the initial state.
   * Why: The caller clears the editor textarea, restores the system theme and calls setViewMode('unrendered'), so this method does none of them.
   * @purity non-pure
   */
  clear() {
    this.clearDocument();
    this._currentViewState = "unrendered";
    this.markdownRenderer.resetExternalImageConsent();
    this.markdownRenderer.setImageReloadMark(null); // Spec: INV-110 (5).
    this.sourceFileRenderer.destroy();
  }

  /**
   * Spec: 5.8.
   * Why: UIController.handleRender() calls this facade for the markdown view.
   * @param {'light'|'dark'} theme
   * @purity non-pure
   */
  async reRender(theme) {
    this.state.setTheme(theme);
    applyTheme(theme);
    await this.renderAll();
  }

  /**
   * Spec: 5.8.
   * Summary: The method shall reload the current code view with a new theme and return CodeViewMeta for UIController to update #fileInfo, or null when there is no file to reload or another document was opened meanwhile.
   * @param {'light'|'dark'} theme
   * @param {(file: File) => Promise<string|null>} [readText] - (file) => Promise of the decoded LF text (INV-89)
   * @returns {Promise<CodeViewMeta|null>}
   * @purity non-pure
   */
  async reloadCodeView(theme, readText) {
    const metadata = await this.sourceFileRenderer.reload(
      theme,
      this._codeViewIsCurrent(),
      ...(readText === undefined ? [] : [readText]),
    );
    this._settleCodeView();
    return metadata;
  }

  /**
   * Spec: SC-27.
   * Summary: The method shall show another text of the code file where the view is (the edited text when edit mode ends).
   * @param {string} text - LF text
   * @returns {CodeViewMeta|null}
   * @purity non-pure
   */
  showCodeText(text) {
    return this.sourceFileRenderer.showText(text);
  }

  /**
   * Spec: INV-90.
   * Summary: The method shall, when the code file was saved, make Reload read the written file and return its name, size and date for the file info.
   * @param {File} file
   * @param {FileSystemFileHandle} fileHandle
   * @returns {CodeViewMeta|null}
   * @purity non-pure
   */
  retargetCodeView(file, fileHandle) {
    return this.sourceFileRenderer.retarget(file, fileHandle);
  }

  /**
   * Spec: 5.14.4.
   * Summary: The method shall do a full render of state.markdownText: the model is rebuilt synchronously (new generation, empty undo and redo records) and the drawing by block (PlantUML with its consent dialog) runs in the render queue.
   * @returns {Promise<void>} settles when the render is done
   * @purity non-pure
   */
  renderAll() {
    this._generation++;
    this._pendingAnchor = null;
    this._forgetHistory();
    const previous = this._currentModel;
    this._currentModel = this._newModel(this.state.markdownText);
    this._noticeWholeDocument(previous, this._currentModel);
    const generation = this._generation;
    return this._enqueue(() => this._renderFull(generation));
  }

  /**
   * Spec: 5.14.3, INV-48, AT-ORC-18, INV-46, INV-84.
   * Summary: The method shall commit the text of one block, and an unknown id or an unchanged text changes nothing.
   * Why: With no anchor given, it is measured here; the caller measured the scroll anchor of the block otherwise, and line (the editor's caret line) is kept instead.
   * @param {number} blockId
   * @param {string} newRaw - editor text
   * @param {{offsetTop: number, line?: {offset: number, sourceOffset: number}}|null} [anchor] - the
   *   scroll anchor of the block, measured by the caller; left out, it is
   *   measured here (INV-46). line: the editor's caret line, kept instead (INV-84)
   * @returns {Promise<void>} settles when the render is done
   * @purity non-pure
   */
  commitBlock(blockId, newRaw, anchor = undefined) {
    const model = this._currentModel;
    if (!model || model.findIndexById(blockId) < 0) return Promise.resolve();
    markCommitStart();
    const scroll = anchor !== undefined ? anchor : this._capture(this.markdownRenderer.getBlockElement(blockId));
    const change = model.replaceBlock(blockId, newRaw, this._lexer, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    this._recordUnit(model);
    return this._applyChange(change, scroll, change.anchorBlockId);
  }

  /**
   * Spec: INV-74, INV-48, INV-46.
   * Summary: The method shall delete the blocks from firstId to lastId as one undoable change, and the block that comes into the place of the first one gone keeps that place on screen.
   * Why: Ids not in the current model (a newer render or an undo removed them) change nothing, so a stale range does no harm.
   * @param {number} firstId
   * @param {number} lastId
   * @returns {Promise<void>} settles when the render is done
   * @purity non-pure
   */
  deleteBlocks(firstId, lastId) {
    const model = this._currentModel;
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.removeRange(firstId, lastId, this._lexer, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const scroll = this._capture(this.markdownRenderer.getBlockElement(firstId));
    this._recordUnit(model);
    return this._applyChange(change, scroll, change.anchorBlockId);
  }

  /**
   * Spec: INV-80, INV-42, INV-46.
   * Summary: The method shall replace the whole body as one undoable change (search and replace), where blocks whose text did not change keep their ids, so the render is partial, and the block at offset keeps its place on screen.
   * @param {string} body
   * @param {number} offset - a body offset in the changed part
   * @returns {Promise<void>} settles when the render is done
   * @purity non-pure
   */
  replaceBody(body, offset) {
    const model = this._currentModel;
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.withBody(body, this._lexer, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const scroll = this._capture(this.markdownRenderer.getBlockElement(model.blockIdAt(offset)));
    this._recordUnit(model);
    return this._applyChange(change, scroll, change.model.blockIdAt(offset));
  }

  /**
   * Spec: INV-74.
   * @param {number} firstId
   * @param {number} lastId
   * @returns {string|null}
   * @purity semi-pure-mutable
   */
  readBlocksSource(firstId, lastId) {
    return this._currentModel ? this._currentModel.rangeSource(firstId, lastId) : null;
  }

  /**
   * Spec: INV-42, INV-62, 11-c.
   * Summary: The method shall return the change a table block's new text would make, on base (the current model by default; a table operation after a cell commit plans on the cell commit's model), or null without a model.
   * Why: Nothing is applied (guard canKeepTableId); replaceTableBlock() applies it unchanged. keptId means the table keeps its id.
   * @purity semi-pure-mutable
   * @param {number} blockId
   * @param {string} newRaw
   * @param {MarkdownBlockModel|null} [base]
   * @returns {TablePlan|null}
   */
  planTableReplace(blockId, newRaw, base = this._currentModel) {
    if (!base) return null;
    return { ...base.planTableReplace(blockId, newRaw, this._lexer, CONFIG.edit.diffMaxCells), base };
  }

  /**
   * Spec: INV-46, INV-47, INV-48, INV-51.
   * Summary: The method shall apply a planned table change (commitBlock for a table edited by cell or by a table operation) as one undoable unit, synchronously, and a plan made on another model than the current one changes nothing.
   * Why: While the table is held, the queued partial render keeps its DOM (writeHeldInterior writes inside it).
   * Why: No scroll anchor is taken, because only the held table's inside changes so nothing above it moves, and reading the layout of a big table here costs a layout of it; an anchor still pending from an earlier commit stays.
   * @purity non-pure
   * @param {number} blockId - the table block
   * @param {TablePlan|null} change - from planTableReplace()
   * @returns {Promise<void>} settles when the render is done
   */
  replaceTableBlock(blockId, change) {
    if (!change || !change.isChanged || change.base !== this._currentModel) return Promise.resolve();
    void blockId; // Why: blockId is unused, because the table is identified by the plan (anchorBlockId).
    markCommitStart();
    const pending = this._pendingAnchor;
    this._recordUnit(change.base);
    const rendered = this._applyChange(change, null, change.anchorBlockId);
    this._pendingAnchor = pending;
    return rendered;
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall write inside the held block only (a cell's children, or its table element after a table operation), outside the render queue, and afterwards the block counts as showing the current model; when it is not held (or not on screen), nothing is written.
   * Why: write() must put in marked + DOMPurify output (and run the image gate on it) or the nodes saved when a cell opened, and the wrapper, the order and the other blocks are not touched.
   * @purity non-pure
   * @param {number} blockId
   * @param {() => void} write
   * @returns {boolean} true when written
   */
  writeHeldInterior(blockId, write) {
    if (this._heldBlockId !== blockId || !this.markdownRenderer.getBlockElement(blockId)) return false;
    write();
    const model = this._currentModel;
    const index = model ? model.findIndexById(blockId) : -1;
    if (index >= 0) this.markdownRenderer.markWrittenInPlace(/** @type {MarkdownBlockModel} */ (model).getBlocks()[index], /** @type {MarkdownBlockModel} */ (model).links);
    return true;
  }

  /**
   * Spec: INV-67, INV-71.
   * Summary: The method shall return the lexers the block editor's text edits use: blocks only (as the model), inline tokens with the document's reference definitions, blocks and inline tokens, and marked.walkTokens.
   * @purity semi-pure-mutable
   * @returns {{lexBlocks: (src: string) => import("marked").TokensList, lexInline: (src: string) => import("marked").Token[], lexFull: (src: string) => import("marked").TokensList, walkTokens: (tokens: import("marked").Token[]|import("marked").TokensList, fn: (token: import("marked").Token) => void) => void}}
   */
  textLexers() {
    const renderer = this.markdownRenderer;
    return {
      lexBlocks: this._lexer,
      lexInline: (/** @type {string} */ src) => renderer.lexInline(src, this._currentModel?.links),
      lexFull: (/** @type {string} */ src) => renderer.lexFull(src),
      walkTokens: (/** @type {import("marked").Token[]|import("marked").TokensList} */ tokens, /** @type {(token: import("marked").Token) => void} */ fn) => renderer.walkTokens(tokens, fn),
    };
  }

  /**
   * Spec: INV-61.
   * Summary: The method shall return the edited text of a table block with its tables aligned, lexing the text alone with the same lexer as the model.
   * @purity semi-pure-mutable
   * @param {string} text
   * @returns {string}
   */
  formatTableText(text) {
    return MarkdownTable.formatTablesIn(text, this._lexer);
  }

  /**
   * Spec: INV-52.
   * @param {number|null} blockId
   * @param {string} raw
   * @returns {Promise<void>}
   * @purity non-pure
   */
  insertAfter(blockId, raw) {
    return this.insertBlock(raw, { afterBlockId: blockId }).rendering;
  }

  /**
   * Spec: INV-48, INV-52, INV-46.
   * Summary: The method shall insert a block as one undoable change of its own, after a block (afterBlockId; null or unknown: at the end; that block keeps its place on screen) or at a body offset (a line boundary; inside a block it cuts the block in two).
   * Why: With an offset, scroll is the anchor the caller measured and the block at anchorOffset in the new model keeps that place; without scroll, no anchor is taken. removeBefore means characters right before the offset that go in the same change.
   * @param {string} raw
   * @param {{afterBlockId: number|null}|{offset: number, scroll?: CapturedAnchor|null, anchorOffset?: number, removeBefore?: number}} at
   * @returns {{rendering: Promise<void>, blockId: number|null, lastBlockId: number|null}} blockId: the new
   *   block (the first one when raw has more blocks); lastBlockId: its last block
   * @purity non-pure
   */
  insertBlock(raw, at) {
    const model = this._currentModel;
    if (!model) return { rendering: Promise.resolve(), blockId: null, lastBlockId: null };
    const maxCells = CONFIG.edit.diffMaxCells;
    let change;
    let scroll;
    let anchorBlockId;
    if ("afterBlockId" in at) {
      const known = at.afterBlockId !== null && model.findIndexById(at.afterBlockId) >= 0;
      scroll = known ? this._capture(this.markdownRenderer.getBlockElement(at.afterBlockId)) : null;
      change = model.insertAfter(known ? at.afterBlockId : null, raw, this._lexer, maxCells);
      anchorBlockId = known ? at.afterBlockId : change.anchorBlockId;
    } else {
      scroll = at.scroll ?? null;
      change = model.insertAt(at.offset, raw, this._lexer, maxCells, { anchorOffset: at.anchorOffset, removeBefore: at.removeBefore ?? 0 });
      anchorBlockId = change.anchorBlockId;
    }
    this._recordUnit(model);
    const rendering = this._applyChange(change, scroll, anchorBlockId);
    return { rendering, blockId: change.insertedBlockId, lastBlockId: change.lastInsertedBlockId };
  }

  /**
   * Spec: INV-48, 5.14.9.
   * @returns {Promise<void>}
   * @purity non-pure
   */
  undoLastCommit() {
    const current = this._currentModel;
    if (!current || this._undoModels.length === 0) return Promise.resolve();
    const previous = /** @type {MarkdownBlockModel} */ (this._undoModels.pop());
    this._redoModels.push(current.withoutJoinedBody());
    return this._restoreModel(previous);
  }

  /**
   * Spec: INV-48, R4.
   * @returns {Promise<void>}
   * @purity non-pure
   */
  redoLastCommit() {
    const current = this._currentModel;
    if (!current || this._redoModels.length === 0) return Promise.resolve();
    const next = /** @type {MarkdownBlockModel} */ (this._redoModels.pop());
    this._undoModels.push(current.withoutJoinedBody());
    return this._restoreModel(next);
  }

  /**
   * Why: The block with an open editor keeps its wrapper in partial renders even when its HTML changed (Q-d1); it is redrawn when released.
   * @param {number} blockId
   * @purity non-pure
   */
  holdBlock(blockId) {
    this._heldBlockId = blockId;
  }

  /**
   * Spec: 11-g.
   * Summary: The method shall, when the editor closed and gave its block back, turn a PlantUML box it kept aside while the page answered the held boxes into [Render] (blockReleased) and redraw the held block if a render skipped it.
   * @purity non-pure
   */
  releaseBlock() {
    const id = this._heldBlockId;
    this._heldBlockId = null;
    this.libraries?.dispatchPage("blockReleased");
    if (id === null || !this.markdownRenderer.isStale(id)) return;
    const generation = this._generation;
    this._enqueue(() => this._renderPartial(generation, true));
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall make the block just opened the anchor of the partial render of the commit before it, queued or already running, and change nothing without such an anchor.
   * Why: With a mouse the commit happens at pointerdown, and its render can be waiting for the DOM when pointerup opens the block.
   * @param {number} blockId
   * @purity non-pure
   */
  retargetPendingAnchor(blockId) {
    if (!this._pendingAnchor && !this._renderingAnchor) return;
    const element = this.markdownRenderer.getBlockElement(blockId);
    if (!element) return;
    const anchor = { scroll: this.scrollManager.captureAnchor(element), blockId };
    if (this._pendingAnchor) this._pendingAnchor = anchor;
    if (this._renderingAnchor) this._renderingAnchor = anchor;
  }

  /**
   * Spec: 5.1, PRT-X08, INV-46.
   * Summary: The method shall run a change (edit mode on or off) and keep what the reader is looking at where it was, only in the markdown view.
   * Why: Edit mode shows the hidden bands and the empty block (the tables' tabs take no room), and a browser without scroll anchoring would let the text move.
   * Why: The anchor of a render still to come (a block committed as edit mode is left) was measured in the layout before the change, so it follows its place, or that render would move the text back.
   * @param {() => void} change
   * @purity non-pure
   */
  keepReadingPosition(change) {
    if (this._currentViewState !== "markdown") {
      change();
      return;
    }
    const memento = this.scrollManager;
    const saved = memento.captureReadingAnchor();
    const anchors = /** @type {Array<PendingAnchor & {scroll: CapturedAnchor}>} */ ([...new Set([this._pendingAnchor, this._renderingAnchor])].filter((a) => a && a.scroll));
    const places = anchors.map((a) => memento.capturePlaceAt(a.scroll.offsetTop));
    change();
    memento.restoreReadingAnchor(saved);
    for (let i = 0; i < anchors.length; i++) {
      const moved = memento.movedBy(places[i]);
      if (moved !== 0) anchors[i].scroll = { ...anchors[i].scroll, offsetTop: anchors[i].scroll.offsetTop + moved };
    }
  }

  // Section: internals

  /**
   * Spec: INV-48.
   * Summary: The method shall record a new change of the model: the model before it goes on the undo record (the oldest beyond CONFIG.edit.undoMaxSteps goes) and the redo record is emptied.
   * Why: A record keeps no joined body text (1 MB each for a 1 MB document); it shares the blocks with the models around it.
   * @purity non-pure
   * @param {MarkdownBlockModel} before
   */
  _recordUnit(before) {
    this._undoModels.push(before.withoutJoinedBody());
    const extra = this._undoModels.length - CONFIG.edit.undoMaxSteps;
    if (extra > 0) this._undoModels.splice(0, extra);
    this._redoModels = [];
  }

  /**
   * @purity non-pure
   */
  _forgetHistory() {
    this._undoModels = [];
    this._redoModels = [];
  }

  /**
   * Spec: INV-48, INV-42, INV-46.
   * Summary: The method shall make a recorded model current again (Undo or Redo), numbered from the current counter so no id comes back, with the partial render.
   * Why: The anchor is the first block that comes back, and when only blocks go, the block that now takes the place of the first one gone.
   * @purity non-pure
   * @param {MarkdownBlockModel} recorded
   * @returns {Promise<void>}
   */
  _restoreModel(recorded) {
    const current = /** @type {MarkdownBlockModel} */ (this._currentModel);
    const restored = recorded.withNextBlockId(this._nextBlockId);
    const restoredBlocks = restored.getBlocks();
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
    const scroll = this._capture(element);
    const change = { model: restored, isChanged: true, anchorBlockId };
    return this._applyChange(change, scroll, anchorBlockId, true);
  }

  /**
   * @purity non-pure
   * @param {string} body
   * @returns {MarkdownBlockModel}
   */
  _newModel(body) {
    const model = MarkdownBlockModel.fromBody(body, this._lexer, this._nextBlockId);
    this._nextBlockId = model.getNextBlockId();
    return model;
  }

  /**
   * @purity non-pure
   * @param {Element|null} element
   * @returns {CapturedAnchor|null}
   */
  _capture(element) {
    return element ? this.scrollManager.captureAnchor(element) : null;
  }

  /**
   * Spec: INV-47.
   * Why: force renders even when the model is the one last rendered, because an undo right after a cell commit brings back that very model while the cell was written in place.
   * @purity non-pure
   * @param {BlockChange} change
   * @param {CapturedAnchor|null} scroll
   * @param {number|null} anchorBlockId
   * @param {boolean} [force]
   * @returns {Promise<void>}
   */
  _applyChange(change, scroll, anchorBlockId, force = false) {
    const previous = this._currentModel;
    this._currentModel = change.model;
    this._nextBlockId = Math.max(this._nextBlockId, change.model.getNextBlockId());
    this.state.setMarkdownText(change.model.toBody());
    this._pendingAnchor = scroll && anchorBlockId !== null ? { scroll, blockId: anchorBlockId } : null;
    if (this._modelChangedListener) this._modelChangedListener.onModelChanged(change);
    this._noticeWholeDocument(previous, change.model);
    const generation = this._generation;
    return this._enqueue(() => this._renderPartial(generation, force));
  }

  /**
   * Spec: INV-41.
   * Why: A body that could not be split into blocks is kept whole and never rewritten; this is logged and told to the user once, when the model becomes whole.
   * @purity non-pure
   * @param {MarkdownBlockModel|null} previous
   * @param {MarkdownBlockModel} model
   */
  _noticeWholeDocument(previous, model) {
    if (!model.isWholeDocument || previous?.isWholeDocument) return;
    console.error("Markdown block split failed: the document is edited as one block.");
    if (this._modelChangedListener) this._modelChangedListener.onBlockSplitFailed();
  }

  /**
   * Why: A failure is logged and the queue goes on, so one failed task does not stop the queue (Q11).
   * @purity non-pure
   * @param {() => unknown} task
   * @returns {Promise<void>}
   */
  _enqueue(task) {
    const run = /** @type {Promise<void>} */ (this._renderQueue.then(task).catch(
      /** @purity non-pure */
      (error) => {
        console.error("Rendering orchestration error:", errorNameForLog(error));
      },
    ));
    this._renderQueue = run;
    return run;
  }

  /**
   * Spec: 5.14.4, INV-02, INV-81 (3), 11-g.
   * Summary: The method shall do a full render by block, with PlantUML with consent when the page is settled and held while it is loading or answering, so that runWaiting's one dialog answers it.
   * Why: A full render queued for an older generation is skipped: the newer one draws the same model, and PlantUML asks once.
   * @purity non-pure
   * @param {number} generation
   * @returns {Promise<void>}
   */
  async _renderFull(generation) {
    if (generation !== this._generation) return;
    const model = this._currentModel;
    if (!model) return;
    const scrollTop = this.scrollManager.save();
    // Spec: INV-78.
    // Why: When the user moves the view while the diagrams are drawn (a wheel, a scroll key, the Index), the view goes back to where they were reading last; otherwise to scrollTop, as before.
    const userMoves = this.scrollManager.watchUserMoves();
    try {
      this.markdownRenderer.renderBlocks(model);
      this._renderedModel = model;
      await this._settleLibraries("full");
      await this.mermaidRenderer.render(this.state.currentTheme);
      await this._settleLibraries("full");
      await this._plantUmlStep(this.state.currentTheme, this.preview, "consent");
      await waitForDOMStability(this.preview);
      const place = userMoves.place();
      if (place) this.scrollManager.restoreReadingAnchor(place);
      else this.scrollManager.restore(scrollTop);
    } finally {
      userMoves.stop();
    }
  }

  /**
   * Spec: 5.14.3, INV-23, 11-g.
   * Summary: The method shall do a partial render from the last rendered model to the current one, where PlantUML is never sent (placeholder mode), held as Loading boxes while the page is loading and [Render] boxes from answering on.
   * Why: force runs the render even when the model did not change, because a held block was released.
   * @purity non-pure
   * @param {number} generation
   * @param {boolean} [force]
   * @returns {Promise<void>}
   */
  async _renderPartial(generation, force = false) {
    if (generation !== this._generation) return;
    const target = this._currentModel;
    if (!target || !this._renderedModel || (target === this._renderedModel && !force)) return;
    this._renderingAnchor = this._pendingAnchor;
    this._pendingAnchor = null;
    const before = this._renderedModel;
    const replaced = this.markdownRenderer.replaceBlocks(before, target, this._heldBlockId);
    measureCommit();
    this._renderedModel = target;
    const redrawn = await this._settleLibraries("partial");
    // Why: Nothing above the anchor block moved when it is the only block that changed and the number of blocks is the same: its top is where it was, so the correction can wait for the one after DOM stability (a correction here forces a layout of the whole preview). A caret line (INV-84) moves inside the block, so it is corrected now.
    const line = Boolean(this._renderingAnchor?.scroll?.line);
    if (line || !this._onlyAnchorChanged(before, target, replaced)) this._restoreAnchor(this._renderingAnchor, generation);
    try {
      // Why: A block drawn again with its math (settled above) left the page, so only the connected elements are rendered.
      const shown = redrawn ? replaced.filter((el) => el.isConnected) : replaced;
      if (shown.length > 0) {
        const theme = this.state.currentTheme;
        await this.mermaidRenderer.render(theme, shown);
        await this._settleLibraries("partial");
        await this._plantUmlStep(theme, shown, "placeholder");
      }
      await waitForDOMStability(this.preview);
      // Why: An editor opened meanwhile may have retargeted it, so it is read again.
      this._restoreAnchor(this._renderingAnchor, generation);
    } finally {
      this._renderingAnchor = null;
    }
  }

  /**
   * @purity semi-pure-mutable
   * @param {MarkdownBlockModel} before
   * @param {MarkdownBlockModel} target
   * @param {HTMLElement[]} replaced
   * @returns {boolean}
   */
  _onlyAnchorChanged(before, target, replaced) {
    const anchor = this._renderingAnchor;
    if (!anchor || replaced.length !== 1) return false;
    if (before.getBlocks().length !== target.getBlocks().length) return false;
    return replaced[0] === this.markdownRenderer.getBlockElement(anchor.blockId);
  }

  /**
   * Spec: INV-47.
   * @purity non-pure
   * @param {PendingAnchor|null} anchor
   * @param {number} generation
   */
  _restoreAnchor(anchor, generation) {
    if (!anchor || generation !== this._generation) return;
    const element = this.markdownRenderer.getBlockElement(anchor.blockId);
    this.scrollManager.restoreAnchor(this._lineAnchor(anchor, element), element);
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall return the anchor's scroll, with the caret line of a commit turned into the block's top: the line is found in the rendered block from the block's source as the editor shows it.
   * Why: The place found is noted on the anchor (anchor.found), once per rendered block, so the anchor is restored again when the DOM is stable.
   * @purity non-pure
   * @param {PendingAnchor} anchor
   * @param {Element|null} element
   * @returns {{offsetTop: number}|null}
   */
  _lineAnchor(anchor, element) {
    if (!anchor.scroll?.line) return anchor.scroll;
    const model = this._renderedModel;
    const index = model ? model.findIndexById(anchor.blockId) : -1;
    if (index < 0) return { offsetTop: anchor.scroll.offsetTop };
    if (!element) return anchor.scroll;
    if (anchor.found?.element !== element) {
      const block = /** @type {MarkdownBlockModel} */ (model).getBlocks()[index];
      anchor.found = { element, place: BlockCaretMap.placeOfLine(anchor.scroll.line, element, MarkdownBlockModel.toEditableText(block.raw), block.type) };
    }
    return BlockCaretMap.lineAnchor(anchor.scroll, element, anchor.found.place);
  }
}

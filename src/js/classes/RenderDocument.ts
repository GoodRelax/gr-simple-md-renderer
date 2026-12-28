// Spec: INV-47, INV-80, INV-120, INV-121, INV-144.
// Summary: The class shall draw the current Markdown model in the render queue.

import { attemptEach } from "../attemptEach.ts";
import { errorNameForLog } from "../textTransforms.ts";
import { measureCommit } from "../commitMeasure.ts";
import { isSameDocument } from "./MarkdownBlockModel.ts";
import type ApplicationState from "./ApplicationState.ts";
import type ChangeTheme from "./ChangeTheme.ts";
import type AskToSendDiagrams from "./AskToSendDiagrams.ts";
import type DrawDiagrams from "./DrawDiagrams.ts";
import type KeepReadingPlace from "./KeepReadingPlace.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type RenderQueue from "./RenderQueue.ts";
import type { CodeDrawingPort, DrawnBlock, LibraryPort, MarkdownDrawingPort, MermaidDrawingPort, PlaceHold, ScrollPort, ViewPort } from "../renderingPorts.ts";

/** Summary: The type shall hold who tells the user what happened to a drawing. */
export type DrawingListener = { onBlockSplitFailed: () => void; onDrawFailed: () => void; onMarkdownDrawn?: () => void };

/** Summary: The type shall hold the outer parts that a drawing uses. */
type DrawingPorts = {
  markdownRenderer: MarkdownDrawingPort;
  mermaidRenderer: MermaidDrawingPort;
  scrollManager: ScrollPort;
  view: ViewPort;
  sourceFileRenderer: Pick<CodeDrawingPort, "stopColoring">;
  libraries: Pick<LibraryPort, "dispatchPage"> | null;
};

/** Summary: The type shall hold the parts of the drawing side that a drawing uses. */
type DrawingParts = { theme: ChangeTheme; body: MarkdownBody; queue: RenderQueue; place: KeepReadingPlace; diagrams: DrawDiagrams; sending: AskToSendDiagrams };

/**
 * Spec: 5.14.3, 5.14.4, INV-47, INV-121.
 * Summary: The class shall draw the Markdown document of now on screen, the whole or only the blocks that changed, one drawing after the other.
 * Summary: Each render shall go from the last rendered model to the model current at that time, and a render asked for an older document does nothing.
 */
export default class RenderDocument {
  declare state: ApplicationState;
  declare theme: ChangeTheme;
  declare markdownRenderer: MarkdownDrawingPort;
  declare mermaidRenderer: MermaidDrawingPort;
  declare scrollManager: ScrollPort;
  declare view: ViewPort;
  declare sourceFileRenderer: Pick<CodeDrawingPort, "stopColoring">;
  declare libraries: Pick<LibraryPort, "dispatchPage"> | null;
  declare _body: MarkdownBody;
  declare _queue: RenderQueue;
  declare _place: KeepReadingPlace;
  declare _diagrams: DrawDiagrams;
  declare _sending: AskToSendDiagrams;
  declare _listener: DrawingListener | null;
  declare _renderedModel: MarkdownBlockModel | null;
  declare _renderedGeneration: { value: number; blocksDrawnForPaging: { generation: number; blocks: DrawnBlock[] } | null };
  declare _heldBlockId: number | null;
  declare _isFullRedrawDue: boolean;
  declare _hasFullRenderFailed: boolean;
  declare _isFromElsewhere: boolean;

  /** @purity non-pure */
  constructor(state: ApplicationState, ports: DrawingPorts, parts: DrawingParts) {
    this.state = state;
    this.theme = parts.theme;
    this.markdownRenderer = ports.markdownRenderer;
    this.mermaidRenderer = ports.mermaidRenderer;
    this.scrollManager = ports.scrollManager;
    this.view = ports.view;
    this.sourceFileRenderer = ports.sourceFileRenderer;
    this.libraries = ports.libraries;
    this._body = parts.body;
    this._queue = parts.queue;
    this._place = parts.place;
    this._diagrams = parts.diagrams;
    this._sending = parts.sending;
    this._listener = null;
    this._renderedModel = null;
    this._renderedGeneration = { value: -1, blocksDrawnForPaging: null };
    this._heldBlockId = null; // Summary: The field shall hold the block with an open editor, whose wrapper is kept (Q-d1), or null.
    // Spec: INV-121 (1).
    // Summary: The field shall be true from a partial render that failed until the next render that does not, which draws every block again.
    this._isFullRedrawDue = false;
    this._hasFullRenderFailed = false; // Summary: The field shall be true from a full render whose blocks could not be drawn until one whose blocks could, so that the next change draws the whole document.
    this._isFromElsewhere = false; // Summary: The field shall be true from the opening of another document until its full render (INV-120 (2)).
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-47.
   * @returns the model that is on screen, or null when no Markdown document is drawn
   * @purity semi-pure-mutable
   */
  getRenderedModel(): MarkdownBlockModel | null {
    return this._renderedModel;
  }

  /**
   * @returns the block with an open editor, whose wrapper is kept (Q-d1), or null
   * @purity semi-pure-mutable
   */
  getHeldBlockId(): number | null {
    return this._heldBlockId;
  }

  // Section: non-pure

  /** @purity non-pure */
  setListener(listener: DrawingListener | null) {
    this._listener = listener;
  }

  /**
   * Spec: 5.14.4.
   * Summary: The method shall do a full render of the body (left out: that of the document just taken, else state.markdownText): the model is rebuilt synchronously (new generation, empty undo and redo records) unless the document just taken has this body, and the drawing by block (PlantUML with its consent dialog) runs in the render queue.
   * Why: The model is made before anything changes, so only a body that cannot be split throws, and it leaves the document as it was.
   * @returns settles when the render is done
   * @purity non-pure
   */
  renderAll(body: string = this._body.takenBody() ?? this.state.markdownText, onShown?: () => void): Promise<void> {
    if (this._body.takenBody() !== body) this._body.takeDocument(this._body.prepareDocument(body, this._body.getDocumentId()));
    const { next, previous } = this._body.letGoOfTaken() as NonNullable<ReturnType<MarkdownBody["letGoOfTaken"]>>;
    const errors = attemptEach([
      () => this.sourceFileRenderer.stopColoring?.(), // Spec: INV-127 (3).
      () => this.noticeWholeDocument(previous, next.model),
    ]);
    const generation = this._body.getGeneration();
    const rendering = this._queue.enqueue("full render", () => this._renderDocument(generation, onShown));
    this.logBesideDrawing(errors);
    return rendering;
  }

  /**
   * Spec: 5.8.
   * Summary: UIController shall call this facade when it renders the #editor text into the same document, which is drawn also when the theme cannot be shown.
   * @purity non-pure
   */
  async reRender(theme: 'light' | 'dark') {
    this.logBesideDrawing(attemptEach([() => this.theme.requestTheme(theme)]));
    await this.renderAll();
  }

  /**
   * Spec: 5.14.3, INV-121.
   * Summary: The method shall put the drawing of a change into the queue.
   * @param force - draws also when the model is the one drawn last
   * @param blockId - the block of the change, for the line of a failure
   * @returns settles when the drawing is done
   * @purity non-pure
   */
  drawChange(force: boolean, blockId: number | null): Promise<void> {
    const generation = this._body.getGeneration();
    return this._queue.enqueue("change", () => this._renderChange(generation, force, blockId));
  }

  /**
   * Spec: INV-144.
   * Summary: The method shall show the committed blocks before paging reads the heading positions.
   * Why: The key turn needs the new heading to decide whether to stop the browser default, and the queued render finishes the diagrams and scroll restoration.
   * @purity non-pure
   */
  showCommittedBlocksForPaging(): boolean {
    const before = this._renderedModel;
    const target = this._body.getModel();
    const generation = this._body.getGeneration();
    if (!target || target === before) return true;
    const canDraw = before !== null && generation === this._renderedGeneration.value && !this._hasFullRenderFailed;
    if (!canDraw) return false;

    const oldBlocks = this.markdownRenderer.keepShownBlocks();
    const replaced = this._drawPartialBlocks(before, target, oldBlocks);
    const waiting = this._renderedGeneration.blocksDrawnForPaging;
    const blocks = waiting?.generation === generation ? [...waiting.blocks, ...replaced] : replaced;
    this._renderedGeneration.blocksDrawnForPaging = { generation, blocks };
    return true;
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
    const generation = this._body.getGeneration();
    this._queue.enqueue("released block", () => this._renderChange(generation, true, id));
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall write inside the held block only (a cell's children, or its table element after a table operation), outside the render queue, and afterwards the block counts as showing the current model; when it is not held (or not on screen), nothing is written.
   * Why: Nothing sanitizes the block after write(), so write() must put in marked + DOMPurify output (and run applyImageConsentIn on it) or the nodes saved when a cell opened.
   * @purity non-pure
   * @returns true when written
   */
  writeHeldInterior(blockId: number, write: () => void): boolean {
    if (this._heldBlockId !== blockId || !this.markdownRenderer.getBlockElement(blockId)) return false;
    write();
    const model = this._body.getModel();
    const index = model ? model.findIndexById(blockId) : -1;
    if (index >= 0) this.markdownRenderer.markWrittenInPlace((model as MarkdownBlockModel).getBlocks()[index], (model as MarkdownBlockModel).links);
    return true;
  }

  /**
   * Spec: INV-120 (2).
   * Summary: The method shall note that the document to be drawn was opened from another source, so that its full render starts at the head.
   * @purity non-pure
   */
  noteFromElsewhere() {
    this._isFromElsewhere = true;
  }

  /**
   * Spec: INV-47, INV-127 (3).
   * Summary: The method shall forget what is on screen when the Markdown document goes, and stop the coloring of the code view.
   * @purity non-pure
   */
  forgetRendered() {
    this._renderedModel = null;
    this._renderedGeneration.blocksDrawnForPaging = null;
    this.sourceFileRenderer.stopColoring?.();
  }

  /**
   * Spec: INV-41.
   * Summary: When the model becomes whole (a body that could not be split into blocks, kept whole and never rewritten), the method shall log it and tell the user once.
   * @purity non-pure
   */
  noticeWholeDocument(previous: MarkdownBlockModel | null, model: MarkdownBlockModel) {
    if (!model.isWholeDocument || previous?.isWholeDocument) return;
    console.error("Markdown block split failed: the document is edited as one block.");
    if (this._listener) this._listener.onBlockSplitFailed();
  }

  /**
   * Spec: INV-80 (3)(4).
   * Summary: The method shall tell the listener when the current model has its new blocks on screen.
   * @purity non-pure
   */
  noticeRedraw() {
    if (this._renderedGeneration.value !== this._body.getGeneration()) return;
    if (!this._renderedModel || this._renderedModel !== this._body.getModel()) return;
    this.logBesideDrawing(attemptEach([() => this._listener?.onMarkdownDrawn?.()]));
  }

  /**
   * Spec: CON-03.
   * Why: The document is the new one and its drawing goes on, so the caller must not take such an error as a document that did not change.
   * @purity non-pure
   */
  logBesideDrawing(errors: readonly unknown[]) {
    const generation = this._body.getGeneration();
    for (const error of errors) console.error(`A step beside the drawing of render generation ${generation} failed:`, errorNameForLog(error));
  }

  // Section: non-pure: internals

  /**
   * Spec: INV-121.
   * Summary: The method shall do a full render, do it once more when its blocks could not be drawn, and tell the listener when that fails too.
   * Why: The document is the new one already, so without a second try or a word the screen would show another document than the one that is saved.
   * Why: After the blocks are drawn only diagrams are left, which show their own failure, and a second try would ask for PlantUML twice.
   * @purity non-pure
   */
  async _renderDocument(generation: number, onShown?: () => void): Promise<void> {
    try {
      await this._renderFull(generation, onShown);
    } catch (error) {
      if (generation === this._body.getGeneration() && this._renderedModel === this._body.getModel()) throw error;
      console.error(`Drawing the document of render generation ${generation} failed:`, errorNameForLog(error));
      if (generation !== this._body.getGeneration()) return;
      this._hasFullRenderFailed = true;
      try {
        await this._renderFull(generation, onShown);
      } catch (again) {
        console.error(`Drawing the document of render generation ${generation} again failed:`, errorNameForLog(again));
        if (this._hasFullRenderFailed && generation === this._body.getGeneration()) this._listener?.onDrawFailed();
      }
    }
  }

  /**
   * Spec: 5.14.4, INV-02, INV-81 (3), 11-g.
   * Summary: The method shall do a full render by block, with PlantUML with consent when the page is settled and held while it is loading or answering, so that the one dialog of runWaitingPlantUml answers it.
   * Why: A full render queued for an older generation is skipped: the newer one draws the same model, and PlantUML asks once.
   * Summary: The method shall hold the view at the block being read from the first frame on when the new document has it too (INV-120), and put the scroll position back when it has none of the blocks shown: as soon as the diagrams have their heights, or at the end when the document has no diagram or is too short until then.
   * @purity non-pure
   */
  async _renderFull(generation: number, onShown?: () => void): Promise<void> {
    if (generation !== this._body.getGeneration()) return;
    const model = this._body.getModel();
    if (!model) return;
    // Spec: INV-144.
    const isFromElsewhere = this._isFromElsewhere;
    const scrollTop = isFromElsewhere ? 0 : this.scrollManager.readScrollTop();
    if (isFromElsewhere) this.scrollManager.restore(0, true);
    /** Spec: INV-78, INV-144 (3). @purity semi-pure-mutable */
    const isCurrent = () => generation === this._body.getGeneration();
    const userMoves = this.scrollManager.watchUserMoves(undefined, isCurrent);
    // Spec: INV-120.
    const isSame = !isFromElsewhere && isSameDocument(this._renderedModel, model);
    const kept = isSame ? this.scrollManager.captureBlockPlace() : this._place.shownBlockIn(model, this._renderedModel, isFromElsewhere);
    const heights = isSame && kept ? this.mermaidRenderer.diagramHeights() : [];
    let hold: PlaceHold | null = null;
    let isBack = isFromElsewhere || kept !== null;
    // Why: The diagrams on screen are chosen right after this, so the view must be where it stays.
    /** @purity non-pure */
    const goToPlace = () => {
      if (!isCurrent()) return;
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
      this.markdownRenderer.renderBlocks(model, isSame);
      this._isFromElsewhere = false;
      this._renderedModel = model;
      this._renderedGeneration.value = generation;
      this._renderedGeneration.blocksDrawnForPaging = null;
      onShown?.();
      this._sending.noteShown(generation);
      this._isFullRedrawDue = false;
      this._hasFullRenderFailed = false;
      hold = this.scrollManager.holdPlace(kept);
      const beforeDiagrams = await this._diagrams.requestMissingLibraries("full");
      if (!isCurrent()) return;
      if (beforeDiagrams) hold.follow();
      await this.mermaidRenderer.render(this.state.currentThemeState, undefined, heights, goToPlace);
      if (!isCurrent()) return;
      const afterDiagrams = await this._diagrams.requestMissingLibraries("full");
      if (!isCurrent()) return;
      if (afterDiagrams) hold.follow();
      await this._sending.takePlantUmlStep(this.state.currentThemeState, "consent");
      if (!isCurrent()) return;
      await this.view.waitForStable();
      if (!isCurrent()) return;
      hold.stop();
      const place = userMoves.place();
      if (place) this.scrollManager.restoreReadingAnchor(place);
      else if (!isBack) this.scrollManager.restore(scrollTop);
      this.noticeRedraw();
    } finally {
      hold?.stop();
      userMoves.stop();
    }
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
      if (generation !== this._body.getGeneration()) return;
      this._isFullRedrawDue = true;
      const scrollTop = this.scrollManager.readScrollTop();
      const hasAnchor = this._place.waitForSecondTry();
      try {
        await this._renderPartial(generation, true, oldBlocks);
        if (!hasAnchor && generation === this._body.getGeneration()) this.scrollManager.restore(scrollTop);
      } catch (again) {
        console.error(`Drawing every block of render generation ${generation} again failed:`, errorNameForLog(again));
        if (generation === this._body.getGeneration()) this._listener?.onDrawFailed();
      }
    } finally {
      this._place.endRendering();
    }
  }

  /**
   * Spec: 5.14.3, INV-23, 11-g.
   * Summary: The method shall do a partial render from the last rendered model to the current one, where PlantUML is never sent (placeholder mode), held as Loading boxes while the page is loading and [Render] boxes from answering on.
   * Why: force runs the render even when the model is the one last rendered, because a held block was released or an Undo or a Redo brought a model back (EditMarkdownBody).
   * @param oldBlocks - what was on screen before a first try that failed, put back when the blocks cannot be placed this time either
   * @purity non-pure
   */
  async _renderPartial(generation: number, force = false, oldBlocks: DrawnBlock[] | null = null): Promise<void> {
    if (generation !== this._body.getGeneration()) return;
    const target = this._body.getModel();
    const before = this._renderedModel;
    if (!target || !before) return;
    const waiting = this._renderedGeneration.blocksDrawnForPaging;
    const drawnForPaging = waiting?.generation === generation ? waiting.blocks : null;
    const needsBlockDraw = target !== before || force || this._isFullRedrawDue;
    if (!drawnForPaging && !needsBlockDraw) return;

    this._renderedGeneration.blocksDrawnForPaging = null;
    this._place.beginRendering();
    const changed = needsBlockDraw ? this._drawPartialBlocks(before, target, oldBlocks) : [];
    const replaced = drawnForPaging
      ? this.markdownRenderer.stillShown([...new Set([...drawnForPaging, ...changed])])
      : changed;
    const redrawn = await this._diagrams.requestMissingLibraries("partial");
    // Why: Nothing above the anchor block moved when it is the only block that changed and the number of blocks is the same: its top is where it was, so the correction can wait for the one after DOM stability (a correction here forces a layout of the whole preview). A caret line (INV-84) moves inside the block, so it is corrected now.
    const line = this._place.isCaretLineHeld();
    if (line || !this._place.isOnlyAnchorBlockReplaced(before, target, replaced)) this._place.restoreRenderingAnchor(generation, this._renderedModel);
    // Why: A block drawn again with its math (settled above) left the page, so only the blocks still in it are rendered.
    const shown = redrawn ? this.markdownRenderer.stillShown(replaced) : replaced;
    if (shown.length > 0) {
      const theme = this.state.currentThemeState;
      await this.mermaidRenderer.render(theme, shown, [], () => this._place.restoreRenderingAnchor(generation, this._renderedModel));
      await this._diagrams.requestMissingLibraries("partial");
      await this._sending.takePlantUmlStep(theme, "placeholder", shown);
    }
    await this.view.waitForStable();
    this._place.restoreRenderingAnchor(generation, this._renderedModel);
    this._isFullRedrawDue = false;
  }

  /**
   * Spec: INV-47, INV-144.
   * Summary: The method shall replace the preview blocks and record the model they display.
   * @purity non-pure
   */
  _drawPartialBlocks(before: MarkdownBlockModel, target: MarkdownBlockModel, oldBlocks: DrawnBlock[] | null): DrawnBlock[] {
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
    return replaced;
  }
}

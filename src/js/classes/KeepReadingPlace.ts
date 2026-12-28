import { CONFIG } from "../config.ts";
import BlockDiff from "./BlockDiff.ts";
import MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type { DrawnBlock, LinePlace, MarkdownDrawingPort, ScrollPort, ShownPlace, ViewPort } from "../renderingPorts.ts";

export type CapturedAnchor = { offsetTop: number; line?: { offset: number; sourceOffset: number } };
/** Summary: The type shall hold a place to bring a block back to, and the generation in which it was measured. */
type PendingAnchor = {
  scroll: CapturedAnchor | null;
  blockId: number;
  generation: number;
  found?: { element: DrawnBlock; place: LinePlace | null };
};

/**
 * Spec: INV-46, INV-78, INV-84, INV-120.
 * Summary: The class shall keep what the user reads at the same place on screen while the document changes and is drawn.
 * Why: Two anchors exist, the one that waits for the next drawing and the one of the drawing in progress, and only this class writes them, because an editor opened in between moves both.
 */
export default class KeepReadingPlace {
  declare scrollManager: ScrollPort;
  declare markdownRenderer: Pick<MarkdownDrawingPort, "getBlockElement" | "findBlockIdAt">;
  declare view: Pick<ViewPort, "waitForStable" | "placeOfLine" | "anchorMovedToCaretLine">;
  declare _body: Pick<MarkdownBody, "getGeneration" | "getModel">;
  declare _pendingAnchor: PendingAnchor | null;
  declare _renderingAnchor: PendingAnchor | null;
  declare _userMoves: ReturnType<ScrollPort["watchUserMoves"]> | null;

  /** @purity non-pure */
  constructor(
    scrollManager: ScrollPort,
    markdownRenderer: Pick<MarkdownDrawingPort, "getBlockElement" | "findBlockIdAt">,
    view: Pick<ViewPort, "waitForStable" | "placeOfLine" | "anchorMovedToCaretLine">,
    body: Pick<MarkdownBody, "getGeneration" | "getModel">,
  ) {
    this.scrollManager = scrollManager;
    this.markdownRenderer = markdownRenderer;
    this.view = view;
    this._body = body;
    this._pendingAnchor = null; // Summary: The field shall hold the anchor of the latest request, which counts for its own document only (_waitingAnchor).
    this._renderingAnchor = null; // Summary: The field shall hold the anchor of the partial render in progress.
    this._userMoves = null; // Summary: The field shall hold the watch of the user's moves while one of the two anchors is there.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-46 (20), INV-80 (5).
   * Summary: The method shall return the places that a replace of all can keep on screen, best first: offset when its block starts in what is shown, else the start of each block that starts there.
   * Why: A block committed just before is on screen with its old id still, which the model does not have.
   * @param offset - the current match, a body offset
   * @purity semi-pure-mutable
   */
  offsetsToHold(offset: number): number[] {
    const model = this._body.getModel() as MarkdownBlockModel;
    const shown = this.shownBlockIds();
    return shown.includes(model.blockIdAt(offset)) ? [offset] : shown.map((id) => model.startOffsetOf(id as number)).filter((start) => start >= 0);
  }

  /**
   * Spec: INV-46 (20)(21).
   * Summary: The method shall return the ids of the blocks that start in what is shown, in their order.
   * @purity semi-pure-mutable
   */
  shownBlockIds(): (number | null)[] {
    const top = this.scrollManager.shownTopEdge();
    return this.scrollManager.captureShownBlocks().filter((place) => place.offsetTop >= top).map((place) => this.markdownRenderer.findBlockIdAt(place.element));
  }

  /**
   * Spec: INV-46 (20)(21).
   * Summary: The method shall return id when its block starts in what is shown, else the first block that starts there and is in the model too, or id without one.
   * Why: A replace of all changes blocks above the view too, and with a block out of the view held the text being read would move by all the heights between.
   * @purity semi-pure-mutable
   */
  blockIdToHold(id: number | null, model: MarkdownBlockModel): number | null {
    const shown = this.shownBlockIds();
    return shown.includes(id) ? id : (shown.find((other) => model.findIndexById(other as number) >= 0) ?? id);
  }

  /**
   * Spec: INV-120 (2).
   * Summary: The method shall return the first block shown now that the changed document has too, with its number there and the top it has now, or null without one, at the head of the document, and for a document from elsewhere.
   * Why: Who reads the head sees what was added there.
   * @param renderedModel - the model that is on screen now
   * @param isFromElsewhere - the changed document was opened from another source
   * @purity semi-pure-mutable
   */
  shownBlockIn(model: MarkdownBlockModel, renderedModel: MarkdownBlockModel | null, isFromElsewhere: boolean): ShownPlace | null {
    const before = renderedModel?.getBlocks() ?? [];
    const after = model.getBlocks();
    const hasNoPlaceToKeep = isFromElsewhere || this.scrollManager.readScrollTop() <= 0 || before.length === 0;
    if (hasNoPlaceToKeep) return null;
    const shown = this.scrollManager.captureShownBlocks();
    if (shown.length === 0 || shown[0].count !== before.length) return null;
    const pairs = BlockDiff.diffBlocks(before, after, CONFIG.edit.diffMaxCells);
    const indexAfter = new Map(pairs.map(({ oldIndex, newIndex }) => [oldIndex, newIndex]));
    const place = shown.find(({ index }) => indexAfter.has(index));
    return place ? { ...place, index: indexAfter.get(place.index) as number, count: after.length } : null;
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall tell whether the drawing in progress replaced nothing but the block of its anchor, so that nothing above that block moved.
   * @purity semi-pure-mutable
   */
  isOnlyAnchorBlockReplaced(before: MarkdownBlockModel, target: MarkdownBlockModel, replaced: DrawnBlock[]): boolean {
    const anchor = this._renderingAnchor;
    if (!anchor || replaced.length !== 1) return false;
    if (before.getBlocks().length !== target.getBlocks().length) return false;
    return replaced[0] === this.markdownRenderer.getBlockElement(anchor.blockId);
  }

  /**
   * Spec: INV-84.
   * @returns the anchor of the drawing in progress is the line of a caret, not the top of a block
   * @purity semi-pure-mutable
   */
  isCaretLineHeld(): boolean {
    return Boolean(this._renderingAnchor?.scroll?.line);
  }

  /**
   * Spec: INV-46, INV-55.
   * Summary: The method shall return the anchor that waits for the next drawing, or null when it is of an older document.
   * @purity semi-pure-mutable
   */
  _waitingAnchor(): PendingAnchor | null {
    return this._pendingAnchor?.generation === this._body.getGeneration() ? this._pendingAnchor : null;
  }

  // Section: non-pure

  /**
   * Spec: INV-46.
   * @returns the place of a block on screen, or null for no block
   * @purity non-pure
   */
  captureElementAnchor(element: DrawnBlock | null): CapturedAnchor | null {
    return element ? this.scrollManager.captureAnchor(element) : null;
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall make the next drawing bring a block back to a place, and nothing when either is missing.
   * @purity non-pure
   */
  waitWith(scroll: CapturedAnchor | null, blockId: number | null) {
    const anchor = scroll && blockId !== null ? { scroll, blockId, generation: this._body.getGeneration() } : null;
    if (anchor) {
      this._userMoves?.place();
      this._watchUser();
    }
    this._pendingAnchor = anchor;
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall run a change that has no place of its own, and leave the anchor that waits as it was, also when the change throws.
   * @purity non-pure
   */
  keepWaitingAnchor<Result>(change: () => Result): Result {
    const pending = this._waitingAnchor();
    try {
      return change();
    } finally {
      this._pendingAnchor = pending;
    }
  }

  /**
   * Spec: INV-132 (3).
   * @purity non-pure
   */
  letGoOfPlace() {
    this.scrollManager.letGoOfPlace();
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall make the anchor that waits the one of the drawing that begins, and let go of the place held before it.
   * @purity non-pure
   */
  beginRendering() {
    this._userMoves?.place();
    this._renderingAnchor = this._waitingAnchor();
    this._pendingAnchor = null;
    this.scrollManager.letGoOfPlace(true);
  }

  /**
   * Spec: INV-121.
   * Summary: The method shall make the second try of a drawing that failed use the anchor of the first one, when no newer one waits.
   * @returns an anchor waits now
   * @purity non-pure
   */
  waitForSecondTry(): boolean {
    this._pendingAnchor = this._waitingAnchor() ?? this._renderingAnchor;
    return this._pendingAnchor !== null;
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  endRendering() {
    this._renderingAnchor = null;
    if (this._waitingAnchor()) return;
    this._userMoves?.stop();
    this._userMoves = null;
  }

  /**
   * Spec: INV-46.
   * Summary: The method shall make the block just opened, or just jumped to (keepJump), the anchor of the partial render of the commit before it, queued or already running, and change nothing without such an anchor.
   * Why: With a mouse the commit happens at pointerdown, and its render can be waiting for the DOM when pointerup opens the block.
   * @param offsetTop - the top the block is wanted at; left out, the one it has
   * @purity non-pure
   */
  retargetPendingAnchor(blockId: number, offsetTop?: number) {
    this._moveAnchors(blockId, offsetTop);
    if (this._userMoves) this._watchUser();
  }

  /**
   * Spec: INV-46.
   * @purity non-pure
   */
  _moveAnchors(blockId: number, offsetTop?: number) {
    const waiting = this._waitingAnchor();
    if (!waiting && !this._renderingAnchor) return;
    const element = this.markdownRenderer.getBlockElement(blockId);
    if (!element) return;
    const anchor = { scroll: offsetTop === undefined ? this.scrollManager.captureAnchor(element) : { offsetTop }, blockId, generation: this._body.getGeneration() };
    if (waiting) this._pendingAnchor = anchor;
    if (this._renderingAnchor) this._renderingAnchor = anchor;
  }

  /**
   * Spec: INV-46 (18).
   * Summary: From now until the last drawing that has an anchor ends, the method shall make the block that the user reads after each move of the view the anchor.
   * Why: The latest place counts, so a change, an editor that opens and a jump start the watch anew, and a move before them is forgotten.
   * @purity non-pure
   */
  _watchUser() {
    /** @purity non-pure */
    const onMoved = (block: DrawnBlock, blockTop: number) => {
      const blockId = this.markdownRenderer.findBlockIdAt(block);
      if (blockId !== null) this._moveAnchors(blockId, blockTop);
    };
    this._userMoves?.stop();
    this._userMoves = this.scrollManager.watchUserMoves(onMoved);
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
   * Summary: The method shall note what the reader is looking at before a change (edit mode on or off), and return the function that puts it back where it was after the change.
   * Why: Edit mode shows the hidden bands and the empty block (the tables' tabs take no room), and a browser without scroll anchoring would let the text move.
   * Why: The anchor of a render still to come (a block committed as edit mode is left) was measured in the layout before the change, so it follows its place, or that render would move the text back.
   * @purity non-pure
   */
  holdReadingPosition(): () => void {
    const memento = this.scrollManager;
    const saved = memento.captureReadingAnchor();
    const anchors = [...new Set([this._waitingAnchor(), this._renderingAnchor])].filter((a) => a && a.scroll) as Array<PendingAnchor & { scroll: CapturedAnchor }>;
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

  /**
   * Spec: INV-78.
   * Summary: When draw drew something, the method shall wait until the page is stable and put the view back at the place being read before, or at the user's last place when the user moved the view meanwhile.
   * @param draw - resolves true when it drew something; goBack brings the view back at once, for draw to call before it chooses what is on screen
   * @returns what draw resolved to
   * @purity non-pure
   */
  async keepPlaceWhile(draw: (goBack: () => void) => Promise<boolean>): Promise<boolean> {
    const generation = this._body.getGeneration();
    /** Spec: INV-78, INV-144. @purity semi-pure-mutable */
    const isCurrent = () => generation === this._body.getGeneration();
    const place = this.scrollManager.captureReadingAnchor();
    const userMoves = this.scrollManager.watchUserMoves(undefined, isCurrent);
    /** @purity non-pure */
    const goBack = () => {
      if (isCurrent()) this.scrollManager.restoreReadingAnchor(userMoves.place() ?? place);
    };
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
   * Spec: INV-46, INV-47.
   * Summary: The method shall bring the block of the anchor of the drawing in progress back to its place, and do nothing without an anchor or for an older document.
   * Why: An editor opened meanwhile may have retargeted the anchor, so it is read at each call.
   * @param renderedModel - the model that is on screen now
   * @purity non-pure
   */
  restoreRenderingAnchor(generation: number, renderedModel: MarkdownBlockModel | null) {
    this._userMoves?.place(); // Why: The scroll event comes a frame after the view moved.
    const anchor = this._renderingAnchor;
    if (!anchor || generation !== this._body.getGeneration()) return;
    const element = this.markdownRenderer.getBlockElement(anchor.blockId);
    this.scrollManager.restoreAnchor(this._lineAnchor(anchor, element, renderedModel), element);
  }

  /**
   * Spec: INV-84.
   * Summary: The method shall return the anchor's scroll, with the caret line of a commit turned into the block's top: the line is found in the rendered block from the block's source as the editor shows it.
   * Why: The anchor is restored again when the DOM is stable, so the place found is noted on it (anchor.found), once per rendered block.
   * @purity non-pure
   */
  _lineAnchor(anchor: PendingAnchor, element: DrawnBlock | null, renderedModel: MarkdownBlockModel | null): { offsetTop: number } | null {
    if (!anchor.scroll?.line) return anchor.scroll;
    const index = renderedModel ? renderedModel.findIndexById(anchor.blockId) : -1;
    if (index < 0) return { offsetTop: anchor.scroll.offsetTop };
    if (!element) return anchor.scroll;
    if (anchor.found?.element !== element) {
      const block = (renderedModel as MarkdownBlockModel).getBlocks()[index];
      anchor.found = { element, place: this.view.placeOfLine(anchor.scroll.line, element, MarkdownBlockModel.toEditableText(block.raw), block.type) };
    }
    return this.view.anchorMovedToCaretLine(anchor.scroll, element, anchor.found.place);
  }
}

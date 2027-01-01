import { CONFIG } from "../config.ts";
import { attemptEach, throwFirst } from "../attemptEach.ts";
import { clearCommitMark, markCommitStart } from "../commitMeasure.ts";
import { pictureLabel } from "../embeddedImages.ts";
import { utf8BytesOf } from "../textEncoding.ts";
import type { DocumentToken } from "../documentTokens.ts";
import type { TextEditContext } from "../blockEditPorts.ts";
import type DocumentSession from "./DocumentSession.ts";
import type OpenedBlock from "./OpenedBlock.ts";
import type { TextEdit } from "./MarkdownTextOps.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import type ApplicationState from "./ApplicationState.ts";
import type KeepReadingPlace from "./KeepReadingPlace.ts";
import type { CapturedAnchor } from "./KeepReadingPlace.ts";
import type MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type { BlockChange, BlockInsertChange, TableReplacePlan } from "./MarkdownBlockModel.ts";
import type MarkdownBody from "./MarkdownBody.ts";
import type RenderDocument from "./RenderDocument.ts";
import type { MarkdownDrawingPort, MarkdownLexers } from "../renderingPorts.ts";

/** Summary: The type shall hold a change of a table block that is planned, and the model that it is for. */
export type TablePlan = TableReplacePlan & { base: MarkdownBlockModel };

type ReadyEmbeddedImage = {
  kind: "ready";
  before: MarkdownBlockModel;
  typed: MarkdownBlockModel;
  change: BlockChange;
};
type EmbeddedImagePlan = ReadyEmbeddedImage | { kind: "invalidPlace" | "fileTooLarge" };
/** Summary: The type shall hold the id of the block on screen and the id of the block that comes back for it (null: none is left). */
type HeldPair = [shownId: number | null, comingId: number | null];
/** Summary: The type shall be where a block goes in: after a block (null: at the end), or at a body offset. */
export type InsertPlace = { afterBlockId: number | null } | { offset: number; scroll?: CapturedAnchor | null; anchorOffset?: number; removeBefore?: number };
/** Summary: The type shall hold a change that is made but not in the document yet, and the place, the text and the model it is for. */
type PreparedChange = { place: string; raw: string; model: MarkdownBlockModel; change: BlockChange };

/** @purity pure */
const placeOfInsert = (at: InsertPlace) => ("afterBlockId" in at ? `after ${at.afterBlockId}` : `at ${at.offset}, ${at.anchorOffset}, ${at.removeBefore ?? 0}`);

/** Summary: The type shall hold who is told that the text changed. */
export type TextChangeListener = { onModelChanged: (change: BlockChange) => void };

/**
 * Spec: 5.14.3, INV-47, INV-48, 11-c.
 * Summary: The class shall change the text of the Markdown document, each change as one unit that Undo takes back.
 * Summary: The class shall change the text synchronously inside the event handler of the caller and tell the listener, and only ask for the drawing.
 * Why: The order inside one change stands in _applyChange alone, so that nothing is told or drawn before the text is in the document.
 */
export default class EditMarkdownBody {
  declare state: ApplicationState;
  declare markdownRenderer: Pick<MarkdownDrawingPort, "getBlockElement" | "lexInline" | "lexFull" | "walkTokens">;
  declare _body: MarkdownBody;
  declare _place: KeepReadingPlace;
  declare _rendering: RenderDocument;
  declare _listener: TextChangeListener | null;
  declare _heldPairs: WeakMap<MarkdownBlockModel, HeldPair>;
  declare _prepared: PreparedChange | null;
  declare _unfinished: { before: MarkdownBlockModel; change: BlockChange } | null;

  /** @purity non-pure */
  constructor(
    state: ApplicationState,
    markdownRenderer: Pick<MarkdownDrawingPort, "getBlockElement" | "lexInline" | "lexFull" | "walkTokens">,
    body: MarkdownBody,
    place: KeepReadingPlace,
    rendering: RenderDocument,
  ) {
    this.state = state;
    this.markdownRenderer = markdownRenderer;
    this._body = body;
    this._place = place;
    this._rendering = rendering;
    this._listener = null;
    this._heldPairs = new WeakMap(); // Summary: The field shall hold, for a model in the undo or the redo record whose unit is a replace, the block to keep in place when it comes back.
    this._prepared = null; // Summary: The field shall hold the change made before its editor closes (prepareBlock, prepareInsert), or null.
    this._unfinished = null; // Summary: The field shall hold the change whose text is in the body already but whose rest is still to come, or null.
  }

  // Section: semi-pure-mutable

  /**
   * Spec: INV-42, INV-62, 11-c.
   * Summary: The method shall return the change a table block's new text would make, on base (the current model by default; a table operation after a cell commit plans on the cell commit's model), or null without a model.
   * Summary: The method shall apply nothing (guard canKeepTableId), so that replaceTableBlock() applies the change as it is, with isIdKept telling that the table keeps its id.
   * @purity semi-pure-mutable
   */
  planTableReplace(blockId: number, newRaw: string, base: MarkdownBlockModel | null = this._body.getModel()): TablePlan | null {
    if (!base) return null;
    return { ...base.planTableReplace(blockId, newRaw, this._body.lexBlocks, CONFIG.edit.diffMaxCells), base };
  }

  /**
   * Spec: INV-67, INV-71.
   * Summary: The method shall return the lexers the block editor's text edits use: blocks only (as the model), inline tokens with the document's reference definitions, blocks and inline tokens, and marked.walkTokens.
   * @purity semi-pure-mutable
   */
  textLexers(): MarkdownLexers {
    const renderer = this.markdownRenderer;
    return {
      lexBlocks: this._body.lexBlocks,
      lexInline: (src) => renderer.lexInline(src, this._body.getModel()?.links),
      lexFull: (src) => renderer.lexFull(src),
      walkTokens: (tokens, fn) => renderer.walkTokens(tokens, fn),
    };
  }

  /**
   * Summary: The method shall return the model that a commit or an insert starts from: the one before the change when takePreparedBody() took its text already, else the current one.
   * @purity semi-pure-mutable
   */
  _modelBefore(): MarkdownBlockModel | null {
    return this._unfinished?.change.model === this._body.getModel() ? (this._unfinished?.before ?? null) : this._body.getModel();
  }

  /** Spec: 11-c, INV-47, INV-144. @purity semi-pure-mutable */
  blockChangeOf(model: MarkdownBlockModel, place: number | InsertPlace, raw: string): BlockChange {
    if (typeof place !== "number") return this._insertChange(model, raw, place);
    return model.replaceBlock(place, raw, this._body.lexBlocks, CONFIG.edit.diffMaxCells);
  }

  /** @purity semi-pure-mutable */
  _insertChange(model: MarkdownBlockModel, raw: string, at: InsertPlace): BlockInsertChange {
    const maxCells = CONFIG.edit.diffMaxCells;
    if (!("afterBlockId" in at)) return model.insertAt(at.offset, raw, this._body.lexBlocks, maxCells, { anchorOffset: at.anchorOffset, removeBefore: at.removeBefore ?? 0 });
    const isKnown = at.afterBlockId !== null && model.findIndexById(at.afterBlockId) >= 0;
    return model.insertAfter(isKnown ? at.afterBlockId : null, raw, this._body.lexBlocks, maxCells);
  }

  /** Spec: INV-151 (3). @purity semi-pure-mutable */
  planEmbeddedImage(
    opened: OpenedBlock,
    place: number | InsertPlace,
    draft: TextEdit,
    context: TextEditContext,
    dataUrl: string,
    session: DocumentSession,
  ): EmbeddedImagePlan {
    const before = this._body.getModel();
    if (!before) return { kind: "invalidPlace" };

    const { text, selStart, selEnd } = draft;
    const label = pictureLabel(this._body.getBody(), text, Object.keys(before.links));
    const marker = `![][${label}]`;
    const markedText = MarkdownTextOps.textWithEmbeddedPicture(text, selStart, selEnd, marker, context);
    if (markedText === null) return { kind: "invalidPlace" };

    const lexers = this.textLexers();
    const raw = opened.textToCommit(markedText, lexers);
    if (raw === null) return { kind: "invalidPlace" };
    const marked = this.blockChangeOf(before, place, raw);
    const markedBody = marked.body ?? marked.model.toBody();
    const markerAt = markedBody.indexOf(marker);
    if (markerAt < 0) return { kind: "invalidPlace" };

    const definition = `[${label}]: ${dataUrl}`;
    const candidate = MarkdownTextOps.insertBlockText(markedBody, markedBody.length, definition).text;
    if (utf8BytesOf(session.toFileText(candidate)).byteLength > CONFIG.fileDrop.maxBytes) return { kind: "fileTooLarge" };

    const typedRaw = opened.textToCommit(text, lexers);
    const typedChange = typedRaw === null ? null : this.blockChangeOf(before, place, typedRaw);
    const typed = typedChange?.isChanged ? typedChange.model : before;
    const change = typed.withBody(candidate, lexers.lexBlocks, CONFIG.edit.diffMaxCells);
    const last = change.model.getBlocks().at(-1);
    const hasDefinition = last?.type === "def" && last.raw.trimEnd() === definition;
    const isDefinitionRead = hasDefinition && change.model.links[label]?.href === dataUrl;
    if (change.model.isWholeDocument || !isDefinitionRead) return { kind: "invalidPlace" };

    let hasImage = false;
    /** @purity non-pure */
    const checkImage = (token: DocumentToken) => {
      const isInsertedImage = token.type === "image" && token.raw === marker && token.href === dataUrl;
      if (isInsertedImage) hasImage = true;
    };
    lexers.walkTokens(lexers.lexFull(candidate), checkImage);
    if (!hasImage) return { kind: "invalidPlace" };
    return { kind: "ready", before, typed, change: { ...change, anchorBlockId: change.model.blockIdAt(markerAt) } };
  }

  /**
   * Spec: INV-46 (21).
   * Summary: The method shall return the block to keep in place over the Undo or the Redo of a replace, as it is shown and as it comes back: the one the replace kept when it starts in what is shown, else the first that starts there and comes back as it is, else the first that starts there when the number of blocks stays, else the one the replace kept.
   * Why: A replace changes the text of blocks and seldom their number, so with the same number of blocks each comes back at its own place in the order.
   * @purity semi-pure-mutable
   */
  _heldPairNow(pair: HeldPair, current: MarkdownBlockModel, restored: MarkdownBlockModel): HeldPair {
    const id = this._place.blockIdToHold(pair[0], restored);
    if (id !== pair[0]) return [id, id];
    const shown = this._place.shownBlockIds();
    const blocks = restored.getBlocks();
    const index = shown.includes(id) || blocks.length !== current.getBlocks().length ? -1 : current.findIndexById(shown[0] as number);
    return index >= 0 ? [shown[0], blocks[index].id] : pair;
  }

  // Section: non-pure

  /** @purity non-pure */
  setListener(listener: TextChangeListener | null) {
    this._listener = listener;
  }

  /** Spec: INV-47, INV-48, INV-151 (3). @purity non-pure */
  insertEmbeddedImage(
    { before, typed, change }: ReadyEmbeddedImage,
    scroll: CapturedAnchor | null,
    closeEditor: () => void,
  ): Promise<void> {
    if (this._body.getModel() !== before) throw new Error("The picture plan is for an earlier Markdown body");
    this._body.takeChangeWithHistory(change, before === typed ? [typed] : [before, typed]);
    return this._applyChange(before, change, { scroll, anchorBlockId: change.anchorBlockId, closeEditor });
  }

  /**
   * Spec: 11-c, INV-47.
   * Why: The caller closes its editor only when the text can go into the document.
   * @purity non-pure
   */
  prepareBlock(blockId: number, newRaw: string): MarkdownBlockModel | null {
    const model = this._body.getModel();
    if (!model || model.findIndexById(blockId) < 0) return model;
    markCommitStart();
    const change = this.blockChangeOf(model, blockId, newRaw);
    this._prepared = { place: `block ${blockId}`, raw: newRaw, model, change };
    return change.model;
  }

  /** Spec: 11-c, INV-47. @purity non-pure */
  prepareInsert(raw: string, at: InsertPlace): MarkdownBlockModel | null {
    const model = this._body.getModel();
    if (!model) return null;
    const change = this._insertChange(model, raw, at);
    this._prepared = { place: placeOfInsert(at), raw, model, change };
    return change.model;
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: The method shall put the text of the prepared change into the body, and leave all that follows it (the undo record, the notices, the drawing) to commitBlock() or insertBlock().
   * Why: The caller closes its editor right after this, so from here on the typed text is in the document whatever throws.
   * @purity non-pure
   */
  takePreparedBody() {
    const prepared = this._prepared;
    if (prepared && prepared.model === this._body.getModel()) this._takeFirst(prepared.model, prepared.change);
  }

  /**
   * Spec: 11-c, INV-47, INV-62.
   * Summary: The method shall put the text of a planned table change into the body, as takePreparedBody() does, and leave the rest to replaceTableBlock().
   * @purity non-pure
   */
  takeTableBody(change: TablePlan) {
    if (change.base === this._body.getModel()) this._takeFirst(change.base, change);
  }

  /**
   * Spec: 11-c, INV-47.
   * Summary: When a commit threw between taking the body and the rest of its change, the method shall do the rest (the undo record, the notices, the drawing), and otherwise nothing.
   * @purity non-pure
   */
  finishTakenBody() {
    const unfinished = this._unfinished;
    this._unfinished = null; // Why: When the rest throws again nothing asks for it any more, and the model before the change must not come back with a later one.
    if (unfinished?.change.model === this._body.getModel()) void this._applyUnit(unfinished.before, unfinished.change, null, unfinished.change.anchorBlockId);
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
    const scroll = anchor !== undefined ? anchor : this._place.captureElementAnchor(this.markdownRenderer.getBlockElement(blockId));
    const change = prepared ?? this.blockChangeOf(model, blockId, newRaw);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    return this._applyUnit(model, change, scroll, change.anchorBlockId);
  }

  /**
   * Spec: INV-74, INV-48, INV-46, INV-146.
   * Summary: The method shall delete the blocks from firstId to lastId as one undoable change, and the block that comes into the place of the first one gone keeps that place on screen.
   * Why: Ids not in the current model (a newer render or an undo removed them) change nothing, so a stale range does no harm.
   * @param closeEditor - releases an open block or table before the drawing starts
   * @returns settles when the render is done
   * @purity non-pure
   */
  deleteBlocks(firstId: number, lastId: number, closeEditor?: () => void): Promise<void> {
    const model = this._body.getModel();
    if (!model) {
      closeEditor?.();
      return Promise.resolve();
    }
    markCommitStart();
    const change = model.removeRange(firstId, lastId, this._body.lexBlocks, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      closeEditor?.();
      return Promise.resolve();
    }
    const scroll = this._place.captureElementAnchor(this.markdownRenderer.getBlockElement(firstId));
    return this._applyUnit(model, change, scroll, change.anchorBlockId, closeEditor);
  }

  /**
   * Spec: INV-146 (5), INV-48, INV-46.
   * Summary: After a commit, the method shall delete what the block of the model before it became, as one undoable change of its own.
   * Why: The typed text can have made more blocks, or one with its neighbours, so what stays is the body before the commit without the block.
   * @param before - the model that the commit was made on
   * @returns settles when the render is done
   * @purity non-pure
   */
  deleteCommittedBlock(before: MarkdownBlockModel, blockId: number): Promise<void> {
    const model = this._body.getModel();
    const body = before.bodyWithout(blockId, blockId);
    if (!model || body === null) return Promise.resolve();
    markCommitStart();
    const change = model.withBody(body, this._body.lexBlocks, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const scroll = this._place.captureElementAnchor(this.markdownRenderer.getBlockElement(blockId));
    return this._applyUnit(model, change, scroll, change.model.blockIdAt(before.startOffsetOf(blockId)));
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
    const model = this._body.getModel();
    if (!model) return Promise.resolve();
    markCommitStart();
    const change = model.withBody(body, this._body.lexBlocks, CONFIG.edit.diffMaxCells);
    if (!change.isChanged) {
      clearCommitMark();
      return Promise.resolve();
    }
    const idAtOffset = model.blockIdAt(offset);
    const id = newOffset === undefined ? idAtOffset : this._place.blockIdToHold(idAtOffset, change.model); // Why: The view can have moved since the caller chose the place (a slow regular expression), and a block that does not change needs no newOffset.
    const scroll = this._place.captureElementAnchor(this.markdownRenderer.getBlockElement(id));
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
    const isOfCurrent = change?.base === this._body.getModel() || change?.model === this._body.getModel();
    if (!change?.isChanged || !isOfCurrent) return Promise.resolve();
    void blockId; // Why: blockId is unused, because the table is identified by the plan (anchorBlockId).
    markCommitStart();
    return this._place.keepWaitingAnchor(() => this._applyUnit(change.base, change, null, change.anchorBlockId));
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
      scroll = known ? this._place.captureElementAnchor(this.markdownRenderer.getBlockElement(at.afterBlockId)) : null;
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
    const current = this._body.getModel();
    const recorded = this._body.lastUndoModel();
    if (!current || !recorded) return Promise.resolve();
    /** @purity non-pure */
    const record = () => this._body.moveUndoToRedo(current);
    return this._restoreModel(recorded, current, record);
  }

  /**
   * Spec: INV-48.
   * @purity non-pure
   */
  redoLastCommit(): Promise<void> {
    const current = this._body.getModel();
    const recorded = this._body.lastRedoModel();
    if (!current || !recorded) return Promise.resolve();
    /** @purity non-pure */
    const record = () => this._body.moveRedoToUndo(current);
    return this._restoreModel(recorded, current, record);
  }

  // Section: non-pure: internals

  /** @purity non-pure */
  _takeFirst(before: MarkdownBlockModel, change: BlockChange) {
    if (!change.isChanged) return;
    this._body.takeChange(change);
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

  /**
   * Spec: INV-48, INV-42, INV-46.
   * Summary: The method shall make a recorded model current again (Undo or Redo), numbered from the current counter so no id comes back, with the partial render.
   * Summary: The anchor shall be the first block that comes back, or, when only blocks go, the block that now takes the place of the first one gone, or, for a replace, the block of _heldPairNow.
   * @param left - the record of the model that goes, for the way back
   * @param record - moves the two models between the records, once the body is the recorded one
   * @purity non-pure
   */
  _restoreModel(recorded: MarkdownBlockModel, left: MarkdownBlockModel, record: () => void): Promise<void> {
    const current = this._body.getModel() as MarkdownBlockModel;
    const restored = this._body.renumbered(recorded);
    const restoredBlocks = restored.getBlocks();
    const pair = this._heldPairs.get(recorded);
    if (pair) {
      const [shownId, comingId] = this._heldPairNow(pair, current, restored);
      this._heldPairs.set(left, [comingId, shownId]);
      const scroll = this._place.captureElementAnchor(this.markdownRenderer.getBlockElement(shownId) ?? this.markdownRenderer.getBlockElement(comingId));
      return this._applyChange(current, { model: restored, isChanged: true, anchorBlockId: comingId }, { scroll, anchorBlockId: comingId, record, force: true });
    }
    const currentBlocks = current.getBlocks();
    const currentIds = new Set(currentBlocks.map((block) => block.id));
    let index = restoredBlocks.findIndex((block) => !currentIds.has(block.id));
    if (index < 0) {
      const restoredIds = new Set(restoredBlocks.map((block) => block.id));
      const removed = currentBlocks.findIndex((block) => !restoredIds.has(block.id));
      index = Math.min(Math.max(removed, 0), restoredBlocks.length - 1);
    }
    const anchorBlockId = restoredBlocks.length === 0 ? null : restoredBlocks[index].id;
    let element = null;
    if (anchorBlockId !== null) {
      element = this.markdownRenderer.getBlockElement(anchorBlockId);
      if (!element) {
        const same = currentBlocks[index];
        element = same ? this.markdownRenderer.getBlockElement(same.id) : null;
      }
    }
    const scroll = this._place.captureElementAnchor(element);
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
  _applyUnit(before: MarkdownBlockModel, change: BlockChange, scroll: CapturedAnchor | null, anchorBlockId: number | null, closeEditor?: () => void): Promise<void> {
    if (this._body.getModel() === change.model) return this._applyChange(before, change, { scroll, anchorBlockId, closeEditor, record: () => this._body.record(before) });
    const whole = { ...change, body: change.body ?? change.model.toBody() }; // Why: What can throw comes before the record.
    this._body.record(before);
    return this._applyChange(before, whole, { scroll, anchorBlockId, closeEditor });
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
    { scroll, anchorBlockId, record, force = false, closeEditor }: { scroll: CapturedAnchor | null; anchorBlockId: number | null; record?: () => void; force?: boolean; closeEditor?: () => void },
  ): Promise<void> {
    this._unfinished = null; // Why: It holds a model, which the page would keep in memory.
    if (this._body.getModel() !== change.model) this._body.takeChange(change);
    const errors = attemptEach([
      () => this._place.waitWith(scroll, anchorBlockId),
      () => record?.(),
      () => closeEditor?.(),
      () => this.state.setMarkdownText(this._body.getBody()),
      () => this._place.letGoOfPlace(),
      () => this._listener?.onModelChanged(change),
      () => this._rendering.noticeWholeDocument(before, change.model),
    ]);
    const rendering = this._rendering.drawChange(force, anchorBlockId);
    throwFirst(errors, "a change of the document");
    return rendering;
  }
}

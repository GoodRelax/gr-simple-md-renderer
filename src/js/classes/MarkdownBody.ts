import MarkdownBlockModel from "./MarkdownBlockModel.ts";
import type { BlockChange, BlockLexer } from "./MarkdownBlockModel.ts";

/** Summary: The type shall hold a body with the session it belongs to and its model, made before it takes the place of the document shown. */
export type NewDocument = { documentId: number | null; body: string; model: MarkdownBlockModel; nextBlockId: number };

/** Summary: The type shall hold the document just taken, and the model before it. */
type TakenDocument = { next: NewDocument; previous: MarkdownBlockModel | null };

/**
 * Spec: 5.14.3, INV-47, INV-48.
 * Summary: The class shall hold the text of the Markdown document of now with its block model, and the records of undo and redo.
 * Why: The class only does what it is told and knows no order, so the order inside one change stands in one place, with who makes the change.
 */
export default class MarkdownBody {
  declare lexBlocks: BlockLexer;
  declare _undoMaxSteps: number;
  declare _currentModel: MarkdownBlockModel | null;
  declare _currentBody: string;
  declare _bodyRevision: number;
  declare _currentDocumentId: number | null;
  declare _taken: TakenDocument | null;
  declare _undoModels: MarkdownBlockModel[];
  declare _redoModels: MarkdownBlockModel[];
  declare _generation: number;
  declare _nextBlockId: number;

  /**
   * @param lexBlocks - reads a text into blocks, the same way for every model
   * @param undoMaxSteps - how many changes the undo record keeps
   * @purity non-pure
   */
  constructor(lexBlocks: BlockLexer, undoMaxSteps: number) {
    this.lexBlocks = lexBlocks;
    this._undoMaxSteps = undoMaxSteps;
    this._currentModel = null;
    this._currentBody = ""; // Summary: The field shall hold the body of _currentModel, joined once and set wherever that is set (5.16.5).
    this._bodyRevision = 0; // Summary: The field shall go up with each new body, so that another part can tell with one comparison whether its copy is of the body now (INV-47).
    this._currentDocumentId = null; // Summary: The field shall hold the id of the DocumentSession that the body belongs to (INV-55), or null without one.
    this._taken = null; // Summary: The field shall hold the document just taken (takeDocument) until its full render is asked for, and the model before it.
    this._undoModels = []; // Summary: The field shall hold the undo record, the models before each unit, oldest first (INV-48).
    this._redoModels = []; // Summary: The field shall hold the redo record, the models an undo left, oldest first.
    this._generation = 0; // Summary: The field shall hold a number that goes up when the document is rebuilt or dropped.
    this._nextBlockId = 1; // Summary: The field shall hold the app-wide block id counter, which never goes back.
  }

  // Section: semi-pure-mutable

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

  /**
   * Spec: INV-47.
   * @returns a number that goes up when the document is rebuilt or dropped, so that work asked for an older document can be told from work for this one
   * @purity semi-pure-mutable
   */
  getGeneration(): number {
    return this._generation;
  }

  /**
   * Spec: INV-48.
   * @purity semi-pure-mutable
   */
  lastUndoModel(): MarkdownBlockModel | null {
    return this._undoModels.at(-1) ?? null;
  }

  /**
   * Spec: INV-48.
   * @purity semi-pure-mutable
   */
  lastRedoModel(): MarkdownBlockModel | null {
    return this._redoModels.at(-1) ?? null;
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall return a recorded model numbered from the counter of now, so that no id comes back.
   * @purity semi-pure-mutable
   */
  renumbered(model: MarkdownBlockModel): MarkdownBlockModel {
    return model.withNextBlockId(this._nextBlockId);
  }

  /**
   * @returns the body of the document just taken, or null when its full render was asked for already
   * @purity semi-pure-mutable
   */
  takenBody(): string | null {
    return this._taken?.next.body ?? null;
  }

  /**
   * Spec: INV-55, 5.14.11.
   * Summary: The method shall make the model of a new body, and change nothing yet.
   * @param documentId - of the session the body belongs to
   * @purity semi-pure-mutable
   */
  prepareDocument(body: string, documentId: number | null): NewDocument {
    const model = MarkdownBlockModel.fromBody(body, this.lexBlocks, this._nextBlockId);
    return { documentId, body, model, nextBlockId: model.getNextBlockId() };
  }

  // Section: non-pure

  /**
   * Spec: INV-55, INV-47, 5.14.11.
   * Summary: The method shall put a prepared document, or none (null), in the place of the current one: the body, its model, the id of its session, empty undo and redo records and a new generation.
   * Why: The caller changes the session right beside it, so the two must change together; nothing here is called, so nothing can throw between them.
   * @purity non-pure
   */
  takeDocument(next: NewDocument | null) {
    this._taken = next && { next, previous: this._currentModel };
    this._generation++;
    this._undoModels = [];
    this._redoModels = [];
    this._currentDocumentId = next?.documentId ?? null;
    this._bodyRevision = (next?.body ?? "") === this._currentBody ? this._bodyRevision : this._bodyRevision + 1; // Why: The code view leaves the document twice, and a copy of the same body is not old.
    this._currentBody = next?.body ?? "";
    this._currentModel = next?.model ?? null;
    this._nextBlockId = next && next.nextBlockId > this._nextBlockId ? next.nextBlockId : this._nextBlockId;
  }

  /**
   * Summary: The method shall hand out the document just taken once.
   * Why: It holds a model, which the page would keep in memory.
   * @purity non-pure
   */
  letGoOfTaken(): TakenDocument | null {
    const taken = this._taken;
    this._taken = null;
    return taken;
  }

  /**
   * Spec: INV-47.
   * Summary: The method shall put the body and the model of a change in the place of the ones now.
   * Why: The body is joined before the first assignment, so an error leaves the old body with the old model.
   * @purity non-pure
   */
  takeChange(change: BlockChange) {
    const body = change.body ?? change.model.toBody();
    this._nextBlockId = Math.max(this._nextBlockId, change.model.getNextBlockId());
    this._currentBody = body;
    this._bodyRevision++;
    this._currentModel = change.model;
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall record a new change of the model: the model before it goes on the undo record (the oldest beyond undoMaxSteps goes) and the redo record is emptied.
   * Why: A model holds no joined body text (1 MB each for a 1 MB document); it shares the blocks with the models around it.
   * @purity non-pure
   */
  record(before: MarkdownBlockModel) {
    this._undoModels.push(before);
    const extra = this._undoModels.length - this._undoMaxSteps;
    if (extra > 0) this._undoModels.splice(0, extra);
    this._redoModels = [];
  }

  /**
   * Spec: INV-48, INV-151 (3).
   * Why: Preparing the replacement history before taking the body keeps both intact if preparation throws.
   * @purity non-pure
   */
  takeChangeWithHistory(change: BlockChange, previous: readonly MarkdownBlockModel[]) {
    const history = this._undoModels.concat(previous);
    const kept = history.slice(Math.max(0, history.length - this._undoMaxSteps));
    this.takeChange(change);
    this._undoModels = kept;
    this._redoModels = [];
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall move the last model of the undo record away, and put the model that goes on the redo record.
   * @purity non-pure
   */
  moveUndoToRedo(current: MarkdownBlockModel) {
    this._undoModels.pop();
    this._redoModels.push(current);
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall move the last model of the redo record away, and put the model that goes on the undo record.
   * @purity non-pure
   */
  moveRedoToUndo(current: MarkdownBlockModel) {
    this._redoModels.pop();
    this._undoModels.push(current);
  }
}

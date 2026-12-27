import { cell, row } from "../stateTable.ts";
import type { TableEntry } from "../stateTable.ts";

const SAVE_OPERATION_STATES = ["idle", "preparing", "writingFile"];
/** @purity pure */
const saving = (...cells: (TableEntry | null)[]) => row(SAVE_OPERATION_STATES, cells);

export type SaveOperationState = "idle" | "preparing" | "writingFile";

export type SaveStart = "saveRequested" | "saveAsRequested";

/** Summary: The type shall be how a save ended: written, downloaded, failed, or left without writing. */
export type SaveEnd = "fileWritten" | "downloadStarted" | "writeFailed" | "saveCanceled";

/**
 * Spec: 11-e, INV-54, INV-58.
 * Why: Only the save in progress is a state; "unsaved" is derived (CheckUnsavedText.isUnsaved).
 * Why: A save can also end while it is prepared, so it never stays in progress.
 * Why: The cells hold no action, because what follows an event differs between the two kinds of documents, and 11-e writes it for each.
 */
export const saveOperationStateMachine = Object.freeze({
  saveRequested: saving(cell("preparing", [])),
  saveAsRequested: saving(cell("preparing", [])),
  editsCommitted: saving(null, cell("writingFile", [])),
  fileWritten: saving(null, null, cell("idle", [])),
  downloadStarted: saving(null, null, cell("idle", [])),
  writeFailed: saving(null, cell("idle", []), cell("idle", [])),
  saveCanceled: saving(null, cell("idle", []), cell("idle", [])),
  replaceRequested: saving(null, cell("preparing", []), cell("writingFile", [])),
});

/**
 * Spec: 11-e, INV-54, INV-58, INV-90 (1).
 * Summary: The class shall let one save go on at a time, of the Markdown and of the code document alike.
 * Why: No other document can come while a save goes on (INV-54), so the two kinds of documents never save at once and share one state.
 */
export default class RunOneSave {
  declare _currentSaveOperationState: SaveOperationState;
  declare _stateListeners: ((state: SaveOperationState) => void)[];

  /** @purity non-pure */
  constructor() {
    this._currentSaveOperationState = "idle";
    this._stateListeners = [];
  }

  // Section: semi-pure-mutable

  /** @purity semi-pure-mutable */
  get currentSaveOperationState(): SaveOperationState {
    return this._currentSaveOperationState;
  }

  /**
   * Spec: INV-54.
   * @purity semi-pure-mutable
   */
  isSaving(): boolean {
    return saveOperationStateMachine.replaceRequested[this._currentSaveOperationState] !== null;
  }

  // Section: non-pure

  /**
   * Spec: 11-e, INV-54.
   * Summary: The method shall add a listener that hears each new state at once, while dispatch() runs, in the order in which the listeners came.
   * Why: A part that must know within a press whether a save goes on cannot wait for its turn in the queue (EventTurn), and asking the state from outside is no event.
   * Why: A listener only remembers what it hears, because an error in it would reach the save.
   * @purity non-pure
   */
  listenToSaveState(listener: (state: SaveOperationState) => void) {
    this._stateListeners.push(listener);
  }

  /**
   * Summary: The method shall go to the state that the event leads to, and tell the listeners when it is another one.
   * @purity non-pure
   * @returns false: the state ignores the event, so the caller does nothing for it
   */
  dispatch(event: SaveStart | "editsCommitted" | SaveEnd | "replaceRequested"): boolean {
    const next = saveOperationStateMachine[event][this._currentSaveOperationState] as { to: SaveOperationState } | null;
    if (!next) return false;
    if (next.to === this._currentSaveOperationState) return true;
    this._currentSaveOperationState = next.to;
    for (const listener of this._stateListeners) listener(next.to);
    return true;
  }
}

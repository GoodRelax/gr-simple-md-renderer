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
 * Why: Only the save in progress is a state; "unsaved" is derived (UnsavedMark.isDirty).
 * Why: A save can also end while it is prepared, so it never stays in progress.
 */
export const saveOperationStateMachine = Object.freeze({
  saveRequested: saving(cell("preparing", ["prepareSave"])),
  saveAsRequested: saving(cell("preparing", ["prepareSave"])),
  editsCommitted: saving(null, cell("writingFile", ["startWriting"])),
  fileWritten: saving(null, null, cell("idle", ["applyOutcomeIfSameDocument", "refreshDirtyMark", "showSavedToast"])),
  downloadStarted: saving(null, null, cell("idle", ["showDownloadStartedToast"])),
  writeFailed: saving(null, cell("idle", ["showErrorToast"]), cell("idle", ["showErrorToast"])),
  saveCanceled: saving(null, cell("idle", []), cell("idle", [])),
  replaceRequested: saving(null, cell("preparing", ["rejectReplace", "showSavingToast"]), cell("writingFile", ["rejectReplace", "showSavingToast"])),
});

/**
 * Spec: 11-e, INV-54, INV-58, INV-90 (1).
 * Summary: The class shall let one save go on at a time, of the Markdown and of the code document alike.
 * Why: No other document can come while a save goes on (INV-54), so the two kinds of documents never save at once and share one state.
 */
export default class RunOneSave {
  declare _currentSaveOperationState: SaveOperationState;

  /** @purity non-pure */
  constructor() {
    this._currentSaveOperationState = "idle";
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
   * Summary: The method shall go to the state that the event leads to.
   * @purity non-pure
   * @returns false: the state ignores the event, so the caller does nothing for it
   */
  dispatch(event: SaveStart | "editsCommitted" | SaveEnd | "replaceRequested"): boolean {
    const next = saveOperationStateMachine[event][this._currentSaveOperationState] as { to: string } | null;
    if (!next) return false;
    this._currentSaveOperationState = next.to as SaveOperationState;
    return true;
  }
}

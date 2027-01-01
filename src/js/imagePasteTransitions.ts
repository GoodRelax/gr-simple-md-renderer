import { cell, row } from "./stateTable.ts";

const states = ["idle", "preparing"];
export type ImagePasteState = "idle" | "preparing";

/** Spec: INV-151 (2). */
export const imagePasteStateMachine = Object.freeze({
  imagePasted: row(states, [cell("preparing", ["preparePicture"]), cell("preparing", ["tellBusy"])]),
  imagePrepared: row(states, [null, cell("idle", ["sendPicture"], "isCurrentRequest")]),
  imagePreparationFailed: row(states, [null, cell("idle", ["sendReadFailure"], "isCurrentRequest")]),
  pasteTargetLeft: row(states, [null, cell("idle", ["cancelPreparation"])]),
});

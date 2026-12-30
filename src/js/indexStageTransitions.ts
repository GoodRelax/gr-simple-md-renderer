// Spec: 11-q.

import { cell, row } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";

export type IndexStageState = "unavailable" | "off" | "full" | "current";

const states: IndexStageState[] = ["unavailable", "off", "full", "current"];
/** @purity pure */
const stage = (...cells: (TableEntry | null)[]) => row(states, cells);

const close = cell("off", ["stopFollowing", "hidePanel"]);
// Why: The screen comes first, because what failed can fail once more.
const stepFailed = cell("off", ["hidePanel", "stopFollowing", "forgetList"]);
const syncFull = cell("full", ["askSync"]);
const syncCurrent = cell("current", ["askSync"]);

export const indexStageStateMachine = Object.freeze({
  stageAdvanceRequested: stage(null, cell("full", ["buildList", "showPanel", "watchPreview", "startFollowing", "syncPager"]), cell("current", ["forgetList", "showCurrentLine", "syncPager"]), close),
  closeRequested: stage(null, null, cell("off", ["forgetList", ...close.actions]), close),
  indexBecameUnavailable: stage(null, cell("unavailable", ["forgetOutline"]), cell("unavailable", ["forgetList", ...close.actions, "forgetOutline"]), cell("unavailable", [...close.actions, "forgetOutline"])),
  indexBecameAvailable: stage(cell("off", []), null, null, null),
  outlineReplaced: stage(cell("unavailable", ["keepOutline"]), cell("off", ["keepOutline"]), cell("full", ["keepOutline", "buildList", "watchPreview", "askSync"]), cell("current", ["keepOutline", "askSync"])),
  codeTextChanged: stage(null, cell("off", ["forgetPlaces"]), cell("full", ["forgetPlaces", "buildList", "askSync"]), cell("current", ["forgetPlaces", "askSync"])),
  layoutChanged: stage(null, null, syncFull, syncCurrent),
  stepFailed: stage(cell("unavailable", ["hidePanel"]), cell("off", ["hidePanel"]), stepFailed, stepFailed),
  headingPaged: stage(null, null, cell("full", ["markEntryToReveal", "askSync"]), syncCurrent),
});

export type IndexStageInput = keyof typeof indexStageStateMachine;

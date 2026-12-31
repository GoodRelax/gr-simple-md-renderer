// Spec: 11-x.

import { cell, choice, row, UNEXPECTED } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";

const IDLE = "idle";
const COMMIT = "awaitingCommit";
const SEARCH = "searching";
const COMPUTE = "computing";
const WRITE_COMMIT = "awaitingWriteCommit";
const REDRAW = "awaitingRedraw";
const NEXT = "findingNextMatch";

const states = [IDLE, COMMIT, SEARCH, COMPUTE, WRITE_COMMIT, REDRAW, NEXT] as const;
export type FindReplaceState = typeof states[number];

/** @purity semi-pure-immutable */
const replaceRow = (...cells: (TableEntry | null)[]) => row([...states], cells);

const start = ["takePress", "commitOpenEdits"];
const repeat = cell(COMMIT, start, "isPlainPress");
const count = cell(IDLE, ["showCount"]);
const stale = cell(IDLE, ["leaveStale"]);
const write = cell(REDRAW, ["writeText"]);
const done = cell(IDLE, []);
const drop = cell(IDLE, ["dropWork"]);
const restartStep = cell(IDLE, ["dropWork", "navigateMatches"], "isSearchStale");
const plainStep = (state: FindReplaceState) => cell(state, ["queueStep"], "isPlainPress");
const changed = replaceRow(null, drop, drop, drop, drop, done, drop);

/** Spec: 11-x. */
export const findReplaceStateMachine = Object.freeze({
  replacePressed: replaceRow(cell(COMMIT, start, "canReplace"), null, null, null, null, repeat, repeat),
  editsCommitted: replaceRow(null, cell(SEARCH, ["findMatches"]), UNEXPECTED, UNEXPECTED,
    choice(cell(REDRAW, ["writeText"], "isPlaceCurrent"), stale)),
  commitRefused: replaceRow(null, cell(IDLE, ["leaveStaleIfUnsearched"]), UNEXPECTED, UNEXPECTED, count),
  matchesFound: replaceRow(null, null, choice(
    cell(COMPUTE, ["computeReplacement"], "hasMatchToReplace"),
    cell(IDLE, ["goToFirstMatch"], "hasOnlyNextMatch"),
    count,
  ), null, null, null, cell(IDLE, ["goToNextMatch"])),
  searchStopped: replaceRow(null, null, count, null, null, null, count),
  replacementComputed: replaceRow(null, null, null, choice(
    cell(IDLE, ["leaveStale"], "isPlaceChanged"),
    cell(WRITE_COMMIT, ["commitOpenEdits"], "isPlaceCurrent&&isCommitDue"),
    write,
  )),
  computingStopped: replaceRow(null, null, null, cell(IDLE, ["tellReplaceStopped", "showCount"])),
  replacedTextDrawn: replaceRow(null, null, null, null, null,
    choice(cell(NEXT, ["findMatches"], "isMoveDue"), done)),
  stepPressed: replaceRow(cell(IDLE, ["queueStep"]),
    plainStep(COMMIT), plainStep(SEARCH), plainStep(COMPUTE), plainStep(WRITE_COMMIT), plainStep(REDRAW), plainStep(NEXT)),
  stepRequested: replaceRow(cell(IDLE, ["navigateMatches"]),
    restartStep, restartStep, restartStep, restartStep, restartStep, restartStep),
  findChanged: changed,
  documentReplaced: changed,
  stepFailed: replaceRow(null, drop, drop, drop, drop, drop, drop),
});

export type FindReplaceInput = keyof typeof findReplaceStateMachine;

import { describe, it, expect } from "vitest";
import RunOneSave, { saveOperationStateMachine } from "../js/classes/RunOneSave.ts";
import type { SaveOperationState } from "../js/classes/RunOneSave.ts";

// Spec: 11-e, INV-54, INV-58.

type SaveEvent = Parameters<RunOneSave["dispatch"]>[0];

const PATHS: Record<SaveOperationState, SaveEvent[]> = { idle: [], preparing: ["saveRequested"], writingFile: ["saveRequested", "editsCommitted"] };

/** Summary: The table shall hold the state after each event, or null for an event that the state ignores. */
const NEXT: Record<SaveEvent, Record<SaveOperationState, SaveOperationState | null>> = {
  saveRequested: { idle: "preparing", preparing: null, writingFile: null },
  saveAsRequested: { idle: "preparing", preparing: null, writingFile: null },
  editsCommitted: { idle: null, preparing: "writingFile", writingFile: null },
  fileWritten: { idle: null, preparing: null, writingFile: "idle" },
  downloadStarted: { idle: null, preparing: null, writingFile: "idle" },
  writeFailed: { idle: null, preparing: "idle", writingFile: "idle" },
  saveCanceled: { idle: null, preparing: "idle", writingFile: "idle" },
  replaceRequested: { idle: null, preparing: "preparing", writingFile: "writingFile" },
};
const CELLS = Object.entries(NEXT).flatMap(([event, row]) => Object.entries(row).map(([state, next]) => [event, state, next] as [SaveEvent, SaveOperationState, SaveOperationState | null]));

/** Summary: The function shall return a save in the given state. */
function saveIn(state: SaveOperationState): RunOneSave {
  const oneSave = new RunOneSave();
  for (const event of PATHS[state]) expect(oneSave.dispatch(event)).toBe(true);
  expect(oneSave.currentSaveOperationState).toBe(state);
  return oneSave;
}

describe("RunOneSave (11-e)", () => {
  it.each(CELLS)("AT-SSM-10 should answer %s in %s with %s (null: ignored, and the caller does nothing)", (event, state, next) => {
    const oneSave = saveIn(state);
    expect(oneSave.dispatch(event)).toBe(next !== null);
    expect(oneSave.currentSaveOperationState).toBe(next ?? state);
  });

  it.each(["idle", "preparing", "writingFile"] as const)("AT-SSM-11 (INV-54) should tell in isSaving whether a replace is refused, which the table answers by staying in the state, for replaceRequested x %s", (state) => {
    const oneSave = saveIn(state);
    const entry = saveOperationStateMachine.replaceRequested[state] as { to: string } | null;
    expect(oneSave.isSaving()).toBe(state !== "idle");
    expect(entry?.to ?? null).toBe(state === "idle" ? null : state);
  });

  it("AT-SSM-12 (INV-54) should tell each new state to the listeners in the order in which they came, once the state is there and before dispatch returns", () => {
    const oneSave = new RunOneSave();
    const heard: string[] = [];
    for (const name of ["first", "second"]) oneSave.listenToSaveState((state) => heard.push(`${name} ${state} ${oneSave.currentSaveOperationState} ${oneSave.isSaving()}`));
    expect(heard).toEqual([]);
    const told = (event: SaveEvent) => (oneSave.dispatch(event), heard.splice(0));
    const both = (line: string) => [`first ${line}`, `second ${line}`];
    expect(told("saveRequested")).toEqual(both("preparing preparing true"));
    expect(told("editsCommitted")).toEqual(both("writingFile writingFile true"));
    expect(told("fileWritten")).toEqual(both("idle idle false"));
    expect(told("saveAsRequested")).toEqual(both("preparing preparing true"));
    expect(told("saveCanceled")).toEqual(both("idle idle false"));
  });

  it.each(CELLS)("AT-SSM-13 should tell the listeners of %s in %s only when the state becomes another one (%s)", (event, state, next) => {
    const oneSave = saveIn(state);
    const heard: SaveOperationState[] = [];
    oneSave.listenToSaveState((to) => heard.push(to));
    oneSave.dispatch(event);
    expect(heard).toEqual(next !== null && next !== state ? [next] : []);
  });
});

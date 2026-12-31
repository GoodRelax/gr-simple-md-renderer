// Spec: 11-g (2), INV-02, INV-81 (3).
// Summary: The module shall hold the state machine of the start of the page as data: what each event leads to while the libraries come, and what the PlantUML step does before and after they are settled.
// Why: That nothing is asked and nothing is sent before the libraries are settled is a promise to the user, so it stands with the use cases and not in the part that runs the libraries.
import { cell, choice, row } from "./stateTable.ts";
import type { StateTable, TableEntry } from "./stateTable.ts";

export const RECEIVING = "receiving";
const LOADING = "loading";
const ANSWERING = "answering";
export const SETTLED = "settled";

/** Spec: 11-g (2). */
export const PAGE_STARTUP_STATES = Object.freeze([RECEIVING, LOADING, ANSWERING, SETTLED]) as string[];
/** @purity pure */
const pageStartupRow = (...cells: (TableEntry | null)[]) => row(PAGE_STARTUP_STATES, cells);
const CORE_STARTED_ACTIONS = ["takeEarlyInput", "receiveEarlyInput", "requestIdleTurn"];

/** Spec: 11-g (2). */
export const pageStartupStateMachine: StateTable = Object.freeze({
  earlyInputArrived: pageStartupRow(cell(RECEIVING, ["keepLastInput"])), // Summary: The receiver shall do it (boot.ts), before the core runs.
  coreStarted: pageStartupRow(choice(cell(SETTLED, CORE_STARTED_ACTIONS, "areLibrariesSettled"), cell(LOADING, CORE_STARTED_ACTIONS))),
  librariesSettled: pageStartupRow(null, cell(ANSWERING, ["runWaitingPlantUml"])),
  plantUmlStepReached: pageStartupRow(
    null,
    cell(LOADING, ["holdPlantUml"]),
    choice(cell(ANSWERING, ["holdPlantUml"], "isConsentStep"), cell(ANSWERING, ["runPlantUmlStep"])),
    cell(SETTLED, ["runPlantUmlStep"]),
  ),
  waitingPlantUmlAnswered: pageStartupRow(null, null, cell(SETTLED, [])),
  blockReleased: pageStartupRow(null, null, null, cell(SETTLED, ["turnHeldPlantUmlToRender"])),
});

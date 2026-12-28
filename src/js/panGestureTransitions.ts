// Spec: 11-s.

import { cell, choice, row } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";

const states = ["idle", "pressed", "panning", "panned"];
const pan = (...cells: (TableEntry | null)[]) => row(states, cells);
const keepPress = cell("pressed", ["keepPress"]);
const finishPress = pan(
  null,
  cell("idle", ["forgetPress"]),
  cell("panned", ["showRestCursor", "forgetPress"]),
  null,
);

export const panGestureStateMachine = Object.freeze({
  scrollBoxPressed: pan(keepPress, keepPress, cell("pressed", ["showRestCursor", "keepPress"]), keepPress),
  otherPlacePressed: pan(null, null, null, cell("idle", [])),
  pointerMoved: pan(
    null,
    choice(cell("panning", ["showGrabCursor", "scrollBox"], "isBeyondThreshold")),
    cell("panning", ["scrollBox"]),
    null,
  ),
  pressEnded: finishPress,
  scrollBoxRemoved: finishPress,
  clickCame: pan(null, null, null, cell("panned", ["stopClick"])),
});

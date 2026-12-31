// Spec: 11-r.

import { cell, choice, row } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";

const states = ["unfitted", "fitted", "zoomed", "unfittedWithFocus"];
const zoom = (...cells: (TableEntry | null)[]) => row(states, cells);
const addTabStop = choice(cell("fitted", ["addTabStop"], "isFitLimited"));
const restoreTabStop = cell("unfitted", ["restoreTabStop"]);
const takeInput = cell("fitted", ["takeInput"]);
const removeZoom = cell("unfitted", ["removeFrame", "restoreTabStop"]);
const resetZoom = cell("fitted", ["takeInput", "removeFrame", "measureSize"]);
const removeImage = zoom(null, restoreTabStop, removeZoom, restoreTabStop);

export const imageZoomStateMachine = Object.freeze({
  sizeMeasured: zoom(
    addTabStop,
    choice(
      cell("unfittedWithFocus", ["leaveTabOrder"], "isFitFree&&isFocusKept"),
      cell("unfitted", ["restoreTabStop"], "isFitFree&&isFocusElsewhere"),
    ),
    null,
    addTabStop,
  ),
  zoomStepRequested: zoom(
    null,
    choice(cell("zoomed", ["takeInput", "addFrame", "applyStep"], "isStepChanged"), takeInput),
    choice(
      cell("fitted", ["takeInput", "removeFrame", "measureSize"], "isNextStepZero"),
      cell("zoomed", ["takeInput", "applyStep"], "isNextStepOther"),
      cell("zoomed", ["takeInput"]),
    ),
    null,
  ),
  zoomResetRequested: zoom(null, takeInput, resetZoom, null),
  focusLeft: zoom(null, null, null, restoreTabStop),
  imageRemoved: removeImage,
  zoomDisabled: removeImage,
});

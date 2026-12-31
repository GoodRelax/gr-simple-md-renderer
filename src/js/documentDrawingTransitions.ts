// Spec: 11-y, INV-121, INV-144.

import { cell, row, UNEXPECTED } from "./stateTable.ts";
import type { TableEntry } from "./stateTable.ts";

const STATES = ["nothingShown", "shown", "shownWithPagingBlocks", "redrawDue", "fullDrawFailed"] as const;
export type DocumentDrawingState = typeof STATES[number];

/** @purity semi-pure-immutable */
const drawingRow = (...cells: (TableEntry | null)[]) => row([...STATES], cells);

const shown = cell("shown", []);
const failed = cell("fullDrawFailed", []);
const due = cell("redrawDue", []);
const dropAndRedraw = cell("redrawDue", ["dropPagingBlocks"]);
const keep = cell("shownWithPagingBlocks", ["keepPagingBlocks"]);
const tell = cell("redrawDue", ["tellDrawFailed"]);
const tellFull = cell("fullDrawFailed", ["tellDrawFailed"]);
const left = cell("nothingShown", []);

/** Spec: 11-y. */
export const documentDrawingStateMachine = Object.freeze({
  documentDrawn: drawingRow(shown, shown, cell("shown", ["dropPagingBlocks"]), shown, shown),
  documentDrawFailed: drawingRow(failed, failed, cell("fullDrawFailed", ["dropPagingBlocks"]), failed, failed),
  documentRedrawFailed: drawingRow(null, null, null, null, tellFull),
  pagingBlocksDrawn: drawingRow(UNEXPECTED, keep, cell("shownWithPagingBlocks", ["addPagingBlocks"]), keep, UNEXPECTED),
  pagingDrawFailed: drawingRow(UNEXPECTED, due, dropAndRedraw, due, UNEXPECTED),
  changeDrawStarted: drawingRow(null, null, cell("shown", ["takePagingBlocks"]), null, null),
  changedBlocksDrawn: drawingRow(null, null, null, shown, null),
  changeDrawFailed: drawingRow(null, due, dropAndRedraw, due, null),
  changeRedrawFailed: drawingRow(cell("nothingShown", ["tellDrawFailed"]), tell, cell("redrawDue", ["dropPagingBlocks", "tellDrawFailed"]), tell, tellFull),
  documentLeft: drawingRow(null, left, cell("nothingShown", ["dropPagingBlocks"]), left, left),
});

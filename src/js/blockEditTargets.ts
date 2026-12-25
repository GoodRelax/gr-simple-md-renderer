// Spec: SC-22.
// Summary: The module shall hold what the events of the block editor point at.

import type { GapTarget } from "./classes/BlockGapInsert.ts";
import type { BlockRange } from "./classes/BlockRangeSelection.ts";
import type { TableOperation } from "./tableOperations.ts";

export type PlaceAnchor = { offsetTop: number } | null;

export type TappedPlace = { wrapper: Element; anchor: PlaceAnchor };

export type TextPlace = { count: number; isAfterSpace: boolean; lineOffset: number; index: number; text: string };

type EmptyTarget = { kind: "empty"; id?: undefined };

type NoneTarget = { kind: "none"; id?: undefined };

export type BlockTarget = {
  kind: "block";
  id: number;
  textPlace?: TextPlace | null;
  place?: TappedPlace | null;
  /** Summary: The caret shall go to the end of the first caretAfterLines lines. */
  caretAfterLines?: number;
};

export type CellTarget = {
  kind: "cell";
  id: number;
  row: number;
  col: number;
  caret?: { x: number; y: number; top?: number | null } | null;
  selectsAll?: boolean;
  place?: TappedPlace | null;
};

export type TableSourceTarget = { kind: "tableSource"; id: number; place?: TappedPlace | null };

export type TableMarginTarget = { kind: "tableMargin"; id: number };

export type InsertTarget = { kind: "insert"; raw: string; opens: "cell" | "source" | "none"; id?: undefined };

/** Summary: The target shall be an inserted block that opens nothing and is only brought into view. */
export type ShowOnlyTarget = { kind: "showOnly"; id: number };

/** Summary: The target shall carry the copy event when the browser started the copy, so that the source goes into it. */
type RangeTarget = BlockRange & { id?: undefined; copyEvent?: ClipboardEvent };

export type TableOperationTarget = { op: TableOperation; kind?: undefined; id?: undefined };

export type FormatTarget = { kind: "format"; command: "bold" | "italic"; id?: undefined };

export type BlockEditTarget =
  | EmptyTarget
  | NoneTarget
  | BlockTarget
  | CellTarget
  | TableSourceTarget
  | TableMarginTarget
  | GapTarget & { id?: undefined }
  | InsertTarget
  | ShowOnlyTarget
  | RangeTarget
  | FormatTarget
  | TableOperationTarget;

/**
 * Spec: INV-52.
 * Summary: The function shall return the target of insertedBlockRendered: the first cell with its text selected, the source with the caret at the end of its second line, or a block that is only shown.
 * @purity pure
 */
export function insertedTarget(id: number, opens: InsertTarget["opens"]): BlockEditTarget {
  if (opens === "none") return { kind: "showOnly", id };
  return opens === "cell" ? { kind: "cell", id, row: 0, col: 0, caret: null, selectsAll: true } : { kind: "block", id, caretAfterLines: 2 };
}

/** @purity pure */
export function isSameLinkTarget(
  a: Readonly<object> | null,
  b: Readonly<object> | null,
): boolean {
  if (!a || !b) return false;
  const keys = ["kind", "blockId", "row", "col", "generation", "start", "end"];
  return keys.every((k) => (a as Record<string, unknown>)[k] === (b as Record<string, unknown>)[k]);
}

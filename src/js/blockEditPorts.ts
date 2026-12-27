// Spec: 3.1, 3.2, SC-22, 5.16.7.
// Summary: The module shall hold what the events of the block editor point at, types only.
// Why: The use cases of the block editor name what they need in their own words, so their code imports no part of the screen.

import type { DrawnBlock } from "./renderingPorts.ts";
import type { TableOperation } from "./tableOperations.ts";

export type PlaceAnchor = { offsetTop: number } | null;

export type TappedPlace = { wrapper: DrawnBlock; anchor: PlaceAnchor };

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

/** Summary: A null afterBlockId shall mean the start of the document, and a null beforeBlockId its end. */
export type GapTarget = { kind: "gap"; afterBlockId: number | null; beforeBlockId: number | null };

export type InsertTarget = { kind: "insert"; raw: string; opens: "cell" | "source" | "none"; id?: undefined };

/** Summary: The target shall be an inserted block that opens nothing and is only brought into view. */
export type ShowOnlyTarget = { kind: "showOnly"; id: number };

/** Summary: The type shall hold the top-level blocks a selection touches, by id. */
export type BlockRange = { kind: "blockRange"; firstId: number; lastId: number };

/** Summary: The target shall carry the copy event, which only the clipboard's part looks into, when the browser started the copy, so that the source goes into it. */
type RangeTarget = BlockRange & { id?: undefined; copyEvent?: object };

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

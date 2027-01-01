// Spec: 3.1, 3.2, SC-22, 5.16.7.
// Summary: The module shall hold what the events of the block editor point at, and what the block editor asks of the parts around it, types only.
// Why: The use cases of the block editor name what they need in their own words, so their code imports no part of the screen.

import type { CapturedAnchor } from "./classes/KeepReadingPlace.ts";
import type { LeafTableReader, Lexer, TextEdit } from "./classes/MarkdownTextOps.ts";
import type OpenedBlock from "./classes/OpenedBlock.ts";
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

export type EmbeddedImageOutcome = { canApply: boolean; run: () => void };
export type PicturePreparationFailure = "unreadable" | "tooLarge";

type EmbeddedImageTarget = {
  kind: "embeddedImage";
  id?: undefined;
  prepare: () => EmbeddedImageOutcome;
  outcome: EmbeddedImageOutcome | null;
};
type PictureFailureTarget = {
  kind: "pictureFailure";
  id?: undefined;
  isCurrent: () => boolean;
  reason: PicturePreparationFailure;
};
type PictureGuidanceTarget = { kind: "pictureGuidance"; id?: undefined; preventPaste: () => void };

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
  | EmbeddedImageTarget
  | PictureFailureTarget
  | PictureGuidanceTarget
  | TableOperationTarget;

/** Summary: The type shall hold what a format and a line break of a text are worked out with. */
export type TextEditContext = { lexBlocks: Lexer; lexInline: Lexer; leafTableOf: LeafTableReader; colors: string[] };

/** Summary: The type shall hold a line of an open text: its top from the top of the block, and the offset of its caret. */
export type CaretLine = { offset: number; sourceOffset: number };

/** Summary: The type shall hold where an open text and its caret's line are on screen, null for what has no place yet or could not be measured. */
export type OpenTextPlace = { anchor: CapturedAnchor | null; line: CaretLine | null };

/**
 * Spec: INV-50, INV-69.
 * Summary: The type shall hold what a text entry gets when it opens.
 * @param onTextEdited - the text changed, in any way
 * @param onTyped - the user changed the text, and the entry has its new size
 */
export type BlockTextEntryNeeds = {
  readonly context: TextEditContext;
  readonly isHuge: () => boolean;
  readonly onTextEdited: () => void;
  readonly onTyped: () => void;
  readonly onEscape: () => void;
};

/**
 * Spec: 5.16.7, 5.14.6.
 * Summary: The port shall let one open block's text be read, changed and closed.
 * @param letTypeIn - lets the user type, with the caret where the target wants it
 * @param replaceText - puts a changed text in, so that the user can take it back by a key
 * @param stopListening - comes before the closing steps
 * @param closingSteps - gives the steps that take the entry away, and changes nothing itself
 */
export type BlockTextEntryPort = {
  readSelection(): TextEdit;
  isComposing(): boolean;
  shownElement(): object;
  letTypeIn(): void;
  replaceText(edit: TextEdit): void;
  moveCaret(offset: number): void;
  measurePlace(): OpenTextPlace;
  keepCaretLine(line: CaretLine, anchor: CapturedAnchor): void;
  stopListening(): void;
  closingSteps(): (() => void)[];
};

/** Summary: The function shall put a text entry for the block on the page, or return null when the block is not on the page. */
export type OpenBlockTextEntry = (target: BlockEditTarget, block: OpenedBlock, tapped: TappedPlace | null, needs: BlockTextEntryNeeds) => BlockTextEntryPort | null;

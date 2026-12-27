// Spec: 11-c, INV-29, INV-30, INV-57, INV-74.
// Summary: The module shall tell which event of the block editor (11-c) a tap, a double click and a button of the block range stand for.
import type { BlockEditTarget } from "./blockEditPorts.ts";

// Spec: INV-57.
// Summary: The map shall give the event that opens what was double-clicked, by the kind of the target; a kind that is not here opens nothing.
const DOUBLE_CLICK_EVENTS: Readonly<Record<string, string | undefined>> = { cell: "cellTapped", block: "blockTapped", empty: "blockTapped" };
// Spec: INV-74.
const RANGE_EVENTS: Readonly<Record<string, string>> = { delete: "blockRangeDeleteRequested", cut: "blockRangeCutRequested", copy: "blockRangeCopyRequested" };

/**
 * Spec: INV-29, INV-30.
 * Summary: whileEditing shall name a touch tap outside the open editor or cell, which commits there.
 * @purity pure
 */
export function matchTapToEditEvent(target: BlockEditTarget, whileEditing: boolean): string | null {
  switch (target.kind) {
    case "cell":
      return "cellTapped";
    case "tableSource":
      return "tableSourceTapped";
    case "tableMargin":
      return whileEditing ? "pointerPressedOutside" : null; // Why: Rulings W6 / M1 decided that a table's margin opens nothing.
    default:
      return whileEditing ? "otherBlockTapped" : "blockTapped";
  }
}

/**
 * Spec: INV-57.
 * @purity pure
 */
export function matchDoubleClickToEditEvent(target: BlockEditTarget | null): string | null {
  return DOUBLE_CLICK_EVENTS[target?.kind ?? ""] ?? null;
}

/**
 * Spec: INV-74.
 * @purity pure
 */
export function matchRangeActionToEditEvent(action: string): string {
  return RANGE_EVENTS[action];
}

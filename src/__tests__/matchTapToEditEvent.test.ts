import { describe, it, expect } from "vitest";
import { matchDoubleClickToEditEvent, matchRangeActionToEditEvent, matchTapToEditEvent } from "../js/matchTapToEditEvent.ts";
import { blockEditStateMachine } from "../js/blockEditTransitions.ts";
import type { BlockEditTarget } from "../js/blockEditPorts.ts";

// Spec: 11-c, INV-29, INV-30, INV-57, INV-74.

const TARGETS: Record<string, BlockEditTarget> = {
  block: { kind: "block", id: 1 },
  cell: { kind: "cell", id: 1, row: 0, col: 0 },
  tableSource: { kind: "tableSource", id: 1 },
  tableMargin: { kind: "tableMargin", id: 1 },
  empty: { kind: "empty" },
  none: { kind: "none" },
};

describe("the event that a press stands for", () => {
  it.each([
    ["block", "blockTapped", "otherBlockTapped"],
    ["empty", "blockTapped", "otherBlockTapped"],
    ["cell", "cellTapped", "cellTapped"],
    ["tableSource", "tableSourceTapped", "tableSourceTapped"],
    ["tableMargin", null, "pointerPressedOutside"],
  ])("AT-TPE-01 should give for a tap on %s %s, and while something is edited %s", (kind, event, eventWhileEditing) => {
    expect([matchTapToEditEvent(TARGETS[kind], false), matchTapToEditEvent(TARGETS[kind], true)]).toEqual([event, eventWhileEditing]);
  });

  it.each([
    ["block", "blockTapped"],
    ["empty", "blockTapped"],
    ["cell", "cellTapped"],
    ["tableSource", null],
    ["tableMargin", null],
    ["none", null],
  ])("AT-TPE-02 should give for a double click on %s %s", (kind, event) => {
    expect(matchDoubleClickToEditEvent(TARGETS[kind])).toBe(event);
    expect(matchDoubleClickToEditEvent(null)).toBeNull();
  });

  it("AT-TPE-03 should give only events that the block editor knows", () => {
    const events = Object.values(TARGETS).flatMap((target) => [matchTapToEditEvent(target, false), matchTapToEditEvent(target, true), matchDoubleClickToEditEvent(target)]);
    const all = [...events, ...["delete", "cut", "copy"].map(matchRangeActionToEditEvent)].filter((event) => event !== null);
    expect(all.filter((event) => !(event in blockEditStateMachine))).toEqual([]);
    expect(all).toContain("blockRangeCutRequested");
  });
});

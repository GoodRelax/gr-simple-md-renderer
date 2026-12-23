import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { blockEditStateMachine } from "../js/classes/BlockEditController.ts";
import { CONFIG } from "../js/config.ts";
import { setupEdit, drawn, flush } from "./helpers/editStack.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { pointer, tap, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { Transition } from "../js/stateTable.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type { Mock } from "vitest";
import type { BlockEditTarget } from "../js/classes/BlockEditController.ts";

// Spec 11-c: every cell of the 33 x 6 table (AT-BSM-01..18, AT-BSM-19..25
// for the table cells, AT-BSM-26..27 for the inserts, AT-BSM-28 Redo,
// AT-BSM-29 the gap insert, AT-BSM-30..32 the block range, AT-BSM-33 the
// replace of Search (INV-80), AT-BSM-34 the empty block after its render,
// AT-BSM-35..36 the text of #editor; 05, 20 and 22 are the taps with
// unrendered text in #editor; 15 is the
// definition check). The state is judged
// from outside only:
//   browsingPreview = a tap on a block opens nothing
//   editModeIdle    = not editing, and a tap on a block opens it
//   editingBlock    = a block editor is open
//   editingCell     = a table cell is open (isEditingCell())
//   ...WithUnrenderedEditor = as browsingPreview and editModeIdle, but the
//                     double click and the tap ask to render #editor first
// Events that come from UIController (palette toggles, save, reload, clear,
// code view, full render, #editor focus) are dispatched at the controller's
// entry point here; their UI stimuli are tested with UIController (unit f).

const DOC = "# Title\n\nHello world.\n\nSecond para.\n\n| A | B |\n| --- | --- |\n| x | y |\n";
const B = "browsingPreview";
const I = "editModeIdle";
const E = "editingBlock";
const C = "editingCell";
const BU = "browsingWithUnrenderedEditor";
const IU = "editModeIdleWithUnrenderedEditor";
const STATES = [B, I, E, C, BU, IU];

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const helloEl = () => s.block((b) => b.raw.startsWith("Hello")).el;
const secondEl = () => s.block((b) => b.raw.startsWith("Second")).el;
const tableBlock = () => s.block((b) => b.type === "table");
const tableEl = () => tableBlock().el.querySelector(":scope > table") as HTMLTableElement;
const cellEl = (r: number, c: number) => tableEl().rows[r].cells[c];
const tabEl = () => tableBlock().el.querySelector(":scope > .grsmd-table-tab") as HTMLElement;
const cellTarget = (row: number, col: number) => ({ kind: "cell" as const, id: tableBlock().block.id, row, col });

/** Type into the open cell (jsdom has no contenteditable editing). */
function typeInCell(el: Element, text: string) {
  el.textContent = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Set up the stack in the given state; when editing, the open block or cell has a change. */
async function inState(state: string) {
  s = await setupEdit(DOC, { editMode: state !== B && state !== BU });
  if (state === BU || state === IU) s.typeInTopEditor();
  if (state === E) {
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
  }
  if (state === C) {
    tap(cellEl(1, 0));
    typeInCell(cellEl(1, 0), "x changed");
  }
  return s;
}

/** Spies on every side effect a cell may have. */
function spyAll() {
  const spies: Record<string, Mock> = {
    commitBlock: vi.spyOn(s.orchestrator, "commitBlock"),
    replaceTableBlock: vi.spyOn(s.orchestrator, "replaceTableBlock"),
    insertAfter: vi.spyOn(s.orchestrator, "insertAfter"),
    insertBlock: vi.spyOn(s.orchestrator, "insertBlock"),
    startEmptyDocument: vi.spyOn(s.orchestrator, "startEmptyDocument"),
    replaceBlocks: vi.spyOn(s.markdownRenderer, "replaceBlocks"),
    undoLastCommit: vi.spyOn(s.orchestrator, "undoLastCommit"),
    redoLastCommit: vi.spyOn(s.orchestrator, "redoLastCommit"),
    deleteBlocks: vi.spyOn(s.orchestrator, "deleteBlocks"),
  };
  for (const name of ["showPalette", "hidePalette", "renderFromEditor", "onEditorInput", "showToast", "writeClipboardNow"] as const) {
    s.host[name].mockClear();
    spies[name] = s.host[name];
  }
  return spies;
}

function calledNames(spies: Record<string, Mock>) {
  return Object.entries(spies)
    .filter(([, spy]) => spy.mock.calls.length > 0)
    .map(([name]) => name)
    .sort();
}

/** Observed state; probing a tap may open a block, which is then cancelled. */
function observedState() {
  if (s.bec.isEditingCell()) return C;
  if (s.bec.isEditing()) return E;
  s.host.renderFromEditor.mockClear();
  tap(secondEl().firstElementChild as HTMLElement);
  if (s.host.renderFromEditor.mock.calls.length > 0) return IU;
  if (s.bec.isEditing()) {
    keydown(s.editor(), "Escape");
    return I;
  }
  s.bec.dispatch("previewDoubleClicked", { kind: "none" });
  return s.host.renderFromEditor.mock.calls.length > 0 ? BU : B;
}

// DOM stimuli for the events the controller receives itself, in the states
// where the DOM produces that event. Elsewhere the same DOM action is another
// event (a tap while editing is otherBlockTapped; a tap in editModeIdle is
// blockTapped), so those cells are reached through the entry point.
const tapSecond = () => tap(secondEl().firstElementChild as HTMLElement);
const touchTapSecond = () => tap(secondEl().firstElementChild as HTMLElement, { pointerType: "touch" });
const pressBody = () => pointer(document.body, "pointerdown");
const tapCellY = () => tap(cellEl(1, 1));
const touchTapCellY = () => tap(cellEl(1, 1), { pointerType: "touch" });
const openCellKey = (key: string, init?: { shiftKey: boolean }) => () => keydown(cellEl(1, 0), key, init);
const DOM_STIMULI: Record<string, Record<string, () => unknown>> = {
  blockTapped: { [B]: tapSecond, [I]: tapSecond, [BU]: tapSecond, [IU]: tapSecond },
  otherBlockTapped: { [B]: touchTapSecond, [E]: touchTapSecond, [C]: touchTapSecond },
  pointerPressedOutside: { [B]: pressBody, [I]: pressBody, [E]: pressBody, [C]: pressBody, [BU]: pressBody, [IU]: pressBody },
  cellTapped: { [B]: tapCellY, [I]: tapCellY, [E]: touchTapCellY, [C]: tapCellY, [BU]: tapCellY, [IU]: tapCellY },
  tableSourceTapped: { [I]: () => tap(tabEl()), [E]: () => tap(tabEl(), { pointerType: "touch" }), [IU]: () => tap(tabEl()) },
  nextCellRequested: { [C]: openCellKey("Tab") },
  previousCellRequested: { [C]: openCellKey("Tab", { shiftKey: true }) },
  cellBelowRequested: { [C]: openCellKey("Enter") },
  escapePressed: { [C]: openCellKey("Escape") },
};

// Targets for the entry point (cells reached without a DOM stimulus).
const TARGETS: Record<string, () => BlockEditTarget> = {
  cellTapped: () => cellTarget(1, 1),
  tableSourceTapped: () => ({ kind: "tableSource", id: tableBlock().block.id }),
  otherBlockTapped: () => ({ kind: "block", id: s.block((b) => b.raw.startsWith("Second")).block.id }),
  tableOperationRequested: () => ({ op: { kind: "insertRow" } }),
  blockInsertRequested: () => ({ kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" }),
  insertedBlockRendered: () => ({ ...cellTarget(0, 0), selectAll: true }),
  // Why: DOC has no empty block, so another element stands for it
  emptyBlockRendered: () => {
    vi.spyOn(s.markdownRenderer, "getEmptyBlockElement").mockReturnValue(helloEl());
    return { kind: "empty" };
  },
  // the gap between Hello and Second (in editingBlock, Hello's commit gives it a new id)
  gapInsertRequested: () => ({
    kind: "gap",
    afterBlockId: s.block((b) => b.raw.startsWith("Hello")).block.id,
    beforeBlockId: s.block((b) => b.raw.startsWith("Second")).block.id,
  }),
  // the title and Hello (INV-74); Second stays for observedState()
  blockRangeDeleteRequested: () => titleToHello(),
  blockRangeCutRequested: () => titleToHello(),
  blockRangeCopyRequested: () => titleToHello(),
};

function titleToHello() {
  const ids = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.id);
  return { kind: "blockRange" as const, firstId: ids[0], lastId: ids[1] };
}

/** Summary: The type shall hold the next state and the side effects (sorted). */
type ExpectedCell = [next: string, effects: string[]];

// Expected cells: [next state or null for "-", side effects (sorted)].
// editingCell has a change in cell x (row 1, column 0; the last row).
const TABLE: Record<string, Record<string, ExpectedCell | null>> = {
  paletteShown: { [B]: [I, []], [I]: null, [E]: null, [C]: null, [BU]: [IU, []], [IU]: null },
  paletteHidden: { [B]: null, [I]: [B, []], [E]: [B, ["commitBlock"]], [C]: [B, ["replaceTableBlock"]], [BU]: null, [IU]: [BU, []] },
  paletteShowFailed: { [B]: null, [I]: [B, []], [E]: null, [C]: null, [BU]: null, [IU]: [BU, []] },
  paletteHideFailed: { [B]: [I, []], [I]: null, [E]: null, [C]: null, [BU]: [IU, []], [IU]: null },
  // Why: Judged before the render: the emptyBlockRendered after it is AT-BSM-03a and AT-BSM-34
  emptyDocumentStarted: {
    [B]: [I, ["showPalette", "startEmptyDocument"]],
    [I]: [I, ["startEmptyDocument"]],
    [E]: null,
    [C]: null,
    [BU]: [IU, ["showPalette", "startEmptyDocument"]],
    [IU]: [IU, ["startEmptyDocument"]],
  },
  emptyBlockRendered: { [B]: null, [I]: [E, []], [E]: null, [C]: null, [BU]: null, [IU]: null },
  blockTapped: { [B]: null, [I]: [E, []], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  otherBlockTapped: { [B]: null, [I]: null, [E]: [E, ["commitBlock"]], [C]: [E, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  // [isCellEditableTable] / [isInSessionTable and canKeepTableId]
  cellTapped: { [B]: null, [I]: [C, []], [E]: [C, ["commitBlock"]], [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  tableSourceTapped: { [B]: null, [I]: [E, []], [E]: [E, ["commitBlock"]], [C]: [E, ["replaceTableBlock"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  nextCellRequested: { [B]: null, [I]: null, [E]: null, [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  previousCellRequested: { [B]: null, [I]: null, [E]: null, [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  // the last row: [else] -> editModeIdle / commitCell, endTableSession
  cellBelowRequested: { [B]: null, [I]: null, [E]: null, [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  tableOperationRequested: { [B]: null, [I]: null, [E]: null, [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  pointerPressedOutside: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  // Esc applies and closes (owner ruling D1)
  escapePressed: { [B]: null, [I]: [B, ["hidePalette"]], [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: [BU, ["hidePalette"]] },
  saveRequested: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  saveAsRequested: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  searchReplaceRequested: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  documentReplaced: { [B]: [B, []], [I]: [I, []], [E]: [I, []], [C]: [I, []], [BU]: [BU, []], [IU]: [IU, []] },
  documentCleared: { [B]: [B, []], [I]: [B, ["hidePalette"]], [E]: [B, ["hidePalette"]], [C]: [B, ["hidePalette"]], [BU]: [BU, []], [IU]: [BU, ["hidePalette"]] },
  viewSwitchedToCode: { [B]: [B, []], [I]: [B, ["hidePalette"]], [E]: [B, ["hidePalette"]], [C]: [B, ["hidePalette"]], [BU]: [BU, []], [IU]: [BU, ["hidePalette"]] },
  fullRenderRequested: { [B]: [B, []], [I]: [I, []], [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: [BU, []], [IU]: [IU, []] },
  editorFocused: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  // E and C have a change: [hasUncommittedChange] applies it and undoes that
  // unit (D3; the else cells are in the details)
  undoRequested: { [B]: null, [I]: [I, ["undoLastCommit"]], [E]: [I, ["commitBlock", "undoLastCommit"]], [C]: [I, ["replaceTableBlock", "undoLastCommit"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // E and C have a change: nothing to redo, they stay open (R2)
  redoRequested: { [B]: null, [I]: [I, ["redoLastCommit"]], [E]: [E, []], [C]: [C, []], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // no target: [else] -> editModeIdle / clearSelection, showPalette
  previewDoubleClicked: { [B]: [I, ["showPalette"]], [I]: null, [E]: null, [C]: null, [BU]: [IU, ["renderFromEditor", "showPalette"]], [IU]: null },
  // judged before the render: the insertedBlockRendered after it is AT-BSM-27
  blockInsertRequested: { [B]: null, [I]: [I, ["insertBlock"]], [E]: [I, ["commitBlock", "insertBlock"]], [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // [isCellTarget and isCellEditableTable]
  insertedBlockRendered: { [B]: null, [I]: [C, []], [E]: null, [C]: null, [BU]: null, [IU]: null },
  // an empty editor opens in the gap (INV-73)
  gapInsertRequested: { [B]: null, [I]: [E, []], [E]: [E, ["commitBlock"]], [C]: [E, ["replaceTableBlock"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // INV-74: edit mode with nothing open; with unrendered text only the copy works on the range
  blockRangeDeleteRequested: { [B]: null, [I]: [I, ["deleteBlocks"]], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  blockRangeCutRequested: { [B]: null, [I]: [I, ["deleteBlocks", "writeClipboardNow"]], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  blockRangeCopyRequested: { [B]: null, [I]: [I, ["writeClipboardNow"]], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["writeClipboardNow"]] },
  // Why: E and C have a change, which is committed first; with the real TopEditor the commit writes #editor and topEditorMatched follows (AT-TEM-06)
  topEditorChanged: { [B]: [BU, []], [I]: [IU, []], [E]: [IU, ["commitBlock"]], [C]: [IU, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  topEditorMatched: { [B]: null, [I]: null, [E]: null, [C]: null, [BU]: [B, []], [IU]: [I, []] },
};

const IDS: Record<string, string> = {
  paletteShown: "AT-BSM-01",
  paletteHidden: "AT-BSM-02",
  emptyDocumentStarted: "AT-BSM-03",
  blockTapped: "AT-BSM-04",
  otherBlockTapped: "AT-BSM-06",
  pointerPressedOutside: "AT-BSM-07",
  escapePressed: "AT-BSM-08",
  saveRequested: "AT-BSM-09",
  saveAsRequested: "AT-BSM-10",
  documentReplaced: "AT-BSM-11",
  documentCleared: "AT-BSM-12",
  viewSwitchedToCode: "AT-BSM-13",
  fullRenderRequested: "AT-BSM-14",
  editorFocused: "AT-BSM-16",
  undoRequested: "AT-BSM-17",
  previewDoubleClicked: "AT-BSM-18",
  cellTapped: "AT-BSM-19",
  tableSourceTapped: "AT-BSM-21",
  nextCellRequested: "AT-BSM-23",
  previousCellRequested: "AT-BSM-23",
  cellBelowRequested: "AT-BSM-24",
  tableOperationRequested: "AT-BSM-25",
  blockInsertRequested: "AT-BSM-26",
  insertedBlockRendered: "AT-BSM-27",
  redoRequested: "AT-BSM-28",
  gapInsertRequested: "AT-BSM-29",
  blockRangeDeleteRequested: "AT-BSM-30",
  blockRangeCutRequested: "AT-BSM-31",
  blockRangeCopyRequested: "AT-BSM-32",
  searchReplaceRequested: "AT-BSM-33",
  emptyBlockRendered: "AT-BSM-34",
  topEditorChanged: "AT-BSM-35",
  topEditorMatched: "AT-BSM-36",
};
// Summary: The map shall give the taps with unrendered text in #editor an ID of their own.
const UNRENDERED_TAP_IDS: Record<string, string> = { blockTapped: "AT-BSM-05", cellTapped: "AT-BSM-20", tableSourceTapped: "AT-BSM-22" };
const idOf = (event: string, state: string) => (state === BU || state === IU ? UNRENDERED_TAP_IDS[event] : undefined) ?? IDS[event];

const CELLS = Object.entries(TABLE).flatMap(([event, row]) =>
  STATES.map((state): [id: string, event: string, state: string, cell: ExpectedCell | null] => [idOf(event, state), event, state, row[state]]),
);

describe("AT-BSM 11-c block edit state machine: all 210 cells", () => {
  it("covers 35 events x 6 states", () => {
    expect(CELLS).toHaveLength(210);
  });

  it.each(CELLS)("%s %s in %s", async (_id, event, state, cell) => {
    await inState(state);
    const spies = spyAll();
    // Why: An empty model has no block to press, so the render of the empty document never ends here and DOC stays.
    if (event === "emptyDocumentStarted") spies.startEmptyDocument.mockReturnValue(new Promise(() => {}));
    const body = s.orchestrator.getBody();
    const stimulus = DOM_STIMULI[event]?.[state];
    if (stimulus) stimulus();
    else s.bec.dispatch(event, TARGETS[event]?.() ?? null);

    if (cell === null) {
      // "-": no state change and no side effect at all
      expect(calledNames(spies)).toEqual([]);
      expect(s.orchestrator.getBody()).toBe(body);
      expect(observedState()).toBe(state);
      return;
    }
    const [next, effects] = cell;
    expect(calledNames(spies).filter((n) => !["insertAfter", "replaceBlocks", "onEditorInput"].includes(n))).toEqual(effects);
    expect(observedState()).toBe(next);
    await drawn(s);
  });
});

describe("AT-BSM-15 the blockEditStateMachine definition matches the spec", () => {
  it("11-b: the spec diagram shows exactly the transitions of the table", () => {
    expect(diagramTransitions("11-c")).toEqual(tableTransitions(blockEditStateMachine));
  });

  it("guards are evaluated in the order of the spec", () => {
    const u = blockEditStateMachine.undoRequested[E] as Transition[];
    expect(u.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [I, "hasUncommittedChange", ["commitBlock", "undoJustCommitted"]],
      [I, "else", ["commitBlock", "undoLastUnit"]],
    ]);
    const uc = blockEditStateMachine.undoRequested[C] as Transition[];
    expect(uc.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [I, "hasUncommittedChange", ["commitCell", "endTableSession", "undoJustCommitted"]],
      [I, "else", ["commitCell", "endTableSession", "undoLastUnit"]],
    ]);
    const r = blockEditStateMachine.redoRequested[E] as Transition[];
    expect(r.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [E, "hasUncommittedChange", []],
      [I, "else", ["commitBlock", "redoLastUnit"]],
    ]);
    const rc = blockEditStateMachine.redoRequested[C] as Transition[];
    expect(rc.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [C, "hasUncommittedChange", []],
      [I, "else", ["commitCell", "endTableSession", "redoLastUnit"]],
    ]);
    expect(blockEditStateMachine.redoRequested[I]).toMatchObject({ to: I, actions: ["redoLastUnit"] });
    expect(blockEditStateMachine.redoRequested[B]).toBeNull();
    expect(blockEditStateMachine.gapInsertRequested[I]).toMatchObject({ to: E, actions: ["resolveBlockById", "openBlockEditor"] });
    expect(blockEditStateMachine.gapInsertRequested[E]).toMatchObject({ to: E, actions: ["commitBlock", "resolveBlockById", "openBlockEditor"] });
    expect(blockEditStateMachine.gapInsertRequested[C]).toMatchObject({
      to: E,
      actions: ["commitCell", "endTableSession", "resolveBlockById", "openBlockEditor"],
    });
    expect(blockEditStateMachine.previewDoubleClicked[B]).toEqual({ to: I, actions: ["clearSelection", "showPalette", "sendTargetTapped"] });
    expect(blockEditStateMachine.undoRequested[I]).toMatchObject({ to: I, actions: ["undoLastUnit"] });
    // Why: On a blank area too, so the target is not asked (INV-45)
    expect(blockEditStateMachine.previewDoubleClicked[BU]).toEqual({ to: IU, actions: ["clearSelection", "showPalette", "renderFromEditor", "showToast"] });
    const t = blockEditStateMachine.cellTapped[C] as Transition[];
    expect(t.map((c) => [c.to, c.guard ?? "else"])).toEqual([
      [C, "isInSessionTable&&canKeepTableId"],
      [I, "isInSessionTable&&isTableIdLost"],
      [C, "isInOtherTable&&isCellEditableTable"],
      [E, "else"],
    ]);
    const below = blockEditStateMachine.cellBelowRequested[C] as Transition[];
    expect(below.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [C, "hasCellBelow&&canKeepTableId", ["commitCell", "moveToCell", "openCell"]],
      [I, "hasCellBelow&&isTableIdLost", ["commitCell", "endTableSession", "showTableEditEndedToast"]],
      [I, "else", ["commitCell", "endTableSession"]],
    ]);
    const ins = blockEditStateMachine.blockInsertRequested[E] as Transition[];
    expect(ins.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [I, "canInsertBlock", ["commitBlock", "insertBlock"]],
      [E, "else", ["showInsertRefusedToast"]],
    ]);
    const shown = blockEditStateMachine.insertedBlockRendered[I] as Transition[];
    expect(shown.map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [I, "isShowOnlyTarget", ["revealInsertedBlock"]],
      [C, "isCellTarget&&isCellEditableTable", ["startTableSession", "openCell", "revealOpened"]],
      [E, "isCellTarget&&isSourceOnlyTable", ["openTableSourceWithToast", "revealOpened"]],
      [E, "else", ["openBlockEditor", "revealOpened"]],
    ]);
    const op = blockEditStateMachine.tableOperationRequested[C] as Transition[];
    expect(op.map((c) => [c.to, c.guard, c.actions])).toEqual([
      [C, "canApplyTableOperation&&canKeepTableId", ["commitCell", "applyTableOperation", "openCell"]],
      [I, "canApplyTableOperation&&isTableIdLost", ["commitCell", "applyTableOperation", "endTableSession", "showTableEditEndedToast"]],
    ]);
  });
});

describe("AT-BSM-15 the guards of one pair do not overlap", () => {
  // Summary: Of each group at most one guard shall be true at a time.
  const EXCLUSIVE = [
    ["isCellEditableTable", "isSourceOnlyTable"],
    ["isInSessionTable", "isInOtherTable"],
    ["canKeepTableId", "isTableIdLost"],
    ["isCellTarget", "isShowOnlyTarget"],
  ];
  const excludes = (a: string, b: string) => {
    const [inA, inB] = [a.split("&&"), b.split("&&")];
    return EXCLUSIVE.some((group) => group.some((x) => inA.includes(x) && group.some((y) => y !== x && inB.includes(y))));
  };

  it("any two guards of a pair hold guards that exclude each other, and at most the last alternative has none (else)", () => {
    const overlaps: string[] = [];
    for (const [event, row] of Object.entries(blockEditStateMachine)) {
      for (const [state, entry] of Object.entries(row)) {
        const guards = (Array.isArray(entry) ? (entry as Transition[]) : []).map((c) => c.guard);
        expect(guards.slice(0, -1), `${event} x ${state}`).not.toContain(undefined);
        const named = guards.filter((g) => g !== undefined);
        named.forEach((a, i) => named.slice(i + 1).forEach((b) => excludes(a, b) || overlaps.push(`${event} x ${state}: ${a} / ${b}`)));
      }
    }
    expect(overlaps).toEqual([]);
  });

  it.each([
    ["nextCellRequested", null],
    ["tableOperationRequested", { op: { kind: "insertRow" } }],
  ] as [string, BlockEditTarget | null][])("%s with a lost table id plans the commit once and ends the table session", async (event, target) => {
    s = await setupEdit(DOC, { editMode: true });
    tap(cellEl(0, 0));
    expect(s.bec.isEditingCell()).toBe(true);
    const plan = vi.spyOn(s.bec._cells, "planFor").mockReturnValue(false);
    s.bec.dispatch(event, target);
    expect(plan).toHaveBeenCalledTimes(1);
    expect(s.host.showToast).toHaveBeenCalledWith(CONFIG.messages.edit.tableEditEnded);
    expect(observedState()).toBe(I);
  });
});

describe("AT-BSM cell details", () => {
  it("AT-BSM-02 paletteHidden while editing commits first (the model has the text before the call returns)", async () => {
    await inState(E);
    s.host.shown = false;
    s.bec.dispatch("paletteHidden");
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    expect(s.editor()).toBeNull();
  });

  it("AT-BSM-03a emptyDocumentStarted opens the editor on the empty first block, focused; typing then committing inserts it", async () => {
    s = await setupEdit(null, { editMode: false });
    s.bec.dispatch("emptyDocumentStarted");
    await drawn(s);
    expect(s.host.shown).toBe(true);
    const ta = s.editor();
    expect(ta).not.toBeNull();
    expect(ta.value).toBe("");
    expect(document.activeElement).toBe(ta);
    expect(s.orchestrator.getBody()).toBe("");
    ta.value = "# New";
    pointer(document.body, "pointerdown");
    expect(s.orchestrator.getBody()).toContain("# New");
    expect((s.orchestrator.getModel() as MarkdownBlockModel).getBlocks()).toHaveLength(1);
  });

  it("AT-BSM-03b an empty commit on the empty block changes nothing", async () => {
    s = await setupEdit(null, { editMode: false });
    s.bec.dispatch("emptyDocumentStarted");
    await drawn(s);
    const insert = vi.spyOn(s.orchestrator, "insertAfter");
    pointer(document.body, "pointerdown");
    expect(insert).not.toHaveBeenCalled();
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BSM-34a #editor typed in before the empty block's render: nothing opens and the focus stays", async () => {
    s = await setupEdit(null, { editMode: false });
    s.bec.dispatch("emptyDocumentStarted");
    s.typeInTopEditor();
    await drawn(s);
    expect(s.editor()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("AT-BSM-04 a tap on the empty block of an empty document opens it (INV-49)", async () => {
    s = await setupEdit("", { editMode: true });
    await flush();
    const empty = s.preview.querySelector(".md-block-empty") as HTMLElement;
    expect(empty).not.toBeNull();
    tap(empty);
    expect(s.editor()).not.toBeNull();
    expect(s.editor().value).toBe("");
  });

  it("AT-BSM-05 with unrendered #editor changes the tap renders from #editor instead of opening", async () => {
    await inState(I);
    s.typeInTopEditor();
    tap(secondEl().firstElementChild as HTMLElement);
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(1);
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BSM-08a Esc while editing applies and closes; during IME it does nothing (guard isImeIdle); Undo then takes it back", async () => {
    await inState(E);
    const ta = s.editor();
    ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    s.bec.dispatch("escapePressed");
    expect(s.bec.isEditing()).toBe(true);
    ta.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    s.bec.dispatch("escapePressed");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    await flush();
    expect((helloEl().firstElementChild as Element).textContent).toBe("Hello changed.");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toBe(DOC);
  });

  it("AT-BSM-08b Esc in a changed cell applies it and ends the table session (owner ruling D1)", async () => {
    await inState(C);
    keydown(cellEl(1, 0), "Escape");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.orchestrator.getBody()).toContain("| x changed |");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toBe(DOC);
  });

  it("AT-BSM-08c Esc with everything deleted removes the block, as a press outside; Ctrl+Z brings it back (D9)", async () => {
    await inState(E);
    s.editor().value = "";
    s.bec.dispatch("escapePressed");
    expect(s.orchestrator.getBody()).not.toContain("Hello");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toBe(DOC);
  });

  it.each(["documentReplaced", "documentCleared", "viewSwitchedToCode"])(
    "AT-BSM-11..13 %s discards the editor without committing",
    async (event) => {
      await inState(E);
      const commit = vi.spyOn(s.orchestrator, "commitBlock");
      s.bec.dispatch(event);
      expect(commit).not.toHaveBeenCalled();
      expect(s.editor()).toBeNull();
      expect(s.orchestrator.getBody()).toBe(DOC);
    },
  );

  it("AT-BSM-14d fullRenderRequested while editing commits before it returns (the caller then enqueues the render)", async () => {
    await inState(E);
    s.bec.dispatch("fullRenderRequested");
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });

  it("AT-BSM-17a undoRequested in editingBlock without a change: commitBlock (nothing) then undoLastUnit", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown"); // commit: the undo record
    tap(secondEl().firstElementChild as HTMLElement); // open without a change
    expect(s.bec.hasUncommittedChange()).toBe(false);
    const commit = vi.spyOn(s.orchestrator, "commitBlock");
    s.bec.dispatch("undoRequested");
    expect(commit).not.toHaveBeenCalled(); // the unchanged raw commits nothing
    expect(s.editor()).toBeNull();
    expect(s.orchestrator.getBody()).toBe(DOC);
    expect(observedState()).toBe(I);
  });

  it("AT-BSM-17b undoRequested in editingBlock with a change applies it and undoes that unit only; Redo brings it back (INV-48 (1), D3)", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown");
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second changed.";
    s.bec.dispatch("undoRequested");
    expect(s.editor()).toBeNull();
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    expect(s.orchestrator.canUndo()).toBe(true);
    expect(s.orchestrator.canRedo()).toBe(true);
    s.bec.dispatch("redoRequested");
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed.").replace("Second para.", "Second changed."));
  });

  it("AT-BSM-17c R1: a change the commit drops (only line end spaces) closes the editor and undoes nothing before it", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown"); // a unit
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second para.   "; // INV-71 (6): no line break, the commit keeps the raw
    expect(s.bec.hasUncommittedChange()).toBe(true);
    const undo = vi.spyOn(s.orchestrator, "undoLastCommit");
    s.bec.dispatch("undoRequested");
    expect(s.editor()).toBeNull();
    expect(undo).not.toHaveBeenCalled();
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });

  it("AT-BSM-17d R1 in a cell: a changed cell whose commit makes no unit closes and undoes nothing before it", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown"); // a unit
    tap(cellEl(1, 0));
    typeInCell(cellEl(1, 0), "x changed");
    expect(s.bec.hasUncommittedChange()).toBe(true);
    // the cell commit makes no unit (the model stays as it is)
    vi.spyOn(s.orchestrator, "replaceTableBlock").mockReturnValue(Promise.resolve());
    const undo = vi.spyOn(s.orchestrator, "undoLastCommit");
    s.bec.dispatch("undoRequested");
    expect(s.bec.isEditing()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });

  it("AT-BSM-28a redoRequested: unchanged editor or cell closes first; a changed one stays and keeps the redo record (R2); #editor changes render instead (R3)", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.canRedo()).toBe(true);
    // a changed editor: nothing
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second changed.";
    s.bec.dispatch("redoRequested");
    expect(s.editor()).not.toBeNull();
    expect(s.orchestrator.canRedo()).toBe(true);
    // unchanged again: it closes, then the redo
    s.editor().value = "Second para.";
    s.bec.dispatch("redoRequested");
    expect(s.editor()).toBeNull();
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    expect(s.orchestrator.canRedo()).toBe(false);
    // a cell without a change: the session ends, then the redo (nothing left here)
    s.bec.dispatch("undoRequested");
    tap(cellEl(1, 0));
    expect(s.bec.isEditingCell()).toBe(true);
    s.bec.dispatch("redoRequested");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    // R3
    s.bec.dispatch("undoRequested");
    const redo = vi.spyOn(s.orchestrator, "redoLastCommit");
    s.typeInTopEditor();
    s.bec.dispatch("redoRequested");
    expect(s.host.renderFromEditor).toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it("AT-BSM-28b a new unit after an undo empties the redo record", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.canRedo()).toBe(true);
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second changed.";
    s.bec.dispatch("escapePressed");
    expect(s.orchestrator.canRedo()).toBe(false);
  });

  it("AT-BSM-17e undoRequested with unrendered #editor changes renders from #editor instead (INV-45)", async () => {
    await inState(I);
    const undo = vi.spyOn(s.orchestrator, "undoLastCommit");
    s.typeInTopEditor();
    s.bec.dispatch("undoRequested");
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
  });

  it("AT-BSM-18 previewDoubleClicked: with an unrendered editor the target is not asked; then the guards empty document, block", async () => {
    s = await setupEdit(DOC, { editMode: false });
    const sel = window.getSelection() as Selection;
    const select = () => {
      sel.removeAllRanges();
      const r = document.createRange();
      r.selectNodeContents(helloEl().firstElementChild as HTMLElement);
      sel.addRange(r);
    };
    select();
    s.typeInTopEditor();
    s.bec.dispatch("previewDoubleClicked", { kind: "block", id: Number(helloEl().dataset.blockId) });
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(1);
    expect(s.host.showPalette).toHaveBeenCalledTimes(1);
    expect(s.editor()).toBeNull();
    expect(sel.isCollapsed).toBe(true);
    s.teardown();

    s = await setupEdit(DOC, { editMode: false });
    select();
    const id = s.block((b) => b.raw.startsWith("Hello")).block.id;
    s.bec.dispatch("previewDoubleClicked", { kind: "block", id });
    expect(s.editor()).not.toBeNull();
    expect(s.editor().value).toBe("Hello world.");
    expect(s.host.showPalette).toHaveBeenCalledTimes(1);
    expect((window.getSelection() as Selection).isCollapsed).toBe(true);
    s.teardown();

    s = await setupEdit("", { editMode: false });
    await flush();
    s.bec.dispatch("previewDoubleClicked", { kind: "empty" });
    expect(s.editor()).not.toBeNull();
    expect(s.editor().value).toBe("");
  });

  it("leaving edit mode removes the document pointer listeners: a tap then opens nothing", async () => {
    await inState(I);
    s.host.shown = false;
    s.bec.dispatch("paletteHidden");
    tap(secondEl().firstElementChild as HTMLElement);
    expect(s.bec.isEditing()).toBe(false);
  });
});

describe("AT-BSM-15 the blockEditStateMachine definition matches the table", () => {
  it("has the same 35 events, and the same next state in all 210 cells (the first alternative of a choice)", () => {
    expect(Object.keys(TABLE)).toHaveLength(35);
    expect(Object.keys(blockEditStateMachine).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [event, row] of Object.entries(TABLE)) {
      for (const state of STATES) {
        const def = blockEditStateMachine[event][state];
        if (row[state] === null) expect(def, `${event} x ${state}`).toBeNull();
        else {
          const cells: Transition[] = Array.isArray(def) ? def : [def];
          // the cell the TABLE above expects: the else of a double click without
          // a target, the [else] of Enter on the last row, else the first one
          let expected = cells[0];
          const lastOnes = ["previewDoubleClicked", "cellBelowRequested", "escapePressed"];
          if (lastOnes.includes(event)) expected = cells[cells.length - 1];
          if (event === "cellTapped" && state !== C) expected = cells[0];
          if (event === "insertedBlockRendered") expected = cells[1];
          expect(expected.to, `${event} x ${state}`).toBe((row[state] as ExpectedCell)[0]);
        }
      }
    }
  });

  it("lists the actions of the spec table for each cell", () => {
    const act = (event: string, state: string) => (blockEditStateMachine[event][state] as Transition).actions;
    expect(act("paletteHidden", E)).toEqual(["commitBlock"]);
    expect(act("emptyDocumentStarted", B)).toEqual(["startEmptyDocument", "showPalette"]);
    expect(act("emptyDocumentStarted", I)).toEqual(["startEmptyDocument"]);
    expect(act("emptyBlockRendered", I)).toEqual(["openBlockEditor"]);
    expect(act("blockTapped", I)).toEqual(["openBlockEditor"]);
    const rendering = ["blockTapped", "cellTapped", "tableSourceTapped", "undoRequested", "redoRequested", "gapInsertRequested", "blockInsertRequested", "blockRangeDeleteRequested", "blockRangeCutRequested"];
    for (const event of rendering) expect(blockEditStateMachine[event][IU], event).toEqual({ to: IU, actions: ["renderFromEditor", "showToast"] });
    expect(act("blockRangeCopyRequested", IU)).toEqual(["copyBlockRange"]);
    expect((blockEditStateMachine.escapePressed[IU] as Transition[]).map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [IU, "hasBlockRange", ["clearBlockRange"]],
      [BU, "else", ["hidePalette"]],
    ]);
    expect(act("otherBlockTapped", E)).toEqual(["commitBlock", "resolveBlockById", "openBlockEditor"]);
    // INV-74 (D14): a block range goes first, then the palette
    expect((blockEditStateMachine.escapePressed[I] as Transition[]).map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [I, "hasBlockRange", ["clearBlockRange"]],
      [B, "else", ["hidePalette"]],
    ]);
    expect(act("blockRangeDeleteRequested", I)).toEqual(["deleteBlockRange"]);
    expect(act("blockRangeCutRequested", I)).toEqual(["cutBlockRange"]);
    expect(act("blockRangeCopyRequested", I)).toEqual(["copyBlockRange"]);
    expect(act("escapePressed", E)).toEqual(["commitBlock"]);
    expect((blockEditStateMachine.escapePressed[E] as Transition).guard).toBe("isImeIdle");
    expect(act("escapePressed", C)).toEqual(["commitCell", "endTableSession"]);
    expect((blockEditStateMachine.escapePressed[C] as Transition).guard).toBe("isImeIdle");
    expect(act("documentReplaced", E)).toEqual(["sendDocumentLeft", "discardBlockEditor"]);
    expect(act("documentCleared", E)).toEqual(["sendDocumentLeft", "discardBlockEditor", "hidePalette"]);
    expect(act("viewSwitchedToCode", E)).toEqual(["sendDocumentLeft", "discardBlockEditor", "hidePalette"]);
    expect(act("fullRenderRequested", B)).toEqual(["enqueueFullRender"]);
    expect(act("fullRenderRequested", E)).toEqual(["commitBlock", "enqueueFullRender"]);
    expect(act("editorFocused", E)).toEqual(["commitBlock"]);
    expect(act("pointerPressedOutside", E)).toEqual(["commitBlock"]);
    expect(act("saveRequested", E)).toEqual(["commitBlock"]);
    expect(act("saveAsRequested", E)).toEqual(["commitBlock"]);
    expect(act("searchReplaceRequested", E)).toEqual(["commitBlock"]);
    expect(act("topEditorChanged", E)).toEqual(["commitBlock"]);
    expect(act("topEditorChanged", C)).toEqual(["commitCell", "endTableSession"]);
  });
});

describe("AT-BSM-26 / 27 inserts (INV-52)", () => {
  const insertTable = () => ({ kind: "insert" as const, raw: CONFIG.edit.tableTemplate, opens: "cell" as const });

  it("AT-BSM-26a refused in a code block: the editor stays open with its text, a toast, no change", async () => {
    s = await setupEdit("```js\nconst a = 1;\n```\n", { editMode: true });
    tap(s.block((b) => b.type === "code").el.firstElementChild as HTMLElement);
    const ta = s.editor();
    ta.setSelectionRange(8, 8);
    s.bec.dispatch("blockInsertRequested", insertTable());
    expect(s.bec.isBlockAboutToOpen()).toBe(false);
    expect(s.host.showToast).toHaveBeenCalledWith(CONFIG.messages.edit.insertNotPossible);
    expect(s.editor()).toBe(ta);
    expect(s.orchestrator.getBody()).toBe("```js\nconst a = 1;\n```\n");
  });

  it("AT-BSM-26b the commit and the insert are two changes; the table cuts the edited paragraph", async () => {
    s = await setupEdit("Para.\n", { editMode: true });
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "Line one\nLine two";
    s.editor().setSelectionRange(4, 4);
    const commit = vi.spyOn(s.orchestrator, "commitBlock");
    const insert = vi.spyOn(s.orchestrator, "insertBlock");
    s.bec.dispatch("blockInsertRequested", insertTable());
    await drawn(s);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(s.orchestrator.getBody()).toBe(`Line one\n\n${CONFIG.edit.tableTemplate}\n\nLine two\n`);
    expect(s.bec.isEditingCell()).toBe(true);
  });

  it("AT-BSM-27a not opened when another tap came before the render (the tapped block stays open)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    s.bec.dispatch("blockInsertRequested", insertTable());
    tapSecond();
    await drawn(s);
    expect(s.bec.isEditingCell()).toBe(false);
    expect(s.editor().value).toBe("Second para.");
  });

  it("AT-BSM-27b not opened when the model changed before the render (an Undo)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    s.bec.dispatch("blockInsertRequested", insertTable());
    s.bec.dispatch("undoRequested");
    await drawn(s);
    expect(s.bec.isEditing()).toBe(false);
    expect(s.orchestrator.getBody()).toBe(DOC);
  });

  it("AT-BSM-27c a Mermaid sample opens its source, the caret at the end of the diagram's first line, scrolled into view the least", async () => {
    s = await setupEdit(DOC, { editMode: true });
    const reveal = vi.spyOn(s.scrollMemento, "reveal");
    s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.mermaidSamples.state, opens: "source" });
    await drawn(s);
    const ta = s.editor();
    expect(ta.value).toBe(CONFIG.edit.mermaidSamples.state);
    const end = "```mermaid\nstateDiagram-v2".length;
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([end, end]);
    expect(reveal).toHaveBeenCalledWith(ta);
  });
});

describe("AT-BSM-27 an inserted block that opens nothing (INV-52)", () => {
  const mathBoxes = { kind: "insert" as const, raw: CONFIG.edit.mathBoxesTemplate, opens: "none" as const };

  it("AT-BSM-27e the math boxes: the first one is only scrolled into view", async () => {
    s = await setupEdit(DOC, { editMode: true });
    const reveal = vi.spyOn(s.scrollMemento, "reveal").mockImplementation(() => {});
    s.bec.dispatch("blockInsertRequested", mathBoxes);
    const first = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.raw.startsWith("Maxwell")) as Readonly<MarkdownBlock>;
    await drawn(s);
    expect(reveal.mock.calls).toEqual([[s.markdownRenderer.getBlockElement(first.id)]]);
    expect(s.bec.isEditing()).toBe(false);
  });

  it.each([
    ["the math boxes", mathBoxes],
    ["a table", { kind: "insert" as const, raw: CONFIG.edit.tableTemplate, opens: "cell" as const }],
  ])("AT-BSM-27f %s, and #editor typed in before the render: nothing opens and nothing scrolls", async (_name, target) => {
    s = await setupEdit(DOC, { editMode: true });
    const reveal = vi.spyOn(s.scrollMemento, "reveal").mockImplementation(() => {});
    s.bec.dispatch("blockInsertRequested", target);
    s.typeInTopEditor();
    await drawn(s);
    expect(reveal).not.toHaveBeenCalled();
    expect(s.bec.isEditing()).toBe(false);
  });
});

describe("AT-BSM-26 / 27 inserts after the first review", () => {
  const insertTable = () => ({ kind: "insert" as const, raw: CONFIG.edit.tableTemplate, opens: "cell" as const });

  it("AT-BSM-26c the inserted block is the last opened one at once (review L5), and an insert is pending until it opens (D5)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    expect(s.bec.isBlockAboutToOpen()).toBe(false);
    s.bec.dispatch("blockInsertRequested", insertTable());
    const table = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.raw.startsWith("| Col1")) as Readonly<MarkdownBlock>;
    expect(s.bec.getLastOpenedBlockId()).toBe(table.id);
    expect(s.bec.isBlockAboutToOpen()).toBe(true);
    await drawn(s);
    expect(s.bec.isBlockAboutToOpen()).toBe(false);
    expect(s.bec.isEditingCell()).toBe(true);
  });

  it("AT-BSM-26d a cut drops the line end spaces that no longer make a line break; Undo brings them back (review L4)", async () => {
    s = await setupEdit("Para.\n", { editMode: true });
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "x  \ny";
    s.editor().setSelectionRange(1, 1);
    s.bec.dispatch("blockInsertRequested", insertTable());
    await drawn(s);
    expect(s.orchestrator.getBody()).toBe(`x\n\n${CONFIG.edit.tableTemplate}\n\ny\n`);
    s.bec.dispatch("escapePressed");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toBe("x  \ny\n");
  });

  it("AT-BSM-27d the block to open is not of the inserted kind (a whole-document model): nothing opens (review L2)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    const para = s.block((b) => b.raw.startsWith("Hello")).block;
    vi.spyOn(s.orchestrator, "insertBlock").mockReturnValue({ rendering: Promise.resolve(), blockId: para.id, lastBlockId: para.id });
    const reveal = vi.spyOn(s.scrollMemento, "reveal");
    s.bec.dispatch("blockInsertRequested", insertTable());
    await drawn(s);
    expect(s.bec.isEditing()).toBe(false);
    expect(s.host.showToast).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    expect(s.bec.isBlockAboutToOpen()).toBe(false);
  });
});

describe("AT-BSM-37 an error in a transition: the state follows what is open (RVF-72)", () => {
  const fail = () => {
    throw new Error("commit failed");
  };
  const insertTable = () => s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });

  it("the commit of a block fails after its editor closed: the next insert from the palette is not refused", async () => {
    await inState(E);
    vi.spyOn(s.orchestrator, "commitBlock").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("pointerPressedOutside")).toThrow("commit failed");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec._currentBlockEditState).toBe(I);
    s.host.showToast.mockClear();
    insertTable();
    expect(s.host.showToast).not.toHaveBeenCalled();
    expect(s.orchestrator.getBody()).toContain(CONFIG.edit.tableTemplate);
  });

  it("the commit of a cell fails after the cell closed: the table session ends, and the next tap opens a cell", async () => {
    await inState(C);
    vi.spyOn(s.orchestrator, "replaceTableBlock").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("nextCellRequested")).toThrow("commit failed");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec._currentBlockEditState).toBe(I);
    tap(cellEl(0, 0));
    expect(s.bec.isEditingCell()).toBe(true);
  });

  it("a cell fails to open after its table session began: the session ends, and a later Undo of the table shows", async () => {
    await inState(C);
    s.bec.dispatch("escapePressed");
    await flush();
    expect(cellEl(1, 0).textContent).toBe("x changed");
    vi.spyOn(s.bec._cells, "openCell").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("cellTapped", cellTarget(1, 1))).toThrow("commit failed");
    expect(s.bec._currentBlockEditState).toBe(I);
    expect(s.bec._cells.sessionBlockId()).toBeNull();
    s.bec.dispatch("undoRequested");
    await flush();
    expect(cellEl(1, 0).textContent).toBe("x");
  });

  it("a double-click while browsing shows the palette, and the cell fails to open: edit mode is on, so an insert works", async () => {
    await inState(B);
    vi.spyOn(s.bec._cells, "openCell").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("previewDoubleClicked", cellTarget(1, 0))).toThrow("commit failed");
    expect(s.host.shown).toBe(true);
    expect(s.bec._currentBlockEditState).toBe(I);
    insertTable();
    expect(s.orchestrator.getBody()).toContain(CONFIG.edit.tableTemplate);
  });

  it("the palette is not shown yet when the start of an empty document fails: browsing stays", async () => {
    await inState(B);
    vi.spyOn(s.orchestrator, "startEmptyDocument").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("emptyDocumentStarted")).toThrow("commit failed");
    expect(s.bec._currentBlockEditState).toBe(B);
  });

  it("the host fails too while the state is put right: the first error is thrown, and the state fits the screen", async () => {
    await inState(C);
    vi.spyOn(s.orchestrator, "replaceTableBlock").mockImplementationOnce(fail);
    s.host.onEditStateChanged.mockImplementation(() => {
      throw new Error("host failed");
    });
    vi.spyOn(s.orchestrator, "releaseBlock").mockImplementationOnce(() => {
      throw new Error("release failed");
    });
    expect(() => s.bec.dispatch("nextCellRequested")).toThrow("commit failed");
    s.host.onEditStateChanged.mockReset();
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec._currentBlockEditState).toBe(I);
  });

  it("the opening of a block fails after its editor is on the page: Esc commits that editor", async () => {
    await inState(I);
    vi.spyOn(s.bec, "_attachOverlay").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("blockTapped", { kind: "block", id: s.block((b) => b.raw.startsWith("Hello")).block.id })).toThrow("commit failed");
    expect(s.bec._currentBlockEditState).toBe(E);
    s.editor().value = "Hello changed.";
    s.bec.dispatch("escapePressed");
    expect(s.orchestrator.getBody()).toContain("Hello changed.");
    expect(s.bec._currentBlockEditState).toBe(I);
  });
});

describe("AT-BSM-26 a huge paragraph (re-check N2)", () => {
  it("over CONFIG.edit.invisibleMarkMaxChars no inline lexing runs, and the paragraph is cut by line", async () => {
    s = await setupEdit("Para.\n", { editMode: true });
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    const tail = "x".repeat(CONFIG.edit.invisibleMarkMaxChars);
    s.editor().value = `alpha **beta\ngamma** ${tail}`;
    s.editor().setSelectionRange(3, 3);
    const inline = vi.spyOn(s.markdownRenderer, "lexInline");
    s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });
    expect(inline).not.toHaveBeenCalled();
    expect(s.orchestrator.getBody().startsWith(`alpha **beta\n\n${CONFIG.edit.tableTemplate}\n\ngamma** x`)).toBe(true);
  });
});

describe("AT-BSM-38 the palette moves after the transition, and a palette that did not move takes the edit mode back (INV-57, 11-c)", () => {
  const failing = (failed: () => void) => s.host.turn.add(() => {
    throw new Error("palette failed");
  }, undefined, failed);

  it.each([
    ["a block", () => ({ kind: "block" as const, id: Number(helloEl().dataset.blockId) })],
    ["a cell", () => cellTarget(1, 0)],
  ])("AT-BSM-38a (INV-57) should open %s only after the palette has shown", async (_name, target) => {
    await inState(B);
    const wasOpen: boolean[] = [];
    s.host.showPalette.mockImplementation(() => s.host.turn.add(() => wasOpen.push(s.bec.isEditing())));
    s.bec.dispatch("previewDoubleClicked", target());
    expect([wasOpen, s.bec.isEditing()]).toEqual([[false], true]);
  });

  it.each([[B], [BU]])("AT-BSM-38b (INV-57) should go back to %s and open nothing when the palette cannot show", async (state) => {
    await inState(state);
    s.host.showPalette.mockImplementationOnce(failing);
    expect(() => s.bec.dispatch("previewDoubleClicked", { kind: "block", id: Number(helloEl().dataset.blockId) })).toThrow("palette failed");
    expect([s.bec._currentBlockEditState, s.bec.isEditing()]).toEqual([state, false]);
  });

  it.each([[I], [IU]])("AT-BSM-38c (INV-28) should go back to %s when the palette cannot hide on Esc", async (state) => {
    await inState(state);
    s.host.hidePalette.mockImplementationOnce(failing);
    expect(() => s.bec.dispatch("escapePressed")).toThrow("palette failed");
    expect(s.bec._currentBlockEditState).toBe(state);
  });

  it("AT-BSM-38d (INV-28) should leave the palette shown when the transition that hides it fails at its end", async () => {
    await inState(C);
    s.host.onEditStateChanged.mockImplementationOnce(() => {
      throw new Error("host failed");
    });
    expect(() => s.bec.dispatch("documentCleared")).toThrow("host failed");
    expect([s.host.shown, s.bec._currentBlockEditState]).toEqual([true, I]);
  });
});

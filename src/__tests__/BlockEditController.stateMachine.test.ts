import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { blockEditStateMachine, OPPOSITE_GUARDS } from "../js/blockEditTransitions.ts";
import BlockTextarea from "../js/classes/BlockTextarea.ts";
import BlockTextareaHeight from "../js/classes/BlockTextareaHeight.ts";
import { CONFIG } from "../js/config.ts";
import { setupEdit, drawn, flush } from "./helpers/editStack.ts";
import { diagramTransitions, tableTransitions } from "./helpers/specDiagram.ts";
import { pointer, tap, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { Transition } from "../js/stateTable.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";
import type { Mock } from "vitest";
import type { BlockEditTarget } from "../js/blockEditPorts.ts";

// Spec: 11-c.
// Why: The state is judged from outside only: browsingPreview is a tap on a block that opens nothing, editModeIdle is not editing with a tap on a block that opens it, editingBlock is an open block editor, editingCell is an open table cell (isEditingCell()), and the ...WithUnrenderedEditor states are as browsingPreview and editModeIdle but the double click and the tap ask to render #editor first.
// Why: The events that come from UIController (palette toggles, save, reload, clear, code view, full render, #editor focus) are dispatched at the controller's entry point here, and their UI stimuli are tested with UIController (unit f).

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

/** Why: jsdom has no contenteditable editing. */
function typeInCell(el: Element, text: string) {
  el.textContent = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Summary: The function shall set up the stack in the given state, with a change in the open block or cell when editing. */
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

/** Summary: The function shall spy on every side effect a cell may have. */
function spyAll() {
  const spies: Record<string, Mock> = {
    commitBlock: vi.spyOn(s.drawing.editing, "commitBlock"),
    replaceTableBlock: vi.spyOn(s.drawing.editing, "replaceTableBlock"),
    insertBlock: vi.spyOn(s.drawing.editing, "insertBlock"),
    startEmptyDocument: vi.spyOn(s.drawing.viewKind, "startEmptyDocument"),
    replaceBlocks: vi.spyOn(s.markdownRenderer, "replaceBlocks"),
    undoLastCommit: vi.spyOn(s.drawing.editing, "undoLastCommit"),
    redoLastCommit: vi.spyOn(s.drawing.editing, "redoLastCommit"),
    deleteBlocks: vi.spyOn(s.drawing.editing, "deleteBlocks"),
    deleteCommittedBlock: vi.spyOn(s.drawing.editing, "deleteCommittedBlock"),
  };
  for (const name of ["showPalette", "hidePalette", "openFind", "runFormat", "renderFromEditor", "onEditorInput", "showToast", "writeClipboardNow"] as const) {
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

/** Summary: The function shall return the observed state, cancelling a block that the probing tap opens. */
function observedState() {
  if (s.bec.cellState() !== null) return C;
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

// Why: These stimuli serve the events the controller receives itself, in the states where the DOM produces that event; elsewhere the same DOM action is another event (a tap while editing is otherBlockTapped, a tap in editModeIdle is blockTapped), so those cells are reached through the entry point.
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
  escapePressed: { [C]: openCellKey("Escape") },
};

// Why: The cells without a DOM stimulus are reached through the entry point with these targets.
const TARGETS: Record<string, () => BlockEditTarget> = {
  cellTapped: () => cellTarget(1, 1),
  tableSourceTapped: () => ({ kind: "tableSource", id: tableBlock().block.id }),
  otherBlockTapped: () => ({ kind: "block", id: s.block((b) => b.raw.startsWith("Second")).block.id }),
  tableOperationRequested: () => ({ op: { kind: "insertRow" } }),
  formatKeyPressed: () => ({ kind: "format", command: "bold" }),
  embeddedImagePrepared: () => ({
    kind: "embeddedImage",
    prepare: () => ({ canApply: false, run: () => s.host.showToast(CONFIG.messages.picturePaste.targetChanged) }),
    outcome: null,
  }),
  embeddedImagePreparationFailed: () => ({ kind: "pictureFailure", isCurrent: () => true, reason: "unreadable" }),
  pictureGuidanceRequested: () => ({ kind: "pictureGuidance", preventPaste: vi.fn() }),
  blockInsertRequested: () => ({ kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" }),
  insertedBlockRendered: () => ({ ...cellTarget(0, 0), selectsAll: true }),
  // Why: DOC has no empty block, so another element stands for it
  emptyBlockRendered: () => {
    vi.spyOn(s.markdownRenderer, "getEmptyBlockElement").mockReturnValue(helloEl());
    return { kind: "empty" };
  },
  // Why: The target is the gap between Hello and Second; in editingBlock, Hello's commit gives it a new id.
  gapInsertRequested: () => ({
    kind: "gap",
    afterBlockId: s.block((b) => b.raw.startsWith("Hello")).block.id,
    beforeBlockId: s.block((b) => b.raw.startsWith("Second")).block.id,
  }),
  // Why: The range is the title and Hello (INV-74), and Second stays for observedState().
  blockRangeDeleteRequested: () => titleToHello(),
  blockRangeCutRequested: () => titleToHello(),
  blockRangeCopyRequested: () => titleToHello(),
};

function titleToHello() {
  const ids = (s.drawing.body.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.id);
  return { kind: "blockRange" as const, firstId: ids[0], lastId: ids[1] };
}

/** Summary: The type shall hold the next state and the side effects (sorted). */
type ExpectedCell = [next: string, effects: string[]];

// Why: A cell is [next state or null for "-", side effects (sorted)], and editingCell has a change in cell x (row 1, column 0, the last row).
const TABLE: Record<string, Record<string, ExpectedCell | null>> = {
  editModeToggled: { [B]: [I, ["showPalette"]], [I]: [B, ["hidePalette"]], [E]: [B, ["commitBlock", "hidePalette"]], [C]: [B, ["hidePalette", "replaceTableBlock"]], [BU]: [IU, ["showPalette"]], [IU]: [BU, ["hidePalette"]] },
  editModeRequested: { [B]: [I, ["showPalette"]], [I]: null, [E]: null, [C]: null, [BU]: [IU, ["showPalette"]], [IU]: null },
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
  // Why: The guards are [isCellEditableTable] and [isInSessionTable and canKeepTableId].
  cellTapped: { [B]: null, [I]: [C, []], [E]: [C, ["commitBlock"]], [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  tableSourceTapped: { [B]: null, [I]: [E, []], [E]: [E, ["commitBlock"]], [C]: [E, ["replaceTableBlock"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  nextCellRequested: { [B]: null, [I]: null, [E]: null, [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  previousCellRequested: { [B]: null, [I]: null, [E]: null, [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  // Why: On the last row the [else] goes to editModeIdle with commitCell and endTableSession; the open editor holds a paragraph, and a table's source is AT-BSM-46.
  cellBelowRequested: { [B]: null, [I]: null, [E]: null, [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  tableOperationRequested: { [B]: null, [I]: null, [E]: null, [C]: [C, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  pointerPressedOutside: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  deleteBlockRequested: { [B]: null, [I]: null, [E]: [I, ["commitBlock", "deleteCommittedBlock"]], [C]: [I, ["deleteCommittedBlock", "replaceTableBlock"]], [BU]: null, [IU]: null },
  // Why: Esc applies and closes (owner ruling D1).
  escapePressed: { [B]: null, [I]: [B, ["hidePalette"]], [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: [BU, ["hidePalette"]] },
  // Why: E and C have a change, which Ctrl+Z in the editor leaves to the browser; the unchanged editor is AT-BSM-41a.
  undoKeyPressedInEditor: { [B]: null, [I]: null, [E]: null, [C]: null, [BU]: null, [IU]: null },
  findKeyPressed: { [B]: null, [I]: [I, ["openFind"]], [E]: [E, ["openFind"]], [C]: [C, ["openFind"]], [BU]: null, [IU]: [IU, ["openFind"]] },
  formatKeyPressed: { [B]: null, [I]: null, [E]: [E, ["runFormat"]], [C]: [C, ["runFormat"]], [BU]: null, [IU]: null },
  inputBesideEditCame: { [B]: null, [I]: null, [E]: [E, []], [C]: [C, []], [BU]: null, [IU]: null },
  commitRequested: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  documentReplaced: { [B]: [B, []], [I]: [I, []], [E]: [I, []], [C]: [I, []], [BU]: [BU, []], [IU]: [IU, []] },
  documentCleared: { [B]: [B, []], [I]: [B, ["hidePalette"]], [E]: [B, ["hidePalette"]], [C]: [B, ["hidePalette"]], [BU]: [BU, []], [IU]: [BU, ["hidePalette"]] },
  viewSwitchedToCode: { [B]: [B, []], [I]: [B, ["hidePalette"]], [E]: [B, ["hidePalette"]], [C]: [B, ["hidePalette"]], [BU]: [BU, []], [IU]: [BU, ["hidePalette"]] },
  fullRenderRequested: { [B]: [B, []], [I]: [I, []], [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: [BU, []], [IU]: [IU, []] },
  editorFocused: { [B]: null, [I]: null, [E]: [I, ["commitBlock"]], [C]: [I, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  // Why: E and C have a change, so [hasUncommittedChange] applies it and undoes that unit (D3); the else cells are in the details.
  undoRequested: { [B]: null, [I]: [I, ["undoLastCommit"]], [E]: [I, ["commitBlock", "undoLastCommit"]], [C]: [I, ["replaceTableBlock", "undoLastCommit"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // Why: E and C have a change, so there is nothing to redo and they stay open (R2).
  redoRequested: { [B]: null, [I]: [I, ["redoLastCommit"]], [E]: [E, []], [C]: [C, []], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // Why: With no target the [else] goes to editModeIdle with clearSelection and showPalette.
  previewDoubleClicked: { [B]: [I, ["showPalette"]], [I]: null, [E]: null, [C]: null, [BU]: [IU, ["renderFromEditor", "showPalette"]], [IU]: null },
  // Why: The cell is judged before the render; the insertedBlockRendered after it is AT-BSM-27.
  blockInsertRequested: { [B]: null, [I]: [I, ["insertBlock"]], [E]: [I, ["commitBlock", "insertBlock"]], [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // Why: The guard is [isCellTarget and isCellEditableTable].
  insertedBlockRendered: { [B]: null, [I]: [C, []], [E]: null, [C]: null, [BU]: null, [IU]: null },
  gapInsertRequested: { [B]: null, [I]: [E, []], [E]: [E, ["commitBlock"]], [C]: [E, ["replaceTableBlock"]], [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  // Why: In edit mode with nothing open the range events work, and with unrendered text only the copy works on the range (INV-74).
  blockRangeDeleteRequested: { [B]: null, [I]: [I, ["deleteBlocks"]], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  blockRangeCutRequested: { [B]: null, [I]: [I, ["deleteBlocks", "writeClipboardNow"]], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["renderFromEditor"]] },
  blockRangeCopyRequested: { [B]: null, [I]: [I, ["writeClipboardNow"]], [E]: null, [C]: null, [BU]: null, [IU]: [IU, ["writeClipboardNow"]] },
  // Why: E and C have a change, which is committed first; with the real TopEditor the commit writes #editor and topEditorMatched follows (AT-TEM-06)
  topEditorChanged: { [B]: [BU, []], [I]: [IU, []], [E]: [IU, ["commitBlock"]], [C]: [IU, ["replaceTableBlock"]], [BU]: null, [IU]: null },
  topEditorMatched: { [B]: null, [I]: null, [E]: null, [C]: null, [BU]: [B, []], [IU]: [I, []] },
  embeddedImagePrepared: { [B]: null, [I]: null, [E]: [E, ["showToast"]], [C]: null, [BU]: null, [IU]: null },
  embeddedImagePreparationFailed: { [B]: null, [I]: null, [E]: [E, ["showToast"]], [C]: null, [BU]: null, [IU]: null },
  pictureGuidanceRequested: { [B]: null, [I]: [I, ["showToast"]], [E]: [E, ["showToast"]], [C]: [C, ["showToast"]], [BU]: null, [IU]: [IU, ["showToast"]] },
};

const IDS: Record<string, string> = {
  editModeToggled: "AT-BSM-01",
  editModeRequested: "AT-BSM-45",
  emptyDocumentStarted: "AT-BSM-03",
  blockTapped: "AT-BSM-04",
  otherBlockTapped: "AT-BSM-06",
  pointerPressedOutside: "AT-BSM-07",
  escapePressed: "AT-BSM-08",
  commitRequested: "AT-BSM-09",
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
  deleteBlockRequested: "AT-BDEL-05",
  blockRangeDeleteRequested: "AT-BSM-30",
  blockRangeCutRequested: "AT-BSM-31",
  blockRangeCopyRequested: "AT-BSM-32",
  undoKeyPressedInEditor: "AT-BSM-41",
  findKeyPressed: "AT-BSM-42",
  formatKeyPressed: "AT-BSM-43",
  inputBesideEditCame: "AT-BSM-44",
  emptyBlockRendered: "AT-BSM-34",
  topEditorChanged: "AT-BSM-35",
  topEditorMatched: "AT-BSM-36",
  embeddedImagePrepared: "AT-PIC-04",
  embeddedImagePreparationFailed: "AT-PIC-04a",
  pictureGuidanceRequested: "AT-PIC-04b",
};
// Summary: The map shall give the taps with unrendered text in #editor an ID of their own.
const UNRENDERED_TAP_IDS: Record<string, string> = { blockTapped: "AT-BSM-05", cellTapped: "AT-BSM-20", tableSourceTapped: "AT-BSM-22" };
const idOf = (event: string, state: string) => (state === BU || state === IU ? UNRENDERED_TAP_IDS[event] : undefined) ?? IDS[event];

const CELLS = Object.entries(TABLE).flatMap(([event, row]) =>
  STATES.map((state): [id: string, event: string, state: string, cell: ExpectedCell | null] => [idOf(event, state), event, state, row[state]]),
);

describe("AT-BSM 11-c block edit state machine: all 246 cells", () => {
  it("should cover 41 events x 6 states", () => {
    expect(CELLS).toHaveLength(246);
  });

  it.each(CELLS)("should follow the 11-c table (next state and side effects) for %s %s in %s", async (_id, event, state, cell) => {
    await inState(state);
    const spies = spyAll();
    // Why: An empty model has no block to press, so the render of the empty document never ends here and DOC stays.
    if (event === "emptyDocumentStarted") spies.startEmptyDocument.mockReturnValue(new Promise(() => {}));
    const body = s.drawing.body.getBody();
    const stimulus = DOM_STIMULI[event]?.[state];
    const target = TARGETS[event]?.() ?? null;
    if (stimulus) stimulus();
    else s.bec.dispatch(event, target);

    if (target?.kind === "pictureGuidance") {
      expect(vi.mocked(target.preventPaste).mock.calls).toEqual(cell === null ? [] : [[]]);
      expect(s.host.showToast.mock.calls).toEqual(cell === null ? [] : [[CONFIG.messages.picturePaste.openBlock]]);
    }
    if (cell === null) {
      // Why: "-" means no state change and no side effect at all.
      expect(calledNames(spies)).toEqual([]);
      expect(s.drawing.body.getBody()).toBe(body);
      expect(observedState()).toBe(state);
      return;
    }
    const [next, effects] = cell;
    expect(calledNames(spies).filter((n) => !["replaceBlocks", "onEditorInput"].includes(n))).toEqual(effects);
    expect(observedState()).toBe(next);
    await drawn(s);
  });
});

it("AT-BDEL-05 (INV-146, 11-c) should leave a stale cell open and its delete shortcut with the browser", async () => {
  await inState(C);
  const cell = s.bec._cells.openCellElement();
  const body = s.drawing.body;
  const replacement = body.prepareDocument("Replacement document.\n", 42);
  body.takeDocument(replacement);
  const spies = spyAll();
  const key = new KeyboardEvent("keydown", { key: "d", ctrlKey: true, cancelable: true });

  expect(s.bec.take("deleteBlockRequested", null, { accept: () => key.preventDefault() })).toBe(false);
  expect(key.defaultPrevented).toBe(false);
  expect(s.bec._currentBlockEditState).toBe(C);
  expect(s.bec._cells.openCellElement()).toBe(cell);
  expect(body.getModel()).toBe(replacement.model);
  expect(calledNames(spies)).toEqual([]);
});

describe("AT-BSM-15 the blockEditStateMachine definition matches the spec", () => {
  it("should show exactly the transitions of the table in the spec diagram (11-c)", () => {
    expect(diagramTransitions("11-c")).toEqual(tableTransitions(blockEditStateMachine));
  });

  it("should evaluate the guards in the order of the spec", () => {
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
    const d = [blockEditStateMachine.deleteBlockRequested[E], blockEditStateMachine.deleteBlockRequested[C]] as Transition[][];
    expect(d.map((cells) => cells.map((c) => [c.to, c.guard ?? "else", c.actions]))).toEqual([
      [[I, "canDeleteOpenBlock&&hasUncommittedChange", ["commitBlock", "deleteCommittedBlock"]], [I, "canDeleteOpenBlock&&hasNoChange", ["deleteOpenBlock"]]],
      [[I, "canDeleteOpenBlock&&hasUncommittedChange", ["commitCell", "endTableSession", "deleteCommittedBlock"]], [I, "canDeleteOpenBlock&&hasNoChange", ["deleteOpenBlock"]]],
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
    ...Object.entries(OPPOSITE_GUARDS),
    ["isCellTarget", "isShowOnlyTarget"],
  ];
  const excludes = (a: string, b: string) => {
    const [inA, inB] = [a.split("&&"), b.split("&&")];
    return EXCLUSIVE.some((group) => group.some((x) => inA.includes(x) && group.some((y) => y !== x && inB.includes(y))));
  };

  it("should give guards that exclude each other to any two guards of a pair, with at most the last alternative without one (else)", () => {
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
  ] as [string, BlockEditTarget | null][])("should plan the commit once and end the table session on %s with a lost table id", async (event, target) => {
    s = await setupEdit(DOC, { editMode: true });
    tap(cellEl(0, 0));
    expect(s.bec.cellState() !== null).toBe(true);
    const plan = vi.spyOn(s.bec._cells, "canKeepTableId").mockReturnValue(false);
    s.bec.dispatch(event, target);
    expect(plan).toHaveBeenCalledTimes(1);
    expect(s.host.showToast).toHaveBeenCalledWith(CONFIG.messages.edit.tableEditEnded);
    expect(observedState()).toBe(I);
  });
});

describe("AT-BSM cell details", () => {
  it("AT-BSM-02 should commit first on editModeToggled while editing (the model has the text before the call returns)", async () => {
    await inState(E);
    s.host.shown = false;
    s.bec.dispatch("editModeToggled");
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    expect(s.editor()).toBeNull();
  });

  it("AT-BSM-03a should open the editor on the empty first block, focused, on emptyDocumentStarted, and insert the typed text on commit", async () => {
    s = await setupEdit(null, { editMode: false });
    s.bec.dispatch("emptyDocumentStarted");
    await drawn(s);
    expect(s.host.shown).toBe(true);
    const ta = s.editor();
    expect(ta).not.toBeNull();
    expect(ta.value).toBe("");
    expect(document.activeElement).toBe(ta);
    expect(s.drawing.body.getBody()).toBe("");
    ta.value = "# New";
    pointer(document.body, "pointerdown");
    expect(s.drawing.body.getBody()).toContain("# New");
    expect((s.drawing.body.getModel() as MarkdownBlockModel).getBlocks()).toHaveLength(1);
  });

  it("AT-BSM-03b should change nothing for an empty commit on the empty block", async () => {
    s = await setupEdit(null, { editMode: false });
    s.bec.dispatch("emptyDocumentStarted");
    await drawn(s);
    const insert = vi.spyOn(s.drawing.editing, "insertBlock");
    pointer(document.body, "pointerdown");
    expect(insert).not.toHaveBeenCalled();
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BSM-34a should open nothing and keep the focus when #editor was typed in before the empty block's render", async () => {
    s = await setupEdit(null, { editMode: false });
    s.bec.dispatch("emptyDocumentStarted");
    s.typeInTopEditor();
    await drawn(s);
    expect(s.editor()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it("AT-BSM-04 should open the empty block of an empty document on a tap (INV-49)", async () => {
    s = await setupEdit("", { editMode: true });
    await flush();
    const empty = s.preview.querySelector(".md-block-empty") as HTMLElement;
    expect(empty).not.toBeNull();
    tap(empty);
    expect(s.editor()).not.toBeNull();
    expect(s.editor().value).toBe("");
  });

  it("AT-BSM-05 should render from #editor instead of opening on a tap with unrendered #editor changes", async () => {
    await inState(I);
    s.typeInTopEditor();
    tap(secondEl().firstElementChild as HTMLElement);
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(1);
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-BSM-08a should apply and close on Esc while editing, do nothing during IME (guard isImeIdle), and let Undo then take it back", async () => {
    await inState(E);
    const ta = s.editor();
    ta.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    s.bec.dispatch("escapePressed");
    expect(s.bec.isEditing()).toBe(true);
    ta.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    s.bec.dispatch("escapePressed");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    await flush();
    expect((helloEl().firstElementChild as Element).textContent).toBe("Hello changed.");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-BSM-08b should apply a changed cell on Esc and end the table session (owner ruling D1)", async () => {
    await inState(C);
    keydown(cellEl(1, 0), "Escape");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.drawing.body.getBody()).toContain("| x changed |");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-BSM-08c should remove the block on Esc with everything deleted, as a press outside, and bring it back with Ctrl+Z (D9)", async () => {
    await inState(E);
    s.editor().value = "";
    s.bec.dispatch("escapePressed");
    expect(s.drawing.body.getBody()).not.toContain("Hello");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it.each(["documentReplaced", "documentCleared", "viewSwitchedToCode"])(
    "AT-BSM-11..13 should discard the editor without committing on %s",
    async (event) => {
      await inState(E);
      const commit = vi.spyOn(s.drawing.editing, "commitBlock");
      s.bec.dispatch(event);
      expect(commit).not.toHaveBeenCalled();
      expect(s.editor()).toBeNull();
      expect(s.drawing.body.getBody()).toBe(DOC);
    },
  );

  it("AT-BSM-14d should commit before it returns on fullRenderRequested while editing (the caller then enqueues the render)", async () => {
    await inState(E);
    s.bec.dispatch("fullRenderRequested");
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });

  it("AT-BSM-17a should commit nothing, close the editor and undo the last unit on undoRequested in editingBlock without a change", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown"); // Why: The press commits and makes the undo record.
    tap(secondEl().firstElementChild as HTMLElement); // Why: The second block is open without a change.
    expect(s.bec.hasUncommittedChange()).toBe(false);
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    s.bec.dispatch("undoRequested");
    expect(commit).not.toHaveBeenCalled();
    expect(s.editor()).toBeNull();
    expect(s.drawing.body.getBody()).toBe(DOC);
    expect(observedState()).toBe(I);
  });

  it("AT-BSM-17b should apply a change and undo that unit only on undoRequested in editingBlock, and bring it back with Redo (INV-48 (1), D3)", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown");
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second changed.";
    s.bec.dispatch("undoRequested");
    expect(s.editor()).toBeNull();
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    expect(s.drawing.body.canUndo()).toBe(true);
    expect(s.drawing.body.canRedo()).toBe(true);
    s.bec.dispatch("redoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed.").replace("Second para.", "Second changed."));
  });

  it("AT-BSM-17c should close the editor and undo nothing before it for a change the commit drops (only line end spaces) (R1)", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown"); // Why: The press makes a unit.
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second para.   "; // Why: These spaces make no line break, so the commit keeps the raw (INV-71 (6)).
    expect(s.bec.hasUncommittedChange()).toBe(true);
    const undo = vi.spyOn(s.drawing.editing, "undoLastCommit");
    s.bec.dispatch("undoRequested");
    expect(s.editor()).toBeNull();
    expect(undo).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });

  it("AT-BSM-17d should close a changed cell whose commit makes no unit and undo nothing before it (R1)", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown"); // Why: The press makes a unit.
    tap(cellEl(1, 0));
    typeInCell(cellEl(1, 0), "x changed");
    expect(s.bec.hasUncommittedChange()).toBe(true);
    // Why: The cell commit makes no unit, as the model stays as it is.
    vi.spyOn(s.drawing.editing, "takeTableBody").mockReturnValue(undefined);
    vi.spyOn(s.drawing.editing, "replaceTableBlock").mockReturnValue(Promise.resolve());
    const undo = vi.spyOn(s.drawing.editing, "undoLastCommit");
    s.bec.dispatch("undoRequested");
    expect(s.bec.isEditing()).toBe(false);
    expect(undo).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
  });

  it("AT-BSM-28a should close an unchanged editor or cell first on redoRequested, keep a changed one and the redo record (R2), and render #editor changes instead (R3)", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.canRedo()).toBe(true);
    // Why: A redo with a changed editor does nothing.
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second changed.";
    s.bec.dispatch("redoRequested");
    expect(s.editor()).not.toBeNull();
    expect(s.drawing.body.canRedo()).toBe(true);
    // Why: Unchanged again, the editor closes and then the redo runs.
    s.editor().value = "Second para.";
    s.bec.dispatch("redoRequested");
    expect(s.editor()).toBeNull();
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    expect(s.drawing.body.canRedo()).toBe(false);
    // Why: With a cell without a change the session ends and then the redo runs, which has nothing left here.
    s.bec.dispatch("undoRequested");
    tap(cellEl(1, 0));
    expect(s.bec.cellState() !== null).toBe(true);
    s.bec.dispatch("redoRequested");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.drawing.body.getBody()).toBe(DOC.replace("Hello world.", "Hello changed."));
    // Why: Unrendered #editor changes are rendered instead of a redo (R3).
    s.bec.dispatch("undoRequested");
    const redo = vi.spyOn(s.drawing.editing, "redoLastCommit");
    s.typeInTopEditor();
    s.bec.dispatch("redoRequested");
    expect(s.host.renderFromEditor).toHaveBeenCalled();
    expect(redo).not.toHaveBeenCalled();
  });

  it("AT-BSM-28b should empty the redo record with a new unit after an undo", async () => {
    s = await setupEdit(DOC);
    tap(helloEl().firstElementChild as HTMLElement);
    s.editor().value = "Hello changed.";
    pointer(document.body, "pointerdown");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.canRedo()).toBe(true);
    tap(secondEl().firstElementChild as HTMLElement);
    s.editor().value = "Second changed.";
    s.bec.dispatch("escapePressed");
    expect(s.drawing.body.canRedo()).toBe(false);
  });

  it("AT-BSM-17e should render from #editor instead on undoRequested with unrendered #editor changes (INV-45)", async () => {
    await inState(I);
    const undo = vi.spyOn(s.drawing.editing, "undoLastCommit");
    s.typeInTopEditor();
    s.bec.dispatch("undoRequested");
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(1);
    expect(undo).not.toHaveBeenCalled();
  });

  it("AT-BSM-18 should not ask the target on previewDoubleClicked with an unrendered editor, and then apply the guards empty document and block", async () => {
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

  it("should remove the document pointer listeners on leaving edit mode, so that a tap then opens nothing", async () => {
    await inState(I);
    s.host.shown = false;
    s.bec.dispatch("editModeToggled");
    tap(secondEl().firstElementChild as HTMLElement);
    expect(s.bec.isEditing()).toBe(false);
  });
});

describe("AT-BSM-15 the blockEditStateMachine definition matches the table", () => {
  it("should have the same 41 events as the table, and the same next state in all 246 cells", () => {
    expect(Object.keys(TABLE)).toHaveLength(41);
    expect(Object.keys(blockEditStateMachine).sort()).toEqual(Object.keys(TABLE).sort());
    for (const [event, row] of Object.entries(TABLE)) {
      for (const state of STATES) {
        const def = blockEditStateMachine[event][state];
        // Why: The changed editor of the TABLE above has no cell for it, and an unchanged one has (AT-BSM-41a).
        if (event === "undoKeyPressedInEditor" && state === E) expect(def).toMatchObject({ to: I, guard: "hasNoChange" });
        // Why: The editor of the TABLE above holds a paragraph, for which both guards are false (AT-BSM-46).
        else if (event === "cellBelowRequested" && state === E) expect((def as Transition[]).map((c) => [c.to, c.guard])).toEqual([[E, "isTableSource&&hasSourceRowBelow"], [I, "isTableSource&&isInLastSourceRow"]]);
        else if (row[state] === null) expect(def, `${event} x ${state}`).toBeNull();
        else {
          const cells: Transition[] = Array.isArray(def) ? def : [def];
          // Why: The TABLE above expects the else of a double click without a target and the [else] of Enter on the last row, and the first cell elsewhere.
          let expected = cells[0];
          const lastOnes = ["previewDoubleClicked", "cellBelowRequested", "escapePressed", "embeddedImagePrepared"];
          if (lastOnes.includes(event)) expected = cells[cells.length - 1];
          if (event === "escapePressed" && (state === E || state === C)) expected = cells[0]; // Why: The else is an Esc of an IME.
          if (event === "cellTapped" && state !== C) expected = cells[0];
          if (event === "insertedBlockRendered") expected = cells[1];
          expect(expected.to, `${event} x ${state}`).toBe((row[state] as ExpectedCell)[0]);
        }
      }
    }
  });

  it("should list the actions of the spec table in the main cells", () => {
    const act = (event: string, state: string) => (blockEditStateMachine[event][state] as Transition).actions;
    expect(act("editModeToggled", E)).toEqual(["commitBlock", "hidePalette"]);
    expect(act("emptyDocumentStarted", B)).toEqual(["startEmptyDocument", "showPalette"]);
    expect(act("emptyDocumentStarted", I)).toEqual(["startEmptyDocument"]);
    expect(act("emptyBlockRendered", I)).toEqual(["openBlockEditor"]);
    expect(act("blockTapped", I)).toEqual(["openBlockEditor"]);
    const rendering = ["blockTapped", "cellTapped", "tableSourceTapped", "undoRequested", "redoRequested", "gapInsertRequested", "blockInsertRequested", "blockRangeDeleteRequested", "blockRangeCutRequested"];
    for (const event of rendering) expect(blockEditStateMachine[event][IU], event).toEqual({ to: IU, actions: ["renderFromEditor", "showToast"] });
    expect(act("blockRangeCopyRequested", IU)).toEqual(["copyBlockRange"]);
    expect((blockEditStateMachine.escapePressed[IU] as Transition[]).map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [IU, "hasBlockRange", ["clearBlockRange"]],
      [IU, "hasNoBlockRange&&hasOpenSubPalette", []],
      [BU, "else", ["hidePalette"]],
    ]);
    expect(act("otherBlockTapped", E)).toEqual(["commitBlock", "resolveBlockById", "openBlockEditor"]);
    // Why: A block range goes first, then the palette (INV-74, D14).
    expect((blockEditStateMachine.escapePressed[I] as Transition[]).map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([
      [I, "hasBlockRange", ["clearBlockRange"]],
      [I, "hasNoBlockRange&&hasOpenSubPalette", []],
      [B, "else", ["hidePalette"]],
    ]);
    expect(act("blockRangeDeleteRequested", I)).toEqual(["deleteBlockRange"]);
    expect(act("blockRangeCutRequested", I)).toEqual(["cutBlockRange"]);
    expect(act("blockRangeCopyRequested", I)).toEqual(["copyBlockRange"]);
    // Why: An Esc of an IME is taken and does nothing, so no window of the page closes at it.
    expect((blockEditStateMachine.escapePressed[E] as Transition[]).map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([[I, "isImeIdle", ["commitBlock"]], [E, "else", []]]);
    expect((blockEditStateMachine.escapePressed[C] as Transition[]).map((c) => [c.to, c.guard ?? "else", c.actions])).toEqual([[I, "isImeIdle", ["commitCell", "endTableSession"]], [C, "else", []]]);
    expect(act("documentReplaced", E)).toEqual(["sendDocumentLeft", "discardBlockEditor"]);
    expect(act("documentCleared", E)).toEqual(["sendDocumentLeft", "discardBlockEditor", "hidePalette"]);
    expect(act("viewSwitchedToCode", E)).toEqual(["sendDocumentLeft", "discardBlockEditor", "hidePalette"]);
    expect(act("fullRenderRequested", B)).toEqual(["enqueueFullRender"]);
    expect(act("fullRenderRequested", E)).toEqual(["commitBlock", "enqueueFullRender"]);
    expect(act("editorFocused", E)).toEqual(["commitBlock"]);
    expect(act("pointerPressedOutside", E)).toEqual(["commitBlock"]);
    expect(act("commitRequested", E)).toEqual(["commitBlock"]);
    expect(act("topEditorChanged", E)).toEqual(["commitBlock"]);
    expect(act("topEditorChanged", C)).toEqual(["commitCell", "endTableSession"]);
  });
});

describe("AT-BSM-26 / 27 inserts (INV-52)", () => {
  const insertTable = () => ({ kind: "insert" as const, raw: CONFIG.edit.tableTemplate, opens: "cell" as const });

  it("AT-BSM-26a should refuse in a code block with a toast and no change, the editor staying open with its text", async () => {
    s = await setupEdit("```js\nconst a = 1;\n```\n", { editMode: true });
    tap(s.block((b) => b.type === "code").el.firstElementChild as HTMLElement);
    const ta = s.editor();
    ta.setSelectionRange(8, 8);
    s.bec.dispatch("blockInsertRequested", insertTable());
    expect(s.bec.takeOneKey()).toBe(false);
    expect(s.host.showToast).toHaveBeenCalledWith(CONFIG.messages.edit.insertNotPossible);
    expect(s.editor()).toBe(ta);
    expect(s.drawing.body.getBody()).toBe("```js\nconst a = 1;\n```\n");
  });

  it("AT-BSM-26b should make two changes of the commit and the insert, with the table cutting the edited paragraph", async () => {
    s = await setupEdit("Para.\n", { editMode: true });
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "Line one\nLine two";
    s.editor().setSelectionRange(4, 4);
    const commit = vi.spyOn(s.drawing.editing, "commitBlock");
    const insert = vi.spyOn(s.drawing.editing, "insertBlock");
    s.bec.dispatch("blockInsertRequested", insertTable());
    await drawn(s);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(s.drawing.body.getBody()).toBe(`Line one\n\n${CONFIG.edit.tableTemplate}\n\nLine two\n`);
    expect(s.bec.cellState() !== null).toBe(true);
  });

  it("AT-BSM-27a should not open the inserted block when another tap came before the render (the tapped block stays open)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    s.bec.dispatch("blockInsertRequested", insertTable());
    tapSecond();
    await drawn(s);
    expect(s.bec.cellState() !== null).toBe(false);
    expect(s.editor().value).toBe("Second para.");
  });

  it("AT-BSM-27b should not open the inserted block when the model changed before the render (an Undo)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    s.bec.dispatch("blockInsertRequested", insertTable());
    s.bec.dispatch("undoRequested");
    await drawn(s);
    expect(s.bec.isEditing()).toBe(false);
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-BSM-27c should open a Mermaid sample's source with the caret at the end of the diagram's first line, scrolled into view the least", async () => {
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

  it("AT-BSM-27e should only scroll the first of the math boxes into view", async () => {
    s = await setupEdit(DOC, { editMode: true });
    const reveal = vi.spyOn(s.scrollMemento, "reveal").mockImplementation(() => {});
    s.bec.dispatch("blockInsertRequested", mathBoxes);
    const first = (s.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.raw.startsWith("Maxwell")) as Readonly<MarkdownBlock>;
    await drawn(s);
    expect(reveal.mock.calls).toEqual([[s.markdownRenderer.getBlockElement(first.id)]]);
    expect(s.bec.isEditing()).toBe(false);
  });

  it.each([
    ["the math boxes", mathBoxes],
    ["a table", { kind: "insert" as const, raw: CONFIG.edit.tableTemplate, opens: "cell" as const }],
  ])("AT-BSM-27f should open and scroll nothing for %s when #editor was typed in before the render", async (_name, target) => {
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

  it("AT-BSM-26c should make the inserted block the last opened one at once (review L5), with the insert pending until it opens (D5)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    expect(s.bec.takeOneKey()).toBe(false);
    s.bec.dispatch("blockInsertRequested", insertTable());
    const table = (s.drawing.body.getModel() as MarkdownBlockModel).getBlocks().find((b) => b.raw.startsWith("| Col1")) as Readonly<MarkdownBlock>;
    expect(s.bec.getLastOpenedBlockId()).toBe(table.id);
    expect(s.bec.takeOneKey()).toBe(true);
    await drawn(s);
    expect(s.bec.takeOneKey()).toBe(false);
    expect(s.bec.cellState() !== null).toBe(true);
  });

  it("AT-BSM-26d should drop on a cut the line end spaces that no longer make a line break, and bring them back with Undo (review L4)", async () => {
    s = await setupEdit("Para.\n", { editMode: true });
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "x  \ny";
    s.editor().setSelectionRange(1, 1);
    s.bec.dispatch("blockInsertRequested", insertTable());
    await drawn(s);
    expect(s.drawing.body.getBody()).toBe(`x\n\n${CONFIG.edit.tableTemplate}\n\ny\n`);
    s.bec.dispatch("escapePressed");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe("x  \ny\n");
  });

  it("AT-BSM-27d should open nothing when the block to open is not of the inserted kind (a whole-document model) (review L2)", async () => {
    s = await setupEdit(DOC, { editMode: true });
    const para = s.block((b) => b.raw.startsWith("Hello")).block;
    vi.spyOn(s.drawing.editing, "insertBlock").mockReturnValue({ rendering: Promise.resolve(), blockId: para.id, lastBlockId: para.id });
    const reveal = vi.spyOn(s.scrollMemento, "reveal");
    s.bec.dispatch("blockInsertRequested", insertTable());
    await drawn(s);
    expect(s.bec.isEditing()).toBe(false);
    expect(s.host.showToast).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    expect(s.bec.takeOneKey()).toBe(false);
  });
});

describe("AT-BSM-37 an error in a transition: the state follows what is open (RVF-72)", () => {
  const fail = () => {
    throw new Error("commit failed");
  };
  const insertTable = () => s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });

  it("should not refuse the next insert from the palette after the commit of a block fails once its editor closed", async () => {
    await inState(E);
    vi.spyOn(s.drawing.editing, "commitBlock").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("pointerPressedOutside")).toThrow("commit failed");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec._currentBlockEditState).toBe(I);
    s.host.showToast.mockClear();
    insertTable();
    expect(s.host.showToast).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody()).toContain(CONFIG.edit.tableTemplate);
  });

  it("should end the table session and open a cell on the next tap after the commit of a cell fails once the cell closed", async () => {
    await inState(C);
    vi.spyOn(s.drawing.editing, "replaceTableBlock").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("nextCellRequested")).toThrow("commit failed");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec._currentBlockEditState).toBe(I);
    tap(cellEl(0, 0));
    expect(s.bec.cellState() !== null).toBe(true);
  });

  it("should end the session and show a later Undo of the table when a cell fails to open after its table session began", async () => {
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

  it("should turn edit mode on, so that an insert works, when a double-click while browsing shows the palette and the cell fails to open", async () => {
    await inState(B);
    vi.spyOn(s.bec._cells, "openCell").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("previewDoubleClicked", cellTarget(1, 0))).toThrow("commit failed");
    expect(s.host.shown).toBe(true);
    expect(s.bec._currentBlockEditState).toBe(I);
    insertTable();
    expect(s.drawing.body.getBody()).toContain(CONFIG.edit.tableTemplate);
  });

  it("should stay browsing when the start of an empty document fails before the palette is shown", async () => {
    await inState(B);
    vi.spyOn(s.drawing.viewKind, "startEmptyDocument").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("emptyDocumentStarted")).toThrow("commit failed");
    expect(s.bec._currentBlockEditState).toBe(B);
  });

  it("should throw the first error and fit the state to the screen when the host fails too while the state is put right", async () => {
    await inState(C);
    vi.spyOn(s.drawing.editing, "replaceTableBlock").mockImplementationOnce(fail);
    s.host.onEditStateChanged.mockImplementation(() => {
      throw new Error("host failed");
    });
    vi.spyOn(s.drawing.rendering, "releaseBlock").mockImplementationOnce(() => {
      throw new Error("release failed");
    });
    expect(() => s.bec.dispatch("nextCellRequested")).toThrow("commit failed");
    s.host.onEditStateChanged.mockReset();
    expect(s.bec.isEditing()).toBe(false);
    expect(s.bec._currentBlockEditState).toBe(I);
  });

  it("should commit the editor on Esc when the opening of a block fails after its editor is on the page", async () => {
    await inState(I);
    vi.spyOn(BlockTextarea.prototype, "_attachOverlay").mockImplementationOnce(fail);
    expect(() => s.bec.dispatch("blockTapped", { kind: "block", id: s.block((b) => b.raw.startsWith("Hello")).block.id })).toThrow("commit failed");
    expect(s.bec._currentBlockEditState).toBe(E);
    s.editor().value = "Hello changed.";
    s.bec.dispatch("escapePressed");
    expect(s.drawing.body.getBody()).toContain("Hello changed.");
    expect(s.bec._currentBlockEditState).toBe(I);
  });
});

describe("AT-BSM-26 a huge paragraph (re-check N2)", () => {
  it("should run no inline lexing over CONFIG.edit.invisibleMarkMaxChars and cut the paragraph by line", async () => {
    s = await setupEdit("Para.\n", { editMode: true });
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    const tail = "x".repeat(CONFIG.edit.invisibleMarkMaxChars);
    s.editor().value = `alpha **beta\ngamma** ${tail}`;
    s.editor().setSelectionRange(3, 3);
    const inline = vi.spyOn(s.markdownRenderer, "lexInline");
    s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });
    expect(inline).not.toHaveBeenCalled();
    expect(s.drawing.body.getBody().startsWith(`alpha **beta\n\n${CONFIG.edit.tableTemplate}\n\ngamma** x`)).toBe(true);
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

describe("AT-BSM-40 what follows an event reads its result, and no event starts in the middle of a transition (3.3, 11-c)", () => {
  async function openChanged() {
    await inState(E);
    s.editor().value = "Hello changed.";
  }

  it("AT-BSM-40a (INV-30) should run what follows an event only after the commit and all that came from it", async () => {
    await openChanged();
    const seen: unknown[] = [];
    s.bec.dispatch("commitRequested", null, () => seen.push(s.bec._currentBlockEditState, s.drawing.body.getBody().includes("Hello changed.")));
    expect(seen).toEqual([I, true]);
  });

  it("AT-BSM-40b (INV-30) should drop what follows an event and give the error to failed when the commit throws, with the editor still open", async () => {
    await openChanged();
    vi.spyOn(s.drawing.editing, "prepareBlock").mockImplementationOnce(() => {
      throw new Error("commit failed");
    });
    const then = vi.fn();
    const failed = vi.fn(() => true);
    s.bec.dispatch("commitRequested", null, then, failed);
    expect([then.mock.calls, failed.mock.calls]).toEqual([[], [[new Error("commit failed")]]]);
    expect([s.editor().value, s.bec._currentBlockEditState]).toEqual(["Hello changed.", E]);
  });

  it("AT-BSM-40c (3.3) should handle an event that comes in the middle of a transition after it", async () => {
    await openChanged();
    const seen: string[] = [];
    const tellEvent = () => {
      s.bec.dispatch("topEditorChanged");
      seen.push(s.bec._currentBlockEditState);
    };
    s.host.onEditStateChanged.mockImplementationOnce(tellEvent);
    s.bec.dispatch("escapePressed");
    expect([seen, s.bec._currentBlockEditState]).toEqual([[E], IU]);
  });

  it("AT-BSM-40d (INV-31) should start an empty document only after the transition that enters the edit mode, and show the palette after the start", async () => {
    await inState(B);
    const order: string[] = [];
    const start = vi.spyOn(s.drawing.viewKind, "startEmptyDocument");
    start.mockImplementationOnce(() => {
      order.push(`start in ${s.bec._currentBlockEditState}`);
      return new Promise(() => {});
    });
    s.host.showPalette.mockImplementationOnce(() => order.push("palette"));
    s.bec.dispatch("emptyDocumentStarted");
    expect(order).toEqual([`start in ${I}`, "palette"]);
  });
});

describe("AT-BSM-41 the inputs that the block editor takes or leaves (5.11, 11-c)", () => {
  it("AT-BSM-41a (INV-59) should apply an unchanged editor and undo the unit before it on Ctrl+Z in the editor", async () => {
    await inState(E);
    s.bec.dispatch("commitRequested");
    await drawn(s);
    tap(s.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
    s.bec.dispatch("undoKeyPressedInEditor");
    expect([s.bec._currentBlockEditState, s.drawing.body.getBody()]).toEqual([I, DOC]);
  });

  it.each([[B], [BU]])("AT-BSM-41b (INV-31) should not enter the edit mode from %s on editModeRequested without a document", async (state) => {
    await inState(state);
    vi.spyOn(s.drawing.body, "getModel").mockReturnValue(null);
    s.bec.dispatch("editModeRequested");
    expect([s.bec._currentBlockEditState, s.host.showPalette.mock.calls]).toEqual([state, []]);
  });

  it("AT-BSM-41c (INV-14, 3.3) should accept an input before it is handled and tell it after that, take a held one without doing it, and leave one that means nothing", async () => {
    await inState(I);
    const seen: string[] = [];
    s.host.openFind.mockImplementation(() => seen.push("find"));
    const accept = () => seen.push("accepted");
    const handled = () => seen.push("handled");
    expect(s.bec.take("findKeyPressed", null, { accept, handled })).toBe(true);
    expect(s.bec.take("findKeyPressed", null, { accept, handled, isHeld: true })).toBe(true);
    expect(s.bec.take("formatKeyPressed", { kind: "format", command: "bold" }, { accept, handled })).toBe(false);
    expect(seen).toEqual(["accepted", "handled", "find", "accepted"]); // Why: Find opens from the queue, which handled does not wait for.
  });

  it("AT-BSM-41d (INV-50, 3.3) should tell that an input was handled also when its handling threw", async () => {
    await inState(I);
    const handled = vi.fn();
    vi.spyOn(s.drawing.editing, "redoLastCommit").mockImplementation(() => {
      expect(handled).not.toHaveBeenCalled();
      throw new Error("redo");
    });
    expect(() => s.bec.take("redoRequested", null, { handled })).toThrow("redo");
    expect(handled).toHaveBeenCalledOnce();
  });
});

describe("AT-BSM-46 the cell below in a table's source (INV-118 (6), 11-c)", () => {
  async function openSource(caretAfter: string) {
    s = await setupEdit(DOC, { editMode: true });
    tap(tabEl());
    const at = s.editor().value.indexOf(caretAfter) + caretAfter.length;
    s.editor().setSelectionRange(at, at);
  }

  it("AT-BSM-46a should put the caret at the end of the text below, over the delimiter row, and change no text", async () => {
    await openSource("| A");
    const before = s.editor().value;
    const fit = vi.spyOn(BlockTextareaHeight.prototype, "fitKeepingView");
    expect(s.bec.take("cellBelowRequested")).toBe(true);
    expect(fit.mock.calls).toEqual([[true]]); // Why: The caret can be on a line out of view (INV-40).
    const { value, selectionStart, selectionEnd } = s.editor();
    expect([s.bec._currentBlockEditState, value, value.slice(0, selectionStart).endsWith("| x"), selectionEnd]).toEqual([E, before, true, selectionStart]);
  });

  it("AT-BSM-46b should commit and close the editor on the last row, as in the cells", async () => {
    await openSource("| x");
    s.editor().setRangeText("2", s.editor().selectionStart, s.editor().selectionStart, "end");
    expect(s.bec.take("cellBelowRequested")).toBe(true);
    expect([s.bec._currentBlockEditState, s.drawing.body.getBody().includes("x2")]).toEqual([I, true]);
  });

  it("AT-BSM-46c should not take it in the editor of another block", async () => {
    await inState(E);
    expect(s.bec.take("cellBelowRequested")).toBe(false);
  });
});

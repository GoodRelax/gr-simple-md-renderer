import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    showActionToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import BlockTextareaHeight from "../js/classes/BlockTextareaHeight.ts";
import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { setupApp, dropEvent, settle, BASE_TITLE } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

/** Summary: The type shall hold a mistake of the program and what makes it. */
type Break = [name: string, breakCommit: () => void];

// Spec: 11-c, 11-e, INV-21, INV-50.
// Why: A commit throws only by a mistake in the program, and also then the text the user typed must be in the editor or in the document, and the page must warn before it closes.

const DOC = "# Title\n\nHello world.\n\nSecond para.\n";
const TABLE = "# Title\n\n| A | B |\n|---|---|\n| x | y |\n\nEnd.\n";
const TYPED = "Typed text.";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let access: FakeFileAccess;

/** Why: jsdom gives an error of a handler to the window, and one that nobody takes fails the run. */
const takeError = (e: ErrorEvent) => e.preventDefault();

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "alert").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  window.addEventListener("error", takeError);
});

afterEach(() => {
  vi.restoreAllMocks();
  app?.teardown();
  app = null as unknown as TestApp;
  window.removeEventListener("error", takeError);
  vi.unstubAllGlobals();
});

const dropFile = (name: string, text: string) => document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), fakeFileHandle({ name, content: [text], calls: access.calls })));

async function openForEditing(md = DOC) {
  access = fakeFileAccess({});
  app = await setupApp({ fileAccess: access });
  dropFile("doc.md", md);
  await settle();
  access.calls.length = 0;
  keydown(document.body, "e");
}

/** Why: Every element of jsdom is at 0,0. */
function press(id: string) {
  const table = document.getElementById("paletteTableMenu") as HTMLElement;
  const button = (app.paletteRoot().querySelector(`#${id}`) ?? table.querySelector(`#${id}`)) as HTMLElement;
  pointer(button, "pointerdown", { x: 0, y: 0 });
  pointer(button, "pointerup", { x: 0, y: 0 });
}

const paragraph = (start: string) => app.block(isPara(start)).el.firstElementChild as HTMLElement;

function typeInBlock(text: string) {
  app.blockEditor().value = text;
  app.blockEditor().dispatchEvent(new Event("input", { bubbles: true }));
}

async function changeBlock() {
  await openForEditing();
  tap(paragraph("Hello"));
  typeInBlock(TYPED);
}

async function changeCell() {
  await openForEditing(TABLE);
  tap(app.preview.querySelector("td") as HTMLElement);
  typeInCell(TYPED);
}

function typeInCell(text: string) {
  const cell = app.preview.querySelector(".grsmd-cell-editing") as HTMLElement;
  cell.textContent = text;
  cell.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Why: An error in the queue comes at once, not in the promise. */
async function tryTo(start: () => Promise<void>) {
  try {
    await start();
  } catch {
    // Why: Only what stays after the error is under test.
  }
}

const save = (isSaveAs = false) => (isSaveAs ? app.ui.requestSaveAs() : app.ui.requestSave()).catch(() => {});

const fail = () => {
  throw new Error("commit failed");
};
const MODEL_BREAKS: Break = ["the new model cannot be made", () => void vi.spyOn(MarkdownBlockModel.prototype, "replaceBlock").mockImplementation(fail)];
const STATE_BREAKS: Break = ["the state cannot take the body", () => void vi.spyOn(app.state, "setMarkdownText").mockImplementation(fail)];
const AFTER_CLOSE: Break[] = [
  ["the block cannot be released", () => void vi.spyOn(app.drawing.rendering, "releaseBlock").mockImplementation(fail)],
  STATE_BREAKS,
  ["#editor cannot follow the model", () => void vi.spyOn(app.ui.topEditor, "followModel").mockImplementation(fail)],
  ["the undo record cannot be written", () => void vi.spyOn(app.drawing.body, "record").mockImplementation(fail)],
];
const BLOCK_AFTER_CLOSE: Break[] = [
  ["the prepared change cannot be read", () => void vi.spyOn(app.drawing.editing, "_takePrepared").mockImplementation(fail)],
  ["the commit of the block cannot start", () => void vi.spyOn(app.drawing.editing, "commitBlock").mockImplementation(fail)],
];
const breakCells = (method: string) => () => void vi.spyOn(app.ui.blockEdit._cells as unknown as Record<string, () => void>, method).mockImplementation(fail);
const CELL_AFTER_CLOSE: Break[] = [
  ["the change of the table cannot start", () => void vi.spyOn(app.drawing.editing, "replaceTableBlock").mockImplementation(fail)],
  ["the listeners of the cell cannot go", breakCells("_listen")],
  ["the cell cannot be made not editable", breakCells("_setEditable")],
  ["the marks of the cell cannot go", breakCells("_unmark")],
  ["the cell cannot be drawn", () => void vi.spyOn(app.markdownRenderer, "inlineHtml").mockImplementation(fail)],
];

/** Summary: The function shall return where the typed text is, and what tells the user that it is not saved. */
function kept() {
  const open = app.preview.querySelector("textarea")?.value ?? app.preview.querySelector(".grsmd-cell-editing")?.textContent ?? "";
  const unload = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(unload);
  return {
    isInEditorOrDocument: open.includes(TYPED) || app.drawing.body.getBody().includes(TYPED),
    isOnScreen: open.includes(TYPED) || (app.preview.textContent ?? "").includes(TYPED),
    isMarkedUnsaved: document.title === CONFIG.edit.titleUnsavedPrefix + BASE_TITLE,
    warnsBeforeClosing: unload.defaultPrevented,
  };
}
const ALL_KEPT = { isInEditorOrDocument: true, isOnScreen: true, isMarkedUnsaved: true, warnsBeforeClosing: true };

/** Summary: The function shall take the break away, as a mistake that comes once, and save again. */
async function saveOnceMore() {
  vi.restoreAllMocks();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  await save();
  return access.writes.map((write) => String(write.text).includes(TYPED));
}


describe("AT-BSM-47 a mistake while the user types or a cell opens leaves the mark and the cell right (INV-50, INV-134)", () => {
  it.each([
    ["a block", "the view cannot be fitted", async () => (await openForEditing(), tap(paragraph("Hello"))), () => typeInBlock(TYPED), () => void vi.spyOn(BlockTextareaHeight.prototype, "fitKeepingView").mockImplementation(fail)],
    ["a cell", "its hidden characters cannot be looked for", async () => (await openForEditing(TABLE), tap(app.preview.querySelector("td") as HTMLElement)), () => typeInCell(TYPED), breakCells("_hasStaleMarks")],
  ] as [string, string, () => Promise<unknown>, () => void, () => void][])("AT-BSM-47a (INV-50, INV-21) should show the unsaved mark for the text typed in %s when %s", async (_kind, _name, open, type, breakIt) => {
    await open();
    breakIt();
    type();
    expect(kept()).toEqual(ALL_KEPT);
  });

  it.each(["_markInvisible", "_setEditable", "_listen", "_readCell"])("AT-BSM-47b (INV-134) should leave the cell closed, with its text, and open it at the next tap when %s threw at the opening", async (method) => {
    await openForEditing(TABLE);
    const cell = app.preview.querySelector("td") as HTMLElement;
    breakCells(method)();
    tap(cell);
    vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect([app.ui.blockEdit._cells.isOpen(), cell.textContent, app.ui.blockEdit._currentBlockEditState]).toEqual([false, "x", "editModeIdle"]);
    tap(cell);
    expect(app.preview.querySelector(".grsmd-cell-editing")?.textContent).toBe("x");
  });
});

describe("AT-BSM-48 a mistake in a part of the edit mode leaves the others with it (INV-134)", () => {
  const PARTS = [["the gaps", "_gaps"], ["the block ranges", "_ranges"]] as const;
  const breakPart = (part: "_gaps" | "_ranges", method: "enable" | "disable") => vi.spyOn(app.ui.blockEdit[part] as unknown as Record<string, () => void>, method).mockImplementationOnce(fail);

  it.each(PARTS)("AT-BSM-48a should open a block at the first tap after %s could not start with the edit mode", async (_name, part) => {
    await openForEditing();
    keydown(document.body, "e");
    breakPart(part, "enable");
    keydown(document.body, "e");
    expect([app.ui.palette.isShown(), app.ui.blockEdit._currentBlockEditState]).toEqual([true, "editModeIdle"]);
    tap(paragraph("Hello"));
    expect(app.blockEditor().value).toBe("Hello world.");
  });

  it.each(PARTS)("AT-BSM-48b should open no block after %s could not end with the edit mode", async (_name, part) => {
    await openForEditing();
    breakPart(part, "disable");
    keydown(document.body, "e");
    expect([app.ui.palette.isShown(), app.ui.blockEdit._currentBlockEditState]).toEqual([false, "browsingPreview"]);
    tap(paragraph("Hello"));
    expect(app.preview.querySelector("textarea")).toBeNull();
  });
});

describe("AT-BSM-39 a commit that throws loses no typed text (11-c, 11-e, INV-21, INV-50)", () => {
  it.each([
    ...[MODEL_BREAKS, ...AFTER_CLOSE, ...BLOCK_AFTER_CLOSE].map(([name, breakCommit]) => ["block", name, changeBlock, breakCommit] as const),
    ...[...AFTER_CLOSE, ...CELL_AFTER_CLOSE].map(([name, breakCommit]) => ["cell", name, changeCell, breakCommit] as const),
  ])("AT-BSM-39a (INV-21, INV-50) should keep and mark the text of an open %s in [Save], and write it the next time, when %s", async (_kind, _name, change, breakCommit) => {
    await change();
    breakCommit();
    await save();
    await settle();
    expect(access.writes).toEqual([]);
    expect(kept()).toEqual(ALL_KEPT);
    expect(await saveOnceMore()).toEqual([true]);
  });

  const WAYS: [string, () => unknown][] = [
    ["a press outside", () => pointer(document.body, "pointerdown")],
    ["Esc", () => keydown(app.blockEditor(), "Escape")],
    ["a tap on another block", () => tap(paragraph("Second"))],
    ["Undo of the palette", () => press("paletteUndo")],
    ["Insert table", () => {
      press("paletteTable");
      press("paletteInsertTable");
    }],
    ["Save as", () => save(true)],
    ["a change of the theme", () => tryTo(() => app.ui.renderWithTheme("dark"))],
    ["a focus in #editor", () => app.elements.editor.focus()],
    ["leaving the edit mode", () => tryTo(() => app.ui.toggleEditPalette())],
  ];
  it.each(WAYS.flatMap(([way, go]) => [MODEL_BREAKS, STATE_BREAKS].map(([name, breakCommit]) => [way, name, go, breakCommit] as const)))("AT-BSM-39b (INV-21, INV-50) should keep and mark the text of an open block at %s when %s", async (_way, _name, go, breakCommit) => {
    await changeBlock();
    breakCommit();
    await go();
    await settle();
    expect(kept()).toEqual(ALL_KEPT);
    expect(await saveOnceMore()).toEqual([true]);
  });

  const CELL_WAYS: [string, () => unknown][] = [
    ["Tab", () => keydown(openCell(), "Tab")],
    ["Shift+Tab", () => keydown(openCell(), "Tab", { shiftKey: true })],
    ["Enter", () => keydown(openCell(), "Enter")],
    ["Esc", () => keydown(openCell(), "Escape")],
    ["a press outside", () => pointer(document.body, "pointerdown")],
    ["a tap on a block", () => tap(paragraph("End"))],
    ["an added row", () => tryTo(async () => app.ui.paletteCommands.runCommand("insertRow"))],
    ["leaving the edit mode", () => tryTo(() => app.ui.toggleEditPalette())],
  ];
  const openCell = () => app.preview.querySelector(".grsmd-cell-editing") as HTMLElement;
  const CELL_BREAKS = [...AFTER_CLOSE.filter(([name]) => name.startsWith("the undo record")), ...CELL_AFTER_CLOSE];
  it.each(CELL_WAYS.flatMap(([way, go]) => CELL_BREAKS.map(([name, breakCommit]) => [way, name, go, breakCommit] as const)))("AT-BSM-39v (INV-21, INV-62) should keep, mark and save the text of an open cell at %s when %s", async (_way, _name, go, breakCommit) => {
    await changeCell();
    breakCommit();
    await go();
    await settle();
    expect(kept()).toEqual(ALL_KEPT);
    expect(await saveOnceMore()).toEqual([true]);
  });

  const { saveFailed } = CONFIG.messages.edit;
  const { applyEdit } = CONFIG.failureMessages;
  const toasts = () => vi.mocked(showToast).mock.calls.map(([text]) => text);
  const breakPlans = () => (["replaceBlock", "planTableReplace"] as const).forEach((method) => void vi.spyOn(MarkdownBlockModel.prototype, method).mockImplementation(fail));
  const TELLING: [kind: string, way: string, change: () => Promise<void>, go: () => unknown, isSave: boolean][] = [
    ["block", "a press outside", changeBlock, WAYS[0][1], false],
    ["block", "Esc", changeBlock, WAYS[1][1], false],
    ["block", "a tap on another block", changeBlock, WAYS[2][1], false],
    ["block", "[Save]", changeBlock, () => save(), true],
    ["block", "Save as", changeBlock, () => save(true), true],
    ["cell", "Tab", changeCell, CELL_WAYS[0][1], false],
    ["cell", "a press outside", changeCell, CELL_WAYS[4][1], false],
    ["cell", "an added row", changeCell, CELL_WAYS[6][1], false],
    ["cell", "[Save]", changeCell, () => save(), true],
  ];
  it.each(TELLING)("AT-BSM-49a (INV-134 (4)) should tell once that the text of an open %s is kept at %s, when the document cannot take it", async (_kind, _way, change, go, isSave) => {
    await change();
    vi.mocked(showToast).mockClear();
    breakPlans();
    await go();
    await settle();
    expect(toasts()).toEqual([isSave ? saveFailed : applyEdit]);
    expect(kept()).toEqual(ALL_KEPT);
  });

  it.each(TELLING.filter(([, , , , isSave]) => !isSave).flatMap(([kind, way, change, go]) => (["the undo record", "the unsaved mark"] as const).map((part) => [kind, way, part, change, go] as const)))("AT-BSM-49b (INV-134 (4)) should tell nothing for a %s at %s when only %s failed, because the document has the text", async (_kind, _way, part, change, go) => {
    await change();
    vi.mocked(showToast).mockClear();
    if (part === "the undo record") vi.spyOn(app.drawing.body, "record").mockImplementation(fail);
    else vi.spyOn(app.ui.unsavedMark, "askMark").mockImplementation(fail);
    await go();
    await settle();
    expect(toasts()).toEqual([]);
    expect(app.drawing.body.getBody()).toContain(TYPED);
  });

  it("AT-BSM-50 (INV-73, INV-134) should show the text of a gap once when its editor could not be emptied", async () => {
    await changeGap();
    const gap = app.blockEditor().parentElement as HTMLElement;
    vi.spyOn(gap, "replaceChildren").mockImplementation(fail);
    keydown(app.blockEditor(), "Escape");
    await settle();
    expect(app.preview.querySelector("textarea")).toBeNull();
    expect(app.preview.textContent?.split(TYPED).length).toBe(2);
  });

  it("AT-BSM-49d (INV-134 (4), INV-55 (7)) should tell nothing at [Clear] when 11-c cannot follow it", async () => {
    await changeBlock();
    vi.mocked(showToast).mockClear();
    vi.spyOn(app.ui.blockEdit, "_nextTransition").mockImplementation(fail);
    app.elements.clearBtn.click();
    await settle();
    expect(toasts()).toEqual([]);
  });

  it("AT-BSM-49c (INV-134 (4)) should show one message and not one for each try while the user types in #editor and no commit works", async () => {
    await changeBlock();
    vi.mocked(showToast).mockClear();
    breakPlans();
    const { editor } = app.elements;
    for (const data of ["a", "b"]) {
      editor.focus();
      editor.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data, bubbles: true, cancelable: true }));
    }
    expect(toasts()).toEqual([applyEdit]);
  });

  async function changeGap() {
    await openForEditing();
    const [first, second] = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks();
    app.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: first.id, beforeBlockId: second.id } as Parameters<typeof app.ui.blockEdit.dispatch>[1]);
    typeInBlock(TYPED);
  }
  it.each([
    ["block", changeBlock, "insertTable", "_applyChange"],
    ["block", changeBlock, "insertTable", "_applyUnit"],
    ["gap", changeGap, "insertTable", "_applyChange"],
    ["cell", changeCell, "insertRow", "_applyChange"],
  ] as const)("AT-BSM-39z (INV-21, INV-48) should keep the text of a %s through the next change after the rest of its commit threw twice (%s, %s, %s)", async (_kind, change, command, method) => {
    await change();
    vi.spyOn(app.drawing.editing, method).mockImplementation(fail);
    await tryTo(async () => app.ui.paletteCommands.runCommand(command));
    await settle();
    vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => {});
    await tryTo(async () => app.ui.paletteCommands.runCommand("insertTable"));
    await settle();
    expect(app.drawing.body.getBody()).toContain(TYPED);
  });

  it.each([["block", changeBlock], ["cell", changeCell]] as const)("AT-BSM-39w (INV-48) should take the text of a %s back with one Undo after the undo record failed at first", async (_kind, change) => {
    await change();
    const body = app.drawing.body.getBody();
    vi.spyOn(app.drawing.editing, _kind === "block" ? "commitBlock" : "replaceTableBlock").mockImplementation(fail);
    pointer(document.body, "pointerdown");
    vi.restoreAllMocks();
    await settle();
    expect(app.drawing.body.getBody()).toContain(TYPED);
    app.ui.blockEdit.dispatch("undoRequested");
    expect(app.drawing.body.getBody()).toBe(body);
  });

  it.each([["block", changeBlock, "_closeEditor"], ["cell", changeCell, "_closeDom"]] as const)("AT-BSM-39x (INV-48) should take the text of a %s back with one Undo when the end of its editor threw", async (kind, change, method) => {
    await change();
    const body = app.drawing.body.getBody();
    (kind === "block" ? () => void vi.spyOn(app.ui.blockEdit as unknown as Record<string, () => void>, method).mockImplementation(fail) : breakCells(method))();
    pointer(document.body, "pointerdown");
    vi.restoreAllMocks();
    await settle();
    expect(app.drawing.body.getBody()).toContain(TYPED);
    app.drawing.editing.undoLastCommit();
    expect(app.drawing.body.getBody()).toBe(body);
  });

  it("AT-BSM-39y (INV-48) should keep the typed cell and delete no row when only the undo record of the deletion cannot be written", async () => {
    await changeCell();
    const record = app.drawing.body.record.bind(app.drawing.body);
    vi.spyOn(app.drawing.body, "record").mockImplementationOnce(record).mockImplementation(fail);
    await tryTo(async () => app.ui.paletteCommands.runCommand("rowDelete"));
    await settle();
    expect([app.drawing.body.getBody().includes(TYPED), app.drawing.body.canUndo()]).toEqual([true, true]);
  });

  it.each(AFTER_CLOSE)("AT-BSM-39g (INV-45, INV-21) should not put the old text of #editor over the committed text at a change of the theme after %s", async (_name, breakCommit) => {
    await changeBlock();
    breakCommit();
    keydown(app.blockEditor(), "Escape");
    vi.restoreAllMocks();
    await app.ui.renderWithTheme("dark");
    await settle();
    expect(kept()).toEqual(ALL_KEPT);
  });

  it.each(WAYS)("AT-BSM-39c (INV-28, INV-30) should leave the editor open with its text, and commit at the next try, when the new model cannot be made at %s", async (_way, go) => {
    await changeBlock();
    MODEL_BREAKS[1]();
    await go();
    expect([app.blockEditor()?.value, app.ui.blockEdit._currentBlockEditState, app.ui.palette.isShown()]).toEqual([TYPED, "editingBlock", true]);
    vi.mocked(MarkdownBlockModel.prototype.replaceBlock).mockRestore();
    keydown(app.blockEditor(), "Escape");
    expect([app.blockEditor(), app.drawing.body.getBody()]).toEqual([null, DOC.replace("Hello world.", TYPED)]);
  });

  it("AT-BSM-39d (INV-28) should close the editor on Esc, while no new model can be made, once its text is the block's again", async () => {
    await changeBlock();
    MODEL_BREAKS[1]();
    keydown(app.blockEditor(), "Escape");
    typeInBlock("Hello world.");
    keydown(app.blockEditor(), "Escape");
    expect([app.blockEditor(), app.drawing.body.getBody()]).toEqual([null, DOC]);
  });

  it("AT-BSM-39h (INV-28, INV-46) should commit and close on Esc, with and without a change, while no place on screen can be measured", async () => {
    await changeBlock();
    vi.spyOn(app.ui.blockEdit.scrollMemento, "captureAnchor").mockImplementation(fail);
    keydown(app.blockEditor(), "Escape");
    expect([app.blockEditor(), app.drawing.body.getBody()]).toEqual([null, DOC.replace("Hello world.", TYPED)]);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/^Measuring the place of the open editor of block \d+ failed:$/), "Error");
    await settle();
    vi.mocked(app.ui.blockEdit.scrollMemento.captureAnchor).mockRestore();
    tap(paragraph("Second"));
    vi.spyOn(app.ui.blockEdit.scrollMemento, "captureAnchor").mockImplementation(fail);
    keydown(app.blockEditor(), "Escape");
    expect(app.blockEditor()).toBeNull();
  });

  /**
   * Summary: The function shall put text into the focused #editor at the caret as a browser does: beforeinput, then, when nothing stopped it, the change and input.
   * Why: The input of an IME cannot be stopped (isCancelable false).
   */
  function putIntoTopEditor(text: string, inputType: string, isCancelable = true) {
    const { editor } = app.elements;
    if (!editor.dispatchEvent(new InputEvent("beforeinput", { inputType, data: text, bubbles: true, cancelable: isCancelable }))) return;
    editor.setRangeText(text, editor.selectionStart, editor.selectionEnd, "end");
    editor.dispatchEvent(new InputEvent("input", { inputType, data: text, bubbles: true }));
  }
  const INPUTS: [string, () => void][] = [
    ["types", () => putIntoTopEditor("X", "insertText")],
    ["pastes", () => putIntoTopEditor("X", "insertFromPaste")],
    ["composes with an IME", () => putIntoTopEditor("X", "insertCompositionText", false)],
  ];
  const PLAN_BREAKS: [string, () => Promise<void>, Break[1]][] = [
    ["block", changeBlock, MODEL_BREAKS[1]],
    ["cell", changeCell, () => void vi.spyOn(MarkdownBlockModel.prototype, "planTableReplace").mockImplementation(fail)],
  ];
  const openEdit = () => app.blockEditor() ?? app.preview.querySelector(".grsmd-cell-editing");
  const inTopEditor = PLAN_BREAKS.flatMap(([kind, change, breakCommit]) => INPUTS.map(([how, put]) => [kind, how, change, breakCommit, put] as const));

  it.each(inTopEditor)("AT-BSM-39i (INV-30, INV-21) should keep the open %s, give the focus back to it and leave #editor as it is when the user %s there while no commit works", async (_kind, _how, change, breakCommit, put) => {
    await change();
    const body = app.drawing.body.getBody();
    const state = app.ui.blockEdit._currentBlockEditState;
    breakCommit();
    app.elements.editor.focus();
    const back = vi.spyOn(openEdit() as HTMLElement, "focus");
    put();
    expect([app.elements.editor.value, app.ui.blockEdit._currentBlockEditState, back.mock.calls.length > 0]).toEqual([body, state, true]);
    await save();
    await tryTo(() => app.ui.renderWithTheme("dark"));
    await settle();
    expect(kept()).toEqual(ALL_KEPT);
    expect(await saveOnceMore()).toEqual([true]);
    tap(app.preview.querySelector("h1") as HTMLElement);
    expect(app.blockEditor().value).toBe("# Title");
  });

  it.each(inTopEditor)("AT-BSM-39j (INV-30, INV-45) should commit the open %s first and keep what the user %s into #editor when only the commit at the focus failed", async (_kind, _how, change, breakCommit, put) => {
    await change();
    breakCommit();
    app.elements.editor.focus();
    vi.restoreAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    app.elements.editor.setSelectionRange(2, 2);
    put();
    const body = app.drawing.body.getBody();
    expect([openEdit(), body.includes(TYPED)]).toEqual([null, true]);
    expect(app.elements.editor.value).toBe(`# X${body.slice(2)}`);
    await save();
    expect(access.writes.map((write) => write.text)).toEqual([`# X${body.slice(2)}`]);
  });

  // Why: "Title" is before the open text, "End" after it, and "ell" or "x" in it; the commit makes the text longer.
  it.each([
    ["block", "before", changeBlock, MODEL_BREAKS[1], "Title", "Title"],
    ["block", "behind", changeBlock, MODEL_BREAKS[1], "Second", "Second"],
    ["block", "in", changeBlock, MODEL_BREAKS[1], "ello world", "yped text"],
    ["cell", "before", changeCell, PLAN_BREAKS[1][2], "Title", "Title"],
    ["cell", "behind", changeCell, PLAN_BREAKS[1][2], "End", "End"],
  ] as const)("AT-BSM-39l (INV-30, 5.7) should put a typed letter at the caret after the repeated commit of a %s when the caret stands %s its text", async (_kind, _where, change, breakCommit, before, after) => {
    await change();
    breakCommit();
    const { editor } = app.elements;
    editor.focus();
    vi.restoreAllMocks();
    const place = editor.value.indexOf(before);
    editor.setSelectionRange(place, place);
    putIntoTopEditor("X", "insertText");
    expect(editor.value).toBe(app.drawing.body.getBody().replace(after, `X${after}`));
  });

  it.each([
    ["Enter", "insertLineBreak", 0, "\n# Title"],
    ["Backspace", "deleteContentBackward", 1, " Title"],
    ["Delete", "deleteContentForward", 0, " Title"],
  ])("AT-BSM-39m (INV-30, 5.7) should do %s in #editor after a repeated commit", async (_key, inputType, place, start) => {
    await changeBlock();
    MODEL_BREAKS[1]();
    const { editor } = app.elements;
    editor.focus();
    vi.restoreAllMocks();
    editor.setSelectionRange(place, place);
    const press = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
    editor.dispatchEvent(press);
    expect([press.defaultPrevented, editor.value]).toEqual([true, app.drawing.body.getBody().replace("# Title", start)]);
  });

  /** Summary: The function shall send a beforeinput to #editor after a repeated commit, with the caret at the place, and return whether it was stopped and how many input events followed. */
  async function putAfterRepeatedCommit(place: number, init: InputEventInit) {
    MODEL_BREAKS[1]();
    const { editor } = app.elements;
    editor.focus();
    vi.restoreAllMocks();
    editor.setSelectionRange(place, place);
    let inputs = 0;
    editor.addEventListener("input", () => inputs++);
    const input = new InputEvent("beforeinput", { ...init, bubbles: true, cancelable: true });
    editor.dispatchEvent(input);
    return { isStopped: input.defaultPrevented, inputs };
  }

  it.each(["deleteWordBackward", "deleteWordForward", "deleteSoftLineBackward", "insertReplacementText", "historyUndo"])("AT-BSM-39q (INV-30, 5.7) should stop %s in #editor after a repeated commit and leave the committed text as it is", async (inputType) => {
    await changeBlock();
    expect(await putAfterRepeatedCommit(4, { inputType })).toEqual({ isStopped: true, inputs: 0 });
    expect([app.elements.editor.value, app.drawing.body.getBody()]).toEqual([DOC.replace("Hello world.", TYPED), DOC.replace("Hello world.", TYPED)]);
  });

  it("AT-BSM-39r (INV-30, 5.7) should put a pasted text with CR LF line ends into #editor with LF after a repeated commit", async () => {
    await changeBlock();
    await putAfterRepeatedCommit(0, { inputType: "insertFromPaste", data: "a\r\nb\r\n" });
    expect(app.elements.editor.value).toBe(`a\nb\n${DOC.replace("Hello world.", TYPED)}`);
  });

  // Why: A family of joined emoji, an emoji of a surrogate pair, and a letter with a mark of its own are one character each on the screen.
  it.each(["\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "\u{1F600}", "e\u0301"].flatMap((character) => [
    ["deleteContentBackward", character, character.length] as const,
    ["deleteContentForward", character, 0] as const,
  ]))("AT-BSM-39s (INV-30, 5.7) should delete a whole character by %s in #editor after a repeated commit (%j)", async (inputType, character, place) => {
    await openForEditing(`${character}Title\n\nHello world.\n`);
    tap(paragraph("Hello"));
    typeInBlock(TYPED);
    expect(await putAfterRepeatedCommit(place, { inputType })).toEqual({ isStopped: true, inputs: 1 });
    expect(app.elements.editor.value).toBe(`Title\n\n${TYPED}\n`);
  });

  it.each([
    ["Backspace at the start", "deleteContentBackward", 0],
    ["Delete at the end", "deleteContentForward", DOC.length],
  ])("AT-BSM-39t (INV-30, INV-45) should send no input for %s of #editor after a repeated commit", async (_name, inputType, place) => {
    await changeBlock();
    expect(await putAfterRepeatedCommit(place, { inputType })).toEqual({ isStopped: true, inputs: 0 });
    expect([app.elements.editor.value, app.ui.topEditor.isChangedSinceRender()]).toEqual([DOC.replace("Hello world.", TYPED), false]);
  });

  it.each([["deleteContentBackward", 0], ["deleteContentBackward", 4], ["deleteContentForward", 4]])("AT-BSM-39u (INV-30, 5.7) should leave the committed text as it is and throw nothing for %s at %i after a repeated commit in a browser without Intl.Segmenter", async (inputType, place) => {
    await changeBlock();
    vi.stubGlobal("Intl", Object.create(Intl, { Segmenter: { value: undefined } }));
    const errors: unknown[] = [];
    const listening = new AbortController();
    window.addEventListener("error", (e) => errors.push(e.error), { signal: listening.signal });
    expect(await putAfterRepeatedCommit(place, { inputType })).toEqual({ isStopped: true, inputs: 0 });
    listening.abort();
    expect(app.elements.editor.value).toBe(DOC.replace("Hello world.", TYPED));
    expect(errors.map((error) => (error as Error).message).filter((message) => message !== "commit failed")).toEqual([]);
  });

  /** Summary: The function shall make the next writes into #editor by the app fail. */
  function breakWriting(times: number) {
    const { editor } = app.elements;
    const value = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value") as Required<PropertyDescriptor>;
    let left = times;
    Object.defineProperty(editor, "value", {
      configurable: true,
      get: () => value.get.call(editor),
      set: (text: string) => {
        if (left-- > 0) fail();
        value.set.call(editor, text);
      },
    });
  }

  it("AT-BSM-39n (INV-45, INV-47) should write #editor before any typed text goes in, when it could be written neither at the commit nor at the focus", async () => {
    await changeBlock();
    breakWriting(2);
    keydown(app.blockEditor(), "Escape");
    const { editor } = app.elements;
    editor.focus();
    expect([editor.value, app.ui.topEditor._currentTopEditorState]).toEqual([DOC, "behindModel"]);
    putIntoTopEditor("X", "insertText");
    expect(editor.value).toBe(DOC.replace("Hello world.", TYPED));
    editor.setSelectionRange(0, 0);
    putIntoTopEditor("X", "insertText");
    await save();
    expect(access.writes.map((write) => write.text)).toEqual([`X${DOC.replace("Hello world.", TYPED)}`]);
  });

  it("AT-BSM-39o (INV-45, INV-47) should not leave 11-c waiting for a render when a script changed an old #editor and the body could not be written into it", async () => {
    await changeBlock();
    breakWriting(2);
    keydown(app.blockEditor(), "Escape");
    app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
    expect([app.ui.topEditor._currentTopEditorState, app.ui.blockEdit._currentBlockEditState]).toEqual(["behindModel", "editModeIdle"]);
    tap(paragraph("Second"));
    expect(app.blockEditor().value).toBe("Second para.");
  });

  it("AT-BSM-39p (CON-03) should write the name of each further error of one commit to the console", async () => {
    await changeBlock();
    const logged = vi.mocked(console.error).mockClear();
    vi.spyOn(app.drawing.rendering, "releaseBlock").mockImplementation(fail);
    vi.spyOn(app.state, "setMarkdownText").mockImplementation(() => {
      throw new RangeError("text of the document");
    });
    keydown(app.blockEditor(), "Escape");
    expect(logged.mock.calls).toContainEqual(["Error 2 of 2 in the commit of a block:", "RangeError"]);
  });

  it.each([
    ...AFTER_CLOSE.slice(1),
    ["the place of the view cannot be let go", () => void vi.spyOn(app.ui.blockEdit.scrollMemento, "letGoOfPlace").mockImplementationOnce(fail)] as Break,
  ].flatMap(([name, breakCommit]) => [["block", name, changeBlock, breakCommit] as const, ["cell", name, changeCell, breakCommit] as const]))("AT-BSM-39k (INV-45, INV-47) should keep the committed text of a %s under what the user types into #editor when %s", async (_kind, _name, change, breakCommit) => {
    await change();
    breakCommit();
    keydown(openEdit() as HTMLElement, "Escape");
    vi.restoreAllMocks();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    app.elements.editor.focus();
    app.elements.editor.setSelectionRange(0, 0);
    putIntoTopEditor("X", "insertText");
    await save();
    expect(access.writes.map((write) => [String(write.text).startsWith("X"), String(write.text).includes(TYPED)])).toEqual([[true, true]]);
  });

  const DISCARDS: [string, () => unknown, () => string][] = [
    ["Reload", () => app.ui.reloadDocument(), () => DOC],
    ["Clear", () => app.ui.opening.clearDocument(), () => ""],
    ["a drop of another document", () => dropFile("other.md", "Other.\n"), () => "Other.\n"],
    ["a drop of a code file", () => dropFile("a.js", "a();\n"), () => ""],
  ];
  it.each(DISCARDS)("AT-BSM-39e (INV-21) should ask at %s while no commit works, keep the open editor on Cancel, and drop its text on OK", async (_way, go, bodyAfter) => {
    await changeBlock();
    MODEL_BREAKS[1]();
    const confirm = vi.mocked(window.confirm).mockReturnValue(false);
    await go();
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect([app.blockEditor()?.value, kept()]).toEqual([TYPED, ALL_KEPT]);
    confirm.mockReturnValue(true);
    await go();
    await settle();
    expect([app.blockEditor(), app.drawing.body.getBody()]).toEqual([null, bodyAfter()]);
  });

  it.each([
    ["the empty document", "", () => tap(app.preview.querySelector(".md-block-empty") as HTMLElement)],
    ["a gap", DOC, () => app.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: null, beforeBlockId: app.block(() => true).block.id })],
  ])("AT-BSM-39f (INV-31, INV-73) should leave the editor of %s open with its text when the new model cannot be made", async (_name, md, open) => {
    await openForEditing(md);
    open();
    typeInBlock(TYPED);
    vi.spyOn(MarkdownBlockModel.prototype, "insertAt").mockImplementation(fail);
    keydown(app.blockEditor(), "Escape");
    expect([app.blockEditor()?.value, kept()]).toEqual([TYPED, ALL_KEPT]);
    expect(await saveOnceMore()).toEqual([true]);
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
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

import { showToast } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

const M = CONFIG.messages.edit;
const TOAST_MS = CONFIG.codeView.toastDurationMs;
const DOC = "# Title\n\nHello word here.\n\nSecond para.\n\n| A | B |\n|---|---|\n| x | y |\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;
let access: FakeFileAccess;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(showToast).mockClear();
});

afterEach(() => {
  app?.teardown();
  app = null as unknown as TestApp;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function withDocument({ withIndex = false, withSearch = false, canWrite = true, text = DOC } = {}) {
  access = fakeFileAccess({ canWrite });
  app = await setupApp({ fileAccess: access, withIndex, withSearch });
  const handle = fakeFileHandle({ name: "doc.md", content: [text], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([text], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  keydown(document.body, "e");
  return app;
}

const tablePalette = () => document.getElementById("paletteTableMenu") as HTMLElement;
const btn = (id: string) => (app.paletteRoot().querySelector(`#${id}`) ?? tablePalette().querySelector(`#${id}`)) as HTMLElement;
const off = (el: Element) => el.getAttribute("aria-disabled") === "true";
const popoverButton = (label: string) =>
  document.body.querySelector(`:scope > div.edit-palette-popover button[aria-label="${label}"]`) as Element;

/** Why: In jsdom every rect is at 0,0. */
function press(el: Element) {
  const down = pointer(el, "pointerdown", { x: 0, y: 0 });
  pointer(el, "pointerup", { x: 0, y: 0 });
  return down;
}

function pressTableItem(id: string) {
  if (tablePalette().hidden) press(btn("paletteTable"));
  press(btn(id));
}

function open(pred: (block: MarkdownBlock) => boolean) {
  const el = app.block(pred).el;
  tap((el.querySelector(":scope > .grsmd-table-tab") ?? el.firstElementChild) as HTMLElement); // Spec: INV-29.
  return app.blockEditor();
}

/** Why: The button states are batched per frame, so one animation frame is waited for (INV-51). */
const nextFrame = () =>
  new Promise<void>((resolve) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => resolve()) : setTimeout(resolve, 16)));

async function selectInEditor(ta: HTMLTextAreaElement, start: number, end: number) {
  ta.setSelectionRange(start, end);
  document.dispatchEvent(new Event("selectionchange"));
  await nextFrame();
}

function typeInBlock(ta: HTMLTextAreaElement, text: string) {
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

function typeInEditor(text: string) {
  app.elements.editor.value = text;
  app.elements.editor.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("button states follow the editor (spec 5.15.5)", () => {
  it("should disable Bold, Italic, Row and Column when not editing, and Undo without a record", async () => {
    await withDocument();
    for (const id of ["paletteBold", "paletteItalic", "paletteRow", "paletteColumn", "paletteUndo"]) {
      expect(off(btn(id)), id).toBe(true);
    }
    for (const id of ["paletteTable", "paletteMermaid", "paletteSave", "paletteSaveAs"]) {
      expect(off(btn(id)), id).toBe(false);
    }
  });

  it("should need a selection for Bold while editing a paragraph, and keep Row and Column disabled", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    expect(off(btn("paletteBold"))).toBe(true);
    await selectInEditor(ta, 6, 10);
    expect(off(btn("paletteBold"))).toBe(false);
    expect(off(btn("paletteItalic"))).toBe(false);
    expect(off(btn("paletteRow"))).toBe(true);
    expect(off(btn("paletteColumn"))).toBe(true);
  });

  it("should enable Row and Column while editing a table", async () => {
    await withDocument();
    open((b: MarkdownBlock) => b.type === "table");
    expect(off(btn("paletteRow"))).toBe(false);
    expect(off(btn("paletteColumn"))).toBe(false);
  });
});

describe("Bold / Italic / Insert row / column (INV-52, INV-36)", () => {
  it("should wrap the selection with Bold, keep the focus in the editor and commit nothing", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 6, 10);
    const commit = vi.spyOn(app.drawing.editing, "commitBlock");
    const down = press(btn("paletteBold"));
    expect(down.defaultPrevented).toBe(true);
    expect(ta.value).toBe("Hello **word** here.");
    expect(document.activeElement).toBe(ta);
    expect(commit).not.toHaveBeenCalled();
    expect(app.ui.blockEdit.isEditing()).toBe(true);
  });

  it("should remove italic on Italic for an italic selection", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 6, 10);
    press(btn("paletteItalic"));
    expect(ta.value).toBe("Hello *word* here.");
    await selectInEditor(ta, ta.selectionStart, ta.selectionEnd);
    press(btn("paletteItalic"));
    expect(ta.value).toBe("Hello word here.");
  });

  it("should follow the selection with the states once per frame (INV-51)", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    const states = vi.spyOn(app.ui.palette, "setButtonStates");
    states.mockClear();
    ta.setSelectionRange(6, 10);
    document.dispatchEvent(new Event("selectionchange"));
    ta.setSelectionRange(6, 9);
    document.dispatchEvent(new Event("selectionchange"));
    expect(states).not.toHaveBeenCalled();
    await nextFrame();
    expect(states).toHaveBeenCalledTimes(1);
    expect(off(btn("paletteBold"))).toBe(false);
  });

  it("AT-UI-160 (INV-51) should work out no states for a selection while the palette is hidden, and show those of now when it comes back", async () => {
    await withDocument();
    await app.ui.toggleEditPalette();
    expect(app.ui.palette.isShown()).toBe(false);
    const states = vi.spyOn(app.ui.paletteCommands, "buttonStates");
    states.mockClear();
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    expect(states).not.toHaveBeenCalled();
    await app.ui.toggleEditPalette();
    expect(app.ui.palette.isShown()).toBe(true);
    expect(states).toHaveBeenCalled();
    states.mockRestore();
    const shown = [...app.paletteRoot().querySelectorAll("button")].map((button) => [button.id, off(button)]);
    app.ui.paletteButtons.ask(); // Why: The states worked out at the end of an operation are the right ones.
    expect([...app.paletteRoot().querySelectorAll("button")].map((button) => [button.id, off(button)])).toEqual(shown);
  });

  it("should disable Bold, Italic and colors where no inline range holds the selection (INV-67 (6))", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    typeInBlock(ta, "a\n\nb");
    await selectInEditor(ta, 0, 4);
    for (const id of ["paletteBold", "paletteItalic"]) expect(off(btn(id)), id).toBe(true);
    for (const label of ["Text color: Red", "Remove text color"]) expect(off(popoverButton(label)), label).toBe(true);
    await selectInEditor(ta, 0, 1);
    for (const id of ["paletteBold", "paletteItalic"]) expect(off(btn(id)), id).toBe(false);
    for (const label of ["Text color: Red", "Remove text color"]) expect(off(popoverButton(label)), label).toBe(false);
  });

  it("should keep the rest of the text on Bold where the selection stands beside markers or crosses them (INV-67 (7))", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    typeInBlock(ta, "x __y__ z");
    await selectInEditor(ta, 8, 9);
    press(btn("paletteBold"));
    expect(ta.value).toBe("x __y__ **z**");
    typeInBlock(ta, "_w_ x __y__ z");
    await selectInEditor(ta, 8, 13);
    press(btn("paletteBold"));
    expect(ta.value).toBe("_w_ x **y z**");
  });

  it("should apply a text color from the format popover and take it away with Remove text color (INV-66)", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 6, 10);
    press(btn("paletteFormat"));
    press(popoverButton("Text color: Red"));
    expect(ta.value).toBe(`Hello <span style="color: ${CONFIG.edit.textColors.red.light}">word</span> here.`);
    expect(document.activeElement).toBe(ta);
    await selectInEditor(ta, ta.selectionStart, ta.selectionEnd);
    expect(app.ui.palette.openPopoverKey()).toBe("format");
    press(popoverButton("Remove text color"));
    expect(ta.value).toBe("Hello word here.");
  });

  it("should change only the editor text on Insert row or column in a table", async () => {
    await withDocument();
    const ta = open((b: MarkdownBlock) => b.type === "table");
    const caret = ta.value.indexOf("x") + 1;
    await selectInEditor(ta, caret, caret);
    pressTableItem("paletteRow");
    expect(ta.value.split("\n")).toHaveLength(4);
    pressTableItem("paletteColumn");
    expect(ta.value.split("\n")[0].split("|").length).toBe(5);
    expect(app.drawing.body.getBody()).toBe(DOC);
  });
});

describe("palette wiring of unit A (5.15.5, INV-68)", () => {
  it("should enable Format while a block editor is open, and keep Delete row, Delete column and Align column disabled outside a cell", async () => {
    await withDocument();
    expect(off(btn("paletteFormat"))).toBe(true);
    open(isPara("Hello"));
    expect(off(btn("paletteFormat"))).toBe(false);
    for (const id of ["paletteRowDelete", "paletteColumnDelete", "paletteAlignLeft"]) expect(off(btn(id)), id).toBe(true);
  });

  it("AT-SUBP-03 should apply and close the editor on Esc and keep the Format Palette open", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    ta.value = "Changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    press(btn("paletteFormat"));
    const menu = document.getElementById("paletteFormatMenu") as HTMLElement;
    expect(menu.hidden).toBe(false);
    const first = keydown(ta, "Escape");
    expect(first.defaultPrevented).toBe(true);
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.body.getBody()).toBe(DOC.replace("Hello word here.", "Changed."));
    keydown(document.body, "Escape");
    expect(menu.hidden).toBe(false);
    expect(app.ui.palette.isShown()).toBe(true);
  });

  it("AT-NF1-01 (INV-145) should leave edit mode on Esc when the Table Palette is hidden by minimizing", async () => {
    await withDocument();
    press(btn("paletteTable"));
    expect(tablePalette().hidden).toBe(false);
    app.ui.turn.run(() => app.ui.palette.dispatchDisplay("minimizeToggled"));
    expect(tablePalette().hidden).toBe(true);
    expect(app.ui.palette.isMinimized()).toBe(true);
    keydown(document.body, "Escape");
    expect(app.paletteRoot().hidden).toBe(true);
    expect(document.body.classList.contains("edit-mode")).toBe(false);
  });

  it("INV-68: should keep the open editor, its text and edit mode on minimizing, with the dot following unsaved (Esc, Undo, commit, Undo)", async () => {
    await withDocument();
    const root = app.paletteRoot();
    const grip = root.querySelector(".edit-palette-grip") as HTMLElement;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const longPress = () => {
      pointer(grip, "pointerdown", { x: 0, y: 0 });
      vi.advanceTimersByTime(CONFIG.edit.paletteLongPressMs);
      pointer(grip, "pointerup", { x: 0, y: 0 });
    };
    try {
      let ta = open(isPara("Hello"));
      ta.value = "Changed.";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      longPress();
      expect(app.ui.palette.isMinimized()).toBe(true);
      expect(app.blockEditor()).toBe(ta);
      expect(ta.value).toBe("Changed.");
      expect(document.body.classList.contains("edit-mode")).toBe(true);
      expect(app.ui.palette.isShown()).toBe(true);
      expect(root.classList.contains("edit-palette-unsaved")).toBe(true);

      keydown(ta, "Escape"); // Why: Esc applied the change (D1), so it is still unsaved.
      expect(app.blockEditor()).toBeNull();
      expect(app.ui.palette.isMinimized()).toBe(true);
      expect(root.classList.contains("edit-palette-unsaved")).toBe(true);
      keydown(document.body, "z", { ctrlKey: true, code: "KeyZ" }); // Why: The change is taken back, so nothing is unsaved any more.
      expect(app.drawing.body.getBody()).toBe(DOC);
      expect(root.classList.contains("edit-palette-unsaved")).toBe(false);

      ta = open(isPara("Hello"));
      ta.value = "Changed again.";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      pointer(document.body, "pointerdown");
      expect(app.drawing.body.getBody()).toContain("Changed again.");
      expect(root.classList.contains("edit-palette-unsaved")).toBe(true);

      longPress();
      expect(app.ui.palette.isMinimized()).toBe(false);
      press(btn("paletteUndo"));
      expect(app.drawing.body.getBody()).toBe(DOC);
      expect(root.classList.contains("edit-palette-unsaved")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("should give the palette the unsaved dot once the open editor holds a change", async () => {
    await withDocument();
    const root = app.paletteRoot();
    expect(root.classList.contains("edit-palette-unsaved")).toBe(false);
    const ta = open(isPara("Hello"));
    ta.value = "Changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(root.classList.contains("edit-palette-unsaved")).toBe(true);
  });
});

describe("AT-UI-35 Undo", () => {
  it("INV-48: should disable Undo without a record and without a change, enable it on a change in the open editor and after a commit, and undo and disable on press", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    expect(off(btn("paletteUndo"))).toBe(true);
    ta.value = "Changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    await nextFrame(); // Why: After typing, the states follow in the next frame (INV-51).
    expect(off(btn("paletteUndo"))).toBe(false);
    pointer(document.body, "pointerdown");
    expect(off(btn("paletteUndo"))).toBe(false);
    press(btn("paletteUndo"));
    expect(app.drawing.body.getBody()).toBe(DOC);
    expect(off(btn("paletteUndo"))).toBe(true);
  });

  it("INV-48 (1): should cancel the change and close the editor on Undo with a changed open editor, and keep the record", async () => {
    await withDocument();
    let ta = open(isPara("Hello"));
    ta.value = "Changed.";
    pointer(document.body, "pointerdown");
    ta = open(isPara("Second"));
    ta.value = "Second changed.";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    press(btn("paletteUndo"));
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.body.getBody()).toContain("Changed.");
    expect(app.drawing.body.getBody()).not.toContain("Second changed.");
    expect(off(btn("paletteUndo"))).toBe(false);
    press(btn("paletteUndo"));
    expect(app.drawing.body.getBody()).toBe(DOC);
  });

  it("INV-48 (2): should close the editor and undo the record on Undo with an unchanged open editor", async () => {
    await withDocument();
    let ta = open(isPara("Hello"));
    ta.value = "Changed.";
    pointer(document.body, "pointerdown");
    ta = open(isPara("Second"));
    press(btn("paletteUndo"));
    expect(app.blockEditor()).toBeNull();
    expect(app.drawing.body.getBody()).toBe(DOC);
  });

  it("should not undo with unrendered #editor changes: render #editor (its text stays), show a toast and empty the record", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    ta.value = "Changed.";
    pointer(document.body, "pointerdown");
    typeInEditor(app.elements.editor.value + "Typed\n");
    const undo = vi.spyOn(app.drawing.editing, "undoLastCommit");
    press(btn("paletteUndo"));
    expect(undo).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(M.editorRenderedFirst, TOAST_MS);
    expect(app.drawing.body.getBody()).toContain("Typed");
    expect(app.elements.editor.value).toContain("Typed");
    expect(app.drawing.body.canUndo()).toBe(false);
  });
});

describe("AT-UI-36 / 37 Insert table and Mermaid samples", () => {
  const T = CONFIG.edit.tableTemplate;
  const selectedText = () => (window.getSelection() as Selection).toString();
  const openCellEl = () => app.preview.querySelector(".grsmd-cell-editing") as Element;

  it("AT-UI-36a should commit the editor, cut the block at the caret line and open the table's Col1 selected on Insert table while editing", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    typeInBlock(ta, "Line one\nLine two");
    await selectInEditor(ta, 4, 4); // Why: Offset 4 stands after "Line" in "Line one".
    pressTableItem("paletteInsertTable");
    expect(app.blockEditor()).toBeNull(); // Why: The commit runs synchronously.
    expect(app.drawing.body.getBody()).toContain(`Line one\n\n${T}\n\nLine two`);
    await settle();
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    expect(app.ui.blockEdit.cellState()).toMatchObject({ row: 0, col: 0 });
    expect(openCellEl().textContent).toBe("Col1");
    expect(selectedText()).toBe("Col1");
  });

  it("AT-UI-36b should take only the table away on one Undo and keep the committed edit (two changes, INV-48)", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    typeInBlock(ta, "Line one\nLine two");
    await selectInEditor(ta, 4, 4);
    pressTableItem("paletteInsertTable");
    await settle();
    keydown(openCellEl(), "Escape"); // Why: The cell is unchanged, so there is nothing more.
    press(btn("paletteUndo"));
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC.replace("Second para.", "Line one\nLine two"));
    expect(app.drawing.body.canUndo()).toBe(true); // Why: The commit before is a unit of its own.
    press(btn("paletteUndo"));
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC);
  });

  it.each([
    ["a code block", "```js\nconst a = 1;\n```", 12],
    ["code in a list item", "- step\n  ```sh\n  npm run\n  ```", 20],
  ])("AT-UI-36c should refuse in %s with a toast, keep the editor open and change nothing", async (_n, text, caret) => {
    await withDocument();
    const ta = open(isPara("Second"));
    typeInBlock(ta, text);
    await selectInEditor(ta, caret, caret);
    pressTableItem("paletteInsertTable");
    expect(showToast).toHaveBeenCalledWith(M.insertNotPossible, TOAST_MS);
    expect(app.blockEditor()).toBe(ta);
    expect(ta.value).toBe(text);
    expect(app.drawing.body.getBody()).toBe(DOC);
    await settle();
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
  });

  it("AT-UI-36d should refuse in the table's source editor too (Insert table stays on there, INV-35)", async () => {
    await withDocument();
    const ta = open((b: MarkdownBlock) => b.type === "table");
    expect(off(btn("paletteInsertTable"))).toBe(false);
    pressTableItem("paletteInsertTable");
    expect(showToast).toHaveBeenCalledWith(M.insertNotPossible, TOAST_MS);
    expect(app.blockEditor()).toBe(ta);
  });

  it("AT-UI-36e should put the table in the empty block's place and open Col1 in an empty document", async () => {
    app = await setupApp({ fileAccess: fakeFileAccess() });
    keydown(document.body, "e"); // Spec: INV-31.
    await settle();
    expect(app.blockEditor()).not.toBeNull();
    pressTableItem("paletteInsertTable");
    await settle();
    expect(app.drawing.body.getBody()).toBe(T);
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    expect(selectedText()).toBe("Col1");
  });

  it("AT-UI-36f should put the table after the last opened block and open its Col1 after the render when not editing", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    keydown(ta, "Escape");
    pressTableItem("paletteInsertTable");
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
    await settle();
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    expect(selectedText()).toBe("Col1");
    expect(app.drawing.body.getBody()).toContain(`Hello word here.\n\n${T}\n\nSecond para.`);
  });

  it("AT-UI-36h should not take keys typed before Col1 opens as page shortcuts, i and f included (owner ruling D5, INV-52)", async () => {
    await withDocument({ withIndex: true, withSearch: true });
    const ta = open(isPara("Second"));
    await selectInEditor(ta, 3, 3);
    const openTab = vi.spyOn(window, "open").mockReturnValue(null);
    const clear = vi.spyOn(app.ui.opening, "clearDocument");
    const render = vi.spyOn(app.ui, "renderWithTheme");
    const reload = vi.spyOn(app.ui, "reloadDocument");
    pressTableItem("paletteInsertTable");
    for (const key of ["i", "f", "n", "c", "l", "d", "r", "e"]) keydown(document.body, key);
    expect(app.index.isShown()).toBe(false);
    expect(app.search.isShown()).toBe(false);
    expect(openTab).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    await settle();
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    expect(app.paletteRoot().hidden).toBe(false); // Why: The key "e" outside a field would hide it.
    keydown(openCellEl(), "Escape");
    keydown(document.body, "n"); // Why: The cell has opened, so the shortcuts are back.
    expect(openTab).toHaveBeenCalledTimes(1);
  });

  it("AT-UI-36i should let the line of the end of a selection decide (owner ruling D2)", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    typeInBlock(ta, "Line one\nLine two");
    await selectInEditor(ta, 4, 13); // Why: The offsets select from "Line one" into "Line two".
    pressTableItem("paletteInsertTable");
    expect(app.drawing.body.getBody()).toContain(`Line one\nLine two\n\n${T}`);
  });

  it("AT-UI-36j should make the insert the only change for an unchanged editor (one Undo gives the document back)", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    await selectInEditor(ta, 3, 3);
    pressTableItem("paletteInsertTable");
    await settle();
    keydown(openCellEl(), "Escape");
    press(btn("paletteUndo"));
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC);
    expect(app.drawing.body.canUndo()).toBe(false);
  });

  it("AT-UI-36g should open nothing after another operation before the render (11-c insertedBlockRendered)", async () => {
    await withDocument();
    pressTableItem("paletteInsertTable");
    open(isPara("Hello"));
    await settle();
    expect(app.ui.blockEdit.cellState() !== null).toBe(false);
    expect(app.blockEditor().value).toBe("Hello word here.");
  });

  it("AT-UI-37a should open the Mermaid sample's source with the caret at the end of its first diagram line while editing", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    await selectInEditor(ta, ta.value.length, ta.value.length);
    press(btn("paletteMermaid"));
    press(popoverButton("Flowchart"));
    await settle();
    const src = app.blockEditor();
    expect(src).not.toBeNull();
    expect(src.value).toBe(CONFIG.edit.mermaidSamples.flowchart);
    const end = "```mermaid\nflowchart TD".length;
    expect([src.selectionStart, src.selectionEnd]).toEqual([end, end]);
    expect(app.drawing.body.getBody()).toContain(`Second para.\n\n${CONFIG.edit.mermaidSamples.flowchart}`);
  });

  it("should insert after the last opened block as one model change (undoable) when not editing", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    keydown(ta, "Escape");
    pressTableItem("paletteInsertTable");
    const body = app.drawing.body.getBody();
    expect(body.indexOf(CONFIG.edit.tableTemplate)).toBeGreaterThan(body.indexOf("Hello word here."));
    expect(body.indexOf(CONFIG.edit.tableTemplate)).toBeLessThan(body.indexOf("Second para."));
    expect(app.drawing.body.canUndo()).toBe(true);
    expect(app.elements.editor.value).toBe(body);
  });

  it("should insert at the end of the document when not editing and nothing is opened yet", async () => {
    await withDocument();
    pressTableItem("paletteInsertTable");
    expect(app.drawing.body.getBody().trimEnd().endsWith(CONFIG.edit.tableTemplate)).toBe(true);
  });

  it("should not insert with unrendered #editor changes when not editing, and render from #editor with a toast", async () => {
    await withDocument();
    typeInEditor(DOC + "Typed\n");
    const insert = vi.spyOn(app.drawing.editing, "insertBlock");
    pressTableItem("paletteInsertTable");
    expect(insert).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(M.editorRenderedFirst, TOAST_MS);
    expect(app.drawing.body.getBody()).toContain("Typed");
  });

  it("AT-UI-37 should insert the sequence sample and keep the Mermaid Palette open", async () => {
    await withDocument();
    const insert = vi.spyOn(app.drawing.editing, "insertBlock");
    press(btn("paletteMermaid"));
    press(popoverButton("Sequence diagram"));
    expect(insert.mock.calls[0][0]).toBe(CONFIG.edit.mermaidSamples.sequence);
    expect((popoverButton("Sequence diagram").closest(".edit-palette-sub-palette") as HTMLElement).hidden).toBe(false);
  });
});

describe("AT-UI-38 nothing is stored (INV-04)", () => {
  it("should write no storage and no cookie after showing, moving, editing, saving and downloading", async () => {
    localStorage.clear();
    sessionStorage.clear();
    await withDocument();
    const grip = app.paletteRoot().querySelector(".edit-palette-grip") as HTMLElement;
    pointer(grip, "pointerdown", { x: 5, y: 5 });
    pointer(grip, "pointermove", { x: 50, y: 50 });
    pointer(grip, "pointerup", { x: 50, y: 50 });
    const ta = open(isPara("Hello"));
    ta.value = "Edited.";
    pointer(document.body, "pointerdown");
    await app.ui.requestSave();
    await app.ui.requestSaveAs();
    expect(access.downloads).toHaveLength(0);
    app.teardown();
    await withDocument({ canWrite: false });
    open(isPara("Hello")).value = "Edited.";
    pointer(document.body, "pointerdown");
    await app.ui.requestSave();
    expect(access.downloads).toHaveLength(1);
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });
});

describe("AT-UI-61 an open table cell (5.15.5, INV-65, W7)", () => {
  const tableEl = () => app.block((b) => b.type === "table").el.querySelector(":scope > table") as HTMLTableElement;
  const cellEl = (r: number, c: number) => tableEl().rows[r].cells[c];
  const tableRaw = () => app.block((b) => b.type === "table").block.raw;

  it("should turn off Insert table and Mermaid, turn on Row / Column, Delete row / column and Align column, and press the column's alignment", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    for (const id of ["paletteInsertTable", "paletteMermaid"]) expect(off(btn(id)), id).toBe(true);
    for (const id of ["paletteTable", "paletteRow", "paletteColumn", "paletteRowDelete", "paletteColumnDelete", "paletteAlignLeft", "paletteFormat"]) {
      expect(off(btn(id)), id).toBe(false);
    }
    expect(popoverButton("Remove alignment").getAttribute("aria-pressed")).toBe("true");
    expect(popoverButton("Align center").getAttribute("aria-pressed")).toBe("false");
  });

  it("should not let the header row be deleted, nor a table of one column lose its column (D2)", async () => {
    await withDocument();
    tap(cellEl(0, 1));
    expect(off(btn("paletteRowDelete"))).toBe(true);
    expect(off(btn("paletteColumnDelete"))).toBe(false);
    app.teardown();
    await withDocument({ text: "| A |\n|---|\n| x |\n" });
    tap(cellEl(1, 0));
    expect(off(btn("paletteRowDelete"))).toBe(false);
    expect(off(btn("paletteColumnDelete"))).toBe(true);
  });

  it("should keep Delete row / column and Align column off outside a cell (also in the table's source)", async () => {
    await withDocument();
    for (const id of ["paletteRowDelete", "paletteColumnDelete", "paletteAlignLeft"]) expect(off(btn(id)), id).toBe(true);
    open((b: MarkdownBlock) => b.type === "table");
    for (const id of ["paletteRowDelete", "paletteColumnDelete", "paletteAlignLeft"]) expect(off(btn(id)), id).toBe(true);
    expect(off(btn("paletteRow"))).toBe(false);
  });

  it("should run INV-65 on the cell's table with the buttons: Insert row, Delete column, an alignment", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    pressTableItem("paletteRow");
    expect(tableEl().rows.length).toBe(3);
    expect(cellEl(2, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    press(btn("paletteColumnDelete"));
    expect(tableEl().rows[0].cells.length).toBe(1);
    expect(tablePalette().hidden).toBe(false);
    press(popoverButton("Align right"));
    expect(tableRaw().split("\n")[1]).toMatch(/^\| -+: \|$/);
    expect(popoverButton("Align right").getAttribute("aria-pressed")).toBe("true");
  });

  it("should do nothing on Insert table while a cell is open (W7)", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    const body = app.drawing.body.getBody();
    app.ui.paletteCommands.runCommand("insertTable");
    expect(app.drawing.body.getBody()).toBe(body);
  });

  it("should let Bold follow the selection in the cell and apply to it", async () => {
    await withDocument();
    tap(cellEl(1, 0));
    const td = cellEl(1, 0);
    const range = document.createRange();
    range.selectNodeContents(td);
    (window.getSelection() as Selection).removeAllRanges();
    (window.getSelection() as Selection).addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    await nextFrame();
    expect(off(btn("paletteBold"))).toBe(false);
    press(btn("paletteBold"));
    expect(td.querySelector("strong")?.textContent).toBe("x");
  });
});

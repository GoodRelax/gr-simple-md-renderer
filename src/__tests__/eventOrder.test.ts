import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    showActionToast: vi.fn(),
    waitForDOMStability: vi.fn(),
  };
});
vi.mock("../js/earlyInput.ts", async () => ({
  ...(await vi.importActual("../js/earlyInput.ts")),
  FILE_SYSTEM_HANDLE_SUPPORTED: true,
}));
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { showToast, waitForDOMStability } from "../js/utils.ts";
import { CONFIG } from "../js/config.ts";
import { SpellDictionary } from "../js/spellCheck.ts";
import { setupApp, dropEvent } from "./helpers/appStack.ts";
import { pointer, keydown } from "./helpers/editDom.ts";
import { fakeFileAccess, fakeFileHandle } from "./helpers/fakeFs.ts";
import { OrderLog } from "./helpers/orderLog.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type { FakeFileAccess } from "./helpers/fakeFs.ts";

// Why: The records are the order of today, right or wrong, so that a change of the event flow that moves anything a user can notice fails with the moved line.
// Why: Each record is in one place, its inline snapshot; `npx vitest run src/__tests__/eventOrder.test.ts -u` takes the records again after a change that was meant, and the diff of this file then shows what moved.

const DOC = "# Title\n\nPara one.\n\n| A | B |\n|---|---|\n| x | y |\n\nEnd.\n";
const DIAGRAM_DOC = "Para one.\n\n```mermaid\nflowchart TD\n  A --> B\n```\n";
const LARGE_DOC = `Para one.\n\n${"word ".repeat(CONFIG.edit.editorSyncMaxChars / 5)}\n`;
const LABELS = CONFIG.messages.palette;
const MESSAGES = { ...CONFIG.messages.edit, ...CONFIG.messages.blockRange };
// Why: The second press of a quick user comes while the first render still waits (CONFIG.rendering.stabilityDebounce), so a press is shorter than that wait.
const PRESS_MS = 10;
const SETTLE_MS = 1000;

let app: TestApp;
let log: OrderLog;

expect.addSnapshotSerializer({ test: (value) => typeof value === "string", serialize: (value) => value });

/** Summary: The function shall name a message by its key in CONFIG.messages, so that a new wording changes no record. */
function keyOfMessage(message: unknown): string {
  return Object.entries(MESSAGES).find(([, text]) => text === message)?.[0] ?? String(message);
}

/** Summary: The class shall be the list that a fake file access writes its calls to, with each call a line of the log. */
class NotedCalls extends Array<string> {
  push(...calls: string[]) {
    for (const call of calls) log?.note(`file access: ${call}`);
    return super.push(...calls);
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(waitForDOMStability).mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(true), CONFIG.rendering.stabilityDebounce)));
  vi.mocked(showToast).mockImplementation((message) => log?.note(`toast: ${keyOfMessage(message)}`));
  answerQuestions("OK");
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  log?.dispose();
  log = null as unknown as OrderLog;
  app?.teardown();
  app = null as unknown as TestApp;
  delete (document as Partial<Document>).execCommand;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function answerQuestions(answer: "OK" | "Cancel") {
  vi.spyOn(window, "confirm").mockImplementation((message) => {
    log?.note(`question: ${keyOfMessage(message)}, answered ${answer}`);
    return answer === "OK";
  });
}

// Section: the document

type AppOptions = Parameters<typeof setupApp>[0];

const settle = () => vi.advanceTimersByTimeAsync(SETTLE_MS);

async function openApp(options: AppOptions = {}) {
  app = await setupApp({ fileAccess: fakeFileAccess({ calls: new NotedCalls() }), ...options });
  log = new OrderLog(app);
}

function drop(text: string, name: string) {
  const handle = fakeFileHandle({ name, content: [text] });
  document.dispatchEvent(dropEvent(new File([text], name, { lastModified: 1000 }), handle));
}

/** Summary: The function shall show the document in the preview, outside edit mode. */
async function openForReading(text = DOC, options: AppOptions = {}) {
  await openApp(options);
  drop(text, "doc.md");
  await settle();
}

async function openForEditing(text = DOC, options: AppOptions = {}) {
  await openForReading(text, options);
  await press(app.elements.editBtn);
  await settle();
}

/** Summary: The function shall return the log of the operation and of all that follows from it. */
async function recordOf(operation: () => Promise<unknown>): Promise<string> {
  log.start();
  await operation();
  await settle();
  return log.end();
}

// Section: the user

/** Summary: The function shall send one event, and then let the page work for waitMs, as it does before the next event. */
async function send(name: string, dispatch: () => unknown, waitMs = 0) {
  log.heading(name);
  dispatch();
  log.heading(`after ${name}`);
  await vi.advanceTimersByTimeAsync(waitMs);
}

/**
 * Summary: The function shall press an element with the events a browser sends for the mouse or a finger.
 * Why: In jsdom every element is a point at 0,0, so a press on the palette is there, and a press on the page is away from the gap line (INV-73).
 */
async function press(el: Element, pointerType: "mouse" | "touch" = "mouse") {
  const at = el.closest(".edit-palette, .edit-palette-popover") ? 0 : 10;
  const place = { x: at, y: at, pointerType };
  await send("pointerdown", () => pointer(el, "pointerdown", place), PRESS_MS);
  await send("pointerup", () => pointer(el, "pointerup", place));
  await send("click", () => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
}

const pressWithEnter = (button: HTMLElement) => send("click by Enter", () => button.click());

async function doubleClick(el: Element) {
  await press(el);
  await press(el);
  await send("dblclick", () => el.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, detail: 2, clientX: 10, clientY: 10 })));
}

const pressKey = (name: string, target: Element = document.activeElement ?? document.body) => send(name, () => keydown(target, name));
const pressCtrl = (letter: string, target: Element = document.body) =>
  send(`Ctrl+${letter.toUpperCase()}`, () => keydown(target, letter, { ctrlKey: true, code: `Key${letter.toUpperCase()}` }));

const paletteButton = (id: string) => app.paletteRoot().querySelector(`#${id}`) as HTMLElement;
const tablePaletteButton = (id: string) => document.querySelector(`#paletteTableMenu #${id}`) as HTMLElement;
const menuButton = (label: string) => document.querySelector(`.edit-palette-popover button[aria-label="${label}"]`) as HTMLElement;
const grip = () => app.paletteRoot().querySelector(".edit-palette-grip") as HTMLElement;
const paragraph = (start: string) => app.block((block) => block.raw.startsWith(start)).el.firstElementChild as HTMLElement;
const cell = (row: number, col: number) => (app.preview.querySelector("table") as HTMLTableElement).rows[row].cells[col];
const openCell = () => app.preview.querySelector(".grsmd-cell-editing") as HTMLElement;

function type(field: HTMLElement, text: string) {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) field.value = text;
  else field.textContent = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Summary: The function shall open "Para one.", type "Para two." and leave it open. */
async function changeParagraph() {
  await press(paragraph("Para"));
  type(app.blockEditor(), "Para two.");
  await settle();
}

/** Summary: The function shall open the cell "x", type "x2" and leave it open. */
async function changeCell() {
  await press(cell(1, 0));
  type(openCell(), "x2");
  await settle();
}

/** Summary: The function shall type into #editor, with nothing rendered from it yet (INV-45). */
async function typeInTopEditor(text: string) {
  app.elements.editor.focus();
  type(app.elements.editor, text);
  await settle();
}

/** Summary: The function shall commit "Para two.", so that Undo has a change to take back, and then type into #editor. */
async function commitThenTypeInTopEditor(text: string) {
  await changeParagraph();
  await pressKey("Escape");
  await typeInTopEditor(text);
}

/** Summary: The function shall select from "Para one." to the table, as a drag does (INV-74). */
function selectBlocks() {
  const range = document.createRange();
  range.setStart(paragraph("Para").firstChild as ChildNode, 0);
  range.setEnd(cell(1, 0).firstChild as ChildNode, 1);
  const selection = window.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}

/** Summary: The function shall give the page an execCommand("copy") that fires the copy event as a browser does, or refuses. */
function allowCopy(isAllowed: boolean) {
  document.execCommand = (command) => {
    if (command !== "copy" || !isAllowed) return false;
    const e = Object.assign(new Event("copy", { bubbles: true, cancelable: true }), {
      clipboardData: { setData: () => log.note("clipboard written") },
    });
    return document.dispatchEvent(e);
  };
}

describe("AT-ORD today's order: edit mode on and off (INV-31, INV-21, 11-c)", () => {
  it("AT-ORD-01 should show the palette at a press on [Edit] while reading (INV-32)", async () => {
    await openForReading();

    const record = await recordOf(() => press(app.elements.editBtn));

    expect(record).toMatchInlineSnapshot(`
      [click]
        edit mode on
        palette shown
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-02 should hide the palette at a press on [Edit] while editing with nothing open (INV-32)", async () => {
    await openForEditing();

    const record = await recordOf(() => press(app.elements.editBtn));

    expect(record).toMatchInlineSnapshot(`
      [click]
        palette hidden
        edit mode off
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-03 should commit a changed open block at pointerdown and hide the palette at the click for a mouse press on [Edit] (INV-30)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => press(app.elements.editBtn));

    expect(record).toMatchInlineSnapshot(`
      [pointerdown]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after pointerdown]
        drawn: 1 blocks out, 1 in
      [click]
        palette hidden
        edit mode off
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-04 should commit a changed open block first and then hide the palette, in one handler, for Enter on [Edit] (11-c)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => pressWithEnter(app.elements.editBtn));

    expect(record).toMatchInlineSnapshot(`
      [click by Enter]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
        palette hidden
        edit mode off
      [after click by Enter]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-05 should commit a changed open block at the first Esc and hide the palette at the second (INV-28)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(async () => {
      await pressKey("Escape");
      await pressKey("Escape");
    });

    expect(record).toMatchInlineSnapshot(`
      [Escape]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after Escape]
        drawn: 1 blocks out, 1 in
      [Escape]
        palette hidden
        edit mode off
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-06 should ask before anything goes when [Clear] is pressed with a changed block open, answered OK (INV-21)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => press(app.elements.clearBtn));

    expect(record).toMatchInlineSnapshot(`
      [pointerdown]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after pointerdown]
        drawn: 1 blocks out, 1 in
      [click]
        question: unsavedConfirm, answered OK
        palette hidden
        edit mode off
        model: line 1, "# Title /  / Para two. /  / | A | B | / |---|---| / | x | y ..." -> ""
        #editor gets the document's text
        initial state drawn
        view-unrendered
        unsaved mark off
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-07 should leave a changed block open when Enter on [Clear] is answered Cancel (INV-21)", async () => {
    await openForEditing();
    await changeParagraph();
    answerQuestions("Cancel");

    const record = await recordOf(() => pressWithEnter(app.elements.clearBtn));

    expect(record).toMatchInlineSnapshot(`
      [click by Enter]
        question: unsavedConfirm, answered Cancel
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-08 should drop the change, hide the palette and show the code when a code file is dropped on a changed open block, answered OK (INV-21)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => send("drop", () => drop("a = 1\n", "a.py")));

    expect(record).toMatchInlineSnapshot(`
      [after drop]
        question: unsavedConfirm, answered OK
        block editor closed
        palette hidden
        edit mode off
        #editor gets the document's text
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> ""
        unsaved mark off
        view-code
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-09 should show and hide the code editor and its palette for [Edit] twice on a code file (INV-85)", async () => {
    await openApp({ codeDialog: {}, codeEditor: true });
    drop("a = 1\n", "a.py");
    await settle();

    const record = await recordOf(async () => {
      await press(app.elements.editBtn);
      await press(app.elements.editBtn);
    });

    expect(record).toMatchInlineSnapshot(`
      [click]
        focus: code-edit-input
        edit mode on
        palette shown
        code edit mode on
      [click]
        code view drawn
        palette hidden
        edit mode off
        code edit mode off
      [at the end]
        palette hidden
    `);
  });
});

describe("AT-ORD today's order: a block or a cell opens (INV-57, INV-30)", () => {
  it("AT-ORD-10 should show the palette and then open the cell at a double click on a cell while reading (INV-57, INV-62)", async () => {
    await openForReading();

    const record = await recordOf(() => doubleClick(cell(1, 0)));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        cell "x" opened
        focus: cell "x"
      [at the end]
        palette shown, menu open: none
        buttons on: Format Table DeleteBlock Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-11 should show the palette and then open the block at a double click on a paragraph while reading (INV-57)", async () => {
    await openForReading();

    const record = await recordOf(() => doubleClick(paragraph("Para")));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        block editor opened: "Para one."
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock MathBox InsertTable
    `);
  });

  it("AT-ORD-12 should do nothing at a double click on a diagram while reading (INV-57)", async () => {
    await openForReading(DIAGRAM_DOC);

    const record = await recordOf(() => doubleClick(app.preview.querySelector(".mermaid") as Element));

    expect(record).toMatchInlineSnapshot(`
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-13 should show the palette only at a double click on a blank area while reading (INV-57)", async () => {
    await openForReading();

    const record = await recordOf(() => doubleClick(app.preview));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-14 should show the palette, then render the text of #editor, and open no cell at a double click on a cell with #editor unrendered (INV-45)", async () => {
    await openForReading();
    await typeInTopEditor("New text.\n");

    const record = await recordOf(() => doubleClick(cell(1, 0)));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text."
        toast: editorRenderedFirst
      [after dblclick]
        drawn: 4 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-15 should do the same as on a cell at a double click on a blank area with #editor unrendered (INV-45)", async () => {
    await openForReading();
    await typeInTopEditor("New text.\n");

    const record = await recordOf(() => doubleClick(app.preview));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text."
        toast: editorRenderedFirst
      [after dblclick]
        drawn: 4 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-16 should show the palette, ask, and give #editor its text back at a double click on a paragraph with #editor emptied, answered Cancel (INV-56)", async () => {
    await openForReading();
    await typeInTopEditor("");
    answerQuestions("Cancel");

    const record = await recordOf(() => doubleClick(paragraph("Para")));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        question: emptyEditorConfirm, answered Cancel
        #editor gets the document's text
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-17 should commit a changed open block at pointerdown and open the other at pointerup for a mouse press on another block (INV-30)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => press(paragraph("End")));

    expect(record).toMatchInlineSnapshot(`
      [pointerdown]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after pointerdown]
        drawn: 1 blocks out, 1 in
      [pointerup]
        block editor opened: "End."
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-18 should commit a changed open block and open the other in the one pointerup for a tap on another block (INV-30)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => press(paragraph("End"), "touch"));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
        block editor opened: "End."
        focus: block editor
      [after pointerup]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-19 should keep the Format Palette open while committing the block and opening the cell on a tap (INV-30, INV-145, 11-f)", async () => {
    await openForEditing();
    await changeParagraph();
    await press(paletteButton("paletteFormat"));

    const record = await recordOf(() => press(cell(1, 0), "touch"));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
        cell "x" opened
        focus: cell "x"
      [after pointerup]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: #paletteFormatMenu
        buttons on: Format Table DeleteBlock Undo LinkPaste Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-20 should commit a changed open cell at pointerdown and open the block at pointerup for a mouse press on a block (INV-30)", async () => {
    await openForEditing();
    await changeCell();

    const record = await recordOf(() => press(paragraph("End")));

    expect(record).toMatchInlineSnapshot(`
      [pointerdown]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
      [pointerup]
        block editor opened: "End."
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-21 should close a changed open cell before the next step for Tab, and then for Ctrl+Enter in the last row (INV-64)", async () => {
    await openForEditing();
    await changeCell();

    const record = await recordOf(async () => {
      await pressKey("Tab", openCell());
      await send("Enter", () => keydown(openCell(), "Enter", { ctrlKey: true }));
    });

    expect(record).toMatchInlineSnapshot(`
      [Tab]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
        cell "y" opened
        focus: cell "y"
      [Enter]
        cell closed
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-22 should commit a changed open block and then write the text into #editor when the focus goes into #editor of a large document (INV-47)", async () => {
    await openForEditing(LARGE_DOC);
    await changeParagraph();

    const record = await recordOf(() => send("focus", () => app.elements.editor.focus()));

    expect(record).toMatchInlineSnapshot(`
      [focus]
        focus: #editor
        block editor closed
        model: line 1, "Para one." -> "Para two."
        #editor gets the document's text
      [after focus]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });
});

describe("AT-ORD today's order: Undo and Save (INV-48, INV-33, INV-45, INV-56)", () => {
  it("AT-ORD-23 should commit a changed open block and then take that change back at a press on [Undo] (INV-48)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => press(paletteButton("paletteUndo")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
        model: line 3, "Para two." -> "Para one."
        #editor gets the document's text
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-24 should commit a changed open cell and then take that change back at Ctrl+Z (INV-48, INV-59)", async () => {
    await openForEditing();
    await changeCell();

    const record = await recordOf(() => pressCtrl("z", openCell()));

    expect(record).toMatchInlineSnapshot(`
      [Ctrl+Z]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
        model: line 5, "| A   | B   | / | --- | --- | / | x2  | y   |" -> "| A | B | / |---|---| / | x | y |"
        #editor gets the document's text
        unsaved mark off
      [after Ctrl+Z]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-25 should render the text of #editor instead of an undo at a press on [Undo] with #editor unrendered (INV-45)", async () => {
    await openForEditing();
    await commitThenTypeInTopEditor("New text.\n");

    const record = await recordOf(() => press(paletteButton("paletteUndo")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 1, "# Title /  / Para two. /  / | A | B | / |---|---| / | x | y ..." -> "New text."
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-26 should ask and then show the empty document at a press on [Undo] with #editor emptied, answered OK (INV-56)", async () => {
    await openForEditing();
    await commitThenTypeInTopEditor("");

    const record = await recordOf(() => press(paletteButton("paletteUndo")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        question: emptyEditorConfirm, answered OK
        model: line 1, "# Title /  / Para two. /  / | A | B | / |---|---| / | x | y ..." -> ""
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-27 should give #editor its text back and undo nothing at a press on [Undo] with #editor emptied, answered Cancel (INV-56)", async () => {
    await openForEditing();
    await commitThenTypeInTopEditor("");
    answerQuestions("Cancel");

    const record = await recordOf(() => press(paletteButton("paletteUndo")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        question: emptyEditorConfirm, answered Cancel
        #editor gets the document's text
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-28 should ask for the permission in the press, then commit a changed open cell, then write the file at a press on [Save] (INV-33)", async () => {
    await openForEditing();
    await changeCell();

    const record = await recordOf(() => press(paletteButton("paletteSave")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        file access: startPermissionRequest
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
      [after pointerup]
        file access: getFile
        file access: writeFile:doc.md
        toast: Saved: doc.md
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-29 should open the save dialog in the press, then commit a changed open block, then write the file at a press on [Save as] and .md (INV-33, INV-116)", async () => {
    await openForEditing();
    await changeParagraph();

    await press(paletteButton("paletteSaveAs"));
    const record = await recordOf(() => press(menuButton(".md")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        #paletteSaveAsMenu closed
        file access: startSavePicker:doc.md
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after pointerup]
        drawn: 1 blocks out, 1 in
        file access: writeFile:picked.md
        toast: Saved: picked.md
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-30 should do what [Save] does at Ctrl+S with a changed block open (INV-33, INV-58)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(() => pressCtrl("s", app.blockEditor()));

    expect(record).toMatchInlineSnapshot(`
      [Ctrl+S]
        file access: startPermissionRequest
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after Ctrl+S]
        drawn: 1 blocks out, 1 in
        file access: getFile
        file access: writeFile:doc.md
        toast: Saved: doc.md
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-31 should ask for the permission, then render the text of #editor, then write the file at a press on [Save] with #editor unrendered (INV-33, INV-45)", async () => {
    await openForEditing();
    await typeInTopEditor("New text.\n");

    const record = await recordOf(() => press(paletteButton("paletteSave")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        file access: startPermissionRequest
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text."
      [after pointerup]
        drawn: 4 blocks out, 1 in
        file access: getFile
        file access: writeFile:doc.md
        toast: Saved: doc.md
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-32 should ask the question before the permission at a press on [Save] with #editor emptied, answered OK (INV-56)", async () => {
    await openForEditing();
    await typeInTopEditor("");

    const record = await recordOf(() => press(paletteButton("paletteSave")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        question: emptyEditorConfirm, answered OK
        file access: startPermissionRequest
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> ""
      [after pointerup]
        drawn: 4 blocks out, 1 in
        file access: getFile
        file access: writeFile:doc.md
        toast: Saved: doc.md
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-33 should ask for no permission and write nothing at a press on [Save] with #editor emptied, answered Cancel (INV-56)", async () => {
    await openForEditing();
    await typeInTopEditor("");
    answerQuestions("Cancel");

    const record = await recordOf(() => press(paletteButton("paletteSave")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        question: emptyEditorConfirm, answered Cancel
        #editor gets the document's text
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-34 should stop the save, tell it in a toast and write nothing at a press on [Save] when the commit throws (INV-33, 11-e)", async () => {
    await openForEditing();
    await changeParagraph();
    vi.spyOn(app.state, "setMarkdownText").mockImplementation(() => {
      log.note("the commit throws");
      throw new Error("commit failed");
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    const record = await recordOf(() => press(paletteButton("paletteSave")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        file access: startPermissionRequest
        block editor closed
        the commit throws
        #editor gets the document's text
        toast: saveFailed
      [after pointerup]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
    expect(error.mock.calls).toContainEqual([expect.stringMatching(/^Saving document \d+ failed:$/), "Error"]);
  });
});

describe("AT-ORD today's order: what else the palette does (INV-52, INV-65, INV-68, INV-69, 11-d, 11-f)", () => {
  it("AT-ORD-35 should keep the Format Palette open, read the clipboard in the press and put the link in later for Paste link on a selected word of an open block (INV-69, INV-145)", async () => {
    const url = { text: async () => "https://example.com/" };
    const read = async () => {
      log.note("clipboard read");
      return [{ types: ["text/plain"], getType: async () => url }];
    };
    await openForEditing(DOC, { clipboard: { read } as unknown as Clipboard });
    await press(paragraph("Para"));
    app.blockEditor().setSelectionRange(0, 4);

    const record = await recordOf(async () => {
      await press(paletteButton("paletteFormat"));
      await press(menuButton(LABELS.linkPaste));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        #paletteFormatMenu opened
      [pointerup]
        clipboard read
      [after pointerup]
        block editor: line 1, "Para one." -> "[Para](https://example.com/) one."
        unsaved mark on
      [at the end]
        palette shown, menu open: #paletteFormatMenu
        buttons on: Bold Italic Format Mermaid Table DeleteBlock Undo ColorRed ColorBlue ColorGreen ColorNone LinkPaste LinkRemove MathBox InsertTable
    `);
  });

  it("AT-ORD-36 should make two changes and open the first cell after the render for Insert table with a changed block open (INV-52)", async () => {
    await openForEditing();
    await changeParagraph();
    await press(paletteButton("paletteTable"));

    const record = await recordOf(() => press(tablePaletteButton("paletteInsertTable")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
        model: line 5, "" -> "| Col1 | Col2 | Col3 | / |---|---|---| / |  |  |  | / |  |  ..."
        #editor gets the document's text
      [after pointerup]
        drawn: 1 blocks out, 2 in
      [after click]
        cell "Col1" of table 1 opened
        focus: cell "Col1" of table 1
      [at the end]
        palette shown, menu open: #paletteTableMenu
        buttons on: Bold Italic Format Table DeleteBlock Undo ColorRed ColorBlue ColorGreen ColorNone Row Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-37 should keep the Mermaid Palette open, insert a flowchart and open its source after the render with no editor open (INV-52, INV-145, 11-f)", async () => {
    await openForEditing();

    const record = await recordOf(async () => {
      await press(paletteButton("paletteMermaid"));
      await press(menuButton(LABELS.flowchart));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        #paletteMermaidMenu opened
      [pointerup]
        model: line 11, "" -> "\`\`\`mermaid / flowchart TD /     Start([Start]) -->|input| Ch..."
        #editor gets the document's text
        unsaved mark on
      [after pointerup]
        drawn: 1 blocks out, 2 in
      [after click]
        block editor opened: "\`\`\`mermaid / flowchart TD /     Start([Start]) -->|input| Ch..."
        focus: block editor
      [at the end]
        palette shown, menu open: #paletteMermaidMenu
        buttons on: Format Mermaid Table DeleteBlock Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-38 should keep the Table Palette open, commit, align the column and reopen the cell for Align center with a changed cell open (INV-65, INV-145, 11-f)", async () => {
    await openForEditing();
    await changeCell();

    const record = await recordOf(async () => {
      await press(paletteButton("paletteTable"));
      await press(tablePaletteButton("paletteAlignCenter"));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        #paletteTableMenu opened
      [pointerup]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
        model: line 6, "| --- | --- |" -> "| :-: | --- |"
        #editor gets the document's text
        cell "x2" opened
        focus: cell "x2"
      [at the end]
        palette shown, menu open: #paletteTableMenu
        buttons on: Format Table DeleteBlock Undo Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignCenter
    `);
  });

  it("AT-ORD-39 should keep the Table Palette open for Insert row with a changed cell open (INV-65, INV-145, 11-f)", async () => {
    await openForEditing();
    await changeCell();
    await press(paletteButton("paletteTable"));

    const record = await recordOf(() => press(tablePaletteButton("paletteRow")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
        model: line 8, "" -> "|     |     |"
        #editor gets the document's text
        cell "" opened
        focus: cell ""
      [at the end]
        palette shown, menu open: #paletteTableMenu
        buttons on: Format Table DeleteBlock Undo Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-40 should minimize the palette before the release at a long press on the grip with a changed block and the format menu open (INV-68)", async () => {
    await openForEditing();
    await changeParagraph();
    await press(paletteButton("paletteFormat"));

    const record = await recordOf(async () => {
      const place = { x: 0, y: 0 };
      await send("pointerdown", () => pointer(grip(), "pointerdown", place), CONFIG.edit.paletteLongPressMs - 1);
      await send("the long press time", () => vi.advanceTimersByTime(1));
      await send("pointerup", () => pointer(grip(), "pointerup", place));
    });

    expect(record).toMatchInlineSnapshot(`
      [the long press time]
        #paletteFormatMenu closed
        palette minimized
      [at the end]
        palette minimized, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo LinkPaste InlineMath MathBox InsertTable
    `);
  });

  it("AT-ORD-41 should close the format menu and then minimize the palette, at the dblclick, for a double click on the grip (INV-68)", async () => {
    await openForEditing();
    await changeParagraph();
    await press(paletteButton("paletteFormat"));

    const record = await recordOf(() => doubleClick(grip()));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        #paletteFormatMenu closed
        palette minimized
      [at the end]
        palette minimized, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo LinkPaste InlineMath MathBox InsertTable
    `);
  });

  it("AT-ORD-42 should minimize the palette at the second pointerup of a double tap on the grip with nothing open (INV-68)", async () => {
    await openForEditing();

    const record = await recordOf(async () => {
      await press(grip(), "touch");
      await press(grip(), "touch");
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        palette minimized
      [at the end]
        palette minimized, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });
});

describe("AT-ORD today's order: replace, cut and copy (INV-80, INV-113, INV-74)", () => {
  /** Summary: The function shall put stand-ins for the parts of the page's layout that jsdom lacks. */
  function stubLayout() {
    const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } as DOMRect;
    Object.assign(Range.prototype, { getBoundingClientRect: () => rect, getClientRects: () => [rect] });
  }

  afterEach(() => {
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
    delete (Range.prototype as Partial<Range>).getClientRects;
  });

  it("AT-ORD-43 should commit a changed open cell and then replace, as two changes, for Enter on [Replace] (INV-80 (5))", async () => {
    stubLayout();
    await openForEditing(DOC, { withSearch: true });
    await changeCell();
    await pressCtrl("f", openCell());
    type(app.searchEl.input, "End");
    app.searchEl.replaceInput.value = "Stop";
    await settle();

    const record = await recordOf(() => pressWithEnter(app.searchEl.replaceOne));

    expect(record).toMatchInlineSnapshot(`
      [click by Enter]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
        model: line 9, "End." -> "Stop."
        #editor gets the document's text
      [after click by Enter]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  /** Summary: The function shall show the Spelling panel with the wrong word of the last line selected, and then change the cell. */
  async function openSpellingThenChangeCell() {
    stubLayout();
    const dictionary = new SpellDictionary(["title", "para", "one", "receive"].map((word) => [word, 0]));
    const ignored = new Set<string>();
    const spelling = {
      ignored,
      ignore: (key: string) => void ignored.add(key),
      lex: (text: string) => app.markdownRenderer.lexFull(text),
      peek: () => dictionary,
      load: () => Promise.resolve(dictionary),
    };
    await openForEditing(DOC.replace("End.", "Recieve."), { spelling });
    await press(app.spellEl.button);
    await press(app.spellEl.list.querySelector('[data-spell-key="recieve"] .spell-word') as Element);
    await changeCell();
  }
  const suggestion = () => app.spellEl.list.querySelector('.spell-suggestion[data-suggestion="receive"]') as HTMLElement;

  it("AT-ORD-44 should commit a changed open cell and then replace, as two changes, for Enter on a suggestion of Spelling (INV-113 (7))", async () => {
    await openSpellingThenChangeCell();

    const record = await recordOf(() => pressWithEnter(suggestion()));

    expect(record).toMatchInlineSnapshot(`
      [click by Enter]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
        model: line 9, "Recieve." -> "Receive."
        #editor gets the document's text
      [after click by Enter]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-45 should commit a changed open cell at pointerdown and replace at the click for a mouse press on a suggestion of Spelling (INV-113 (7))", async () => {
    await openSpellingThenChangeCell();

    const record = await recordOf(() => press(suggestion()));

    expect(record).toMatchInlineSnapshot(`
      [pointerdown]
        cell closed
        model: line 5, "| A | B | / |---|---| / | x | y |" -> "| A   | B   | / | --- | --- | / | x2  | y   |"
        #editor gets the document's text
      [click]
        model: line 9, "Recieve." -> "Receive."
        #editor gets the document's text
      [after click]
        drawn: 1 blocks out, 1 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-46 should write the clipboard before the selected blocks go at Ctrl+X (INV-74 (4))", async () => {
    await openForEditing();
    allowCopy(true);
    selectBlocks();

    const record = await recordOf(() => pressCtrl("x"));

    expect(record).toMatchInlineSnapshot(`
      [Ctrl+X]
        clipboard written
        model: line 3, "Para one. /  / | A | B | / |---|---| / | x | y | / " -> ""
        #editor gets the document's text
        unsaved mark on
      [after Ctrl+X]
        drawn: 2 blocks out, 0 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-47 should keep every selected block and tell it in a toast at Ctrl+X in a browser that refuses the copy (INV-74 (4))", async () => {
    await openForEditing();
    allowCopy(false);
    selectBlocks();

    const record = await recordOf(() => pressCtrl("x"));

    expect(record).toMatchInlineSnapshot(`
      [Ctrl+X]
        toast: cutFailed
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-48 should write the clipboard in the key press and change nothing at Ctrl+C with blocks selected (INV-74 (4))", async () => {
    await openForEditing();
    allowCopy(true);
    selectBlocks();

    const record = await recordOf(() => pressCtrl("c"));

    expect(record).toMatchInlineSnapshot(`
      [Ctrl+C]
        clipboard written
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });
});

describe("AT-ORD today's order: something else while a render waits (INV-52, INV-31)", () => {
  it("AT-ORD-49 should open only a cell of the second insert for Insert table twice, quickly, with no editor open (INV-52)", async () => {
    await openForEditing();
    await press(paletteButton("paletteTable"));

    const record = await recordOf(async () => {
      await press(tablePaletteButton("paletteInsertTable"));
      await press(tablePaletteButton("paletteInsertTable"));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 11, "" -> "| Col1 | Col2 | Col3 | / |---|---|---| / |  |  |  | / |  |  ..."
        #editor gets the document's text
        unsaved mark on
      [after pointerup]
        drawn: 1 blocks out, 2 in
      [pointerup]
        model: line 17, "" -> "| Col1 | Col2 | Col3 | / |---|---|---| / |  |  |  | / |  |  ..."
        #editor gets the document's text
      [after click]
        drawn: 0 blocks out, 1 in
        cell "Col1" of table 3 opened
        focus: cell "Col1" of table 3
      [at the end]
        palette shown, menu open: #paletteTableMenu
        buttons on: Bold Italic Format Table DeleteBlock Undo ColorRed ColorBlue ColorGreen ColorNone Row Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-50 should keep Table open on Esc after Insert table and hide the palette without opening a cell when [Edit] follows at once (INV-52, INV-145)", async () => {
    await openForEditing();
    await press(paletteButton("paletteTable"));

    const record = await recordOf(async () => {
      await press(tablePaletteButton("paletteInsertTable"));
      await pressKey("Escape");
      expect(paletteButton("paletteTable").getAttribute("aria-expanded")).toBe("true");
      await pressWithEnter(app.elements.editBtn);
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 11, "" -> "| Col1 | Col2 | Col3 | / |---|---|---| / |  |  |  | / |  |  ..."
        #editor gets the document's text
        unsaved mark on
      [after pointerup]
        drawn: 1 blocks out, 2 in
      [click by Enter]
        #paletteTableMenu closed
        palette hidden
        edit mode off
      [at the end]
        palette hidden
    `);
  });

  it("AT-ORD-51 should open the cell, and do nothing for the key c, for Insert table and then c at once (INV-52)", async () => {
    await openForEditing();
    await press(paletteButton("paletteTable"));

    const record = await recordOf(async () => {
      await press(tablePaletteButton("paletteInsertTable"));
      await pressKey("c");
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 11, "" -> "| Col1 | Col2 | Col3 | / |---|---|---| / |  |  |  | / |  |  ..."
        #editor gets the document's text
        unsaved mark on
      [after pointerup]
        drawn: 1 blocks out, 2 in
      [after c]
        cell "Col1" of table 2 opened
        focus: cell "Col1" of table 2
      [at the end]
        palette shown, menu open: #paletteTableMenu
        buttons on: Bold Italic Format Table DeleteBlock Undo ColorRed ColorBlue ColorGreen ColorNone Row Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-52 should show the palette, and open the empty block after the render, for [Edit] in the initial state (INV-31)", async () => {
    await openApp();

    const record = await recordOf(() => press(app.elements.editBtn));

    expect(record).toMatchInlineSnapshot(`
      [click]
        view-markdown
        edit mode on
        palette shown
      [after click]
        drawn: 0 blocks out, 1 in
        block editor opened: ""
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock MathBox InsertTable
    `);
  });

  it("AT-ORD-53 should show the initial state again and open nothing for [Edit] and then [Clear] at once in the initial state (INV-31)", async () => {
    await openApp();

    const record = await recordOf(async () => {
      await press(app.elements.editBtn);
      await press(app.elements.clearBtn);
    });

    expect(record).toMatchInlineSnapshot(`
      [click]
        view-markdown
        edit mode on
        palette shown
      [after click]
        drawn: 0 blocks out, 1 in
      [click]
        palette hidden
        edit mode off
        initial state drawn
        view-unrendered
      [at the end]
        palette hidden
    `);
  });
});

// Why: The text of #editor that waits to be rendered is a state of its own (11-l), and a quick second operation finds the state that the first one left.
describe("AT-ORD today's order: quick operations with text in #editor that is not rendered (INV-45, INV-56, 11-c, 11-l)", () => {
  const TYPED_DOC = "New text.\n\n| N | M |\n|---|---|\n| n | m |\n";
  const MATH_DOC = "Para one.\n\n$$\nx^2\n$$\n";

  it("AT-ORD-54 should render #editor at the first and open the cell of the new document at the second of two quick presses on a cell, while editing with #editor unrendered (INV-45)", async () => {
    await openForEditing();
    await typeInTopEditor(TYPED_DOC);

    const record = await recordOf(async () => {
      await press(cell(1, 0));
      await press(cell(1, 0));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 2 in
      [pointerup]
        cell "n" opened
        focus: cell "n"
      [at the end]
        palette shown, menu open: none
        buttons on: Format Table DeleteBlock Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-55 should render once and then open the cell for a double click on a cell and a press on it at once, while reading with #editor unrendered (INV-45)", async () => {
    await openForReading();
    await typeInTopEditor(TYPED_DOC);

    const record = await recordOf(async () => {
      await doubleClick(cell(1, 0));
      await press(cell(1, 0));
    });

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after dblclick]
        drawn: 4 blocks out, 2 in
      [pointerup]
        cell "n" opened
        focus: cell "n"
      [at the end]
        palette shown, menu open: none
        buttons on: Format Table DeleteBlock Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-56 should do the same as on a cell at a double click on a formula, while reading with #editor unrendered (INV-45)", async () => {
    await openForReading(MATH_DOC);
    await typeInTopEditor(TYPED_DOC);

    const record = await recordOf(() => doubleClick(app.preview.querySelector(".katex") as HTMLElement));

    expect(record).toMatchInlineSnapshot(`
      [dblclick]
        edit mode on
        palette shown
        model: line 1, "Para one. /  / $$ / x^2 / $$" -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after dblclick]
        drawn: 2 blocks out, 2 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-57 should render once and undo nothing of the time before for Undo twice at once with #editor unrendered (INV-45, INV-48)", async () => {
    await openForEditing();
    await commitThenTypeInTopEditor(TYPED_DOC);

    const record = await recordOf(async () => {
      await press(paletteButton("paletteUndo"));
      await press(paletteButton("paletteUndo"));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 1, "# Title /  / Para two. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 2 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-58 should ask one question and then open the block for two quick presses on a paragraph with #editor emptied, answered Cancel (INV-56)", async () => {
    await openForEditing();
    await typeInTopEditor("");
    answerQuestions("Cancel");

    const record = await recordOf(async () => {
      await press(paragraph("Para"));
      await press(paragraph("Para"));
    });

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        question: emptyEditorConfirm, answered Cancel
        #editor gets the document's text
        unsaved mark off
      [pointerup]
        block editor opened: "Para one."
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock MathBox InsertTable
    `);
  });

  it("AT-ORD-59 should keep the text waiting through Esc and [Edit], and render it at a press on a cell, with #editor unrendered (INV-45)", async () => {
    await openForEditing();
    await typeInTopEditor(TYPED_DOC);
    app.elements.editor.blur();

    const record = await recordOf(async () => {
      await pressKey("Escape");
      await press(app.elements.editBtn);
      await press(cell(1, 0));
    });

    expect(record).toMatchInlineSnapshot(`
      [Escape]
        palette hidden
        edit mode off
      [click]
        edit mode on
        palette shown
      [pointerup]
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 2 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-60 should render the text of #editor and insert no table at a press on Insert table with #editor unrendered (INV-45, INV-52)", async () => {
    await openForEditing();
    await typeInTopEditor(TYPED_DOC);
    await press(paletteButton("paletteTable"));

    const record = await recordOf(() => press(tablePaletteButton("paletteInsertTable")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 2 in
      [at the end]
        palette shown, menu open: #paletteTableMenu
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });

  it("AT-ORD-61 should render once, with no toast, and open the cell for [Dark] and then a press on a cell at once, while editing with #editor unrendered (INV-45)", async () => {
    await openForEditing();
    await typeInTopEditor(TYPED_DOC);

    const record = await recordOf(async () => {
      await press(app.elements.renderDarkBtn);
      await press(cell(1, 0));
    });

    expect(record).toMatchInlineSnapshot(`
      [click]
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
      [after click]
        drawn: 4 blocks out, 2 in
      [pointerup]
        cell "n" opened
        focus: cell "n"
      [at the end]
        palette shown, menu open: none
        buttons on: Format Table DeleteBlock Row RowDelete Column ColumnDelete AlignLeft AlignCenter AlignRight AlignNone
        buttons pressed: AlignNone
    `);
  });

  it("AT-ORD-62 should open the block of the new file for a dropped file, answered OK, and then a press on a paragraph, while editing with #editor unrendered (INV-21)", async () => {
    await openForEditing();
    await typeInTopEditor(TYPED_DOC);

    const record = await recordOf(async () => {
      await send("drop", () => drop("Dropped.\n", "other.md"), SETTLE_MS);
      await press(paragraph("Dropped"));
    });

    expect(record).toMatchInlineSnapshot(`
      [after drop]
        question: unsavedConfirm, answered OK
        #editor gets the document's text
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "Dropped."
        drawn: 4 blocks out, 1 in
        unsaved mark off
      [pointerup]
        block editor opened: "Dropped."
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock MathBox InsertTable
    `);
  });

  it("AT-ORD-63 should write the typed text into the file at a press on [Save] when text is typed into #editor of a changed large document (INV-47, INV-33)", async () => {
    await openForEditing(LARGE_DOC);
    await commitThenTypeInTopEditor("New text.\n");

    const record = await recordOf(() => press(paletteButton("paletteSave")));

    expect(record).toMatchInlineSnapshot(`
      [pointerup]
        file access: startPermissionRequest
        model: line 1, "Para two. /  / word word word word word word word word word ..." -> "New text."
      [after pointerup]
        drawn: 2 blocks out, 1 in
        file access: getFile
        file access: writeFile:doc.md
        toast: Saved: doc.md
        unsaved mark off
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
    expect((app.fileAccess as FakeFileAccess).writes.map(({ text }) => text)).toEqual(["New text.\n"]);
  });

  /** Why: The page stops every drop of text, so only text that a program puts into #editor (e.g. an extension) comes before its focus. */
  const putIntoTopEditor = (text: string) =>
    send("text before focus", () => {
      type(app.elements.editor, text);
      app.elements.editor.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    });

  it("AT-ORD-64 should commit a changed open block and make #editor follow the document when text comes into #editor before its focus (INV-47)", async () => {
    await openForEditing();
    await changeParagraph();

    const record = await recordOf(async () => {
      await putIntoTopEditor(TYPED_DOC);
      await press(paragraph("End"));
    });

    expect(record).toMatchInlineSnapshot(`
      [text before focus]
        #editor gets the document's text
        block editor closed
        model: line 3, "Para one." -> "Para two."
        #editor gets the document's text
      [after text before focus]
        drawn: 1 blocks out, 1 in
      [pointerup]
        block editor opened: "End."
        focus: block editor
      [at the end]
        palette shown, menu open: none
        buttons on: Format Mermaid Table DeleteBlock Undo MathBox InsertTable
    `);
  });

  it("AT-ORD-65 should close an unchanged open block and render the text at the next press when text comes into #editor before its focus (INV-45)", async () => {
    await openForEditing();
    await press(paragraph("Para"));

    const record = await recordOf(async () => {
      await putIntoTopEditor(TYPED_DOC);
      await press(paragraph("End"));
    });

    expect(record).toMatchInlineSnapshot(`
      [text before focus]
        #editor gets the document's text
        block editor closed
        unsaved mark on
      [pointerup]
        model: line 1, "# Title /  / Para one. /  / | A | B | / |---|---| / | x | y ..." -> "New text. /  / | N | M | / |---|---| / | n | m |"
        toast: editorRenderedFirst
      [after pointerup]
        drawn: 4 blocks out, 2 in
      [at the end]
        palette shown, menu open: none
        buttons on: Mermaid Table MathBox InsertTable
    `);
  });
});

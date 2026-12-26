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
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import type { TestApp } from "./helpers/appStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-52.

const M = CONFIG.messages.edit;
const TOAST_MS = CONFIG.codeView.toastDurationMs;
const MATH = CONFIG.edit.inlineMathTemplate;
const BOXES = CONFIG.edit.mathBoxesTemplate;
const DOC = "# Title\n\nHello word here.\n\nSecond para.\n\n| A | B |\n|---|---|\n| x | y |\n";
const isPara = (start: string) => (b: MarkdownBlock) => b.type === "paragraph" && b.raw.startsWith(start);

let app: TestApp;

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

async function withDocument(doc = DOC) {
  const access = fakeFileAccess();
  app = await setupApp({ fileAccess: access });
  const handle = fakeFileHandle({ name: "doc.md", content: [doc], calls: access.calls });
  document.dispatchEvent(dropEvent(new File([doc], "doc.md", { lastModified: 1000 }), handle));
  await settle();
  keydown(document.body, "e");
  return app;
}

const btn = (id: string) => app.paletteRoot().querySelector(`#${id}`) as HTMLElement;
const formatMenu = () => document.getElementById("paletteFormatMenu") as HTMLElement;
const menuBtn = (id: string) => formatMenu().querySelector(`#${id}`) as HTMLElement;
const off = (el: Element) => el.getAttribute("aria-disabled") === "true";

/** Why: jsdom has no layout, so every rect is at 0,0. */
function press(el: Element) {
  pointer(el, "pointerdown", { x: 0, y: 0 });
  pointer(el, "pointerup", { x: 0, y: 0 });
}

function open(pred: (block: MarkdownBlock) => boolean) {
  const el = app.block(pred).el;
  tap((el.querySelector(":scope > .grsmd-table-tab") ?? el.firstElementChild) as HTMLElement);
  return app.blockEditor();
}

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

function pressInFormat(id: string) {
  press(btn("paletteFormat"));
  expect(formatMenu().hidden).toBe(false);
  press(menuBtn(id));
}

/** Summary: The function shall return the six blocks of the math boxes, in order, from a model. */
const boxBlocks = () => {
  const blocks = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks();
  const k = blocks.findIndex((b) => b.raw === "Maxwell's Equations");
  return k < 0 ? [] : blocks.slice(k, k + 6);
};

describe("AT-UI-68 Insert inline math (owner ruling 2026-10-25, INV-52)", () => {
  it("(a) should put the math in at the caret of the open editor, commit nothing, and leave the caret right after it", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 5, 5); // Why: The caret stands at "Hello| word here."
    const commit = vi.spyOn(app.drawing.editing, "commitBlock");
    pressInFormat("paletteInlineMath");
    expect(ta.value).toBe(`Hello ${MATH} word here.`);
    expect(ta.selectionStart).toBe(6 + MATH.length);
    expect(ta.selectionEnd).toBe(6 + MATH.length);
    expect(document.activeElement).toBe(ta);
    expect(commit).not.toHaveBeenCalled();
    expect(formatMenu().hidden).toBe(true); // Why: An item of a popover closes the popover (11-f).
    expect(showToast).not.toHaveBeenCalled();
  });

  it("(b) should put the math at the end of a selection, and keep the selected text", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 0, 10); // Why: The selection is "Hello word".
    pressInFormat("paletteInlineMath");
    expect(ta.value).toBe(`Hello word ${MATH} here.`);
  });

  it("(c) should turn the button on only where the math can go, and work out the state while Text format is open (INV-51)", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    typeInBlock(ta, "Some `code span` here");
    await selectInEditor(ta, 8, 8); // Why: The caret is inside the code span.
    press(btn("paletteFormat"));
    expect(off(menuBtn("paletteInlineMath"))).toBe(true);
    expect(off(menuBtn("paletteMathBox"))).toBe(false);
    await selectInEditor(ta, 4, 4); // Why: The caret stands at "Some| `code".
    expect(off(menuBtn("paletteInlineMath"))).toBe(false);
    press(menuBtn("paletteInlineMath"));
    expect(ta.value).toBe(`Some ${MATH} \`code span\` here`);
  });

  it("(d) should show a toast and change nothing when the place is right but the math would not read as itself", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    typeInBlock(ta, "call f($x)"); // Why: "$x)$" would be a math together with the open $.
    await selectInEditor(ta, 10, 10);
    press(btn("paletteFormat"));
    expect(off(menuBtn("paletteInlineMath"))).toBe(false); // Why: The state of the button checks only the place.
    press(menuBtn("paletteInlineMath"));
    expect(showToast).toHaveBeenCalledWith(M.mathNotInsertable, TOAST_MS);
    expect(ta.value).toBe("call f($x)");
    expect(app.ui.blockEdit.isEditing()).toBe(true);
  });

  it("(e) should turn the button off while a cell is open, and Insert math boxes too (as Mermaid)", async () => {
    await withDocument();
    const cell = app.preview.querySelector("table tbody td") as HTMLElement;
    tap(cell);
    await settle();
    expect(app.ui.blockEdit.cellState() !== null).toBe(true);
    press(btn("paletteFormat"));
    expect(formatMenu().hidden).toBe(false);
    expect(off(menuBtn("paletteInlineMath"))).toBe(true);
    expect(off(menuBtn("paletteMathBox"))).toBe(true);
  });

  it("(f) should put the math in for a caret inside a cell's text in a table's source (the Markdown tab)", async () => {
    await withDocument();
    const ta = open((b: MarkdownBlock) => b.type === "table");
    const caret = ta.value.indexOf("| x") + 3;
    await selectInEditor(ta, caret, caret);
    pressInFormat("paletteInlineMath");
    expect(ta.value).toContain(`| x ${MATH} | y |`);
  });

  it("(g) should commit the editor and take that back at Undo (the palette's) after the math (INV-48)", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 5, 5);
    pressInFormat("paletteInlineMath");
    press(btn("paletteUndo"));
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC);
  });

  it("(i) should turn the button off for a huge paragraph (over invisibleMarkMaxChars), and not lex its place (INV-71, INV-51)", async () => {
    const huge = `${"word ".repeat(Math.ceil((CONFIG.edit.invisibleMarkMaxChars + 10) / 5))}end\n\nsmall\n`;
    await withDocument(huge);
    const ta = open(isPara("word"));
    expect(ta.value.length).toBeGreaterThan(CONFIG.edit.invisibleMarkMaxChars);
    const place = vi.spyOn(MarkdownTextOps, "canInsertInlineMath");
    await selectInEditor(ta, 5, 5); // Why: The caret is between two words, where the math could go.
    press(btn("paletteFormat"));
    await selectInEditor(ta, 5, 5);
    expect(off(menuBtn("paletteInlineMath"))).toBe(true);
    expect(place).not.toHaveBeenCalled();
    // Why: The command itself does nothing there either, although the button is off anyway.
    expect(app.ui.blockEdit.insertInlineMath(MATH)).toBe(false);
    expect(ta.value).toBe(huge.slice(0, huge.indexOf("\n\n")));
  });

  it("(h) should make the math the empty block's paragraph in an empty document", async () => {
    app = await setupApp({ fileAccess: fakeFileAccess() });
    keydown(document.body, "e"); // Why: This opens the empty block's editor (INV-31).
    await settle();
    const ta = app.blockEditor();
    pressInFormat("paletteInlineMath");
    expect(ta.value).toBe(MATH);
  });
});

describe("AT-UI-69 Insert math boxes: the three math boxes under their names, in one press (owner ruling 2026-10-25)", () => {
  it("(a) should commit the editor while editing, put the six blocks in at the caret line, and open nothing", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    typeInBlock(ta, "Line one\nLine two");
    await selectInEditor(ta, 4, 4);
    pressInFormat("paletteMathBox");
    expect(app.blockEditor()).toBeNull(); // Why: The commit is synchronous.
    expect(app.drawing.body.getBody()).toContain(`Line one\n\n${BOXES}\n\nLine two`);
    await settle();
    expect(app.ui.blockEdit.isEditing()).toBe(false); // Why: Nothing opens, so the boxes are seen drawn.
    expect(boxBlocks().map((b) => b.type)).toEqual(["paragraph", "blockKatex", "paragraph", "blockKatex", "paragraph", "blockKatex"]);
    expect(app.preview.querySelectorAll(".katex-display")).toHaveLength(3);
    expect(app.preview.querySelector(".katex-error")).toBeNull();
  });

  it("(b) should show the first inserted block with the least scroll (ScrollMemento.reveal)", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    await selectInEditor(ta, 3, 3);
    const reveal = vi.spyOn(app.ui.blockEdit.scrollMemento, "reveal");
    pressInFormat("paletteMathBox");
    await settle();
    expect(reveal).toHaveBeenCalledTimes(1);
    expect((reveal.mock.calls[0][0] as Element).textContent.trim()).toBe("Maxwell's Equations");
  });

  it("(c) should take the six blocks away with one Undo (the commit stays), and bring them back with Redo", async () => {
    await withDocument();
    const ta = open(isPara("Second"));
    typeInBlock(ta, "Line one\nLine two");
    await selectInEditor(ta, 4, 4);
    pressInFormat("paletteMathBox");
    await settle();
    const withBoxes = app.drawing.body.getBody();
    press(btn("paletteUndo"));
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC.replace("Second para.", "Line one\nLine two"));
    expect(boxBlocks()).toHaveLength(0);
    keydown(document.body, "y", { ctrlKey: true }); // Why: This key is Redo (INV-59).
    await settle();
    expect(app.drawing.body.getBody()).toBe(withBoxes);
    expect(boxBlocks()).toHaveLength(6);
    press(btn("paletteUndo"));
    press(btn("paletteUndo"));
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC);
  });

  it("(d) should refuse in a code block, a math block and a table's source with a toast, and keep the editor open", async () => {
    await withDocument();
    const refused: [text: string, caret: number][] = [["```js\nconst a = 1;\n```", 12], ["$$\nx\n$$", 3]];
    for (const [text, caret] of refused) {
      const ta = open(isPara("Second")) ?? app.blockEditor();
      typeInBlock(ta, text);
      await selectInEditor(ta, caret, caret);
      vi.mocked(showToast).mockClear();
      pressInFormat("paletteMathBox");
      expect(showToast).toHaveBeenCalledWith(M.insertNotPossible, TOAST_MS);
      expect(app.blockEditor()).toBe(ta);
      expect(ta.value).toBe(text);
      typeInBlock(ta, "Second para.");
      keydown(ta, "Escape");
      await settle();
    }
    const tableSource = open((b: MarkdownBlock) => b.type === "table");
    vi.mocked(showToast).mockClear();
    pressInFormat("paletteMathBox");
    expect(showToast).toHaveBeenCalledWith(M.insertNotPossible, TOAST_MS);
    expect(app.blockEditor()).toBe(tableSource);
    expect(app.drawing.body.getBody()).toBe(DOC);
  });

  it("(e) should make the last inserted block the last opened one, so that a later Mermaid goes after the third box", async () => {
    await withDocument();
    const ta = open(isPara("Hello"));
    await selectInEditor(ta, 3, 3);
    pressInFormat("paletteMathBox");
    await settle();
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    press(btn("paletteMermaid"));
    press(document.querySelector('#paletteMermaidMenu button[aria-label="Flowchart"]') as HTMLElement);
    await settle();
    const blocks = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.raw);
    const last = blocks.findIndex((r: string) => r.startsWith("$$\n\\begin{aligned}\ni\\hbar"));
    expect(last).toBeGreaterThan(0);
    expect(blocks[last + 1].startsWith("```mermaid")).toBe(true);
    expect(blocks[last - 1]).toBe("Schroedinger Equation, Wavefunction Normalization, and Pauli Matrices");
  });

  it("(g) should put the boxes into the gap of an empty gap editor (the + between blocks, INV-73), and open nothing", async () => {
    await withDocument();
    const blocks = (app.drawing.body.getModel() as MarkdownBlockModel).getBlocks();
    const title = blocks.findIndex((b) => b.raw === "# Title");
    app.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: blocks[title].id, beforeBlockId: blocks[title + 1].id });
    expect(app.ui.blockEdit.isEditing()).toBe(true);
    pressInFormat("paletteMathBox");
    await settle();
    expect(app.drawing.body.getBody()).toBe(DOC.replace("# Title\n\n", () => `# Title\n\n${BOXES}\n\n`));
    expect(app.ui.blockEdit.isEditing()).toBe(false);
    expect(boxBlocks()).toHaveLength(6);
  });

  it("(f) should put the boxes in the place of an empty document's empty block (INV-31)", async () => {
    app = await setupApp({ fileAccess: fakeFileAccess() });
    keydown(document.body, "e");
    await settle();
    pressInFormat("paletteMathBox");
    await settle();
    expect(app.drawing.body.getBody()).toBe(BOXES);
    expect(app.ui.blockEdit.isEditing()).toBe(false);
  });
});

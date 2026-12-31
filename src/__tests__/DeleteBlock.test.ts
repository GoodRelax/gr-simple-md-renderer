// Spec: INV-146, AT-BDEL.
// Summary: The tests shall cover the delete command and the places where its shortcut runs.

import { afterEach, describe, expect, it, vi } from "vitest";
import { dropEvent, settle, setupApp } from "./helpers/appStack.ts";
import type { TestApp } from "./helpers/appStack.ts";
import { keydown, pointer, tap } from "./helpers/editDom.ts";

vi.mock("../js/utils.ts", async () => ({
  ...(await vi.importActual("../js/utils.ts")),
  applyTheme: vi.fn(),
  showToast: vi.fn(),
  waitForDOMStability: vi.fn().mockResolvedValue(true),
}));

/** Summary: The constant shall be the document without its paragraph. */
const REST = "# Heading\n\n| A | B |\n|---|---|\n| x | y |\n\nAfter.\n";
const DOC = "# Heading\n\nParagraph  \ncontinued.\n\n| A | B |\n|---|---|\n| x | y |\n\nAfter.\n";
let app: TestApp | undefined;

afterEach(() => {
  app?.teardown();
  app = undefined;
  vi.restoreAllMocks();
});

async function openDocument(isApple = false) {
  const page = await setupApp({ isApple, withSearch: true });
  app = page;
  document.dispatchEvent(dropEvent(new File([DOC], "doc.md")));
  await settle();
  keydown(document.body, "e");
  return page;
}

function pressButton(page: TestApp, id: string) {
  const button = page.paletteRoot().querySelector(`#${id}`) as HTMLButtonElement;
  pointer(button, "pointerdown", { x: 0, y: 0 });
  pointer(button, "pointerup", { x: 0, y: 0 });
}

function openParagraph(page: TestApp) {
  tap(page.block((block) => block.raw.startsWith("Paragraph")).el.firstElementChild as HTMLElement);
  return page.blockEditor();
}

function typeInParagraph(page: TestApp, text: string) {
  const editor = openParagraph(page);
  editor.value = text;
  editor.dispatchEvent(new Event("input", { bubbles: true }));
  return editor;
}

describe("AT-BDEL Delete block", () => {
  it("AT-BDEL-01 should delete the open paragraph and restore its typed text with the first Undo and the original source with the second", async () => {
    const page = await openDocument();
    const button = page.paletteRoot().querySelector("#paletteDeleteBlock") as HTMLButtonElement;
    expect(button.title).toBe("Delete block (Ctrl+D)");
    expect(button.getAttribute("aria-disabled")).toBe("true");

    const editor = openParagraph(page);
    expect(button.getAttribute("aria-disabled")).toBe("false");
    editor.value = "Uncommitted edit.";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    pressButton(page, "paletteDeleteBlock");
    expect(page.blockEditor()).toBeNull();
    expect(page.drawing.body.getBody()).not.toContain("Paragraph");
    expect(page.drawing.body.getBody()).not.toContain("Uncommitted edit.");

    pressButton(page, "paletteUndo");
    expect(page.drawing.body.getBody()).toBe(DOC.replace("Paragraph  \ncontinued.", "Uncommitted edit."));
    pressButton(page, "paletteUndo");
    expect(page.drawing.body.getBody()).toBe(DOC);
    expect(page.drawing.body.canUndo()).toBe(false);
  });

  it("AT-BDEL-13 should make one step of Undo for a block or a cell in which nothing was typed", async () => {
    const page = await openDocument();
    keydown(openParagraph(page), "d", { ctrlKey: true });
    expect(page.drawing.body.getBody()).toBe(REST);
    pressButton(page, "paletteUndo");
    expect([page.drawing.body.getBody(), page.drawing.body.canUndo()]).toEqual([DOC, false]);
    const cell = page.block((block) => block.type === "table").el.querySelector("td") as HTMLElement;
    tap(cell);
    keydown(cell, "d", { ctrlKey: true });
    expect(page.drawing.body.getModel()?.getBlocks().some((block) => block.type === "table")).toBe(false);
    pressButton(page, "paletteUndo");
    expect([page.drawing.body.getBody(), page.drawing.body.canUndo()]).toEqual([DOC, false]);
  });

  it.each([
    ["two blocks", "First.\n\nSecond."],
    ["a fence that is not closed and takes in the blocks below", "```js\nconst x = 1;"],
    ["a line that joins the block below", "Text.\n\n| A | B |"],
  ])("AT-BDEL-14 should delete all that came from the editor and only that when the typed text makes %s", async (_name, typed) => {
    const page = await openDocument();
    typeInParagraph(page, typed);
    const typedDoc = DOC.replace("Paragraph  \ncontinued.", typed);
    pressButton(page, "paletteDeleteBlock");
    await settle();
    expect(page.drawing.body.getBody()).toBe(REST);
    expect(document.getElementById("preview")?.textContent).not.toContain(typed.split("\n")[0]);
    expect(document.getElementById("preview")?.textContent).toContain("After.");
    pressButton(page, "paletteUndo");
    await settle();
    expect(page.drawing.body.getBody()).toBe(typedDoc);
    expect(document.getElementById("preview")?.textContent).toContain(typed.split("\n").at(-1)?.replaceAll("|", "").trim().split(" ")[0]);
    pressButton(page, "paletteUndo");
    expect([page.drawing.body.getBody(), page.drawing.body.canUndo()]).toEqual([DOC, false]);
  });

  it("AT-BDEL-15 should bring the table back with the typed cell at the first Undo and without it at the second", async () => {
    const page = await openDocument();
    const cell = page.block((block) => block.type === "table").el.querySelector("td") as HTMLElement;
    tap(cell);
    cell.textContent = "typed";
    cell.dispatchEvent(new Event("input", { bubbles: true }));
    pressButton(page, "paletteDeleteBlock");
    expect(page.ui.blockEdit.cellState()).toBeNull();
    expect(page.drawing.body.getBody()).toBe("# Heading\n\nParagraph  \ncontinued.\n\nAfter.\n");
    pressButton(page, "paletteUndo");
    expect(page.drawing.body.getBody()).toMatch(/\| typed\s*\| y/);
    pressButton(page, "paletteUndo");
    expect([page.drawing.body.getBody(), page.drawing.body.canUndo()]).toEqual([DOC, false]);
  });

  it("AT-BDEL-16 should delete no other block, in one step, when the text of the editor was removed first", async () => {
    const page = await openDocument();
    typeInParagraph(page, "");
    pressButton(page, "paletteDeleteBlock");
    expect(page.drawing.body.getBody()).toBe(REST);
    pressButton(page, "paletteUndo");
    expect([page.drawing.body.getBody(), page.drawing.body.canUndo()]).toEqual([DOC, false]);
  });

  it("AT-BDEL-17 should keep the block and its typed text open when the commit fails", async () => {
    const page = await openDocument();
    const editor = typeInParagraph(page, "Typed.");
    vi.spyOn(page.drawing.editing, "prepareBlock").mockImplementationOnce(() => { throw new Error("commit failed"); });
    expect(() => page.ui.blockEdit.dispatch("deleteBlockRequested")).toThrow("commit failed");
    expect([page.blockEditor(), editor.value, page.drawing.body.getBody()]).toEqual([editor, "Typed.", DOC]);
  });

  it("AT-BDEL-02 should delete the whole table when a cell is open", async () => {
    const page = await openDocument();
    const cell = page.block((block) => block.type === "table").el.querySelector("td") as HTMLElement;
    tap(cell);
    expect(page.ui.blockEdit.cellState()).not.toBeNull();
    pressButton(page, "paletteDeleteBlock");
    expect(page.ui.blockEdit.cellState()).toBeNull();
    expect(page.drawing.body.getModel()?.getBlocks().some((block) => block.type === "table")).toBe(false);
    pressButton(page, "paletteUndo");
    expect(page.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-BDEL-03 should close an empty gap without changing the source or unsaved mark", async () => {
    const page = await openDocument();
    const [heading, paragraph] = page.drawing.body.getModel()!.getBlocks();
    page.ui.blockEdit.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: heading.id, beforeBlockId: paragraph.id });
    expect(page.blockEditor().value).toBe("");
    const mark = () => page.paletteRoot().classList.contains("edit-palette-unsaved");
    const previousMark = mark();
    pressButton(page, "paletteDeleteBlock");
    expect(page.blockEditor()).toBeNull();
    expect(page.drawing.body.getBody()).toBe(DOC);
    expect(mark()).toBe(previousMark);
    expect(page.drawing.body.canUndo()).toBe(false);
  });

  it.each([false, true])("AT-BDEL-04 should take the platform shortcut only with an open editor (Apple=%s)", async (isApple) => {
    const page = await openDocument(isApple);
    const primary = isApple ? { metaKey: true } : { ctrlKey: true };
    const other = isApple ? { ctrlKey: true } : { metaKey: true };
    expect(keydown(document.body, "d", primary).defaultPrevented).toBe(false);
    const editor = openParagraph(page);
    expect(keydown(editor, "d", other).defaultPrevented).toBe(false);
    expect(keydown(editor, "d", primary).defaultPrevented).toBe(true);
    expect(page.blockEditor()).toBeNull();
    expect(page.drawing.body.getBody()).not.toContain("Paragraph");
    expect(keydown(document.body, "d", { ...primary, repeat: true }).defaultPrevented).toBe(true);
  });

  it.each([false, true])("AT-BDEL-11 should stop the repeats of an accepted Ctrl+D until it is let go (Apple=%s)", async (isApple) => {
    const page = await openDocument(isApple);
    const primary = isApple ? { metaKey: true } : { ctrlKey: true };
    const theme = document.documentElement.getAttribute("data-theme");
    keydown(openParagraph(page), "d", primary);
    const deleted = page.drawing.body.getBody();
    expect(keydown(document.body, "d", { ...primary, repeat: true }).defaultPrevented).toBe(true);
    expect(keydown(document.body, "d", { repeat: true }).defaultPrevented).toBe(true);
    expect(document.documentElement.getAttribute("data-theme")).toBe(theme);
    expect(page.drawing.body.getBody()).toBe(deleted);
    document.body.dispatchEvent(new KeyboardEvent("keyup", { key: "d", bubbles: true }));
    expect(keydown(document.body, "d", { ...primary, repeat: true }).defaultPrevented).toBe(false);
  });

  it("AT-BDEL-12 should leave a new Ctrl+D to the browser when the key up of the accepted one did not come", async () => {
    const page = await openDocument(true);
    keydown(openParagraph(page), "d", { metaKey: true });
    expect(keydown(document.body, "d", { metaKey: true }).defaultPrevented).toBe(false);
    expect(keydown(document.body, "d", { metaKey: true, repeat: true }).defaultPrevented).toBe(false);
  });

  it("AT-BDEL-07 should leave Ctrl+D to the browser when Find has focus", async () => {
    const page = await openDocument();
    const editor = openParagraph(page);
    keydown(editor, "f", { ctrlKey: true });

    const input = page.searchEl.input;
    expect(document.activeElement).toBe(input);
    expect(keydown(input, "d", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(page.blockEditor()).toBe(editor);
    expect(page.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-BDEL-08 should leave Ctrl+D to the browser when the Markdown input has focus", async () => {
    const page = await openDocument();
    const editor = openParagraph(page);
    expect(editor).not.toBeNull();
    const input = page.elements.editor;
    // Why: The normal focus handler commits the block before a key can reach the Markdown input.
    input.addEventListener("focusin", (event) => event.stopImmediatePropagation(), { capture: true, once: true });
    input.focus();

    expect(document.activeElement).toBe(input);
    expect(keydown(input, "d", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(page.blockEditor()).toBe(editor);
    expect(page.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-BDEL-09 should delete the block when its editor has focus", async () => {
    const page = await openDocument();
    const editor = openParagraph(page);
    editor.focus();

    expect(document.activeElement).toBe(editor);
    expect(keydown(editor, "d", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(page.blockEditor()).toBeNull();
    expect(page.drawing.body.getBody()).not.toContain("Paragraph");
  });

  it("AT-BDEL-10 should delete the block when a palette button has focus", async () => {
    const page = await openDocument();
    openParagraph(page);
    const button = page.paletteRoot().querySelector("#paletteDeleteBlock") as HTMLButtonElement;
    button.focus();

    expect(document.activeElement).toBe(button);
    expect(keydown(button, "d", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(page.blockEditor()).toBeNull();
    expect(page.drawing.body.getBody()).not.toContain("Paragraph");
  });
});

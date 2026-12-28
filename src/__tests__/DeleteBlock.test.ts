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

describe("AT-BDEL Delete block", () => {
  it("AT-BDEL-01 should delete the open paragraph and restore the original source with one Undo", async () => {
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
    expect(page.drawing.body.getBody()).toBe(DOC);
    expect(page.drawing.body.canUndo()).toBe(false);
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
    expect(keydown(document.body, "d", { ...primary, repeat: true }).defaultPrevented).toBe(false);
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

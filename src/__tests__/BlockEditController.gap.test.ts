import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { CONFIG } from "../js/config.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { pointer, tap, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-73.
// Why: The empty gap editor and the unit of Undo follow the Esc / Undo agreement (D1, D3, D9; owner ruling B1): Esc applies, an empty one changes nothing, and one Undo takes the new block away.

const DOC = "# Title\n\nHello world.\n\n```mermaid\nflowchart TD\n  A --> B\n```\n";

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.querySelectorAll(".grsmd-gap-insert").forEach((el) => el.remove());
});

const idOf = (start: string) => s.block((b) => b.raw.startsWith(start)).block.id;
const gapAfter = (start: string | null) => {
  const blocks = (s.orchestrator.getModel() as MarkdownBlockModel).getBlocks();
  const i = start === null ? -1 : blocks.findIndex((b) => b.raw.startsWith(start));
  return { kind: "gap" as const, afterBlockId: i < 0 ? null : blocks[i].id, beforeBlockId: blocks[i + 1]?.id ?? null };
};
const gapEditor = () => s.preview.querySelector(":scope > .md-block-gap") as Element;

function type(text: string) {
  const ta = s.editor();
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  return ta;
}

describe("AT-BSM-29 gapInsertRequested: an empty editor in the gap", () => {
  it("should add typed text as a new block below the last block (a diagram), with a blank line between", async () => {
    s = await setupEdit(DOC);
    s.bec.dispatch("gapInsertRequested", gapAfter("```mermaid"));
    const ta = s.editor();
    expect(ta).not.toBeNull();
    expect(ta.value).toBe("");
    expect(document.activeElement).toBe(ta);
    expect(s.preview.lastElementChild).toBe(gapEditor());
    expect(s.bec.hasUncommittedChange()).toBe(false);
    type("New text.");
    expect(s.bec.hasUncommittedChange()).toBe(true);
    keydown(ta, "Escape"); // Why: Esc applies the typed text (D1).
    expect(s.editor()).toBeNull();
    expect(gapEditor()).toBeNull();
    expect(s.orchestrator.getBody()).toBe(`${DOC}\nNew text.\n`); // Why: The last newline stays (L1).
    await flush();
    expect((s.preview.lastElementChild as Element).textContent.trim()).toBe("New text.");
  });

  it("should add a new block before the first block and between two blocks", async () => {
    s = await setupEdit(DOC);
    s.bec.dispatch("gapInsertRequested", gapAfter(null));
    expect(s.preview.firstElementChild).toBe(gapEditor());
    type("Top.");
    pointer(document.body, "pointerdown"); // Why: A press outside commits.
    expect(s.orchestrator.getBody()).toBe(`Top.\n\n${DOC}`);
    s.bec.dispatch("gapInsertRequested", gapAfter("# Title"));
    expect(gapEditor().previousElementSibling).toBe(s.markdownRenderer.getBlockElement(idOf("# Title")));
    type("Middle.\n\n");
    keydown(s.editor(), "Escape");
    expect(s.orchestrator.getBody()).toBe(`Top.\n\n# Title\n\nMiddle.\n\nHello world.\n\n${DOC.slice(DOC.indexOf("```"))}`);
  });

  it("should change nothing, add no unit and not be unsaved when left empty (or blank) and closed with Esc or a press outside (D9)", async () => {
    s = await setupEdit(DOC);
    for (const close of [() => keydown(s.editor(), "Escape"), () => pointer(document.body, "pointerdown")]) {
      for (const text of ["", "  \n\n "]) {
        s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
        if (text) type(text);
        close();
        expect(s.editor()).toBeNull();
        expect(gapEditor()).toBeNull();
        expect(s.orchestrator.getBody()).toBe(DOC);
        expect(s.orchestrator.canUndo()).toBe(false);
        expect(s.bec.hasUncommittedChange()).toBe(false);
      }
    }
  });

  it("should take the new block away with one Undo and bring it back with Redo", async () => {
    s = await setupEdit(DOC);
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
    type("Added.");
    keydown(s.editor(), "Escape");
    expect(s.orchestrator.getBody()).toContain("Added.");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toBe(DOC);
    expect(s.orchestrator.canUndo()).toBe(false);
    s.bec.dispatch("redoRequested");
    expect(s.orchestrator.getBody()).toContain("Hello world.\n\nAdded.\n\n```mermaid");
  });

  it("should apply the typed text of the gap editor and then undo it, and nothing before it, on Undo (D3)", async () => {
    s = await setupEdit(DOC);
    tap(s.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
    type("Hello before.");
    keydown(s.editor(), "Escape");
    await flush();
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
    type("Added.");
    s.bec.dispatch("undoRequested");
    expect(s.editor()).toBeNull();
    expect(s.orchestrator.getBody()).toBe(DOC.replace("Hello world.", "Hello before."));
    expect([s.orchestrator.canUndo(), s.orchestrator.canRedo()]).toEqual([true, true]);
  });

  it("should commit an open block first (a unit of its own) and then open the gap where the gap still is", async () => {
    s = await setupEdit(DOC);
    tap(s.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement);
    const target = gapAfter("Hello"); // Why: Hello's commit gives it a new id.
    type("Hello changed.");
    s.bec.dispatch("gapInsertRequested", target);
    expect(gapEditor()).not.toBeNull();
    type("Between.");
    keydown(s.editor(), "Escape");
    expect(s.orchestrator.getBody()).toContain("Hello changed.\n\nBetween.\n\n```mermaid");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toContain("Hello changed.\n\n```mermaid");
    s.bec.dispatch("undoRequested");
    expect(s.orchestrator.getBody()).toBe(DOC);
  });

  it("should commit an open cell and end the table session first", async () => {
    s = await setupEdit(`${DOC}\n| A | B |\n| --- | --- |\n| x | y |\n`);
    const table = s.block((b) => b.type === "table");
    const cell = (table.el.querySelector(":scope > table") as HTMLTableElement).rows[1].cells[0];
    tap(cell);
    expect(s.bec.cellState() !== null).toBe(true);
    cell.textContent = "x changed";
    cell.dispatchEvent(new Event("input", { bubbles: true }));
    s.bec.dispatch("gapInsertRequested", gapAfter("| A"));
    expect(s.bec.cellState() !== null).toBe(false);
    expect(s.orchestrator.getBody()).toContain("| x changed |");
    expect(s.preview.lastElementChild).toBe(gapEditor());
  });

  it("should render #editor instead when #editor holds unrendered changes (INV-45), and do nothing outside edit mode", async () => {
    s = await setupEdit(DOC);
    s.typeInTopEditor();
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
    expect(s.host.renderFromEditor).toHaveBeenCalledTimes(1);
    expect(s.editor()).toBeNull();
    s.teardown();
    s = await setupEdit(DOC, { editMode: false });
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
    expect(s.editor()).toBeNull();
  });

  it("should keep the gap editor in its place through a partial render queued before it opened", async () => {
    s = await setupEdit(DOC);
    tap(s.block((b) => b.raw.startsWith("# Title")).el.firstElementChild as HTMLElement);
    type("# Title 2");
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello")); // Why: The commit's render is still queued.
    const editor = gapEditor() as Element;
    await flush();
    expect(gapEditor()).toBe(editor);
    expect(editor.previousElementSibling).toBe(s.markdownRenderer.getBlockElement(idOf("Hello")));
    expect(s.editor()).not.toBeNull();
  });

  it("should put the table in at the gap for Insert table in the gap editor", async () => {
    s = await setupEdit(DOC);
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
    const ret = s.bec.dispatch("blockInsertRequested", { kind: "insert", raw: CONFIG.edit.tableTemplate, opens: "cell" });
    await ret;
    expect(s.orchestrator.getBody()).toContain(`Hello world.\n\n${CONFIG.edit.tableTemplate}\n\n\`\`\`mermaid`);
  });
});

describe("INV-73 a touch: the first tap on a gap shows the line, a tap on the line inserts", () => {
  /** Summary: The function shall give the preview and the block wrappers rectangles, one block per 40px with 20px gaps. */
  function layout() {
    const r = (el: HTMLElement, top: number, bottom: number) => {
      el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 600, height: bottom - top, width: 600, x: 0, y: top }) as DOMRect;
    };
    r(s.preview, 0, 400);
    s.markdownRenderer.getBlockElements().forEach((el, i) => r(el, 20 + i * 60, 60 + i * 60));
  }

  it("should show the line on the first tap without opening a block, and open the editor in that gap on a tap on the line", async () => {
    s = await setupEdit(DOC);
    layout();
    // Why: y = 70 is the gap between block 1 (20..60) and block 2 (80..120).
    pointer(s.preview, "pointerdown", { x: 100, y: 70, pointerType: "touch" });
    pointer(s.preview, "pointerup", { x: 100, y: 70, pointerType: "touch" });
    expect(s.editor()).toBeNull();
    const line = document.querySelector(".grsmd-gap-insert") as HTMLElement;
    expect(line.hidden).toBe(false);
    pointer(line, "pointerdown", { x: 100, y: 70, pointerType: "touch" });
    pointer(line, "pointerup", { x: 100, y: 70, pointerType: "touch" });
    line.click();
    expect(s.editor()).not.toBeNull();
    expect(gapEditor().previousElementSibling).toBe(s.markdownRenderer.getBlockElement(idOf("# Title")));
  });

  it("should hide the line on a tap elsewhere and commit the open block on a first tap while editing", async () => {
    s = await setupEdit(DOC);
    layout();
    pointer(s.preview, "pointerdown", { x: 100, y: 70, pointerType: "touch" });
    pointer(s.preview, "pointerup", { x: 100, y: 70, pointerType: "touch" });
    const line = document.querySelector(".grsmd-gap-insert") as HTMLElement;
    pointer(document.body, "pointerdown", { x: 5, y: 500, pointerType: "touch" });
    expect(line.hidden).toBe(true);
    const hello = s.block((b) => b.raw.startsWith("Hello")).el.firstElementChild as HTMLElement; // Why: The block stands at 80..120.
    pointer(hello, "pointerdown", { x: 100, y: 100, pointerType: "touch" });
    pointer(hello, "pointerup", { x: 100, y: 100, pointerType: "touch" });
    type("Hello changed.");
    layout();
    pointer(s.preview, "pointerdown", { x: 100, y: 70, pointerType: "touch" });
    pointer(s.preview, "pointerup", { x: 100, y: 70, pointerType: "touch" });
    expect(s.editor()).toBeNull();
    expect(s.orchestrator.getBody()).toContain("Hello changed.");
    expect(line.hidden).toBe(false);
  });
});

describe("INV-73 review M1 / M3", () => {
  it("should show no line when a touch lands on something over the preview (a sticky top bar) at a gap's place (M1)", async () => {
    s = await setupEdit(DOC);
    const r = (el: HTMLElement, top: number, bottom: number) => {
      el.getBoundingClientRect = () => ({ top, bottom, left: 0, right: 600, height: bottom - top, width: 600, x: 0, y: top }) as DOMRect;
    };
    r(s.preview, 0, 400);
    s.markdownRenderer.getBlockElements().forEach((el, i) => r(el, 20 + i * 60, 60 + i * 60));
    const bar = document.createElement("div");
    document.body.appendChild(bar);
    try {
      pointer(bar, "pointerdown", { x: 100, y: 70, pointerType: "touch" });
      pointer(bar, "pointerup", { x: 100, y: 70, pointerType: "touch" });
      const line = document.querySelector(".grsmd-gap-insert") as HTMLElement;
      expect(line === null || line.hidden).toBe(true);
      expect(s.editor()).toBeNull();
    } finally {
      bar.remove();
    }
  });

  it("should keep the list of block wrappers in the renderer until the order changes (M3)", async () => {
    s = await setupEdit(DOC);
    const first = s.markdownRenderer.getBlockElements();
    expect(Object.isFrozen(first)).toBe(true);
    expect(s.markdownRenderer.getBlockElements()).toBe(first);
    expect(first).toHaveLength(3);
    s.bec.dispatch("gapInsertRequested", gapAfter("Hello"));
    type("Added.");
    keydown(s.editor(), "Escape");
    await flush();
    const after = s.markdownRenderer.getBlockElements();
    expect(after).not.toBe(first);
    expect(after).toHaveLength(4);
    expect(after.every((el) => el.parentNode === s.preview)).toBe(true);
  });
});

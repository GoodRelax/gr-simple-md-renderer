import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { setupEdit, flush } from "./helpers/editStack.ts";
import { tap, pointer } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";

// Spec: INV-61.

const TABLE = "|Name|Age|\n|-|-:|\n|\u5c71\u7530|30|";
const ALIGNED = "| Name | Age |\n| ---- | --: |\n| \u5c71\u7530 | 30  |";
const DOC = `# T\n\n${TABLE}\n\nA para.\n`;

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function openTable() {
  tap(s.block((b) => b.type === "table").el.querySelector(":scope > .grsmd-table-tab") as HTMLElement); // Why: The tab opens the source (INV-29 (b)).
  return s.editor();
}

function commitWith(ta: HTMLTextAreaElement, text: string) {
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  pointer(document.body, "pointerdown");
}

describe("AT-TF INV-61 table formatting on commit", () => {
  it("AT-TF-01 should align a changed table when committed (one commit, one Undo)", async () => {
    s = await setupEdit(DOC);
    const ta = openTable();
    commitWith(ta, TABLE.replace("30", "31"));
    expect(s.drawing.body.getBody()).toBe(`# T\n\n${ALIGNED.replace("30 ", "31 ")}\n\nA para.\n`);
    await flush();
    s.drawing.editing.undoLastCommit();
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it("AT-TF-02 should align nothing on closing without a change", async () => {
    s = await setupEdit(DOC);
    openTable();
    pointer(document.body, "pointerdown");
    expect(s.drawing.body.getBody()).toBe(DOC);
    expect(s.drawing.body.canUndo()).toBe(false);
  });

  it("AT-TF-03 should align only the table part for an edit that splits the block", async () => {
    s = await setupEdit(DOC);
    const ta = openTable();
    commitWith(ta, `${TABLE}\n\nNew  |  para  |  text`);
    expect(s.drawing.body.getBody()).toBe(`# T\n\n${ALIGNED}\n\nNew  |  para  |  text\n\nA para.\n`);
  });

  it("AT-TF-04 should align only a block of the type table, not a paragraph edited into a table", async () => {
    s = await setupEdit(DOC);
    tap(s.block((b) => b.raw.startsWith("A para")).el.firstElementChild as HTMLElement);
    commitWith(s.editor(), "|x|y|\n|-|-|\n|1|2|");
    expect(s.drawing.body.getBody()).toContain("|x|y|\n|-|-|\n|1|2|");
  });

  it("AT-TF-05 should commit as typed an edited table that is no longer a table", async () => {
    s = await setupEdit(DOC);
    const ta = openTable();
    commitWith(ta, "|Name|Age|\nno delimiter");
    expect(s.drawing.body.getBody()).toBe("# T\n\n|Name|Age|\nno delimiter\n\nA para.\n");
  });

  it("AT-TF-06 should count a change of the cell spacing only as a change and align it", async () => {
    s = await setupEdit(DOC);
    const ta = openTable();
    commitWith(ta, TABLE.replace("|30|", "| 30 |"));
    expect(s.drawing.body.getBody()).toBe(`# T\n\n${ALIGNED}\n\nA para.\n`);
  });
});

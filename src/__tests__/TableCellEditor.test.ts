import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CONFIG } from "../js/config.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import MarkdownTable from "../js/classes/MarkdownTable.ts";
import TableCellEditor, { fixRawCellText, snapshotNodes } from "../js/classes/TableCellEditor.ts";
import InlineRuns from "../js/classes/InlineRuns.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { pointer, tap, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type { TableData } from "../js/classes/MarkdownTable.ts";

// Spec: INV-62 to INV-65, INV-72, 5.14.12.
// Why: jsdom has no contenteditable editing, so typing is a change of the open cell's DOM followed by an input event.
// Why: The DOM copy, the read-back, the state moves and the id kept are checked here, and the real input in PRT-X01..X05 and the e2e tests.

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const TABLE = "| Name | Note |\n| --- | --- |\n| Yamada | **bold** |\n| Suzuki | `a\\|b` |";
const DOC = `# T\n\n${TABLE}\n\nAfter.\n`;

const tableBlock = () => s.block((b) => b.type === "table");
const tableEl = () => tableBlock().el.querySelector(":scope > table") as HTMLTableElement;
const cellEl = (r: number, c: number) => tableEl().rows[r].cells[c];
const tableRaw = () => tableBlock().block.raw;

/** Summary: The function shall open cell (r, c) with a tap, as a user does. */
function openCell(r: number, c: number) {
  tap(cellEl(r, c));
  return cellEl(r, c);
}

/** Summary: The function shall change the open cell's text node at index i (the user typed). */
function typeText(textNode: ChildNode, text: string) {
  (textNode as Text).data = text;
  (textNode.parentNode as ParentNode).dispatchEvent(new Event("input", { bubbles: true }));
}

/** Summary: The function shall select the text of node from a to b. */
function select(node: ChildNode, a: number, b: number) {
  const range = document.createRange();
  range.setStart(node, a);
  range.setEnd(node, b);
  const selection = window.getSelection() as Selection;
  selection.removeAllRanges();
  selection.addRange(range);
}

describe("AT-TCE-01 INV-62 (1) the structure check when the table session starts", () => {
  it("should count rows and cells only, so that a cell whose HTML adds a cell makes the table not editable by cell", async () => {
    s = await setupEdit("| A | B |\n| --- | --- |\n| a</td><td>z | y |\n");
    expect(tableEl().rows[1].cells.length).toBe(3);
    tap(cellEl(0, 0));
    expect(s.bec.cellState() !== null).toBe(false);
    expect(s.editor().value).toContain("| A | B |"); // Why: The table's source opens instead.
    expect(s.host.showToast).toHaveBeenCalledWith(CONFIG.messages.edit.tableNotCellEditable);
  });

  it("should not render every cell, rendering only that cell when one cell of a big table opens", async () => {
    const rows = Array.from({ length: 200 }, (_, i) => `| r${i} | v${i} |`).join("\n");
    s = await setupEdit(`| A | B |\n| --- | --- |\n${rows}\n`);
    const inline = vi.spyOn(s.markdownRenderer, "inlineHtml");
    openCell(5, 1);
    expect(s.bec.cellState() !== null).toBe(true);
    expect(inline.mock.calls.length).toBeLessThanOrEqual(2);
  });
});

describe("AT-TCE-02 INV-62 (2) a cell opens as rendered (WYSIWYG) or as its text (raw)", () => {
  it("should open a plain or bold cell as rendered, editable plaintext-only, pre-wrap, with the caret in it", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 1);
    expect((td.querySelector("strong") as HTMLElement).textContent).toBe("bold");
    expect(td.classList.contains("grsmd-cell-editing")).toBe(true);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
    expect(td.contentEditable).toBe("plaintext-only");
    // Why: jsdom loads no style sheet, so the rule of the class is read from the file.
    const css = readFileSync(resolve(import.meta.dirname, "../css/style.css"), "utf8");
    expect(css).toMatch(/#preview td\.grsmd-cell-editing,\s*#preview th\.grsmd-cell-editing \{\s*white-space: pre-wrap;/);
    expect(td.contains((window.getSelection() as Selection).anchorNode)).toBe(true);
  });

  it.each([
    ["an image", "![i](https://example.com/a.png)"],
    ["math", "$E=mc^2$"],
    ["inline HTML that is not a format", '<span title="t">x</span>'],
  ])("should open a cell with %s as its text, on the raw background", async (_name, raw) => {
    s = await setupEdit(`| A | B |\n| --- | --- |\n| ${raw} | y |\n`);
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(true);
    expect(td.textContent).toBe(raw);
  });

  it.each([
    ["an escaped pipe", "a\\|b", null],
    ["a pipe in code", "`a\\|b`", "a|b"],
  ])("should show %s as a pipe in WYSIWYG, and give the same source when unchanged", async (_name, cell, code) => {
    s = await setupEdit(`| A |\n| --- |\n| ${cell} |\n`);
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
    expect([td.textContent, td.querySelector("code")?.textContent ?? null]).toEqual(["a|b", code]);
    expect(s.bec.hasUncommittedChange()).toBe(false);
    const before = s.drawing.body.getBody();
    pointer(document.body, "pointerdown");
    expect(s.drawing.body.getBody()).toBe(before);
  });
});

describe("AT-TCE-03 closing: unchanged and cancelled cells get their children back; a change is one commit", () => {
  it("should bring back the very same child nodes, with no change, for text typed and deleted back", async () => {
    s = await setupEdit(DOC);
    const original = cellEl(1, 0).firstChild;
    const td = openCell(1, 0);
    const text = td.firstChild as ChildNode;
    typeText(text, "Yamadaz");
    expect(s.bec.hasUncommittedChange()).toBe(true);
    typeText(text, "Yamada");
    expect(s.bec.hasUncommittedChange()).toBe(false);
    const commit = vi.spyOn(s.drawing.editing, "replaceTableBlock");
    pointer(document.body, "pointerdown");
    expect(commit).not.toHaveBeenCalled();
    expect(cellEl(1, 0).firstChild).toBe(original);
  });

  it("should apply the cell and end the table session on Esc, with the palette staying, and take it back with Undo (W4, owner ruling D1)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "changed");
    const e = keydown(td, "Escape");
    expect(e.defaultPrevented).toBe(true);
    expect(s.bec.isEditing()).toBe(false);
    expect(cellEl(1, 0).textContent).toBe("changed");
    expect(tableRaw()).toContain("| changed ");
    expect(s.host.hidePalette).not.toHaveBeenCalled();
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC);
  });

  it("should draw the cell again on Undo right after a cell commit, before its render (the model undone to is the one last rendered)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "changed");
    s.bec.dispatch("undoRequested"); // Why: This applies the cell (written in place) and then undoes it.
    expect(s.drawing.body.getBody()).toBe(DOC);
    await flush();
    expect(cellEl(1, 0).textContent).toBe("Yamada");
    s.bec.dispatch("redoRequested");
    await flush();
    expect(cellEl(1, 0).textContent).toBe("changed");
  });

  it("should give an unchanged cell its children back and commit nothing on Esc", async () => {
    s = await setupEdit(DOC);
    const original = cellEl(1, 0).firstChild;
    const td = openCell(1, 0);
    keydown(td, "Escape");
    expect(s.bec.isEditing()).toBe(false);
    expect(cellEl(1, 0).firstChild).toBe(original);
    expect(s.drawing.body.canUndo()).toBe(false);
  });

  it("should make a change one undoable unit, with the table aligned with the new cell (INV-61) and the cell drawn in place", async () => {
    s = await setupEdit(DOC);
    const wrapper = tableBlock().el;
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "Yamada Taro");
    keydown(td, "Tab");
    expect(tableRaw()).toBe("| Name        | Note     |\n| ----------- | -------- |\n| Yamada Taro | **bold** |\n| Suzuki      | `a\\|b`   |");
    expect(cellEl(1, 0).textContent).toBe("Yamada Taro");
    expect(cellEl(1, 0).getAttribute("contenteditable")).toBeNull();
    expect(cellEl(1, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(tableBlock().el).toBe(wrapper);
    expect(s.drawing.body.canUndo()).toBe(true);
  });
});

describe("AT-TCE-04 UIR-01: cells committed one after another keep the table's element and id; Undo per cell (W3)", () => {
  it("should keep the same wrapper and table element over two commits, open the next cell and take back the last cell with Undo", async () => {
    s = await setupEdit(DOC);
    const wrapper = tableBlock().el;
    const table = tableEl();
    const id = tableBlock().block.id;
    let td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "A1");
    keydown(td, "Tab");
    td = cellEl(1, 1);
    const strong = td.querySelector("strong") as HTMLElement;
    typeText(strong.firstChild as ChildNode, "B1");
    s.bec.take("cellBelowRequested");
    await flush();
    expect(tableBlock().el).toBe(wrapper);
    expect(tableEl()).toBe(table);
    expect(tableBlock().block.id).toBe(id);
    expect(s.bec.cellState() !== null).toBe(true);
    expect(cellEl(2, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(tableRaw()).toContain("| A1     | **B1** |");
    s.bec.dispatch("escapePressed"); // Why: The open cell is unchanged, so nothing more happens.
    s.bec.dispatch("undoRequested");
    await flush();
    expect(s.drawing.body.getBody()).toContain("| A1     | **bold** |");
    s.bec.dispatch("undoRequested"); // Why: Each cell is a unit of its own (INV-48).
    expect(s.drawing.body.getBody()).toBe(DOC);
    s.bec.dispatch("redoRequested");
    s.bec.dispatch("redoRequested");
    expect(tableRaw()).toContain("| A1     | **B1** |");
  });

  it("should not change the held table's DOM with a queued partial render", async () => {
    s = await setupEdit(DOC);
    const table = tableEl();
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "X");
    keydown(td, "Tab");
    await flush();
    expect(tableEl()).toBe(table);
    expect(s.markdownRenderer.isStale(tableBlock().block.id)).toBe(false);
  });
});

describe("AT-TCE-05 canKeepTableId (11-c): when the table cannot keep its id the session ends with a toast", () => {
  it("should commit, not write the table in place and follow with editModeIdle", async () => {
    s = await setupEdit(DOC);
    const original = MarkdownBlockModel.prototype.planTableReplace;
    vi.spyOn(MarkdownBlockModel.prototype, "planTableReplace").mockImplementation(function (this: MarkdownBlockModel, id, raw, lexer, max) {
      const plan = original.call(this, id, raw, lexer, max);
      return { ...plan, isIdKept: false };
    });
    const write = vi.spyOn(s.drawing.rendering, "writeHeldInterior");
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "Changed");
    keydown(td, "Tab");
    expect(s.bec.isEditing()).toBe(false);
    expect(s.drawing.body.getBody()).toContain("Changed");
    expect(write).not.toHaveBeenCalled();
    expect(s.host.showToast).toHaveBeenCalledWith(CONFIG.messages.edit.tableEditEnded);
  });
});

describe("AT-TCE-06 INV-72 the notation of a changed cell", () => {
  it("should keep the label of a reference link, and give a collapsed one whose text changed the old text as label", async () => {
    s = await setupEdit("| A |\n| --- |\n| [Suzuki][s] |\n| [Ref][] |\n\n[s]: https://example.com/suzuki\n[ref]: https://example.com/ref\n");
    let td = openCell(1, 0);
    typeText((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, "Suzuki!");
    s.bec.take("cellBelowRequested");
    td = cellEl(2, 0);
    typeText((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, "Refs");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("[Suzuki!][s]");
    expect(tableRaw()).toContain("[Refs][Ref]");
  });

  it("should keep an autolink whose text becomes another URL an autolink, and make other text [text](URL)", async () => {
    s = await setupEdit("| A |\n| --- |\n| <https://a.example/> |\n| <https://c.example/> |\n");
    let td = openCell(1, 0);
    typeText((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, "https://b.example/");
    s.bec.take("cellBelowRequested");
    td = cellEl(2, 0);
    typeText((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, "hello");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("<https://b.example/>");
    expect(tableRaw()).toContain("[hello](https://c.example/)");
  });

  it("should escape new text (a pipe, a dollar, an asterisk) (INV-72 (d))", async () => {
    s = await setupEdit("| A |\n| --- |\n| x &amp; y |\n");
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "a|b $5 *c*");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("a\\|b \\$5 \\*c\\*");
  });

  it("AT-TCE-30 INV-72 (b): should write the character references of a changed cell as characters (&nbsp; as U+00A0)", async () => {
    s = await setupEdit("| A |\n| --- |\n| x &amp; y&nbsp;z &#169; |\n");
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
    // Why: Only the first text node changes, and the references around stay as they were opened.
    const first = [...td.childNodes].find((n) => n.nodeType === Node.TEXT_NODE) as Text;
    typeText(first, first.data.replace("x", "w"));
    pointer(document.body, "pointerdown");
    const cell = tableRaw().split("\n")[2];
    expect(cell).toContain("w \\& y\u00a0z \u00a9");
    expect(cell).not.toMatch(/&(amp|nbsp|#169);/);
  });

  it("should keep an img tag typed as text as text, written escaped, with no img element made (PRT-X17)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "<img src=x onerror=alert(1)>");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("\\<img src=x onerror=alert(1)>");
    expect(cellEl(1, 0).querySelector("img")).toBeNull();
    expect(cellEl(1, 0).textContent).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("AT-TCE-07 raw cells: INV-63's fixes only (ruling L2)", () => {
  it("should escape unescaped pipes and turn newlines into <br> in fixRawCellText, and nothing else", () => {
    expect(fixRawCellText("a|b\\|c\\\\|d\ne")).toBe("a\\|b\\|c\\\\\\|d<br>e");
    expect(fixRawCellText("$x$ *y*")).toBe("$x$ *y*");
  });

  it.each([["Enter", {}], ["Shift+Enter", { shiftKey: true }]])("should commit a raw cell's text with the fixes, with %s as a line break", async (_name, init) => {
    s = await setupEdit("| A |\n| --- |\n| $x$ |\n");
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "$y$|z");
    select(td.firstChild as ChildNode, 3, 3);
    const e = keydown(td, "Enter", init);
    expect(e.defaultPrevented).toBe(true);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| $y$<br>\\|z |");
  });
});

describe("AT-TCE-08 INV-63 input, paste and drop", () => {
  it("should let only the listed input types through on beforeinput", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    const fire = (inputType: string) => {
      const e = new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
      td.dispatchEvent(e);
      return e.defaultPrevented;
    };
    for (const t of [
      "insertText",
      "insertCompositionText",
      "insertReplacementText",
      "deleteContentBackward",
      "deleteContentForward",
      "deleteWordBackward",
      "deleteWordForward",
      "deleteSoftLineBackward",
      "deleteSoftLineForward",
      "deleteHardLineBackward",
      "deleteHardLineForward",
      "deleteByCut",
    ]) {
      expect(fire(t), t).toBe(false);
    }
    for (const t of ["insertParagraph", "insertLineBreak", "insertFromPaste", "insertFromDrop", "insertFromYank", "insertLink", "formatBold", "historyUndo", "historyRedo"]) {
      expect(fire(t), t).toBe(true);
    }
  });

  it("should paste text/plain only with newlines as spaces, not using the HTML (with an image)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 6, 6);
    const e = new Event("paste", { bubbles: true, cancelable: true });
    const getData = vi.fn((type) => (type === "text/plain" ? "a\nb" : '<img src="https://evil.example/x.png">'));
    Object.defineProperty(e, "clipboardData", { value: { getData } });
    td.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(getData).toHaveBeenCalledWith("text/plain");
    expect(getData).not.toHaveBeenCalledWith("text/html");
    expect(td.textContent).toBe("Yamadaa b");
    expect(td.querySelector("img")).toBeNull();
  });

  it("should stop a text drop and let a file drop go on (INV-17)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    const drop = (types: string[]) => {
      const e = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(e, "dataTransfer", { value: { types } });
      td.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(drop(["text/plain"])).toBe(true);
    expect(drop(["Files"])).toBe(false);
  });
});

describe("AT-TCE-09 INV-64 keys in a cell (all preventDefault()ed)", () => {
  it("should move right / left across rows with Tab and Shift+Tab, and do nothing at the first and the last cell", async () => {
    s = await setupEdit(DOC);
    let td = openCell(1, 1);
    expect(keydown(td, "Tab").defaultPrevented).toBe(true);
    expect(cellEl(2, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    td = cellEl(2, 0);
    expect(keydown(td, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(cellEl(1, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    s.bec.dispatch("escapePressed");
    td = openCell(0, 0);
    // Why: At the first cell nothing happens, and the key is still taken (focus stays in the cell).
    expect(keydown(td, "Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(cellEl(0, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    s.bec.dispatch("escapePressed");
    td = openCell(2, 1);
    expect(keydown(td, "Tab").defaultPrevented).toBe(true); // Why: At the last cell nothing happens (no row is added).
    expect(cellEl(2, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(tableEl().rows.length).toBe(3);
  });

  it("AT-TCE-39 (INV-64) should move down when the cell below is asked for, and end the table session on the last row", async () => {
    s = await setupEdit(DOC);
    openCell(1, 0);
    s.bec.take("cellBelowRequested");
    expect(cellEl(2, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    s.bec.take("cellBelowRequested");
    expect(s.bec.isEditing()).toBe(false);
  });

  it("AT-TCE-40 (INV-64) should leave the key to the cell below to the page, and stop Enter with other modifiers without doing anything", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    expect(keydown(td, "Enter", { ctrlKey: true }).defaultPrevented).toBe(false);
    for (const init of [{ altKey: true }, { metaKey: true }, { ctrlKey: true, shiftKey: true }, { ctrlKey: true, altKey: true }]) {
      expect(keydown(td, "Enter", init).defaultPrevented, JSON.stringify(init)).toBe(true);
    }
    expect([cellEl(1, 0).classList.contains("grsmd-cell-editing"), td.innerHTML]).toEqual([true, "Yamada"]);
  });

  it("AT-TCE-28 should leave ArrowUp / ArrowDown (and Left / Right) to the browser, keeping the cell open (INV-64)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      expect(keydown(td, key).defaultPrevented, key).toBe(false);
      expect(cellEl(1, 0).classList.contains("grsmd-cell-editing"), key).toBe(true);
    }
  });

  it.each([["Enter", {}], ["Shift+Enter", { shiftKey: true }]])("AT-TCE-41 (INV-64) should put a line break at the caret on %s (with a filler at the end), read as one break", async (_name, init) => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 6, 6);
    keydown(td, "Enter", init);
    expect(td.querySelectorAll("br").length).toBe(2); // Why: The two are the break and the filler.
    td.append("Taro");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| Yamada<br>Taro |");
  });

  describe("AT-TCE-42 (INV-64 (7-c)(7-d)) the line breaks at the end of a cell when it is applied", () => {
    /** Summary: The function shall open a cell that holds the source, press Enter at its end that many times and put the typed text there, close it with Esc, and return the source of the cell. */
    async function sourceAfter(source: string, presses: number, typed = "") {
      s = await setupEdit(`| A | B |\n| --- | --- |\n| ${source} | y |\n`);
      const td = openCell(1, 0);
      const pressEnter = () => {
        const range = document.createRange();
        range.selectNodeContents(td);
        range.collapse(false);
        const selection = window.getSelection() as Selection;
        selection.removeAllRanges();
        selection.addRange(range);
        keydown(td, "Enter");
      };
      for (let i = 0; i < presses; i++) pressEnter();
      if (typed) td.append(typed);
      keydown(td, "Escape");
      return (MarkdownTable.parse(tableRaw()) as TableData).rows[1][0];
    }

    it.each([
      ["after Enter", "ab", 1, "", "ab"],
      ["after three Enters", "ab", 3, "", "ab"],
      ["after Enter behind bold text", "**ab**", 1, "", "**ab**"],
      ["in an empty cell", "", 1, "", ""],
      ["with a space typed behind it", "ab", 1, " ", "ab"],
      ["in a cell that shows its source", "$y$", 2, "", "$y$"],
      ["behind a change", "ab<br>", 0, "c", "ab<br>c"],
    ])("should write none %s", async (_name, source, presses, typed, expected) => {
      expect(await sourceAfter(source, presses, typed)).toBe(expected);
    });

    it.each([
      ["ab<br>", 0],
      ["ab<br>", 1],
      ["$y$<br>", 1],
    ])("should keep the break that the source had at its end when the text is the same: %s, Enter %i times", async (source, presses) => {
      expect(await sourceAfter(source, presses)).toBe(source);
    });

    it("should drop the break that the source had at its end when the text before it changed", async () => {
      s = await setupEdit("| A | B |\n| --- | --- |\n| ab<br> | y |\n");
      const td = openCell(1, 0);
      typeText(td.firstChild as ChildNode, "abc");
      keydown(td, "Escape");
      expect(tableRaw()).toContain("| abc | y ");
    });

    it.each([
      ["a break alone, by Delete", "<br>", "deleteContentForward", "", ""],
      ["a text typed again over itself", "ab<br>", "insertText", "ab", "ab"],
      ["a text deleted and typed again", "ab<br>", "deleteContentBackward", "ab", "ab"],
      ["a link typed again as text", "[ab](https://e.example/)<br>", "insertText", "ab", "ab"],
    ])("should drop the break of the source when the user removed the text: %s", async (_name, source, inputType, left, expected) => {
      s = await setupEdit(`| A | B |\n| --- | --- |\n| ${source} | y |\n`);
      const td = openCell(1, 0);
      (window.getSelection() as Selection).selectAllChildren(td);
      td.dispatchEvent(new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true }));
      td.replaceChildren(left, document.createElement("br")); // Why: Browsers leave a break of their own there.
      expect(s.bec.hasUncommittedChange()).toBe(true);
      keydown(td, "Escape");
      expect((MarkdownTable.parse(tableRaw()) as TableData).rows[1][0]).toBe(expected);
    });

    it.each(["Backspace", "Delete"])("should drop the breaks of a cell without text at %s, also when the browser sends no input event", async (key) => {
      s = await setupEdit("| A | B |\n| --- | --- |\n| <br> | y |\n");
      const td = openCell(1, 0);
      keydown(td, key);
      expect(s.bec.hasUncommittedChange()).toBe(true);
      keydown(td, "Escape");
      expect((MarkdownTable.parse(tableRaw()) as TableData).rows[1][0]).toBe("");
    });

    it("should keep the break of the source when Enter put its break into the link before it", async () => {
      s = await setupEdit("| A | B |\n| --- | --- |\n| [ab](https://e.example/)<br> | y |\n");
      const td = openCell(1, 0);
      (td.querySelector("a") as HTMLElement).append(document.createElement("br"));
      keydown(td, "Escape");
      expect(tableRaw()).toContain("| [ab](https://e.example/)<br> | y |");
    });

    it("should keep the break of the source when a refused input wanted to remove the text", async () => {
      s = await setupEdit("| A | B |\n| --- | --- |\n| ab<br> | y |\n");
      const td = openCell(1, 0);
      (window.getSelection() as Selection).selectAllChildren(td);
      expect(td.dispatchEvent(new InputEvent("beforeinput", { inputType: "historyUndo", bubbles: true, cancelable: true }))).toBe(false);
      expect(s.bec.hasUncommittedChange()).toBe(false);
      keydown(td, "Escape");
      expect(tableRaw()).toContain("| ab<br> | y |");
    });

    it("should keep a <br> that is typed as text at the end of a cell that shows its source", async () => {
      expect(await sourceAfter("$y$", 0, "<br>")).toBe("$y$<br>");
    });

    it("should undo no earlier change on Undo after only an Enter at the end", async () => {
      s = await setupEdit(DOC);
      const first = openCell(1, 0);
      typeText(first.firstChild as ChildNode, "Sato");
      keydown(first, "Tab");
      const body = s.drawing.body.getBody();
      const td = cellEl(1, 1);
      select(td.querySelector("strong")?.firstChild as ChildNode, 4, 4);
      keydown(td, "Enter");
      s.bec.dispatch("undoRequested");
      expect([s.bec.cellState(), s.drawing.body.getBody()]).toEqual([null, body]);
    });
  });

  describe("AT-TCE-43 INV-63 (14) typing or pasting over the whole text of a link", () => {
    /** Summary: The function shall open a cell with the source, select the letters [start, end) of its text and send the event, and return the cell and what is selected then. */
    const selectAndSend = async (source: string, start: number, end: number, event: Event) => {
      s = await setupEdit(`| A | B |\n| --- | --- |\n| ${source} | y |\n`);
      const td = openCell(1, 0);
      s.bec._cells._selectOffsets(start, end, 1);
      td.dispatchEvent(event);
      return { td, selected: String(window.getSelection()) };
    };
    const input = (inputType: string) => new InputEvent("beforeinput", { inputType, bubbles: true, cancelable: true });
    const LINK = "[ab](https://e.example/)";

    it.each([
      ["a link alone", LINK, 0, 2, "ab"],
      ["a link behind a text", `c ${LINK} d`, 2, 4, "ab"],
      ["a link and the text around it", `c ${LINK} d`, 1, 5, " ab "],
      ["a bold link", `**${LINK}**`, 0, 2, "ab"],
      ["two links", `${LINK} ${LINK}`, 0, 5, "ab ab"],
    ])("should take the link off and keep the selection before the letter goes in: %s", async (_name, source, start, end, text) => {
      const { td, selected } = await selectAndSend(source, start, end, input("insertText"));
      expect([td.querySelectorAll("a").length, selected]).toEqual([0, text]);
    });

    it("should do the same when an IME starts a text", async () => {
      const { td, selected } = await selectAndSend(LINK, 0, 2, new CompositionEvent("compositionstart", { bubbles: true }));
      expect([td.querySelectorAll("a").length, selected]).toEqual([0, "ab"]);
    });

    const paste = (text: string) => Object.assign(new Event("paste", { bubbles: true, cancelable: true }), { clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") } });

    it.each([
      ["the whole link", LINK, 0, 2, "zy", "zy"],
      ["the link and the text around it", `c ${LINK} d`, 1, 5, "zy", "czyd"],
      ["the first letter of the link", LINK, 0, 1, "zy", "[zyb](https://e.example/)"],
      ["the whole link, by a URL (INV-69)", LINK, 0, 2, "https://new.example/", "[ab](https://new.example/)"],
      ["a bare URL, by a URL", "https://a.example/", 0, 18, "https://new.example/", "https://new.example/"],
      ["a link whose text is a URL, by a URL", "[https://a.example/](https://a.example/)", 0, 18, "https://new.example/", "https://new.example/"],
    ])("should write a paste over %s", async (_name, source, start, end, pasted, expected) => {
      const { td } = await selectAndSend(source, start, end, paste(pasted));
      keydown(td, "Escape");
      expect((MarkdownTable.parse(tableRaw()) as TableData).rows[1][0]).toBe(expected);
    });

    it.each([
      ["a part of the link is selected", 0, 1, "insertText"],
      ["nothing is selected", 1, 1, "insertText"],
      ["the spelling of the text is corrected", 0, 2, "insertReplacementText"],
    ])("should keep the link when %s", async (_name, start, end, inputType) => {
      const { td } = await selectAndSend(LINK, start, end, input(inputType));
      expect(td.querySelectorAll("a").length).toBe(1);
    });
  });

  it("should stop Redo (Ctrl+Shift+Z, Ctrl+Y) and ask 11-c for redoRequested, keeping a changed cell as it is, and leave Ctrl+Z and Ctrl+B to the document (INV-59, D7)", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "changed");
    const dispatch = vi.spyOn(s.bec, "dispatch");
    expect(keydown(td, "z", { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(keydown(td, "y", { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(dispatch.mock.calls.map((c) => c[0])).toEqual(["redoRequested", "redoRequested"]);
    expect(s.bec.cellState() !== null).toBe(true); // Why: A changed cell has nothing to redo (R2).
    expect(td.textContent).toBe("changed");
    // Why: A held key acts once.
    expect(keydown(td, "y", { ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(keydown(td, "z", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(keydown(td, "b", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(s.bec.cellState() !== null).toBe(true);
  });

  it("should end the table session and redo the last undone unit on Redo in an unchanged cell (R2)", async () => {
    s = await setupEdit(DOC);
    let td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "changed");
    keydown(td, "Escape");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe(DOC);
    td = openCell(1, 1);
    keydown(td, "y", { ctrlKey: true });
    expect(s.bec.isEditing()).toBe(false);
    expect(tableRaw()).toContain("| changed ");
  });

  it("should leave the keys alone during IME composition", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    td.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    expect(keydown(td, "Enter").defaultPrevented).toBe(false);
    expect(keydown(td, "Escape").defaultPrevented).toBe(false);
    s.bec.dispatch("escapePressed"); // Why: isImeIdle is false, so nothing happens.
    expect(s.bec.cellState() !== null).toBe(true);
    td.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    expect(keydown(td, "Escape").defaultPrevented).toBe(true);
    expect(s.bec.isEditing()).toBe(false);
  });
});

describe("AT-TCE-10 INV-65 row and column operations", () => {
  const op = (kind: string, value?: string) => s.bec.dispatch("tableOperationRequested", { op: { kind, value } });

  it("should insert a row below and open the same column of it, from the header as the first body row", async () => {
    s = await setupEdit(DOC);
    openCell(0, 1);
    op("insertRow");
    expect(tableEl().rows.length).toBe(4);
    expect(cellEl(1, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(MarkdownBlockModel.toEditableText(tableRaw()).split("\n")[2]).toMatch(/^\|\s+\|\s+\|$/);
  });

  it("should open the cell above on Delete row and not delete the header row (D2)", async () => {
    s = await setupEdit(DOC);
    openCell(2, 0);
    op("deleteRow");
    expect(tableEl().rows.length).toBe(2);
    expect(cellEl(1, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    s.bec.dispatch("escapePressed");
    openCell(0, 0);
    const before = tableRaw();
    op("deleteRow");
    expect(tableRaw()).toBe(before);
    expect(cellEl(0, 0).classList.contains("grsmd-cell-editing")).toBe(true);
  });

  it("should insert a column right (default alignment) and open it, open the one on the left on Delete column and keep the only column", async () => {
    s = await setupEdit(DOC);
    openCell(1, 0);
    op("insertColumn");
    expect(tableEl().rows[0].cells.length).toBe(3);
    expect(tableRaw().split("\n")[1]).toMatch(/^\| -+ \| -+ \| -+ \|$/);
    expect(cellEl(1, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    op("deleteColumn");
    expect(tableEl().rows[0].cells.length).toBe(2);
    expect(cellEl(1, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    s.teardown();
    // Why: AT-TCE-29 checks that Delete column on the first column opens the new first column.
    s = await setupEdit("| A | B |\n| --- | --- |\n| x | y |\n");
    openCell(1, 0);
    op("deleteColumn");
    expect(tableEl().rows[0].cells.length).toBe(1);
    expect(tableEl().rows[0].cells[0].textContent).toBe("B");
    expect(cellEl(1, 0).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(s.bec.cellState()).toMatchObject({ row: 1, col: 0, columns: 1 });
    s.teardown();
    s = await setupEdit("| A |\n| --- |\n| x |\n");
    openCell(1, 0);
    op("deleteColumn");
    expect(tableEl().rows[0].cells.length).toBe(1);
  });

  it("should set the delimiter of the column on Alignment, keep the cell and make each operation one undoable unit", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 1);
    typeText((td.querySelector("strong") as HTMLElement).firstChild as ChildNode, "B");
    op("align", "center");
    expect(tableRaw().split("\n")[1]).toMatch(/^\| -+ \| :-+: \|$/);
    expect(tableRaw()).toContain("**B**");
    expect(cellEl(1, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(s.bec.cellState()).toMatchObject({ row: 1, col: 1, alignment: "center", columns: 2 });
    s.bec.dispatch("escapePressed");
    s.bec.dispatch("undoRequested");
    expect(tableRaw().split("\n")[1]).toMatch(/^\| -+ \| -+ \|$/);
    expect(tableRaw()).toContain("**B**"); // Why: The cell commit stays (its own unit, overwritten).
  });
});

describe("AT-TCE-11 formats in a cell (INV-66 / 67)", () => {
  it("should show a selected word of a WYSIWYG cell bold on Bold, and commit **", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 0, 3);
    expect(s.bec.canFormatSelection()).toBe(true);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(true);
    expect((td.querySelector("strong") as HTMLElement).textContent).toBe("Yam");
    expect(s.bec.cellState() !== null).toBe(true);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("**Yam**ada");
  });

  it("should show a word after a backslash bold in a WYSIWYG cell, and commit the backslash doubled", async () => {
    s = await setupEdit("| A |\n| --- |\n| C:\\temp |\n");
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 3, 7);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(true);
    expect((td.querySelector("strong") as HTMLElement).textContent).toBe("temp");
    expect(td.textContent).toBe("C:\\temp");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("C:\\\\**temp**");
  });

  it("should make a color on a WYSIWYG cell a palette span, read back as the color", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 0, 6);
    s.bec.formatSelection({ kind: "color", value: CONFIG.edit.textColors.blue.light });
    expect((td.querySelector("span[style]") as Element).getAttribute("style")).toBe("color: #0550AE");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain('<span style="color: #0550AE">Yamada</span>');
  });

  it("should turn formats off with no selection or a selection outside the cell", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 2, 2);
    expect(s.bec.canFormatSelection()).toBe(false);
    select((document.querySelector("h1") as HTMLHeadingElement).firstChild as ChildNode, 0, 1);
    expect(s.bec.canFormatSelection()).toBe(false);
  });
});

describe("AT-TCE-12 INV-70 marks in a cell", () => {
  it("should mark a no-break space while editing, write it as the character and remove the mark after", async () => {
    s = await setupEdit("| A |\n| --- |\n| a\u00a0b |\n");
    const td = openCell(1, 0);
    const mark = td.querySelector("span.grsmd-invisible") as Element;
    expect(mark.textContent).toBe("\u00a0");
    typeText(td.lastChild as ChildNode, "bc");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| a\u00a0bc |");
    expect(cellEl(1, 0).querySelector(".grsmd-invisible")).toBeNull();
  });

  it("should read with snapshotNodes a mark as its text, a palette span by its style and an a element by reference only", () => {
    const root = document.createElement("td");
    root.innerHTML = '<span class="grsmd-invisible">x</span><a href="u">l</a><span style="color: #0550AE">c</span><i>e</i>';
    const marks = new WeakSet([root.firstChild as ChildNode]);
    const tree = snapshotNodes(root, { links: new Map(), marks, fillers: new WeakSet() });
    expect(tree.map((n) => n.kind)).toEqual(["mark", "a", "span", "em"]);
    expect(tree[0].children).toEqual([{ kind: "text", text: "x" }]);
    expect(tree[1].link).toBeNull(); // Why: The link was not there when the cell opened, so there is no link.
    expect(tree[2].style).toBe("color: #0550AE");
  });
});

describe("AT-TCE-13 the table tab and the margin (INV-29 (b) (c), W6 / M1)", () => {
  it("should open the table's source from the tab, and end the session on a press on the margin while a cell is open", async () => {
    s = await setupEdit(DOC);
    const tab = tableBlock().el.querySelector(":scope > .grsmd-table-tab") as HTMLElement;
    expect(s.markdownRenderer.isTableTab(tab)).toBe(true);
    tap(tab);
    expect(s.editor().value).toContain("| Name | Note |");
    keydown(s.editor(), "Escape");
    openCell(1, 0);
    tap(tableBlock().el); // Why: The block's margin is outside.
    expect(s.bec.isEditing()).toBe(false);
  });

  it("should do nothing for a span the document writes with the tab's class", async () => {
    s = await setupEdit('<span id="fake" class="grsmd-table-tab">Markdown</span>\n\n' + DOC);
    const fake = s.preview.querySelector("p > #fake") as HTMLElement;
    expect(fake.hasAttribute("class")).toBe(false); // Spec: INV-140 (5).
    fake.classList.add("grsmd-table-tab"); // Why: The tab is known by reference, so the class alone would not do either.
    expect(s.markdownRenderer.isTableTab(fake)).toBe(false);
    const own = tableBlock().el.querySelector(":scope > .grsmd-table-tab");
    expect(s.markdownRenderer.isTableTab(own)).toBe(true);
    tap(fake);
    expect(s.editor().value).toContain('<span id="fake" class="grsmd-table-tab">'); // Why: The span's own paragraph opens, not a table.
  });

  it("should find with cellPositionOf a cell by reference, not a cell of a table nested in it", () => {
    const outer = document.createElement("table");
    outer.innerHTML = "<tbody><tr><td>a</td><td><table><tbody><tr><td>in</td></tr></tbody></table></td></tr></tbody>";
    const inner = outer.querySelector("td table td");
    expect(TableCellEditor.cellPositionOf(outer, inner)).toEqual({ row: 0, col: 1 });
    expect(TableCellEditor.cellPositionOf(outer, outer.rows[0].cells[0].firstChild)).toEqual({ row: 0, col: 0 });
  });
});

describe("AT-TCE-14 unsaved and hasUncommittedChange (INV-21 b')", () => {
  it("should count an open cell with a change as an uncommitted change, with the editing state following", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    expect(s.bec.isEditing()).toBe(true);
    expect(s.bec.cellState() !== null).toBe(true);
    expect(s.bec.isCellElement(td.firstChild)).toBe(true);
    expect(s.bec.hasUncommittedChange()).toBe(false);
    typeText(td.firstChild as ChildNode, "x");
    expect(s.bec.hasUncommittedChange()).toBe(true);
    expect(s.host.onEditorInput).toHaveBeenCalled();
  });

  it("should drop the cell without a commit on documentReplaced", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "x");
    const commit = vi.spyOn(s.drawing.editing, "replaceTableBlock");
    s.bec.dispatch("documentReplaced");
    expect(commit).not.toHaveBeenCalled();
    expect(s.bec.isEditing()).toBe(false);
    expect(cellEl(1, 0).textContent).toBe("Yamada");
  });

  it("AT-TCE-24 should drop the table's data at the end of the table session (5.15.7, review P-6)", async () => {
    s = await setupEdit(DOC);
    const cells = s.bec._cells;
    openCell(1, 0);
    expect(cells._parsed).not.toBe(null);
    s.bec.dispatch("documentReplaced");
    expect(cells._parsed).toBe(null);
    expect(cells._lastPosition).toBe(null);
  });
});

describe("AT-TCE-25..27 the placeholders of external images after a write in place (INV-47, INV-43; review S-2)", () => {
  const IMG = "https://img.example/a.png";
  // Why: No image may load from outside, and the placeholders stand for them.
  const loaded = () => [...tableEl().querySelectorAll("img")].filter((img) => /^https?:/.test(img.getAttribute("src") ?? ""));
  const held = () => tableEl().querySelectorAll("img");
  const placeholders = () => tableEl().querySelectorAll(".external-image-placeholder");

  it("AT-TCE-25 should show a placeholder, not the image, for a raw cell whose image is changed and committed", async () => {
    s = await setupEdit(`| A | B |\n| --- | --- |\n| ![i](${IMG}) | y |\n`);
    expect(placeholders()).toHaveLength(1);
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(true);
    typeText(td.firstChild as ChildNode, "![j](https://img.example/b.png) and ![k](https://img.example/c.png)");
    keydown(td, "Tab");
    expect(tableRaw()).toContain("b.png");
    expect(loaded()).toEqual([]);
    expect(held()).toHaveLength(0);
    expect(placeholders()).toHaveLength(2);
  });

  it("AT-TCE-26 INV-65 should keep the placeholders on a table with images for new rows and a table drawn again", async () => {
    s = await setupEdit(`| ![h](${IMG}) | B |\n| --- | --- |\n| x | ![i](${IMG}) |\n`);
    expect(placeholders()).toHaveLength(2);
    openCell(1, 0);
    s.bec.dispatch("tableOperationRequested", { op: { kind: "insertRow" } });
    expect(tableEl().rows).toHaveLength(3);
    expect(loaded()).toEqual([]);
    expect(placeholders()).toHaveLength(2);
    s.bec.dispatch("tableOperationRequested", { op: { kind: "align", value: "center" } });
    expect(loaded()).toEqual([]);
    expect(placeholders()).toHaveLength(2);
    // Why: When the only body row left goes, marked writes the table again (no tbody).
    s.bec.dispatch("tableOperationRequested", { op: { kind: "deleteRow" } });
    s.bec.dispatch("tableOperationRequested", { op: { kind: "deleteRow" } });
    expect(tableEl().rows).toHaveLength(1);
    expect(tableEl().tBodies).toHaveLength(0);
    expect(loaded()).toEqual([]);
    expect(held()).toHaveLength(0);
    keydown(tableEl().querySelector(".grsmd-cell-editing") as HTMLElement, "Escape"); // Why: The header cell opened as its text.
    expect(placeholders()).toHaveLength(1);
  });

  it("AT-TCE-27 should load no image for a WYSIWYG cell written again on commit (typed image syntax stays text)", async () => {
    s = await setupEdit(`| A | B |\n| --- | --- |\n| **b** | y |\n`);
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
    typeText((td.querySelector("strong") as HTMLElement).firstChild as ChildNode, `b ![i](${IMG})`);
    // Why: The written HTML still goes through the consent for images (defence in depth: here the syntax is escaped).
    const apply = vi.spyOn(s.markdownRenderer, "applyImageConsentIn");
    keydown(td, "Tab");
    expect(apply).toHaveBeenCalledWith(cellEl(1, 0));
    expect(tableRaw()).toContain("!\\[i\\](");
    expect(loaded()).toEqual([]);
    expect(held()).toHaveLength(0);
    expect(cellEl(1, 0).textContent).toContain("![i]");
  });
});

describe("AT-TCE-31..34 how a cell opens: footnotes raw, formats in any nesting as rendered (owner ruling 2026-10-22, PRT-X02)", () => {
  const RED = CONFIG.edit.textColors.red.light;
  const isRaw = (td: Element) => td.classList.contains("grsmd-cell-raw");

  it("AT-TCE-31 should open a cell with a footnote reference as its text and keep it", async () => {
    s = await setupEdit("| Kind | Cell |\n| --- | --- |\n| note | text[^1] |\n\n[^1]: the note\n");
    const td = openCell(1, 1);
    expect(isRaw(td)).toBe(true);
    expect(td.textContent).toBe("text[^1]");
    typeText(td.firstChild as ChildNode, "text[^1]!");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| text[^1]! |");
    // Why: An escaped one is no footnote, so the cell opens as rendered.
    s.teardown();
    s = await setupEdit("| A |\n| --- |\n| text\\[^1] |\n");
    expect(isRaw(openCell(1, 0))).toBe(false);
    // Why: With an escaped backslash before it, it is a footnote reference again (review L2).
    s.teardown();
    s = await setupEdit("| A |\n| --- |\n| text\\\\[^1] |\n\n[^1]: the note\n");
    expect(isRaw(openCell(1, 0))).toBe(true);
  });

  it.each([
    ["bold outside a color", `**<span style="color: ${RED}">word</span>**`],
    ["italic outside a link", "*[word](https://example.com/)*"],
    ["bold and italic outside a color, part of the text", `a ***<span style="color: ${RED}">word</span>*** b`],
  ])("AT-TCE-32 should open as rendered and, unchanged, keep the source as written for %s", async (_name, cell) => {
    s = await setupEdit(`| A |\n| --- |\n| ${cell} |\n`);
    const before = tableRaw();
    const td = openCell(1, 0);
    expect(isRaw(td)).toBe(false);
    expect(td.textContent).toContain("word");
    keydown(td, "Tab"); // Why: At the last cell Tab stays, and then the press goes out.
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toBe(before);
  });

  it("AT-TCE-33 should write such a cell, changed, in the normal form with the same formats", async () => {
    s = await setupEdit(`| A |\n| --- |\n| **<span style="color: ${RED}">word</span>** |\n`);
    const td = openCell(1, 0);
    const text = (td.querySelector("span") as HTMLSpanElement).firstChild as ChildNode;
    typeText(text, "words");
    pointer(document.body, "pointerdown");
    const cell = cellEl(1, 0);
    expect(cell.querySelector("strong")?.textContent).toBe("words");
    expect(cell.querySelector(`span[style="color: ${RED}"]`)?.textContent).toBe("words");
    expect(tableRaw()).not.toContain(`**<span style="color: ${RED}">word</span>**`);
  });

  it.each([
    ["an HTML comment (review CR-2)", "a <!-- secret --> b"],
    ["a comment beside a format", "**x** <!--c-->"],
    ["a format element with another attribute (review CR-3)", '<strong title="t">x</strong>'],
    ["a color span with another attribute", `**<span style="color: ${RED}" class="k">word</span>**`],
    ["a color not in the palette's notation", "**<span style=\"color:#CF222E\">word</span>**"],
    ["another element inside", `**<span style="color: ${RED}">H<sub>2</sub>O</span>**`],
    ["a strikethrough in another nesting", `~~<span style="color: ${RED}">word</span>~~`],
    ["bold with a class of a part of the app, which the cleaning takes off", '<strong class="dark">word</strong> tail'],
    ["italic with such a class", '<em class="modal">word</em>'],
    ["a color with such a class", `<span class="toast" style="color: ${RED}">word</span>`],
    ["an attribute that the cleaning takes off", '<strong onclick="a()" autofocus>word</strong>'],
    ["a reference to a part of the app", '<em aria-owns="preview">word</em>'],
    ["a word in angle brackets, which the browser reads as an element", "the <name> of the user"],
    ["a tag that the browser reads as a comment", "word <?php x ?> tail"],
    ["a tag that the browser drops", "the <head> of it"],
    ["a pair of tags that the browser drops", "the <head>top</head> of it"],
    ["a tag that the browser drops, beside a format", '**b** <body class="x">w'],
    ["a tag that the browser drops, open inside code", "<code>a <head b</code>"],
    ["a declaration that the browser drops", "a <!DOCTYPE html> b"],
    ["a closing tag alone", "end with </name> here"],
    ["a closing tag of a format alone", "end with </b> here"],
    ["a closing tag of another format", "<strong>x</b> y"],
    ["a format closed twice", "<b>x</b> y</b>"],
    ["a format around nothing", "a <b></b> c"],
    ["a second attribute of the same name, which the browser drops", `<span style="color: ${RED}" style="x">word</span>`],
  ])("AT-TCE-34 should still open as its text (nothing would be lost) a cell with %s", async (_name, cell) => {
    s = await setupEdit(`| A |\n| --- |\n| ${cell} |\n`);
    expect(isRaw(openCell(1, 0))).toBe(true);
  });

  it("AT-TCE-47 should write back all that the cleaning takes off a cell, when its text changes", async () => {
    s = await setupEdit('| A |\n| --- |\n| <strong class="dark" onclick="a()">word</strong> tail |\n');
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, `${(td.firstChild as Text).data}Z`);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain('| <strong class="dark" onclick="a()">word</strong> tailZ |');
  });

  it("AT-TCE-49 should write back the tags that the browser drops, when the text of the cell changes", async () => {
    s = await setupEdit("| A |\n| --- |\n| the <head> and </name> here |\n");
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, `${(td.firstChild as Text).data}Z`);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| the <head> and </name> hereZ |");
  });

  it.each([
    ["a link whose address the cleaning takes off", "[word](javascript:a) **b**"],
    ["bold and italic as elements", "<strong>word</strong> <em>word</em>"],
    ["code, a strikethrough and a line break", "`a` ~~b~~<br>c"],
    ["the same as elements, and line breaks in other notations", "<code>a</code> <del>b</del><br/>c</br>d<BR />e"],
    ["a color in capitals", `<SPAN STYLE='color: ${RED}'>word</SPAN >`],
    ["a format that ends with the cell", "a <b>word"],
    ["tags as text", "`<head>` \\<body> &lt;b> a < b </> c"],
    ["a link whose title holds the letters of a tag", '[word](https://u.example/ "a <head> \'b\'")'],
  ])("AT-TCE-48 should still open as rendered, as nothing would be lost, a cell with %s", async (_name, cell) => {
    s = await setupEdit(`| A |\n| --- |\n| ${cell} |\n`);
    expect(isRaw(openCell(1, 0))).toBe(false);
  });

  it("AT-TCE-36 should keep the comment of a raw cell that is changed and committed (review CR-2)", async () => {
    s = await setupEdit("| A |\n| --- |\n| a <!-- secret --> b |\n");
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, `${(td.firstChild as Text).data}!`);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("a <!-- secret --> b!");
  });
});

describe("AT-TCE-35 no link from a paste during IME composition, as in the block editor (review FX-2)", () => {
  it("should put the paste in as text (INV-63) and make no link", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 0, 6);
    td.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    const e = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(e, "clipboardData", { value: { getData: (type: string) => (type === "text/plain" ? "https://u.example/" : "") } });
    td.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(td.querySelector("a")).toBe(null);
    expect(td.textContent).toBe("https://u.example/");
  });
});

describe("AT-TCE-15 pipes of a link in a cell are written escaped (INV-69, INV-72 (d))", () => {
  it("should keep \\| escaped in a link's destination when its text changes, and not split the table", async () => {
    s = await setupEdit("| A |\n| --- |\n| [a](https://x.example/?q=1\\|2) b |\n");
    const td = openCell(1, 0);
    typeText(td.lastChild as ChildNode, " bc");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("[a](https://x.example/?q=1\\|2) bc");
    expect(tableEl().rows[1].cells.length).toBe(1);
    expect((cellEl(1, 0).querySelector("a") as HTMLAnchorElement).getAttribute("href")).toBe("https://x.example/?q=1%7C2");
  });

  it("should keep one link, written with \\|, when a bare URL's text becomes a URL with a pipe", async () => {
    s = await setupEdit("| A |\n| --- |\n| https://y.example/ |\n");
    const td = openCell(1, 0);
    typeText((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, "https://y.example/?a|b");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("https://y.example/?a\\|b");
    expect((cellEl(1, 0).querySelector("a") as HTMLAnchorElement).getAttribute("href")).toBe("https://y.example/?a%7Cb");
  });

  it("should escape with InlineRuns.escapeCellPipes only unescaped pipes, and only in a cell", () => {
    expect(InlineRuns.escapeCellPipes("a|b\\|c\\\\|d", { isInTableCell: true })).toBe("a\\|b\\|c\\\\\\|d");
    expect(InlineRuns.escapeCellPipes("a|b", {})).toBe("a|b");
  });
});

describe("AT-TCE-16 a format that does not read back keeps the cell and its links as they were (INV-67 (8))", () => {
  it("should bring the DOM and the link references back when the check fails, and keep the link on a later commit", async () => {
    s = await setupEdit("| A |\n| --- |\n| x [a](https://e.example/) |\n");
    const td = openCell(1, 0);
    const before = [...td.childNodes];
    vi.spyOn(InlineRuns, "signature").mockReturnValueOnce([["no"]]);
    select(td.firstChild as ChildNode, 0, 1);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(false);
    expect([...td.childNodes]).toEqual(before);
    typeText((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, "ab");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("x [ab](https://e.example/)");
  });

  it("should not let a URL the user typed before a link take the link's place after a format", async () => {
    s = await setupEdit("| A |\n| --- |\n| x [a](https://e.example/) |\n");
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "www.typed.example x ");
    select((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, 0, 1);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(true);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("[**a**](https://e.example/)");
  });
});

describe("AT-TCE-17 a tapped table that the commit before took away (11-c, INV-46)", () => {
  it("should open nothing, show no toast and raise no error on touch, in editingBlock -> cellTapped after a commit that swallowed the table", async () => {
    s = await setupEdit("Para.\n\n| A |\n| --- |\n| x |\n");
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "```\nPara.";
    const td = cellEl(1, 0);
    expect(() => tap(td, { pointerType: "touch" })).not.toThrow();
    expect(s.bec.isEditing()).toBe(false);
    expect(s.host.showToast).not.toHaveBeenCalled();
    await flush();
    tap(s.block(() => true).el.firstElementChild as HTMLElement); // Why: The controller still works, in editModeIdle.
    expect(s.bec.isEditing()).toBe(true);
  });

  it("should open nothing and show no toast on a mouse tap when the commit at pointerdown took the table away", async () => {
    s = await setupEdit("Para.\n\n| A |\n| --- |\n| x |\n");
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "```\nPara.";
    tap(cellEl(1, 0));
    expect(s.bec.isEditing()).toBe(false);
    expect(s.host.showToast).not.toHaveBeenCalled();
  });

  it.each([
    ["a cell", () => cellEl(1, 0), () => s.bec.cellState() !== null],
    ["the tab", () => tableBlock().el.querySelector(":scope > .grsmd-table-tab") as HTMLElement, () => s.editor().value.startsWith("| A")],
  ])("should keep the table's place for %s tapped while a block above is open (INV-46)", async (_name, target, isOpen) => {
    s = await setupEdit("Para.\n\n| A |\n| --- |\n| x |\n");
    tap(s.block((b) => b.raw.startsWith("Para")).el.firstElementChild as HTMLElement);
    s.editor().value = "Para.\n\nMore.";
    const restore = vi.spyOn(s.scrollMemento, "restoreAnchor");
    const retarget = vi.spyOn(s.drawing.place, "retargetPendingAnchor");
    const wrapper = tableBlock().el;
    tap(target(), { pointerType: "touch" });
    expect(isOpen()).toBe(true);
    expect(restore).toHaveBeenCalledWith(expect.anything(), wrapper);
    expect(retarget).toHaveBeenCalledWith(tableBlock().block.id);
  });
});

describe("AT-TCE-18 small cases", () => {
  it("should do nothing and not throw on Shift+Enter without a selection in the cell", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    (window.getSelection() as Selection).removeAllRanges();
    expect(() => keydown(td, "Enter", { shiftKey: true })).not.toThrow();
    expect(td.querySelector("br")).toBeNull();
  });

  it("should change nothing, record no unit and keep the cell open for the alignment the column has already", async () => {
    s = await setupEdit("| A |\n|--|\n| x |\n"); // Why: The table is not aligned, so a change would reformat it.
    openCell(1, 0);
    const before = tableRaw();
    s.bec.dispatch("tableOperationRequested", { op: { kind: "align", value: "none" } });
    expect(tableRaw()).toBe(before);
    expect(s.drawing.body.canUndo()).toBe(false);
    expect(cellEl(1, 0).classList.contains("grsmd-cell-editing")).toBe(true);
  });
});

describe("AT-TCE-19 INV-65 in place: the table element ends as a full render of the new text would draw it", () => {
  /** Summary: The function shall give the rows, cells, alignment and content, without the whitespace between tags. */
  const shape = (table: HTMLTableElement) =>
    [...table.rows].map((r) => [...r.cells].map((c) => `${c.tagName}|${c.getAttribute("align") ?? ""}|${c.innerHTML}`));
  const fresh = () => {
    const template = document.createElement("template");
    template.innerHTML = s.markdownRenderer.blockHtml(tableRaw(), (s.drawing.body.getModel() as MarkdownBlockModel).links).html;
    return template.content.querySelector("table");
  };
  const op = (kind: string, value?: string) => s.bec.dispatch("tableOperationRequested", { op: { kind, value } });

  it.each([
    ["insertRow from the header", 0, 1, ["insertRow"]],
    ["insertRow from a body row", 2, 0, ["insertRow"]],
    ["deleteRow", 2, 1, ["deleteRow"]],
    ["insertColumn", 1, 0, ["insertColumn"]],
    ["deleteColumn", 1, 1, ["deleteColumn"]],
    ["align right then none", 1, 1, ["align:right", "align:none"]],
    ["insertColumn then align center", 1, 0, ["insertColumn", "align:center"]],
  ])("should end as a full render would draw it after %s", async (_name, r, c, ops) => {
    s = await setupEdit(DOC);
    const table = tableEl();
    openCell(r, c);
    for (const o of ops) {
      const [kind, value] = o.split(":");
      op(kind, value);
    }
    s.bec.dispatch("escapePressed"); // Why: The reopened cell is unchanged.
    expect(tableEl()).toBe(table); // Why: The table is written in place, so it is the same element.
    expect(shape(tableEl())).toEqual(shape(fresh() as HTMLTableElement));
  });

  it("should draw the whole table again on deleting the last body row (marked writes no tbody then)", async () => {
    s = await setupEdit("| A | B |\n| --- | --- |\n| x | y |\n");
    openCell(1, 0);
    op("deleteRow");
    s.bec.dispatch("escapePressed");
    expect(tableEl().tBodies.length).toBe((fresh() as HTMLTableElement).tBodies.length);
    expect(shape(tableEl())).toEqual(shape(fresh() as HTMLTableElement));
  });
});

describe("AT-TCE-20 a link whose href DOMPurify took off still takes a format (INV-72 (a))", () => {
  it("should match the a elements by position when there are as many as links", async () => {
    s = await setupEdit("| A |\n| --- |\n| [x](javascript:alert(1)) y |\n");
    const td = openCell(1, 0);
    expect((td.querySelector("a") as HTMLAnchorElement).hasAttribute("href")).toBe(false);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
    select(td.lastChild as ChildNode, 1, 2);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(true);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("[x](javascript:alert(1)) **y**");
    expect((cellEl(1, 0).querySelector("a") as HTMLAnchorElement).hasAttribute("href")).toBe(false);
  });
});

describe("AT-TCE-21 spaces typed at the ends of a cell (INV-61, INV-62)", () => {
  const freshCell = (r: number, c: number) => {
    const template = document.createElement("template");
    template.innerHTML = s.markdownRenderer.blockHtml(tableRaw(), (s.drawing.body.getModel() as MarkdownBlockModel).links).html;
    return (template.content.querySelector("table") as HTMLTableElement).rows[r].cells[c].innerHTML;
  };

  it.each([
    ["at the end", "Yamada X  "],
    ["at the start", "  Yamada X"],
    ["tabs at both ends", "\tYamada X\t"],
  ])("should draw the cell as a full render does, open WYSIWYG again and align the table once for spaces %s", async (_name, typed) => {
    s = await setupEdit(DOC);
    let td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, typed);
    keydown(td, "Tab");
    expect(tableRaw()).toContain("| Yamada X | **bold** |");
    expect(cellEl(1, 0).innerHTML).toBe(freshCell(1, 0));
    s.bec.dispatch("escapePressed");
    // Why: The table is aligned once, so formatting it again changes nothing.
    expect(MarkdownTable.format(MarkdownTable.parse(tableRaw()) as TableData)).toBe(tableRaw());
    td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(false);
  });

  it.each([
    ["a no-break space", "\u00a0"],
    ["an ideographic space", "\u3000"],
  ])("should keep %s at the end as content", async (_name, space) => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, `Yamada${space}`);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain(`| Yamada${space} |`);
  });

  it("should bring the children back, with no change, for only spaces typed after the text", async () => {
    s = await setupEdit(DOC);
    const original = cellEl(1, 0).firstChild;
    const td = openCell(1, 0);
    typeText(td.firstChild as ChildNode, "Yamada   ");
    expect(s.bec.hasUncommittedChange()).toBe(false);
    pointer(document.body, "pointerdown");
    expect(cellEl(1, 0).firstChild).toBe(original);
  });
});

describe("AT-TCE-37 CON-17: the open cell turns the browser spell checker off", () => {
  it("should keep spellcheck=false while a rendered cell is open and remove the attribute after Tab commits it", async () => {
    s = await setupEdit(DOC);
    const td = openCell(1, 0);
    expect(td.getAttribute("spellcheck")).toBe("false");
    keydown(td, "Tab");
    expect(cellEl(1, 0).hasAttribute("spellcheck")).toBe(false);
    expect(cellEl(1, 1).classList.contains("grsmd-cell-editing")).toBe(true);
    expect(cellEl(1, 1).getAttribute("spellcheck")).toBe("false");
  });

  it("should keep spellcheck=false while a raw cell is open and remove the attribute after Escape", async () => {
    s = await setupEdit("| A | B |\n| --- | --- |\n| $E=mc^2$ | y |\n");
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(true);
    expect(td.getAttribute("spellcheck")).toBe("false");
    keydown(td, "Escape");
    expect(cellEl(1, 0).hasAttribute("spellcheck")).toBe(false);
  });

  it.each(["true", "false", ""])("should give a cell that had spellcheck=%j that value back when it closes", async (value) => {
    s = await setupEdit(DOC);
    cellEl(1, 0).setAttribute("spellcheck", value);
    const td = openCell(1, 0);
    expect(td.getAttribute("spellcheck")).toBe("false");
    keydown(td, "Escape");
    expect(cellEl(1, 0)).toBe(td);
    expect(cellEl(1, 0).getAttribute("spellcheck")).toBe(value);
  });
});

// Why: No block of another document has the number of the old table, so only this shows that the editor itself refuses.
describe("AT-TCE-44 (INV-55 (6), 5.14.11) an open table of a document that is not there any more", () => {
  const cells = () => s.bec._cells;
  /** Summary: The function shall let another document be there. */
  const changeDocument = () => void vi.spyOn(s.drawing.body, "getDocumentId").mockReturnValue(99);
  beforeEach(async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    s = await setupEdit(DOC);
    openCell(1, 0);
  });

  it("AT-TCE-44a should close the cell and leave the text of the document at a commit", () => {
    typeText(cellEl(1, 0).firstChild as ChildNode, "Leftover");
    changeDocument();
    expect(s.host.turn.run(() => cells().commitCell())).toBe(false);
    expect([s.drawing.body.getBody(), cells().isOpen()]).toEqual([DOC, false]);
  });

  it("AT-TCE-44b should do no table operation", () => {
    const insertRow = { kind: "insertRow" } as const;
    expect(cells().canKeepTableId(insertRow)).toBe(true);
    changeDocument();
    expect(s.host.turn.run(() => cells().applyTableOperation(insertRow))).toBeNull();
    expect(s.drawing.body.getBody()).toBe(DOC);
  });
});

describe("AT-TCE-45 (INV-67 (10)) what the user types at the end of a format in a cell", () => {
  const open = async (cell: string) => {
    s = await setupEdit(`| A | B |\n| --- | --- |\n| ${cell} | y |\n`);
    return openCell(1, 0);
  };

  it.each([
    ["\u592a\u5b57\u300d", "| \u3053**\u592a\u5b57**\u300d\u3067 ", "\u592a\u5b57"],
    ["\u592a\u5b57 ", "| \u3053**\u592a\u5b57** \u3067 ", "\u592a\u5b57"],
    ["\u592a\u5b57a", "| \u3053**\u592a\u5b57a**\u3067 ", "\u592a\u5b57a"],
  ])("AT-TCE-45a should keep the bold, with no marker on screen, for %j", async (typed, source, bold) => {
    const td = await open("\u3053**\u592a\u5b57**\u3067");
    typeText((td.querySelector("strong") as HTMLElement).firstChild as ChildNode, typed);
    keydown(td, "Escape");
    expect(tableRaw()).toContain(source);
    expect(cellEl(1, 0).querySelector("strong")?.textContent).toBe(bold);
    expect(cellEl(1, 0).textContent).toBe(`\u3053${typed}\u3067`);
  });

  it("AT-TCE-45b should read the cell once more only when it is committed, not at each key", async () => {
    const td = await open("a **bold** b");
    const written = vi.spyOn(InlineRuns, "writeReadable");
    typeText((td.querySelector("strong") as HTMLElement).firstChild as ChildNode, "bold.");
    expect(s.bec.hasUncommittedChange()).toBe(true);
    expect(written).not.toHaveBeenCalled();
    keydown(td, "Escape");
    expect(written).toHaveBeenCalled();
  });

  it("AT-TCE-45c should write a typed URL with its own characters, as a link", async () => {
    const td = await open("a");
    typeText(td.firstChild as ChildNode, "https://a.example/?a=1&b=2");
    keydown(td, "Escape");
    expect(tableRaw()).toContain("| https://a.example/?a=1&b=2 ");
    expect(cellEl(1, 0).querySelector("a")?.getAttribute("href")).toBe("https://a.example/?a=1&b=2");
  });

  it("AT-TCE-45e should put a format on in a cell where the user typed a URL with a mark of Markdown in it", async () => {
    const td = await open("a");
    typeText(td.firstChild as ChildNode, "a https://a.example/?a=1&b=2");
    select(td.firstChild as ChildNode, 0, 1);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(true);
    keydown(td, "Escape");
    expect(tableRaw()).toContain("| **a** https://a.example/?a=1&b=2 ");
  });

  it("AT-TCE-45f should keep the next cell when a backslash is typed before a pipe in a code span", async () => {
    const td = await open("`a\\|b` c");
    typeText((td.querySelector("code") as HTMLElement).firstChild as ChildNode, "a\\|b");
    keydown(td, "Escape");
    expect(cellEl(1, 0).textContent).toBe("a\\|b c");
    expect(cellEl(1, 1).textContent).toBe("y");
    typeText(openCell(1, 1).firstChild as ChildNode, "yy");
    keydown(cellEl(1, 1), "Escape");
    expect(tableRaw()).toContain("| a\\\\\\|b c | yy ");
  });

  it("AT-TCE-46 should keep the line break of Enter inside a code span, and bring the one code span back on Undo", async () => {
    const td = await open("x `ab` y");
    const inCode = (td.querySelector("code") as HTMLElement).firstChild as ChildNode;
    select(inCode, 1, 1);
    keydown(td, "Enter");
    expect(td.querySelectorAll("code br")).toHaveLength(1);
    keydown(td, "Escape");
    expect(tableRaw()).toContain("| x `a`<br>`b` y ");
    expect([...cellEl(1, 0).querySelectorAll("code")].map((el) => el.textContent)).toEqual(["a", "b"]);
    s.drawing.editing.undoLastCommit();
    expect(tableRaw()).toContain("| x `ab` y ");
  });

  it("AT-TCE-46a should leave no backticks in a cell whose code lost all its characters", async () => {
    const td = await open("`code`");
    typeText((td.querySelector("code") as HTMLElement).firstChild as ChildNode, "");
    expect(td.querySelector("code")).not.toBeNull();
    keydown(td, "Escape");
    expect(cellEl(1, 0).textContent).toBe("");
    expect(tableRaw()).not.toContain("`");
  });

  it("AT-TCE-45d should leave a cell that opened as its text to the user", async () => {
    const td = await open("**x**[^1]");
    typeText(td.firstChild as ChildNode, "**x ** y[^1]");
    keydown(td, "Escape");
    expect(tableRaw()).toContain("| **x ** y[^1] ");
  });
});

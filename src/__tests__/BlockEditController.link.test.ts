import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { setupEdit } from "./helpers/editStack.ts";
import { pointer, tap, keydown } from "./helpers/editDom.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type { Mock } from "vitest";

// Spec: INV-69, INV-63.

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Summary: The function shall dispatch a paste event like the browser's, with text/plain and text/html. */
function paste(el: HTMLElement, plain: string, html = "") {
  const e = new Event("paste", { bubbles: true, cancelable: true }) as Event & { getData: Mock };
  const getData = vi.fn((type) => (type === "text/plain" ? plain : type === "text/html" ? html : ""));
  Object.defineProperty(e, "clipboardData", { value: { getData } });
  el.dispatchEvent(e);
  e.getData = getData;
  return e;
}

/** Summary: The function shall open the block whose source starts with start and select part in it. */
function openAndSelect(start: string, part: string) {
  tap(s.block((b) => b.raw.startsWith(start)).el.firstElementChild as HTMLElement);
  const ta = s.editor();
  const at = ta.value.indexOf(part);
  ta.setSelectionRange(at, at + part.length);
  return ta;
}

const URL_A = "https://example.com/";

describe("AT-BEC-33 the block editor's Ctrl+V link (INV-69 (i)-(iv))", () => {
  it("should stop the browser's paste and make [text](URL) of the selected text and a URL, still selected", async () => {
    s = await setupEdit("See the example here.\n");
    const ta = openAndSelect("See", "example");
    const e = paste(ta, `  ${URL_A}  `, '<a href="https://evil.example/">x</a>');
    expect(e.defaultPrevented).toBe(true);
    expect(ta.value).toBe("See the [example](https://example.com/) here.");
    expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe("example");
    expect(e.getData).not.toHaveBeenCalledWith("text/html");
    expect(s.host.onEditorInput).toHaveBeenCalled();
  });

  it("should keep the browser's paste with no selection, for text that is no URL, a URL selected (ruling Q6), a code block, a code span and a link destination", async () => {
    s = await setupEdit("See the example here.\n\nAlso https://old.example/ and `code` and [t](https://d.example/).\n\n```\nfoo\n```\n");
    let ta = openAndSelect("See", "example");
    ta.setSelectionRange(3, 3);
    expect(paste(ta, URL_A).defaultPrevented).toBe(false);
    ta.setSelectionRange(4, 7);
    expect(paste(ta, "plain words").defaultPrevented).toBe(false);
    expect(paste(ta, "javascript:alert(1)").defaultPrevented).toBe(false);
    // Why: A control character in it makes it no URL (INV-69), so nothing is linked.
    expect(paste(ta, "https://x.example/\u0007a").defaultPrevented).toBe(false);
    expect(paste(ta, "\u0001https://x.example/").defaultPrevented).toBe(false);
    expect(ta.value).toBe("See the example here.");
    pointer(document.body, "pointerdown");
    ta = openAndSelect("Also", "https://old.example/");
    expect(paste(ta, "https://new.example/").defaultPrevented).toBe(false);
    ta.setSelectionRange(ta.value.indexOf("code"), ta.value.indexOf("code") + 2);
    expect(paste(ta, URL_A).defaultPrevented).toBe(false);
    const dest = ta.value.indexOf("//d.example") + 2;
    ta.setSelectionRange(dest, dest + 1);
    expect(paste(ta, URL_A).defaultPrevented).toBe(false);
    pointer(document.body, "pointerdown");
    ta = openAndSelect("```", "foo");
    expect(paste(ta, URL_A).defaultPrevented).toBe(false);
    expect(ta.value).toBe("```\nfoo\n```");
  });

  it("should write the URL's pipes as \\| in a table's source", async () => {
    s = await setupEdit("| A |\n| --- |\n| cell |\n");
    tap(s.block((b) => b.type === "table").el.querySelector(":scope > .grsmd-table-tab") as HTMLElement);
    const ta = s.editor();
    const at = ta.value.indexOf("cell");
    ta.setSelectionRange(at, at + 4);
    expect(paste(ta, "https://x.example/p|q").defaultPrevented).toBe(true);
    expect(ta.value).toBe("| A |\n| --- |\n| [cell](https://x.example/p\\|q) |");
  });
});

describe("AT-BEC-34 editGeneration and linkPasteTarget (INV-69, the button's wait)", () => {
  it("should move the generation when the editor opens, its text changes and it closes, and hold the block, selection and generation in the target", async () => {
    s = await setupEdit("One two.\n\nThree.\n");
    expect(s.bec.linkPasteTarget()).toBeNull();
    const g0 = s.bec.editGeneration;
    const ta = openAndSelect("One", "two");
    expect(s.bec.editGeneration).toBeGreaterThan(g0);
    const target = s.bec.linkPasteTarget();
    expect(target).toMatchObject({ kind: "block", start: 4, end: 7 });
    expect(s.bec.linkPasteTarget()).toEqual(target);
    ta.setSelectionRange(0, 3);
    expect(s.bec.linkPasteTarget()).not.toEqual(target);
    ta.setSelectionRange(4, 7);
    expect(s.bec.linkPasteTarget()).toEqual(target);
    ta.value = "One two!";
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    expect(s.bec.linkPasteTarget()).not.toEqual(target);
    const g1 = s.bec.editGeneration;
    pointer(document.body, "pointerdown");
    expect(s.bec.editGeneration).toBeGreaterThan(g1);
    expect(s.bec.linkPasteTarget()).toBeNull();
  });
});

describe("AT-BEC-35 pasteLink / removeLink / canPasteLink / canRemoveLink in the block editor (5.15.5)", () => {
  it("should turn a selection into the link and give a caret a new link with selected text (the clipboard's link text, else the URL)", async () => {
    s = await setupEdit("One two.\n");
    const ta = openAndSelect("One", "two");
    expect(s.bec.canPasteLink()).toBe(true);
    expect(s.bec.pasteLink(URL_A, "ignored")).toBe(true);
    expect(ta.value).toBe("One [two](https://example.com/).");
    ta.setSelectionRange(0, 0);
    expect(s.bec.pasteLink("https://x.example/", "X site")).toBe(true);
    expect(ta.value).toBe("[X site](https://x.example/)One [two](https://example.com/).");
    expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe("X site");
    ta.setSelectionRange(ta.value.length, ta.value.length);
    expect(s.bec.pasteLink("https://y.example/", null)).toBe(true);
    expect(ta.value.endsWith("[https://y.example/](https://y.example/)")).toBe(true);
  });

  it("should take the brackets of a link text as letters when the text names a definition", async () => {
    s = await setupEdit("One two.\n\n[docs]: https://d.example/\n");
    const ta = openAndSelect("One", "");
    ta.setSelectionRange(0, 0);
    expect(s.bec.pasteLink(URL_A, "[docs]")).toBe(true);
    expect(ta.value).toBe("[\\[docs\\]](https://example.com/)One two.");
  });

  it("should take the URL as the text when the link text cannot go in as written, for it holds a line break", async () => {
    s = await setupEdit("One two.\n");
    const ta = openAndSelect("One", "");
    ta.setSelectionRange(0, 0);
    expect(s.bec.pasteLink(URL_A, "two\nlines")).toBe(true);
    expect(ta.value).toBe("[https://example.com/](https://example.com/)One two.");
  });

  it("should remove a link at the caret or on a selection, keep Remove link off where there is no link and Paste link off across a blank line", async () => {
    s = await setupEdit("a [b](u) c\n");
    const ta = openAndSelect("a", "b");
    ta.setSelectionRange(4, 4);
    expect(s.bec.canRemoveLink()).toBe(true);
    expect(s.bec.removeLink()).toBe(true);
    expect(ta.value).toBe("a b c");
    expect(s.bec.canRemoveLink()).toBe(false);
    expect(s.bec.removeLink()).toBe(false);
    ta.value = "a [b](u) c";
    ta.setSelectionRange(0, ta.value.length);
    expect(s.bec.canRemoveLink(), "a selection over the link").toBe(true);
    expect(s.bec.removeLink()).toBe(true);
    expect(ta.value).toBe("a b c");
    ta.value = "one\n\ntwo";
    ta.setSelectionRange(0, ta.value.length);
    expect(s.bec.canPasteLink()).toBe(false);
    ta.setSelectionRange(1, 1);
    expect(s.bec.canPasteLink()).toBe(true);
  });

  it("should refuse a new link at a caret where a link would break the source (owner ruling F-R1)", async () => {
    s = await setupEdit("# Head\n\n- item\n\nA `code` and [t](u) and Hello!\n\n```\ncode\n```\n");
    let ta = openAndSelect("# Head", "");
    for (const at of [0, 1]) {
      ta.setSelectionRange(at, at);
      expect(s.bec.canPasteLink(), `heading ${at}`).toBe(false);
      expect(s.bec.pasteLink(URL_A, null)).toBe(false);
    }
    ta.setSelectionRange(4, 4);
    expect(s.bec.canPasteLink()).toBe(true);
    pointer(document.body, "pointerdown");
    ta = openAndSelect("- item", "");
    ta.setSelectionRange(0, 0);
    expect(s.bec.canPasteLink(), "list marks").toBe(false);
    ta.setSelectionRange(2, 2);
    expect(s.bec.canPasteLink(), "item text").toBe(true);
    pointer(document.body, "pointerdown");
    ta = openAndSelect("A `code`", "");
    for (const part of ["ode", "](u)", "u)"]) {
      const at = ta.value.indexOf(part);
      ta.setSelectionRange(at, at);
      expect(s.bec.canPasteLink(), part).toBe(false);
    }
    ta.setSelectionRange(ta.value.length, ta.value.length);
    expect(s.bec.pasteLink(URL_A, "L")).toBe(true);
    expect(ta.value.endsWith("Hello\\![L](https://example.com/)")).toBe(true); // Why: The backslash keeps it from being an image.
    pointer(document.body, "pointerdown");
    ta = openAndSelect("```", "");
    ta.setSelectionRange(5, 5);
    expect(s.bec.canPasteLink(), "code block").toBe(false);
  });

  it("should lex the blocks of the editor and of the rewrite once each, not every time, for the state check on an empty line (INV-51)", async () => {
    s = await setupEdit("one\n\ntwo\n");
    tap(s.block((b) => b.raw.startsWith("one")).el.firstElementChild as HTMLElement);
    const ta = s.editor();
    const original = s.drawing.editing.textLexers.bind(s.drawing.editing);
    let blockLexes = 0;
    vi.spyOn(s.drawing.editing, "textLexers").mockImplementation(() => {
      const lexers = original();
      return {
        ...lexers,
        lexBlocks: (src) => {
          blockLexes++;
          return lexers.lexBlocks(src);
        },
      };
    });
    ta.value = "one\n\ntwo";
    ta.setSelectionRange(4, 4); // Why: Position 4 is the empty line.
    expect(s.bec.canPasteLink()).toBe(true);
    expect(blockLexes).toBe(2); // Why: One is the editor's text and one the rewrite.
    for (let i = 0; i < 3; i++) expect(s.bec.canPasteLink()).toBe(true);
    expect(blockLexes).toBe(2);
  });

  it("should paste or remove nothing when not editing", async () => {
    s = await setupEdit("a [b](u) c\n");
    expect(s.bec.canPasteLink()).toBe(false);
    expect(s.bec.canRemoveLink()).toBe(false);
    expect(s.bec.pasteLink(URL_A, null)).toBe(false);
    expect(s.bec.removeLink()).toBe(false);
  });
});


const tableBlock = () => s.block((b) => b.type === "table");
const cellEl = (r: number, c: number) => (tableBlock().el.querySelector(":scope > table") as HTMLTableElement).rows[r].cells[c];
const tableRaw = () => tableBlock().block.raw;

function openCell(r: number, c: number) {
  tap(cellEl(r, c));
  return cellEl(r, c);
}

/** Summary: The function shall select [a, b) of a text node. */
function select(node: ChildNode, a: number, b: number) {
  const range = document.createRange();
  range.setStart(node, a);
  range.setEnd(node, b);
  (window.getSelection() as Selection).removeAllRanges();
  (window.getSelection() as Selection).addRange(range);
}

describe("AT-TCE-22 a cell's Ctrl+V link comes before INV-63's paste", () => {
  it("should make a link (drawn in the cell) of the selected text and a URL in WYSIWYG, committed as [text](URL) with pipes as \\|", async () => {
    s = await setupEdit("| A | B |\n| --- | --- |\n| Yamada | x |\n");
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 0, 6);
    const e = paste(td, "https://x.example/p|q");
    expect(e.defaultPrevented).toBe(true);
    expect(td.querySelector("a")?.textContent).toBe("Yamada");
    expect((window.getSelection() as Selection).toString()).toBe("Yamada");
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("[Yamada](https://x.example/p\\|q)");
    expect(cellEl(1, 1).textContent).toBe("x");
  });

  it("should paste as text as INV-63 for a URL selected, no URL, no selection or inside a code span", async () => {
    s = await setupEdit("| A | B | C |\n| --- | --- | --- |\n| https://old.example/ | `code` | one |\n");
    let td = openCell(1, 0);
    select((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, 0, 20);
    expect(paste(td, "https://new.example/").defaultPrevented).toBe(true); // Why: INV-63 pastes text/plain as text.
    expect(td.textContent).toBe("https://new.example/");
    keydown(td, "Tab");
    // Why: Ruling Q6: the URL is replaced as text, not written [https://new.example/](https://new.example/).
    expect(tableRaw()).toContain("| https://new.example/ |");
    expect(tableRaw()).not.toContain("](");
    td = cellEl(1, 1);
    select((td.querySelector("code") as HTMLElement).firstChild as ChildNode, 1, 3);
    paste(td, URL_A);
    expect(td.querySelector("a")).toBeNull();
    expect(td.textContent).toBe(`c${URL_A}e`);
    keydown(td, "Tab");
    td = cellEl(1, 2);
    const text = td.firstChild as Text;
    select(text, 0, 3);
    paste(td, "two words");
    expect([td.textContent, td.querySelector("a")], "no URL").toEqual(["two words", null]);
    select(td.firstChild as ChildNode, 0, 0);
    paste(td, URL_A);
    expect([td.textContent, td.querySelector("a")], "no selection").toEqual([`${URL_A}two words`, null]);
  });

  it("should put the link into the cell's text in a raw cell (math)", async () => {
    s = await setupEdit("| A |\n| --- |\n| x $y$ z |\n");
    const td = openCell(1, 0);
    expect(td.classList.contains("grsmd-cell-raw")).toBe(true);
    const text = td.firstChild as ChildNode;
    select(text, 6, 7);
    expect(paste(td, URL_A).defaultPrevented).toBe(true);
    expect(td.textContent).toBe("x $y$ [z](https://example.com/)");
  });
});

describe("AT-TCE-23 a cell's buttons: pasteLink / removeLink, and the cell's target", () => {
  it("should make a new link with its text selected at a caret, and take it off again with Remove link", async () => {
    s = await setupEdit("| A |\n| --- |\n| ab |\n");
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 1, 1);
    expect(s.bec.canPasteLink()).toBe(true);
    expect(s.bec.canRemoveLink()).toBe(false);
    expect(s.bec.pasteLink(URL_A, "Ex")).toBe(true);
    expect((td.querySelector("a") as HTMLAnchorElement).textContent).toBe("Ex");
    expect((window.getSelection() as Selection).toString()).toBe("Ex");
    expect(s.bec.canRemoveLink()).toBe(true);
    expect(s.bec.removeLink()).toBe(true);
    expect(td.querySelector("a")).toBeNull();
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| aExb |");
  });

  it("should put the link after the line break at the start of the cell's second line, and refuse it in a link or a code span (F-R1)", async () => {
    s = await setupEdit("| A |\n| --- |\n| ab<br>cd [xyz](u) `code` |\n");
    const td = openCell(1, 0);
    const second = [...td.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n as Text).data.startsWith("cd")) as ChildNode;
    select(second, 0, 0);
    expect(s.bec.canPasteLink()).toBe(true);
    expect(s.bec.pasteLink(URL_A, "L")).toBe(true);
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("ab<br>[L](https://example.com/)cd");
    const again = openCell(1, 0);
    const linkText = (again.querySelector("a[href='u']") as Element).firstChild as ChildNode;
    select(linkText, 0, 0);
    expect(s.bec.canPasteLink(), "at the edge of a link").toBe(true);
    select(linkText, 1, 1);
    expect(s.bec.canPasteLink(), "in a link").toBe(false);
    expect(s.bec.pasteLink(URL_A, "L")).toBe(false);
    const code = (again.querySelector("code") as HTMLElement).firstChild as ChildNode;
    select(code, 2, 2);
    expect(s.bec.canPasteLink(), "in a code span").toBe(false);
    expect(s.bec.pasteLink(URL_A, "L")).toBe(false);
  });

  it("should keep Paste link on right after a \"!\" in a cell and write it \\! (no image), as in the block editor", async () => {
    s = await setupEdit("| A |\n| --- |\n| Hello! |\n");
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 6, 6);
    expect(s.bec.canPasteLink()).toBe(true);
    expect(s.bec.pasteLink(URL_A, "L")).toBe(true);
    expect(td.querySelector("a")?.textContent).toBe("L");
    expect(td.querySelector("img")).toBeNull();
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("| Hello\\![L](https://example.com/) |");
  });

  it("should keep Paste link off right after a URL in a cell (marked would take the link into the bare URL)", async () => {
    s = await setupEdit("| A |\n| --- |\n| see https://a.example/ and www.b.example |\n");
    const td = openCell(1, 0);
    for (const a of td.querySelectorAll("a")) {
      const text = a.firstChild as Text;
      select(text, text.data.length, text.data.length); // Why: The caret stands right after the bare URL.
      expect(s.bec.canPasteLink(), text.data).toBe(false);
      expect(s.bec.pasteLink(URL_A, "L")).toBe(false);
    }
    const and = [...td.childNodes].find((n) => n.nodeType === Node.TEXT_NODE && (n as Text).data.includes("and")) as ChildNode;
    select(and, 1, 1);
    expect(s.bec.canPasteLink(), "after a space").toBe(true);
  });

  it("should keep as text after the commit the text of a removed link that makes an autolink with the text after it", async () => {
    s = await setupEdit("| A |\n| --- |\n| x [www](u).example y |\n");
    const td = openCell(1, 0);
    select((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, 1, 1);
    expect(s.bec.canRemoveLink()).toBe(true);
    expect(s.bec.removeLink()).toBe(true);
    expect(td.querySelector("a")).toBeNull();
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("x www\\.example y");
    expect(cellEl(1, 0).querySelector("a")).toBeNull();
  });

  it("should keep a removed bare URL as text after the cell is written again from its DOM (\\:)", async () => {
    s = await setupEdit("| A |\n| --- |\n| see https://x.example/ now |\n");
    const td = openCell(1, 0);
    select((td.querySelector("a") as HTMLAnchorElement).firstChild as ChildNode, 3, 3);
    expect(s.bec.removeLink()).toBe(true);
    expect(td.querySelector("a")).toBeNull();
    pointer(document.body, "pointerdown");
    expect(tableRaw()).toContain("see https\\://x.example/ now");
    expect(cellEl(1, 0).querySelector("a")).toBeNull();
  });

  it("should give the table, the cell and the selection with the cell's generation as the target", async () => {
    s = await setupEdit("| A | B |\n| --- | --- |\n| one | two |\n");
    const td = openCell(1, 0);
    select(td.firstChild as ChildNode, 0, 3);
    const target = s.bec.linkPasteTarget();
    expect(target).toMatchObject({ kind: "cell", row: 1, col: 0, start: 0, end: 3 });
    expect(s.bec.linkPasteTarget()).toEqual(target);
    (td.firstChild as Text).data = "one!";
    td.dispatchEvent(new Event("input", { bubbles: true }));
    expect(s.bec.linkPasteTarget()).not.toEqual(target);
    keydown(td, "Tab");
    expect(s.bec.linkPasteTarget()).toMatchObject({ kind: "cell", row: 1, col: 1 });
  });
});

describe("AT-BEC-41 a word after a backslash (INV-69)", () => {
  it("should link the word on a paste of a URL, and give the text back with one Undo", async () => {
    s = await setupEdit("In C:\\temp here.\n");
    const ta = openAndSelect("In", "temp");
    expect(paste(ta, "https://u.example/").defaultPrevented).toBe(true);
    expect(ta.value).toBe("In C:\\\\[temp](https://u.example/) here.");
    s.bec.dispatch("undoRequested");
    expect(s.drawing.body.getBody()).toBe("In C:\\temp here.\n");
    expect(s.drawing.body.canUndo()).toBe(false);
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return { ...actual, applyTheme: vi.fn(), waitForDOMStability: vi.fn().mockResolvedValue(true) };
});

import { setupEdit, flush } from "./helpers/editStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { CONFIG } from "../js/config.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import type { EditStack } from "./helpers/editStack.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-71, INV-70.

const S = "  ";
const DOC = "# Head\n\nHello word\n\n- a\n\n> q\n\n```\ncode\n```\n\n| A | B |\n| --- | --- |\n| x | y |\n";

let s: EditStack;
afterEach(() => {
  s?.teardown();
  s = null as unknown as EditStack;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(pred: (block: MarkdownBlock) => boolean) {
  const el = s.block(pred).el;
  tap((el.querySelector(":scope > .grsmd-table-tab") ?? el.firstElementChild) as HTMLElement); // Why: A table opens by its tab (INV-29 (b)).
  return s.editor();
}
const byStart = (start: string) => (b: MarkdownBlock) => b.raw.startsWith(start);

function caretAtEnd(ta: HTMLTextAreaElement) {
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

function typeText(ta: HTMLTextAreaElement, text: string) {
  ta.value = text;
  ta.dispatchEvent(new Event("input", { bubbles: true }));
}

const commit = () => pointer(document.body, "pointerdown");

describe("AT-HBK Enter in the block editor (INV-71)", () => {
  it.each([
    ["a paragraph", "Hello", `Hello word${S}\n`],
    ["a list", "- a", `- a${S}\n`],
    ["a quote", "> q", `> q${S}\n> `],
  ])("AT-HBK-01 should take Enter and insert the line break mark in %s", async (_name, start, expected) => {
    s = await setupEdit(DOC);
    const ta = open(byStart(start));
    caretAtEnd(ta);
    const e = keydown(ta, "Enter");
    expect(e.defaultPrevented).toBe(true);
    expect(ta.value).toBe(expected);
    expect(ta.selectionStart).toBe(expected.length);
    expect(s.host.onEditorInput).toHaveBeenCalled();
  });

  it.each([
    ["a paragraph", "Hello", "Hello word\n"],
    ["a list", "- a", "- a\n  "],
    ["a quote", "> q", "> q\n> "],
  ])("AT-HBK-02 (INV-118 (1)-(3)) should take Shift+Enter and break only the source line in %s", async (_name, start, expected) => {
    s = await setupEdit(DOC);
    const ta = open(byStart(start));
    caretAtEnd(ta);
    expect(keydown(ta, "Enter", { shiftKey: true }).defaultPrevented).toBe(true);
    expect([ta.value, ta.selectionStart]).toEqual([expected, expected.length]);
    expect(s.host.onEditorInput).toHaveBeenCalled();
  });

  it("AT-HBK-18 (INV-118 (1)) should show the text before and after a Shift+Enter in one paragraph without a line break", async () => {
    s = await setupEdit(DOC);
    const ta = open(byStart("Hello"));
    ta.setSelectionRange(5, 6);
    keydown(ta, "Enter", { shiftKey: true });
    commit();
    await flush();
    expect(s.drawing.body.getBody()).toContain("Hello\nword\n");
    const shown = s.block(byStart("Hello")).el.querySelector("p") as HTMLElement;
    expect([shown.querySelector("br"), shown.textContent]).toEqual([null, "Hello\nword"]);
  });

  it.each([
    ["Enter", {}, `He${S}\n word`],
    ["Shift+Enter", { shiftKey: true }, "He\n word"],
  ])("AT-HBK-19 (INV-71 (2), INV-118 (1)) should put the newline of %s in place of the selected text", async (_name, init, expected) => {
    s = await setupEdit(DOC);
    const ta = open(byStart("Hello"));
    ta.setSelectionRange(2, 5);
    keydown(ta, "Enter", init);
    expect([ta.value, ta.selectionStart, ta.selectionEnd]).toEqual([expected, expected.indexOf(" word"), expected.indexOf(" word")]);
  });

  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Alt", { altKey: true }],
    ["Meta", { metaKey: true }],
    ["IME composition", { isComposing: true }],
    ["keyCode 229", { keyCode: 229 }],
    ["Shift during an IME composition", { shiftKey: true, isComposing: true }],
    ["Shift and keyCode 229", { shiftKey: true, keyCode: 229 }],
  ])("AT-HBK-03 should leave Enter with %s to the browser", async (_name, init) => {
    s = await setupEdit(DOC);
    const ta = open(byStart("Hello"));
    caretAtEnd(ta);
    expect(keydown(ta, "Enter", init).defaultPrevented).toBe(false);
    expect(ta.value).toBe("Hello word");
  });

  it.each([
    ["a heading", "# Head"],
    ["a code block", "```"],
  ])("AT-HBK-04 should leave Enter to the browser's newline in %s", async (_name, start) => {
    s = await setupEdit(DOC);
    const ta = open(byStart(start));
    caretAtEnd(ta);
    expect(keydown(ta, "Enter").defaultPrevented).toBe(false);
  });

  it("AT-HBK-05 should keep a table's <br> on Shift+Enter and leave Enter to the browser's newline (INV-27, owner ruling B2)", async () => {
    s = await setupEdit(DOC);
    const ta = open(byStart("| A"));
    ta.setSelectionRange(ta.value.indexOf("x") + 1, ta.value.indexOf("x") + 1);
    const before = ta.value;
    expect(keydown(ta, "Enter").defaultPrevented).toBe(false);
    expect(ta.value).toBe(before);
    expect(keydown(ta, "Enter", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(ta.value).toContain(`x${CONFIG.edit.tableLineBreak}`);
  });

  it.each([["Alt", { altKey: true }], ["Meta", { metaKey: true }]])(
    "AT-HBK-14 should leave %s+Enter in a table's source to the browser (owner ruling Q-b, INV-27)",
    async (_name, init) => {
      s = await setupEdit(DOC);
      const ta = open(byStart("| A"));
      const before = ta.value;
      ta.setSelectionRange(ta.value.indexOf("x") + 1, ta.value.indexOf("x") + 1);
      expect(keydown(ta, "Enter", init).defaultPrevented).toBe(false);
      expect(ta.value).toBe(before);
    },
  );

  it("AT-HBK-06 should leave Enter to the browser's newline (null) where the line is a code block inside the list", async () => {
    s = await setupEdit("- a\n\n  ```\n  x\n  ```\n");
    const ta = open(byStart("- a"));
    const at = ta.value.indexOf("x") + 1;
    ta.setSelectionRange(at, at);
    expect(keydown(ta, "Enter").defaultPrevented).toBe(false);
  });
});

describe("AT-HBK-16 a block above invisibleMarkMaxChars is not lexed per key (owner ruling 2026-10-23, review P-4)", () => {
  const huge = () => `${"word ".repeat(Math.ceil((CONFIG.edit.invisibleMarkMaxChars + 10) / 5))}end\n\nsmall paragraph\n`;

  it("should leave Enter to the browser's newline above the limit, and insert the line break mark at the limit or below as before", async () => {
    const limit = CONFIG.edit.invisibleMarkMaxChars;
    const sized = (head: string, length: number) => `${head} ${"word ".repeat(Math.ceil(length / 5))}`.slice(0, length - 1) + "x";
    s = await setupEdit(`${huge()}\n${sized("exact", limit)}\n\n${sized("below", limit - 1)}\n`);
    const ta = open(byStart("word"));
    expect(ta.value.length).toBeGreaterThan(CONFIG.edit.invisibleMarkMaxChars);
    const before = ta.value;
    caretAtEnd(ta);
    expect(keydown(ta, "Enter").defaultPrevented).toBe(false);
    expect(ta.value).toBe(before);
    commit();
    const small = open(byStart("small"));
    caretAtEnd(small);
    expect(keydown(small, "Enter").defaultPrevented).toBe(true);
    for (const [head, length] of [["exact", limit], ["below", limit - 1]] as const) {
      commit();
      const edited = open(byStart(head));
      const text = edited.value;
      expect(text.length, head).toBe(length);
      caretAtEnd(edited);
      expect(keydown(edited, "Enter").defaultPrevented, head).toBe(true);
      expect(edited.value, head).toBe(`${text}${S}\n`);
    }
  });

  it("should not lex it for the format and link states, which are on for a selection, and apply Bold when pressed", async () => {
    s = await setupEdit(huge());
    const ta = open(byStart("word"));
    const lexers = vi.spyOn(s.bec, "_textLexers"); // Why: Each check of a place gets its lexers here.
    ta.setSelectionRange(0, 4);
    expect(s.bec.canFormatSelection()).toBe(true);
    expect(s.bec.canPasteLink()).toBe(true);
    expect(s.bec.canRemoveLink()).toBe(true);
    ta.setSelectionRange(4, 4);
    expect(s.bec.canFormatSelection()).toBe(false);
    expect(s.bec.canPasteLink()).toBe(false);
    expect(s.bec.canRemoveLink()).toBe(false);
    expect(lexers).not.toHaveBeenCalled();
    ta.setSelectionRange(0, 4);
    expect(s.bec.formatSelection({ kind: "strong" })).toBe(true);
    expect(ta.value.startsWith("**word** word")).toBe(true);
    expect(s.bec.isHugeBlock()).toBe(true);
    commit();
    expect(s.drawing.body.getBody().startsWith("**word** word")).toBe(true);
  });
});

// Spec: INV-71, INV-73 (5), INV-49.
describe("AT-HBK-17 Enter in an editor with no type: a gap editor and the empty block (owner ruling JGQA E1 = a)", () => {
  // Spec: INV-73 (5), INV-71 (1).
  const PLAIN_NEWLINE_LINES = [
    ["a heading", "# H"],
    ["a fenced code block", "```js\ncode"],
    ["a table", "| a | b |\n| --- | --- |\n| x | y |"],
    ["an HTML block", "<details>"],
    ["a math block being typed ($$)", "$$"],
    ["a math block being typed (its next line)", "$$\nx"],
  ];

  function openGap() {
    const [first, second] = (s.drawing.body.getModel() as MarkdownBlockModel).getBlocks();
    s.bec.dispatch("gapInsertRequested", { kind: "gap", afterBlockId: first.id, beforeBlockId: second.id });
    return s.editor();
  }

  async function openEmpty() {
    s = await setupEdit("", { editMode: true });
    await flush();
    tap(s.preview.querySelector(".md-block-empty") as HTMLElement);
    return s.editor();
  }

  function enterAtEnd(ta: HTMLTextAreaElement, text: string) {
    typeText(ta, text);
    caretAtEnd(ta);
    return keydown(ta, "Enter");
  }

  it("(a) should insert the line break mark on Enter after paragraph text in a gap editor", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    expect(enterAtEnd(ta, "abc").defaultPrevented).toBe(true);
    expect(ta.value).toBe(`abc${S}\n`);
    expect(ta.selectionStart).toBe(ta.value.length);
  });

  it("(b) should make a paragraph break on Enter on the empty line after it, and leave a blank editor to the browser's newline, in a gap editor", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    expect(enterAtEnd(ta, `abc${S}\n`).defaultPrevented).toBe(true);
    expect(ta.value).toBe("abc\n\n");
    expect(enterAtEnd(ta, "").defaultPrevented).toBe(false);
    expect(ta.value).toBe("");
  });

  it.each(PLAIN_NEWLINE_LINES)("(c) should leave Enter to the browser's newline in a gap editor at the end of %s", async (_name, text) => {
    s = await setupEdit(DOC);
    const ta = openGap();
    expect(enterAtEnd(ta, text).defaultPrevented).toBe(false);
    expect(ta.value).toBe(text);
  });

  it("(d) should keep the mark in the committed text of a gap editor and show the line break in the new paragraph", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    enterAtEnd(ta, "abc");
    typeText(ta, `${ta.value}def`);
    keydown(ta, "Escape");
    expect(s.drawing.body.getBody()).toContain(`# Head\n\nabc${S}\ndef\n\nHello word`);
    await flush();
    expect(s.block(byStart("abc")).el.querySelector("br")).not.toBeNull();
  });

  it.each([
    ["a list item", "- a", `- a${S}\n`],
    ["a quote", "> q", `> q${S}\n> `],
  ])("should insert the line break mark on Enter after the text of %s in a gap editor, as in such a block (d2)", async (_name, text, expected) => {
    s = await setupEdit(DOC);
    const ta = openGap();
    expect(enterAtEnd(ta, text).defaultPrevented).toBe(true);
    expect(ta.value).toBe(expected);
  });

  // Spec: INV-71 (1).
  it("should take $$, x and $$ typed with Enter as a math block in a gap editor and in an open paragraph (d3)", async () => {
    s = await setupEdit(DOC);
    // Why: Enter is left to the browser on these lines, so the test types the newline itself.
    const typeMath = (ta: HTMLTextAreaElement, x: string) => {
      for (const line of ["$$", x]) {
        typeText(ta, `${ta.value}${line}`);
        caretAtEnd(ta);
        expect(keydown(ta, "Enter").defaultPrevented).toBe(false);
        typeText(ta, `${ta.value}\n`);
      }
      typeText(ta, `${ta.value}$$`);
    };
    const gap = openGap();
    typeMath(gap, "x");
    keydown(gap, "Escape");
    expect(s.drawing.body.getBody()).toContain("# Head\n\n$$\nx\n$$\n\nHello word");
    expect(s.block(byStart("$$\nx")).block.type).toBe("blockKatex");
    const para = open(byStart("Hello"));
    typeText(para, "");
    typeMath(para, "y");
    commit();
    expect(s.block(byStart("$$\ny")).block.type).toBe("blockKatex");
  });

  // Spec: INV-71 (6).
  it("should keep as it is, with its blocks, a paste in a gap editor of $$ with spaces, other blocks and a closing $$ (d4, review N1)", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    const pasted = `$$${S}\n\nSee the list:\n\n- a\n- b\n\n\`\`\`js\nconst x = 1;\n\`\`\`\n\n$$\n\nEnd.`;
    typeText(ta, pasted);
    keydown(ta, "Escape");
    expect(s.drawing.body.getBody()).toContain(`# Head\n\n${pasted}\n\nHello word`);
    const types = (s.drawing.body.getModel() as MarkdownBlockModel).getBlocks().map((b) => b.type);
    expect(types).not.toContain("blockKatex");
    expect(types.slice(0, 7)).toEqual(["heading", "paragraph", "paragraph", "list", "code", "paragraph", "paragraph"]);
  });

  // Spec: INV-71 (6).
  it("should keep the code's end spaces of a paste in a gap editor whose list ends in indented code (d7, review N6)", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    typeText(ta, `- step\n\n      line one${S}\n\nAfter.`);
    keydown(ta, "Escape");
    expect(s.drawing.body.getBody()).toContain(`# Head\n\n- step\n\n      line one${S}\n\nAfter.\n\nHello word`);
  });

  it("should drop the editor's kept lexing after a commit, as when it closed (d5, review N2)", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    typeText(ta, `abc${S}\n\ndef${S}\n# H`);
    keydown(ta, "Escape");
    expect(s.drawing.body.getBody()).toContain("abc\n\ndef\n# H");
    expect(s.bec._lexers).toBeNull();
    const para = open(byStart("Hello"));
    typeText(para, `Hello${S}\n# H2`);
    commit();
    expect(s.bec._lexers).toBeNull();
  });

  it("should work the leaf table of a text out once in an open editor, however often the button states ask (d5b, INV-51, 5.16.5)", async () => {
    s = await setupEdit(DOC);
    const ta = open(byStart("Hello"));
    typeText(ta, "Hello again, word");
    ta.setSelectionRange(0, 5);
    const map = vi.spyOn(MarkdownTextOps, "leafTable");
    try {
      for (let i = 0; i < 3; i++) expect(s.bec.canFormatSelection()).toBe(true);
      s.bec.canRemoveLink();
      expect(map).toHaveBeenCalledTimes(1);
    } finally {
      map.mockRestore();
    }
  });

  // Spec: INV-71 (6).
  it.each([
    ["paragraph", "Hello", `a\n$$${S}\nb${S}`, `a\n$$${S}\nb`],
    ["list", "- a", `- a\n  $$${S}\n  b${S}`, `- a\n  $$${S}\n  b`],
    ["quote", "> q", `> a\n> $$${S}\n> b${S}`, `> a\n> $$${S}\n> b`],
  ])("should remove on commit the end spaces that make no line break in an open %s block with a $$ line inside, as on develop (d6, review N3)", async (_name, start, typed, committed) => {
    s = await setupEdit(DOC);
    const ta = open(byStart(start));
    typeText(ta, typed);
    commit();
    expect(s.drawing.body.getBody()).toContain(`${committed}\n`);
    expect(s.drawing.body.getBody()).not.toContain(typed);
  });

  it("(e) should insert the line break mark on Enter after paragraph text in the empty block of an empty document", async () => {
    const ta = await openEmpty();
    expect(enterAtEnd(ta, "abc").defaultPrevented).toBe(true);
    expect(ta.value).toBe(`abc${S}\n`);
  });

  it.each(PLAIN_NEWLINE_LINES)("(f) should leave Enter to the browser's newline in the empty block at the end of %s", async (_name, text) => {
    const ta = await openEmpty();
    expect(enterAtEnd(ta, text).defaultPrevented).toBe(false);
    expect(ta.value).toBe(text);
  });

  // Spec: INV-71 (6).
  it("(g) should remove on commit the spaces before a heading typed by hand after Enter in a gap editor", async () => {
    s = await setupEdit(DOC);
    const ta = openGap();
    enterAtEnd(ta, "abc");
    typeText(ta, `${ta.value}# H`);
    keydown(ta, "Escape");
    expect(s.drawing.body.getBody()).toContain("# Head\n\nabc\n# H\n\nHello word");
  });

  // Spec: INV-71 (6).
  it("(h) should remove the spaces before a heading typed by hand after Enter in the empty block, and keep a mark that makes a line break", async () => {
    const ta = await openEmpty();
    enterAtEnd(ta, "abc");
    typeText(ta, `${ta.value}def${S}\n# H`);
    commit();
    expect(s.drawing.body.getBody()).toContain(`abc${S}\ndef\n# H`);
  });

  // Spec: INV-70.
  it("(i) should show line end marks on paragraph lines and none on a code line in a gap editor and the empty block", async () => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const marks = () => [...s.preview.querySelectorAll(".md-block-editing > .md-invisible-overlay .grsmd-invisible")].map((m) => m.textContent);
    s = await setupEdit(DOC);
    const gap = openGap();
    enterAtEnd(gap, "abc");
    await frame();
    expect(marks()).toEqual([S]);
    typeText(gap, `\`\`\`\nc${S}`);
    await frame();
    expect(marks()).toEqual([]);
    commit();
    s.teardown();
    const empty = await openEmpty();
    enterAtEnd(empty, "abc");
    await frame();
    expect(marks()).toEqual([S]);
    typeText(empty, `\`\`\`\nc${S}`);
    await frame();
    expect(marks()).toEqual([]);
  });
});

describe("AT-HBK the trailing spaces on commit (INV-71 (6))", () => {
  it("AT-HBK-07 should remove the spaces before a new item typed by hand after Enter in a list", async () => {
    s = await setupEdit(DOC);
    const ta = open(byStart("- a"));
    caretAtEnd(ta);
    keydown(ta, "Enter");
    typeText(ta, `${ta.value}- b`);
    commit();
    expect(s.drawing.body.getBody()).toContain("- a\n- b\n");
  });

  it("AT-HBK-08 should keep a paragraph line break that makes a <br>", async () => {
    s = await setupEdit(DOC);
    const ta = open(byStart("Hello"));
    typeText(ta, `Hello${S}\nword`);
    commit();
    expect(s.drawing.body.getBody()).toContain(`Hello${S}\nword\n`);
  });

  it("AT-HBK-09 should commit nothing for a text that is the same as before after the clean-up", async () => {
    s = await setupEdit(DOC);
    const ta = open(byStart("Hello"));
    typeText(ta, `Hello word${S}`);
    commit();
    await flush();
    expect(s.drawing.body.getBody()).toBe(DOC);
    expect(s.drawing.body.canUndo()).toBe(false);
  });

  it.each([
    ["a code block", "```", `\`\`\`\ncode${S}\n\`\`\``],
    ["a heading", "# Head", `# Head${S}`],
    ["an HTML block", "<div>", `<div>\nx${S}\n</div>`],
  ])("AT-HBK-10 should commit %s as typed, with its end spaces", async (_name, start, typed) => {
    s = await setupEdit(`${DOC}\n<div>\nx\n</div>\n`);
    const ta = open(byStart(start));
    typeText(ta, typed);
    commit();
    expect(s.drawing.body.getBody()).toContain(`${typed}\n`);
  });
});

describe("AT-HBK the marks layer (INV-70)", () => {
  const layer = () => s.preview.querySelector(".md-block-editing > .md-invisible-overlay") as Element;
  // Why: The layer is drawn in the frame after the editor opens (INV-70).
  const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

  it("AT-HBK-11 should open the marks layer with the editor (drawn in the next frame) and remove it with the editor", async () => {
    s = await setupEdit(DOC.replace("Hello word", "Hello\u00a0word"));
    const ta = open(byStart("Hello"));
    expect(layer()).toBe(null);
    await frame();
    expect(layer()).not.toBe(null);
    expect(layer().nextElementSibling).toBe(ta);
    commit();
    expect(s.preview.querySelector(".md-invisible-overlay")).toBe(null);
  });

  it("AT-HBK-12 should show line end marks in a paragraph block and none in a code block", async () => {
    s = await setupEdit(`a${S}\nb\n\n\`\`\`\nc${S}\n\`\`\`\n`);
    open(byStart("a"));
    await frame();
    expect([...layer().querySelectorAll(".grsmd-invisible")].map((m) => m.textContent)).toEqual([S]);
    commit();
    open(byStart("```"));
    await frame();
    expect(layer()).toBe(null); // Why: A block with no mark gets no layer (AT-ICO-18).
  });

  it("AT-HBK-13 should make no layer for a block longer than invisibleMarkMaxChars", async () => {
    s = await setupEdit(`${"x".repeat(CONFIG.edit.invisibleMarkMaxChars + 1)}\n`);
    open(byStart("x"));
    await frame();
    expect(layer()).toBe(null);
  });

  it("AT-HBK-15 should make no layer for a block with more marks than invisibleMarkMaxMarks (P-3)", async () => {
    const many = "a\u00a0".repeat(CONFIG.edit.invisibleMarkMaxMarks + 1);
    s = await setupEdit(`${many}\n\nfew\u00a0marks\n`);
    open(byStart("a"));
    await frame();
    expect(layer()).toBe(null);
    commit();
    open(byStart("few"));
    await frame();
    expect(layer()).not.toBe(null);
  });
});

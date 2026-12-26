import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { mathExtension } from "./helpers/math.ts";
import { lazyMath } from "../js/lazyMath.ts";
import katex from "katex";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { CONFIG } from "../js/config.ts";
import type { Token, Tokens } from "marked";
import type { TextEdit } from "../js/classes/MarkdownTextOps.ts";

// Why: This file covers the palette's math (Text format), the inline math put in at the caret of the block editor and the templates themselves (owner ruling 2026-10-25).

const app = new Marked();
app.use(lazyMath(markedKatex, { throwOnError: false }).extension);

/** Why: These are block tokens only, as MarkdownRenderer.lex gives. */
function lexBlocks(src: string) {
  const lexer = new app.Lexer(app.defaults);
  lexer.blockTokens(src, lexer.tokens);
  return lexer.tokens;
}

const ctx = {
  lexBlocks,
  lexInline: (src: string) => new app.Lexer(app.defaults).inlineTokens(src),
  colors: [],
};

const M = CONFIG.edit.inlineMathTemplate;
const insert = (text: string, caret: number) => MarkdownTextOps.insertInlineMath(text, caret, M, ctx) as TextEdit;
const canInsert = (text: string, caret: number) => MarkdownTextOps.canInsertInlineMath(text, caret, ctx);
/** Summary: The function shall give the caret right after part (its first occurrence). */
const after = (text: string, part: string) => text.indexOf(part) + part.length;

/** Summary: The function shall give the inline math tokens of a text, at any depth. */
function inlineMath(text: string) {
  const out: string[] = [];
  const walk = (tokens: Token[]) => {
    for (const t of tokens as Tokens.Generic[]) {
      if (t.type === "inlineKatex") out.push(t.raw);
      if (t.tokens) walk(t.tokens);
      if (t.items) walk(t.items);
      for (const cell of [...(t.header ?? []), ...(t.rows ?? []).flat()]) walk(cell.tokens);
    }
  };
  walk(app.lexer(text));
  return out;
}

/** Summary: The function shall check that the edit holds the math as one inline math token with the caret right after it. */
function expectInserted(edit: TextEdit, expected: string) {
  expect(edit).not.toBeNull();
  expect(edit.text).toBe(expected);
  expect(edit.selStart).toBe(edit.selEnd);
  expect(edit.text.slice(edit.selEnd - M.length, edit.selEnd)).toBe(M);
  expect(inlineMath(edit.text)).toContain(M);
}

describe("AT-MATH-01 inline math goes in at the caret, with a space only where it is needed", () => {
  it("(a) should put a space before it only after a word and before a space", () => {
    expectInserted(insert("alpha beta", 5), `alpha ${M} beta`);
  });

  it("(b) should put a space after it only after a space and before a word", () => {
    expectInserted(insert("alpha beta", 6), `alpha ${M} beta`);
  });

  it("(c) should put it at the start and at the end of a paragraph", () => {
    expectInserted(insert("beta", 0), `${M} beta`);
    expectInserted(insert("alpha", 5), `alpha ${M}`);
  });

  it("(d) should put no space after it before punctuation that may follow math", () => {
    expectInserted(insert("alpha.", 5), `alpha ${M}.`);
    expectInserted(insert("alpha, beta", 5), `alpha ${M}, beta`);
  });

  it("(e) should put it in a list item, a heading, a quote and on a paragraph's second line", () => {
    expectInserted(insert("- item\n- two", 6), `- item ${M}\n- two`);
    expectInserted(insert("# Title", 7), `# Title ${M}`);
    expectInserted(insert("> quoted", 8), `> quoted ${M}`);
    expectInserted(insert("first\nsecond", 6), `first\n${M} second`);
  });

  it("(h) should put no space between it and a character that is no letter or digit of ASCII, as in Japanese text", () => {
    expectInserted(insert("\u5024\u306f\u6b21", 2), `\u5024\u306f${M}\u6b21`);
    expectInserted(insert("\uff08\uff09\u3001", 1), `\uff08${M}\uff09\u3001`);
    expectInserted(insert("(a)", 1), `(${M} a)`);
    expectInserted(insert("in 5", 3), `in ${M} 5`);
    expectInserted(insert("costs $", 7), `costs $ ${M}`);
  });

  it("(f) should put it in a cell of a table's source and between the words of bold", () => {
    const table = "| a | b |\n|---|---|\n| c | d |";
    expectInserted(insert(table, after(table, "| c")), `| a | b |\n|---|---|\n| c ${M} | d |`);
    const bold = "**bold text**";
    expectInserted(insert(bold, 6), `**bold ${M} text**`);
  });

  it("(g) should put it in after the last word, where a selection of the words ends, and keep them", () => {
    // Why: BlockEditController passes the selection end (INV-52).
    expectInserted(insert("alpha beta", 10), `alpha beta ${M}`);
  });
});

describe("AT-MATH-02 inline math is refused where a link could not go in (owner ruling F-R1)", () => {
  it.each([
    ["in a code span", "`co de`", 3],
    ["in a link's text", "[li nk](u)", 3],
    ["in a link's destination", "[link](http://a.example)", 10],
    ["in inline math", "$a + b$ c", 3],
    ["in an entity", "a &amp; b", 4],
    ["in an inline HTML tag", 'a <span title="x">b</span>', 8],
    ["in a code block", "```\ncode\n```", 6],
    ["in a math block", "$$\nx\n$$", 4],
    ["on a table's delimiter line", "| a |\n|---|\n| b |", 8],
    ["outside a table row's pipes", "| a |\n|---|\n| b |", 12],
  ])("should give null, with the button off, %s", (_, text, caret) => {
    expect(insert(text, caret)).toBeNull();
    expect(canInsert(text, caret)).toBe(false);
  });
});

describe("AT-MATH-03 the result is lexed again; a math that would not read as itself changes nothing", () => {
  it("(a) should keep the button on after an open $ (only the place is checked) and change nothing on the press", () => {
    const text = "call f($x)";
    expect(canInsert(text, text.length)).toBe(true);
    // Why: "$x)$" would be a math together with the open $.
    expect(insert(text, text.length)).toBeNull();
  });

  it("(d) should put it in after a price", () => {
    expectInserted(insert("costs $5 and", 12), `costs $5 and ${M}`);
  });

  it("(b) should change nothing for a math that the lexer would not read as math alone", () => {
    expect(MarkdownTextOps.insertInlineMath("alpha", 5, "$x", ctx)).toBeNull();
    expect(MarkdownTextOps.insertInlineMath("", 0, "$x", ctx)).toBeNull();
  });

  it("(c) should keep how the text around reads (bold, a link, a code span)", () => {
    const text = "**b** [l](u) `c` tail";
    const edit = insert(text, text.length) as TextEdit;
    expectInserted(edit, `${text} ${M}`);
    expect((app.lexer(edit.text)[0] as Tokens.Paragraph).tokens.map((t: Token) => t.type)).toEqual(["strong", "text", "link", "text", "codespan", "text", "inlineKatex"]);
  });
});

describe("AT-MATH-04 on a line with only spaces in no block, the math is a paragraph of its own", () => {
  it("(a) should put it into an empty editor (the empty document, a gap's editor)", () => {
    expectInserted(insert("", 0), M);
    expect(canInsert("", 0)).toBe(true);
  });

  it("(b) should put it on a blank line between two paragraphs, and right under one", () => {
    expectInserted(insert("para\n\n\n\nnext", 6), `para\n\n${M}\n\nnext`);
    expectInserted(insert("para\n", 5), `para\n\n${M}`);
    // Why: marked reads a line of spaces right under a paragraph as part of it.
    expectInserted(insert("para\n   ", 7), `para\n  ${M} `);
  });

  it("(c) should refuse it on a blank line inside a code block", () => {
    expect(insert("```\n\n```", 4)).toBeNull();
    expect(canInsert("```\n\n```", 4)).toBe(false);
  });
});

describe("AT-MATH-06 right inside the markers of emphasis, no space is added on that side (review L1)", () => {
  it("(a) should end the bold with the math at the end of bold's text", () => {
    expectInserted(insert("**Note**: text", 6), `**Note ${M}**: text`);
    expect(((app.lexer(`**Note ${M}**: text`)[0] as Tokens.Paragraph).tokens[0] as Tokens.Strong).tokens.map((t: Token) => t.type)).toEqual(["text", "inlineKatex"]);
  });

  it("(b) should add no space at the start of bold's text and at the edges of italic and strikethrough", () => {
    expectInserted(insert("**bold**", 2), `**${M} bold**`);
    expectInserted(insert("*it* x", 3), `*it ${M}* x`);
    expectInserted(insert("~~gone~~ x", 2), `~~${M} gone~~ x`);
  });

  it("(c) should add no space at the inner edge of nested emphasis", () => {
    expectInserted(insert("***both***", 7), `***both ${M}***`);
  });

  it("(d) should put no space right outside the markers either, and one before a word there", () => {
    expectInserted(insert("**Note**: text", 8), `**Note**${M}: text`);
    expectInserted(insert("**Note**s", 8), `**Note**${M} s`);
  });
});

describe("AT-MATH-05 the templates render with KaTeX without an error", () => {
  const boxes = CONFIG.edit.mathBoxesTemplate;

  it("(a) should read the inline template as one inline math token and the math boxes as six blocks under their names", () => {
    const inline = (app.lexer(M)[0] as Tokens.Paragraph).tokens;
    expect(inline.map((t: Token) => t.type)).toEqual(["inlineKatex"]);
    const blocks = lexBlocks(boxes).filter((t) => t.type !== "space");
    expect(blocks.map((t) => t.type)).toEqual(["paragraph", "blockKatex", "paragraph", "blockKatex", "paragraph", "blockKatex"]);
    expect(blocks.filter((t) => t.type === "paragraph").map((t) => (t as Tokens.Generic).text)).toEqual([
      "Maxwell's Equations",
      "Einstein Field Equations and Christoffel Symbols",
      "Schroedinger Equation, Wavefunction Normalization, and Pauli Matrices",
    ]);
  });

  it("(b) should render each of them with KaTeX with throwOnError: true, in the mode the app draws it in", () => {
    // Why: marked-katex-extension draws inline math in inline mode and a math block in display mode.
    const inline = inlineMath(M)[0].slice(1, -1);
    expect(() => katex.renderToString(inline, { throwOnError: true, displayMode: false })).not.toThrow();
    const blocks = lexBlocks(boxes).filter((t) => t.type === "blockKatex").map((t) => (t as Tokens.Generic).text);
    expect(blocks).toHaveLength(3);
    for (const tex of blocks) expect(() => katex.renderToString(tex, { throwOnError: true, displayMode: true })).not.toThrow();
  });

  it("(c) should draw three display formulas and an inline one with no error through MarkdownRenderer", () => {
    const preview = document.createElement("div");
    const marked = new Marked();
    marked.use(mathExtension());
    new MarkdownRenderer(preview, new MarkedParser(marked), new HljsColorizer(), new DompurifyDocumentSanitizer()).render(`${boxes}\n\nNapier: ${M}\n`);
    expect(preview.querySelectorAll(".katex-display")).toHaveLength(3);
    expect(preview.querySelectorAll(".katex")).toHaveLength(4);
    expect(preview.querySelector(".katex-error")).toBeNull();
    expect(preview.textContent).toContain("Maxwell's Equations");
  });
});

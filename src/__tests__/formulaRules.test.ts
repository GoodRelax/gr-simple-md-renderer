import { describe, it, expect, vi, beforeEach } from "vitest";

// Why: The real functions run; the spies only count the readings (AT-FMR-08).
vi.mock("../js/formulaRules.ts", { spy: true });

import markedKatex from "marked-katex-extension";
import * as rules from "../js/formulaRules.ts";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import { CONFIG } from "../js/config.ts";
import type { Token, Tokens } from "marked";

// Spec: 5.13.6, SC-04.

const parser = MarkedParser.create(lazyMath(markedKatex, KATEX_OPTIONS), CONFIG.nesting);

/** Summary: The function shall return the formulas of a text in order, at any depth, and check that the blocks add up to the text. */
function formulasOf(text: string) {
  const tokens = parser.lexFull(text);
  expect(tokens.map((token) => token.raw).join("")).toBe(text);
  const found: string[] = [];
  parser.walkTokens(tokens, (token) => {
    if (/Katex$/.test(token.type)) found.push(token.raw.trimEnd());
  });
  return found;
}

/** Summary: The function shall return the types of the blocks, and of the blocks inside a quote or a list item in brackets. */
function blocksOf(tokens: Token[]): string {
  return tokens
    .filter((token) => token.type !== "space")
    .map((token) => {
      const { type, items, tokens: inside } = token as Tokens.Generic;
      if (type === "list") return `list(${items.map((item: Tokens.ListItem) => blocksOf(item.tokens)).join(" | ")})`;
      return type === "blockquote" ? `quote(${blocksOf(inside ?? [])})` : type;
    })
    .join(" ");
}

beforeEach(() => vi.clearAllMocks());

describe("a formula inside a line (5.13.6)", () => {
  it.each([
    ["a Japanese comma right behind it", "\u6587\u5b57\u3092 $N$\u3001\u9577\u3055\u3092 $L$ \u3068\u3059\u308b", ["$N$", "$L$"]],
    ["a Japanese letter right behind it", "$N$\u306f$M$\u306e\u500d", ["$N$", "$M$"]],
    ["Japanese brackets around it", "\uff08$N$\uff09\u3068\u300c$x$\u300d", ["$N$", "$x$"]],
    ["ASCII brackets around it", "62 kinds ($N = 62$), 8 letters ($L = 8$)", ["$N = 62$", "$L = 8$"]],
    ["a letter or a hyphen right behind it", "the $n$th value on the $x$-axis", ["$n$", "$x$"]],
    ["another formula right behind it", "$a$$b$", ["$a$", "$b$"]],
    ["emphasis around it", "**$a$**\u3068*$b$*\u306e", ["$a$", "$b$"]],
    ["the end of a table cell", "| $a$\u306f | \uff08$b$\uff09 |\n|---|---|\n| $c$\u3001 | d |", ["$a$", "$b$", "$c$"]],
    ["the text of a link and a heading", "# $a$\u306e\u7ae0\n\n[$b$\u306e\u9801](u)", ["$a$", "$b$"]],
    ["a formula in the words of a formula", "$x \\text{ if $y$ or $z_{1}$}$\u3067\u3059", ["$x \\text{ if $y$ or $z_{1}$}$"]],
    ["the words of one that does not end before it", "$x \\text{ if $y$}", ["$y$"]],
    ["an escaped dollar sign in it", "$\\$5 + x$\u3067\u3059", ["$\\$5 + x$"]],
    ["an escaped space at its end", "$x\\ $\u3068", ["$x\\ $"]],
    ["an escaped dollar sign before it", "a \\$$x$ b", ["$x$"]],
    ["an escaped backslash before it", "a \\\\$x$ b", ["$x$"]],
    ["a space on both inner sides", "a $ x $ b\u3002($ \\approx 154 $, $ T_{a} $)", ["$ x $", "$ \\approx 154 $"]],
    ["a space behind the first dollar sign only", "$ Z$: a\u3002$ \\lambda \uff1a$ b", ["$ Z$", "$ \\lambda \uff1a$"]],
    ["words behind such a space", "- $ \u985e\u6bd4 : T_{a} $", ["$ \u985e\u6bd4 : T_{a} $"]],
    ["a number behind such a space", "about $ 480 / 17 \\approx 28 $ of $ 25 $, $ 2 \\text{ days} $", ["$ 480 / 17 \\approx 28 $", "$ 25 $", "$ 2 \\text{ days} $"]],
    ["a word and a sign in it", "$max / 2$ and ($rank = 3$)\u3001$ABC$\u306e", ["$max / 2$", "$rank = 3$", "$ABC$"]],
    ["the name of a shell variable right before another one", "$HOME$USER", ["$HOME$"]],
    ["a price before it", "$5 \u3067 $x$ \u3092", ["$x$"]],
    ["a price of a currency before it", "US$5\u3001$x$\u306e", ["$x$"]],
  ])("AT-FMR-01 (SC-04) should read a formula with %s", (_name, text, formulas) => {
    expect(formulasOf(text)).toEqual(formulas);
  });

  it.each([
    ["two prices", "It costs $5 and $10."],
    ["two prices with a slash", "$5/$10"],
    ["prices of a currency", "US$5\u3001US$6 \u3068 US$ 7\u3001A$8"],
    ["prices in Japanese text", "$90k\u304b\u3089$100k\u307e\u3067\u3001$5\u301c$10"],
    ["escaped dollar signs", "\\$x\\$ \u3068 \\$y$"],
    ["code", "`$a$` \u3068 ``$b$``"],
    ["a dollar sign before a code span that holds one", "$5 `$x`$ a"],
    ["a formula that would end inside a code span", "$a`b$` c"],
    ["an address", "https://a.example/$a$b \u3068 www.a.example/$c$d \u3068 <https://a.example/$e$>"],
    ["the destination of a link", "[a](https://a.example/$a$/$b$)"],
    ["an attribute of a tag", '<span title="$a$">b</span>'],
    ["paths of a shell", "$HOME/$USER \u3068 $HOME:$PATH \u3068 \"$HOME\"/\"$USER\""],
    ["names of a shell in brackets", "${A}${B} \u3068 ${A}/${B} \u3068 $(a)$(b)"],
    ["names of a program", "$a.$b \u3068 $a==$b \u3068 $a->f($b) \u3068 {$a}{$b}"],
    ["a space before the second dollar sign only", "a $x $ b"],
    ["nothing but a space between them", "a $ $ b"],
    ["a space behind the first one before a letter", "a $ x $b"],
    ["a space behind the first one before Japanese text", "a $ x $\u306e\u5024"],
    ["a space behind the first one before a bracket", "a ($ x $)"],
    ["prices with a space", "$ 5 and $ 10, $ 90k \u304b\u3089 $ 100k, $ 5 - $ 10, $ 5 \u3068 $ 6"],
    ["a price with words before a lone dollar sign", "$ 5 a day, $ only"],
    ["a price in Japanese text before a lone dollar sign", "$ 5 \u5186 $ \u3060"],
    ["a calculation of a program", "the size ($max / 2$) and ($row_count * 3$)"],
    ["the inside of a word", "Outer$Inner$Deep"],
    ["two lines", "a $x\ny$ b"],
    ["no end", "a $x b"],
  ])("AT-FMR-02 (SC-04) should leave %s as text", (_name, text) => {
    expect(formulasOf(text)).toEqual([]);
  });

  it.each([
    ["at the start, the end and before punctuation", "$$x$$ \u3068 $$y$$\u3002 $$z$$", ["$$x$$", "$$y$$", "$$z$$"]],
    ["with a dollar sign inside", "$$a \\text{ if $b$}$$ c", ["$$a \\text{ if $b$}$$"]],
    ["not before a letter, and never over the next one", "$$x$$\u306f$$y$$ z", ["$$y$$"]],
    ["not for the number of a shell", "kill $$ and wait", []],
    ["not with three of them", "$$$x$$$ y", []],
    ["not with three of them before it", "$$$x$$ y", []],
  ])("AT-FMR-03 (SC-04) should read two dollar signs in a line %s", (_name, text, formulas) => {
    expect(formulasOf(text)).toEqual(formulas);
  });
});

it("AT-FMR-17 (SC-04) should give the TeX of a formula without the spaces around it", () => {
  expect(rules.formulaAt("a $ x + 1 $ b", 2, " ")).toEqual({ raw: "$ x + 1 $", tex: "x + 1", isDisplay: false });
});

describe("a formula between two lines of its own (5.13.6)", () => {
  const BLOCK = "$$\n1 + \\alpha\n$$";

  it.each([
    ["right under a line of text", `Text:\n${BLOCK}`, "paragraph blockKatex"],
    ["right between two lines of text", `Text:\n${BLOCK}\nmore`, "paragraph blockKatex paragraph"],
    ["under the second line of a paragraph", `a\nb\n${BLOCK}`, "paragraph blockKatex"],
    ["two after each other", `a\n${BLOCK}\nb\n${BLOCK}`, "paragraph blockKatex paragraph blockKatex"],
    ["with a blank line inside", "a\n$$\nx\n\ny\n$$", "paragraph blockKatex"],
    ["with lines that would begin a list, a heading or a quote", "a\n$$\nx\n- y\n# z\n> w\n$$\nb", "paragraph blockKatex paragraph"],
    ["in a list item", "- a\n  $$\n  x\n  $$\n- b", "list(text blockKatex | text)"],
    ["in a numbered item with a line behind it", "1. a\n   $$\n   x\n   $$\n   b\n2. c", "list(text blockKatex text | text)"],
    ["in a quote", "> a\n> $$\n> x\n> $$\n> b", "quote(paragraph blockKatex paragraph)"],
    ["in a list in a quote", "> - a\n>   $$\n>   x\n>   $$", "quote(list(text blockKatex))"],
    ["in a quote in a list", "- > a\n  > $$\n  > x\n  > $$", "list(quote(paragraph blockKatex))"],
  ])("AT-FMR-04 (SC-04) should read a block %s", (_name, text, blocks) => {
    formulasOf(text);
    expect(blocksOf(parser.lexFull(text))).toBe(blocks);
    expect(blocksOf(parser.lexBlocks(text))).toBe(blocks);
  });

  it.each([
    ["no end", "a\n$$\nx", "paragraph"],
    ["no end before other blocks", "a\n$$\nx\n\n- b", "paragraph list(text)"],
    ["other text in the first line", "a $$\nx\n$$", "paragraph"],
    ["other text in the last line", "a\n$$\nx\n$$ b", "paragraph"],
    ["a space behind the first line", "a\n$$ \nx\n$$", "paragraph"],
    ["nothing between the lines", "a\n$$\n$$", "paragraph"],
    ["one dollar sign in each line", "a\n$\nx\n$", "paragraph"],
    ["lines of a code block", "a\n```\n$$\nx\n$$\n```", "paragraph code"],
  ])("AT-FMR-05 (SC-04) should read no block with %s", (_name, text, blocks) => {
    formulasOf(text);
    expect(blocksOf(parser.lexFull(text))).toBe(blocks);
  });

  it.each([
    ["a line of equals signs in the formula", "a\n$$\nx\n=\ny\n$$", "paragraph blockKatex"],
    ["a line of hyphens in the formula", "a\n$$\nx\n---\ny\n$$", "paragraph blockKatex"],
    ["a line of hyphens right behind the formula", "a\n$$\nx\n$$\n---", "paragraph blockKatex hr"],
    ["such a line in a list item", "- a\n  $$\n  x\n  =\n  y\n  $$", "list(text blockKatex)"],
    ["a heading before the formula", "a\n===\n$$\nx\n$$", "heading blockKatex"],
    ["a heading with no end of the formula", "a\n$$\nx\n===", "heading"],
  ])("AT-FMR-06 (SC-04) should not take the formula into a heading: %s", (_name, text, blocks) => {
    formulasOf(text);
    expect(blocksOf(parser.lexFull(text))).toBe(blocks);
  });

  it("AT-FMR-07 (SC-04) should read a block at the start of a text as marked-katex-extension does, for texts of random lines", () => {
    const original = (markedKatex({}).extensions as { level: string; tokenizer: (src: string, tokens: Token[]) => Tokens.Generic | undefined }[]).find(({ level }) => level === "block");
    const LINES = ["$$", "$", "x", "", "\\", "x\\\\", "x\\", " $$", "$$ ", "$$x", "\\$$"];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let blocks = 0;
    for (let round = 0; round < 4000; round++) {
      const text = [["$$", "$"][random(2)], ...Array.from({ length: 1 + random(7) }, () => LINES[random(LINES.length)])].join("\n") + ["", "\n"][random(2)];
      const token = original?.tokenizer(text, []);
      const formula = rules.blockFormulaAt(text, 0);
      expect(formula && [formula.raw, formula.tex, formula.isDisplay], JSON.stringify(text)).toEqual(token ? [token.raw, token.text, token.displayMode] : null);
      if (formula) blocks++;
    }
    expect(blocks).toBeGreaterThan(500);
  });
});

describe("texts of very many dollar signs (5.13.6)", () => {
  const COUNT = 5000;
  const calls = (name: "firstFormulaIn" | "formulaAt" | "blockFormulaAt" | "paragraphStop") => vi.mocked(rules[name]).mock.calls.length;

  it.each([
    ["lines of a name and emphasis", "$HOME *x*\n", 3],
    ["dollar signs between spaces", "$ ", 1],
    ["dollar signs alone", "$", 1],
    ["prices", "$5 *a* ", 3],
  ])("AT-FMR-08 (INV-81 (3)) should look for the first formula of a long paragraph once: %s", (_name, piece) => {
    formulasOf(piece.repeat(COUNT));
    expect(calls("firstFormulaIn")).toBeLessThan(5);
  });

  it("AT-FMR-09 (INV-81 (3)) should look for the end of a block once when the text has none", () => {
    // Why: The backslash before each "$$" keeps it from ending a formula, but not from beginning one.
    expect(formulasOf("a\\\n$$\n\n".repeat(COUNT))).toEqual([]);
    expect(calls("blockFormulaAt")).toBeLessThan(5);
  });

  it("AT-FMR-10 (INV-81 (3)) should measure a paragraph once that headings cut in many pieces", () => {
    formulasOf("a\n# b\n".repeat(COUNT));
    expect(calls("paragraphStop")).toBeLessThan(5);
  });

  it.each([["$", "\\text{$}"], ["", "$\\text{"]])("AT-FMR-16 (INV-142 (4)) should read a line of %j and very many %j in one pass", (first, piece) => {
    const start = performance.now();
    formulasOf(`${first}${piece.repeat(COUNT * 4)} x`);
    expect(performance.now() - start).toBeLessThan(1500); // Why: It takes 0.1 to 0.3 s, and several seconds when each "$" reads the rest of the line.
  });

  it("AT-FMR-11 (INV-81 (3)) should take nothing over from another text of the same length", () => {
    const [one, other] = ["a\nbc\n\n$$\nxy\n$$", "a\nbc\nd\n$$\nx\n$$"];
    expect(one.length).toBe(other.length);
    expect(formulasOf(one)).toEqual(["$$\nxy\n$$"]);
    expect(formulasOf(other)).toEqual(["$$\nx\n$$"]);
    const long = "w ".repeat(600);
    expect(formulasOf(`${long}$a$ b`)).toEqual(["$a$"]);
    expect(formulasOf(`${long}b $c$`)).toEqual(["$c$"]);
  });
});

describe("the formulas between two dollar signs in a line (5.28.6)", () => {
  /** Summary: The function shall return the line with each formula put through mark. */
  const marked = (line: string, mostLength: number, mark: (source: string, tex: string, at: number) => string) => {
    let done = 0;
    const pieces = rules.displayFormulasIn(line, mostLength).map(({ source, tex, at }) => {
      const before = line.slice(done, at);
      done = at + source.length;
      return before + mark(source, tex, at);
    });
    return pieces.join("") + line.slice(done);
  };

  it("AT-FMR-12 (INV-135 (9)) should find in the text of a diagram what the pattern before found, for random lines", () => {
    const PAIR = /\$\$((?:\\.|[^\\]){1,1000}?)\$\$/g;
    const PIECES = ["$$", "$", "\\", "x", " ", "\\$", "}", '"'];
    let seed = 11;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const mark = (source: string, tex: string, at: number) => `<${at}:${tex}:${source.length}>`;
    let found = 0;
    for (let round = 0; round < 20000; round++) {
      const line = Array.from({ length: 1 + random(12) }, () => PIECES[random(PIECES.length)]).join("");
      const now = marked(line, 1000, mark);
      expect(now, line).toBe(line.replace(PAIR, mark));
      if (now !== line) found++;
    }
    expect(found).toBeGreaterThan(1000);
  });

  it("AT-FMR-13 (INV-135 (9)) should leave a formula that is longer than the limit as text", () => {
    const line = `$$${"x".repeat(11)}$$ a $$y$$`;
    expect(marked(line, 10, () => "#")).toBe(`$$${"x".repeat(11)}#y$$`);
    expect(marked(line, 11, () => "#")).toBe("# a #");
  });
});

describe("what the editor asks (INV-52, INV-71)", () => {
  it.each([
    ["", true], [" ", true], ["\u3001", true], ["\u306f", true], ["(", true], ["\n", true],
    ["a", false], ["Z", false], ["5", false], ["$", false],
  ])("AT-FMR-14 (INV-52 (9)) should tell for %j before a formula: %s", (before, canOpen) => {
    expect(rules.canOpenAfter(before)).toBe(canOpen);
  });

  it.each([["$$", "$$"], ["$", "$"], [" $$\t", "$$"], ["$$$", ""], ["$$ x", ""], ["", ""]])("AT-FMR-15 (INV-71 (6)) should tell the delimiter that the line %j holds alone: %j", (line, delimiter) => {
    expect(rules.fenceOf(line)).toBe(delimiter);
  });
});

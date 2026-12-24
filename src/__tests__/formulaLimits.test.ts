import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import katex from "katex";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import { ELEMENTS_ALWAYS, ELEMENTS_PER_CHARACTER, PIECES_ALWAYS, PIECES_PER_CELL, PIECES_PER_CHARACTER, countElements, isTooLarge, limitedMacros } from "../js/formulaLimits.ts";
import { loadSampleLf } from "./helpers/samples.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { KatexOptions } from "katex";

// Spec: INV-138, 5.13.5.

type Expander = { stack: unknown[]; pushTokens: (tokens: unknown[]) => void; countExpansion: (amount: number) => void };
type Macros = KatexOptions["macros"];

const many = (text: string, count: number) => text.repeat(count);
const nine = many("#1", 9);
const letters = (count: number) => `\\def\\a{${many("x", count)}}`;
const limitOf = (tex: string) => PIECES_ALWAYS + PIECES_PER_CHARACTER * tex.length;

/** Why: Without the limit, each of these holds the page for more than a second, or takes all the memory. */
const ENDLESS: [string, string][] = [
  ["a command that doubles its argument", "\\def\\a#1{\\a{#1#1}}\\a x"],
  ["120 characters in three levels", `${letters(40)}\\def\\b{${many("\\a", 10)}}\\def\\c{${many("\\b", 9)}}${many("\\c", 9)}`],
  ["280 characters in three levels", `${letters(200)}\\def\\b{${many("\\a", 10)}}\\def\\c{${many("\\b", 9)}}${many("\\c", 9)}`],
  ["a long text used many times", letters(2000) + many("\\a", 900)],
  ["an argument that grows by nine", `\\def\\b#1{${nine}}\\def\\c#1{\\b{${nine}}}\\def\\d#1{\\c{${nine}}}\\def\\e#1{\\d{${nine}}}\\def\\f#1{\\e{${nine}}}\\f x`],
  ["a long argument used 500 times", `\\def\\g#1{${many("#1", 500)}}\\def\\h#1{\\g{${many("#1", 500)}}}\\h{\\g{x}}\\h{${many("x", 200)}}`],
  ["\\newcommand", `\\newcommand{\\a}{${many("x", 200)}}${many("\\a", 900)}`],
  ["\\gdef", `\\gdef\\a{${many("x", 200)}}${many("\\a", 900)}`],
  ["\\let", `${letters(200)}\\let\\b=\\a${many("\\b", 900)}`],
  ["cells", `\\def\\a{${many("&", 18)}}\\def\\b{${many("\\a", 10)}}\\begin{matrix}${many("\\b", 10)}\\end{matrix}`],
  ["cells in an argument", "\\def\\a#1{#1#1#1#1#1#1#1#1}\\begin{matrix}\\a{\\a{\\a{\\a{&}}}}\\end{matrix}"],
  ["columns times rows", `\\def\\p{${many("&", 100)}}\\def\\q{${many("\\\\", 100)}}\\begin{matrix}${many("\\p", 50)}${many("\\q", 50)}\\end{matrix}`],
];

const twoLevels = (unit: string, count = 5, inner = 5, uses = 8) => `\\def\\a{${many(unit, count)}}\\def\\b{${many("\\a", inner)}}${many("\\b", uses)}`;
/** Why: Each of these gives the page far more elements than it has characters, with commands of its own or without. */
const LARGE: [string, string][] = [
  ["empty cells", `\\begin{matrix}${many("&", 500)}\\end{matrix}`],
  ...["\\sqrt x", "\\overbrace x", "\\underbrace x", "\\oiint ", "\\phase x", "\\cancel x", "\\stackrel xx", "\\binom xx", "x^x"].map((unit): [string, string] => [unit, twoLevels(unit)]),
];
/** Why: Of all formulas that are still drawn, these give the most elements for each character. */
const DENSEST: [string, number, number, number][] = [
  ["\\sqrt x", 3, 5, 7],
  ["x^x", 5, 4, 7],
  ["\\LaTeX ", 2, 4, 8],
  ["\\binom xx", 1, 8, 8],
];

const inBrackets = (levels: number): string => (levels === 0 ? "x" : `\\br{a_{${levels}}+${inBrackets(levels - 1)}}`);
const inFractions = (levels: number): string => (levels === 0 ? "x" : `1+\\cfrac{1}{${inFractions(levels - 1)}}`);
const matrix = (size: number, cell: string) => `\\begin{pmatrix}${many(`${many(`${cell}&`, size - 1)}${cell}\\\\`, size)}\\end{pmatrix}`;

const ORDINARY = [
  "\\def\\R{\\mathbb{R}}\\R^n \\to \\R",
  "\\newcommand{\\vect}[1]{\\mathbf{#1}}\\vect{a}\\cdot\\vect{b}",
  "\\newcommand{\\norm}[2]{\\left\\|#1\\right\\|_{#2}}\\norm{x}{2} + \\norm{y}{\\infty}",
  "\\gdef\\E{\\mathbb{E}}\\E[X] + {\\def\\E{e}\\E} + \\E",
  "\\def\\foo#1#2;{#1+#2}\\foo ab;",
  "\\let\\old=\\alpha \\old + \\def\\x{\\old}\\x",
  "\\edef\\y{ab}\\y\\renewcommand{\\y}{c}\\y",
  "\\providecommand{\\z}{z}\\z",
  `\\newcommand{\\row}[1]{#1 & #1^2 \\\\}\\begin{matrix}${many("\\row{a}", 40)}\\end{matrix}`,
  `\\def\\a{x}\\def\\b{${many("\\a", 10)}}${many("\\b", 80)}`,
  "\\frac{a}{b}+\\sqrt{x}\\neq\\dots",
  `\\newcommand{\\br}[1]{\\left(#1\\right)}${inBrackets(35)}`,
  `\\def\\RR{\\mathbb{R}}\\RR ${inFractions(41)}`,
  `\\def\\s{\\text{${many("word ", 40)}}}${many("\\s\\\\", 9)}`,
  ...[[2, 10], [3, 8], [4, 5], [5, 4]].map(([size, uses]) => `\\def\\M{${matrix(size, "a_{1}")}}${many("\\M+", uses - 1)}\\M`),
  matrix(20, "0"),
];

const draw = (tex: string, macros: Macros, displayMode = false) => katex.renderToString(tex, { ...KATEX_OPTIONS, displayMode, macros });
const drawLimited = (tex: string, displayMode = false) => draw(tex, limitedMacros(KATEX_OPTIONS.macros as object, tex.length) as Macros, displayMode);

/** Summary: The function shall return the formulas of a document, those in fences left out. */
function formulasOf(text: string): string[] {
  const outside = text.replace(/^```[\s\S]*?^```/gm, "");
  return [...outside.matchAll(/\$\$([^$]+)\$\$|\$([^$\n]+)\$/g)].map(([, block, inline]) => (block ?? inline ?? "").trim());
}

/** Summary: The function shall return the app's marked with the formulas of the product. */
function appMarked() {
  const marked = new Marked();
  const math = lazyMath(markedKatex, KATEX_OPTIONS, katex);
  marked.use(math.extension);
  return { marked, math };
}

let inner: Expander; // Why: KaTeX does not export its expander, and hands it to a command that is a function.
let pieces = 0; // Summary: It shall hold how many pieces KaTeX put in place of commands, its own ones and those of the formula.

beforeAll(() => {
  const probe = (expander: Expander) => {
    inner = expander;
    return "";
  };
  katex.renderToString("\\probe x", { macros: { "\\probe": probe as unknown as string } });
});

beforeEach(() => {
  pieces = 0;
  const prototype = Object.getPrototypeOf(inner) as Expander;
  const push = prototype.pushTokens;
  vi.spyOn(prototype, "pushTokens").mockImplementation(function counted(this: Expander, tokens) {
    pieces += tokens.length;
    push.call(this, tokens);
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe("AT-FML a formula that makes very much (INV-138)", () => {
  it.each(ENDLESS)("AT-FML-01 should end %s as KaTeX ends a formula with too many commands, before KaTeX took more pieces than the limit", (_name, tex) => {
    const html = drawLimited(tex);
    expect(pieces).toBeLessThanOrEqual(2 * limitOf(tex)); // Why: The arguments of KaTeX's own commands stand in this number, too.
    const box = document.createElement("div");
    box.innerHTML = html;
    const wrong = box.firstElementChild as HTMLElement;
    const own = document.createElement("div");
    own.innerHTML = draw("\\def\\a{\\a}\\a", {});
    const kept = own.firstElementChild as HTMLElement;
    expect([wrong.className, wrong.style.color, wrong.title]).toEqual([kept.className, kept.style.color, kept.title]);
    expect(wrong.textContent).toBe(tex);
  });

  it("AT-FML-02 should draw a formula up to its limit and none above it", () => {
    const seen = new Set<boolean>();
    for (let uses = 1; uses <= 60; uses++) {
      const tex = letters(99) + many("\\a", uses);
      const isDrawn = !drawLimited(tex).includes("katex-error");
      expect([uses, isDrawn]).toEqual([uses, 99 * uses <= limitOf(tex)]);
      seen.add(isDrawn);
    }
    expect(seen.size).toBe(2);
  });

  it("AT-FML-03 should draw formulas with ordinary commands of their own, and those without, as KaTeX alone does", () => {
    for (const tex of ORDINARY) {
      for (const displayMode of [false, true]) {
        const alone = draw(tex, { ...KATEX_OPTIONS.macros }, displayMode);
        expect(alone).not.toContain("katex-error");
        expect(drawLimited(tex, displayMode)).toBe(alone);
        expect([tex, isTooLarge(countElements(alone), tex.length)]).toEqual([tex, false]);
      }
    }
  });

  it.each([
    ["in a line of text", (tex: string) => `before $${tex}$ behind`],
    ["as a block", (tex: string) => `before\n\n$$\n${tex}\n$$\n\nbehind`],
    ["in a list", (tex: string) => `- before\n- $${tex}$ behind`],
    ["in a table", (tex: string) => `| before | b |\n| - | - |\n| behind | $${tex}$ |`],
  ])("AT-FML-04 should show the source of such a formula %s in red, keep the text of the document, and draw what stands around it", (_name, around) => {
    const [, tex] = ENDLESS[1] as [string, string];
    const { marked, math } = appMarked();
    const preview = document.createElement("div");
    const renderer = new MarkdownRenderer(preview, new MarkedParser(marked), null, new DompurifyDocumentSanitizer(), undefined, math);
    const body = `${around(tex)}\n\nafter $y$\n`;
    const model = MarkdownBlockModel.fromBody(body, (text) => renderer.lex(text));
    renderer.renderBlocks(model);
    expect(model.toBody()).toBe(body);
    expect(console.error).not.toHaveBeenCalled();
    expect([...preview.querySelectorAll(".katex-error")].map((wrong) => wrong.textContent)).toEqual([tex]);
    for (const text of ["before", "behind", "after"]) expect(preview.textContent).toContain(text);
    expect(preview.querySelector(".md-block:last-child .katex")).not.toBeNull();
  });

  it("AT-FML-05 should make for 500 formulas no more pieces than their length allows, and draw each as if it stood alone", () => {
    const { marked } = appMarked();
    const tex = letters(99) + many("\\a", 9);
    const alone = marked.parse(`$${tex}$`) as string;
    expect(alone).not.toContain("katex-error");
    const [, endless] = ENDLESS[1] as [string, string];
    const texts = Array.from({ length: 500 }, (_, i) => (i % 5 === 0 ? tex : endless));
    pieces = 0;
    const html = marked.parse(texts.map((text) => `$${text}$`).join("\n\n")) as string;
    expect(pieces).toBeLessThanOrEqual(texts.reduce((sum, text) => sum + 2 * limitOf(text), 0));
    expect(html.split(alone.trim())).toHaveLength(101);
    expect(html.split('class="katex-error"')).toHaveLength(401);
  });

  it("AT-FML-06 should find in KaTeX the parts that the limit uses", () => {
    // Why: They are not in KaTeX's documentation, so an update may change them, and the limit would then do nothing.
    expect(Array.isArray(inner.stack)).toBe(true);
    expect([typeof inner.pushTokens, typeof inner.countExpansion]).toEqual(["function", "function"]);
    expect(() => inner.countExpansion(Infinity)).toThrow(/Too many expansions/);
    const macros: Record<string, unknown> = {};
    draw("\\gdef\\a#1{#1y}\\a x", macros as Macros);
    const kept = macros["\\a"] as { tokens: { text: string }[]; numArgs: number };
    expect([kept.numArgs, kept.tokens.map(({ text }) => text).join(" ")]).toEqual([1, "y 1 #"]);
    pieces = 0;
    draw("\\def\\a{xyz}\\a\\a", {});
    expect(pieces).toBe(6);
  });

  it("AT-FML-07 should keep the commands of a formula to that formula", () => {
    const { marked } = appMarked();
    const names = Object.keys(KATEX_OPTIONS.macros as object);
    const html = marked.parse("$\\gdef\\mine{z}\\mine$\n\n$\\mine$") as string;
    expect(html).toContain("#cc0000");
    expect(Object.keys(KATEX_OPTIONS.macros as object)).toEqual(names);
  });

  it("AT-FML-08 should count a cell or a row that a command makes as more pieces than a letter", () => {
    const cells = (count: number) => `\\def\\a{${many("&", 10)}}\\begin{matrix}${many("\\a", count / 10)}\\end{matrix}`;
    const most = Math.floor(limitOf(cells(100)) / PIECES_PER_CELL / 10) * 10;
    expect(drawLimited(cells(most))).not.toContain("katex-error");
    expect(drawLimited(cells(most + 50))).toContain("katex-error");
  });

  it.each(LARGE)("AT-FML-09 should show the source of a formula in red in place of too many elements: %s", (_name, tex) => {
    expect(countElements(draw(tex, { ...KATEX_OPTIONS.macros }))).toBeGreaterThan(ELEMENTS_ALWAYS + ELEMENTS_PER_CHARACTER * tex.length);
    const box = document.createElement("div");
    box.innerHTML = appMarked().marked.parse(`before $${tex}$ behind`) as string;
    const wrong = box.querySelector(".katex-error") as HTMLElement;
    expect([wrong.textContent, wrong.style.color, wrong.title]).toEqual([tex, "rgb(204, 0, 0)", ""]);
    expect(box.querySelectorAll("*").length).toBeLessThan(5);
    expect(box.textContent).toContain("behind");
  });

  it("AT-FML-10 should count the elements that the browser makes of the HTML", () => {
    const box = document.createElement("div");
    for (const tex of [...ORDINARY, ...LARGE.map(([, large]) => large), "a<b>c/>d", "\\text{</b>}", "\\frac{a"]) {
      const html = draw(tex, { ...KATEX_OPTIONS.macros });
      box.innerHTML = html;
      expect([tex, countElements(html)]).toEqual([tex, box.querySelectorAll("*").length]);
    }
  });

  it.each(DENSEST)("AT-FML-11 should draw a document of 5,000 characters with the densest formulas of %s with fewer than 170,000 elements", (unit, count, inner, uses) => {
    const tex = `$${twoLevels(unit, count, inner, uses)}$ `;
    const html = appMarked().marked.parse(many(tex, Math.floor(5000 / tex.length))) as string;
    expect(html).not.toContain("katex-error");
    expect(countElements(html)).toBeLessThan(170_000);
  });

  it("AT-FML-12 should draw the formulas of the sample documents with less than half of the elements that they may have", () => {
    const texts = ["sample-data.md", "sample-data-2.md"].flatMap((name) => formulasOf(loadSampleLf(name)));
    expect(texts.length).toBeGreaterThan(10);
    for (const tex of texts) expect([tex, isTooLarge(2 * countElements(drawLimited(tex)), tex.length)]).toEqual([tex, false]);
  });
});

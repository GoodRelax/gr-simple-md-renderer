import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import katex from "katex";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import { CONFIG } from "../js/config.ts";
import { PIECES_ALWAYS, PIECES_PER_CELL, PIECES_PER_CHARACTER, limitedMacros } from "../js/formulaLimits.ts";
import { loadSampleLf } from "./helpers/samples.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { KatexOptions } from "katex";
import { MOST_LEVELS, MOST_MATHML_LEVELS, MOST_NUMERATORS, excessOf, sizeOf } from "../js/formulaSize.ts";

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

const twoLevels = (unit: string) => `\\def\\a{${many(unit, 5)}}\\def\\b{${many("\\a", 5)}}${many("\\b", 8)}`;
/** Why: Each of these gives the page far more elements than it has characters, with commands of its own or without. */
const LARGE: [string, string][] = [
  ...["\\sqrt x", "\\overbrace x", "\\underbrace x", "\\oiint ", "\\phase x", "\\cancel x", "\\stackrel xx", "\\binom xx", "x^x", "\\left(x\\right)"].map((unit): [string, string] => [unit, twoLevels(unit)]),
];
/** Why: Of all formulas that are drawn, the first ones give the most elements for each character; each of the last two gave still more before short formulas got a smaller amount. */
const DENSEST: [string, boolean][] = [
  ["\\def a{x^xx^x}\\def b{aaaaa}bbbbbbbbb", true],
  ["\\def a{\\frac xx\\frac xx}\\def b{aaaaa}bbbbb", true],
  ["\\def a{\\xcancel x\\xcancel x}\\def b{aaa}bbbbbbbbbbbbbb", true],
  ["\\def a{\\phase x}\\def b{aaaa}bbbbbbbbbbbbbbbbbbbb", true],
  ["\\def a#1{\\left(#1\\right)}\\def b#1{a{a{a{#1}}}}b{b{b{x}}}b{b{b{x}}}", true],
  ["\\def\\a#1{#1#1#1#1#1}\\a{\\a{\\a{x^x}}}", false],
  ["\\def a#1{#1#1#1}a{a{a{a{\\phase x}}}}", false],
];

/** Summary: The function shall put a formula into itself again and again, at the place of the X. */
const nested = (form: string, count: number): string => (count === 0 ? "x" : form.replace("X", () => nested(form, count - 1)));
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

/** Why: WebKit takes twice the time for the MathML of each more numerator, whatever stands around it. */
const NUMERATORS = ["\\frac{X}{y}", "\\cfrac{X}{y}", "\\genfrac{}{}{0pt}{}{X}{y}", "\\frac{{X}^2}{y}", "\\frac{\\hat{X}}{y}", "\\frac{a+X}{y}"];

/** Summary: The function shall measure in the page what sizeOf() reads in the HTML. */
function sizeInPage(box: HTMLElement): ReturnType<typeof sizeOf> {
  const ancestorsOf = (element: Element | null): Element[] => (element === null || element === box ? [] : [element, ...ancestorsOf(element.parentElement)]);
  const isNumerator = (element: Element) => element.parentElement?.localName === "mfrac" && element.previousElementSibling === null;
  const all = [...box.querySelectorAll("*")];
  const numerators = all.filter(({ localName }) => localName === "mfrac").map((fraction) => ancestorsOf(fraction).filter(isNumerator).length + 1);
  return { elements: all.length, brackets: box.querySelectorAll(".delimcenter").length, levels: Math.max(...all.map((element) => ancestorsOf(element).length)), numerators: Math.max(0, ...numerators) };
}

const mathMlOf = (html: string) => sizeOf(html.slice(html.indexOf("<semantics>") + "<semantics>".length, html.indexOf("<annotation")));
/** Summary: The function shall return the HTML that the product makes of a formula in a line, without the paragraph around it. */
const drawInPage = (tex: string) => (appMarked().marked.parseInline(`$${tex}$`) as string).trim();

/** Summary: The function shall check that a formula is shown as its source in red, with this reason, and that the text around it stays. */
function expectSource(tex: string, reason: string) {
  const box = document.createElement("div");
  box.innerHTML = appMarked().marked.parse(`before $${tex}$ behind`) as string;
  const wrong = box.querySelector(".katex-error") as HTMLElement;
  expect([wrong.textContent, wrong.style.color, wrong.title]).toEqual([tex, "rgb(204, 0, 0)", reason]);
  expect(box.querySelectorAll("*").length).toBeLessThan(5);
  expect(box.textContent).toMatch(/^before [^]* behind/);
}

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
        expect([tex, excessOf(sizeOf(alone), tex.length)]).toEqual([tex, null]);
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
    expect(excessOf(sizeOf(draw(tex, { ...KATEX_OPTIONS.macros })), tex.length)).toBe("tooLarge");
    expectSource(tex, CONFIG.messages.math.tooLarge);
  });

  it("AT-FML-10 should measure in the HTML what the browser makes of it: the elements, how many stand inside each other, and how many numerators do", () => {
    const box = document.createElement("div");
    for (const tex of [...ORDINARY, ...LARGE.map(([, large]) => large), "a<b>c/>d", "\\text{</b>}", "\\frac{a", ...NUMERATORS.map((form) => nested(form, 3))]) {
      const html = draw(tex, { ...KATEX_OPTIONS.macros });
      box.innerHTML = html;
      expect([tex, sizeOf(html)]).toEqual([tex, sizeInPage(box)]);
    }
  });

  it.each(DENSEST)("AT-FML-11 should give the page fewer than 155,000 elements for 5,000 characters of the densest formulas: %s", (tex, isDrawn) => {
    const html = appMarked().marked.parse(many(`$${tex}$ `, Math.floor(5000 / (tex.length + 3)))) as string;
    expect(html.includes("katex-error")).toBe(!isDrawn);
    expect(sizeOf(html).elements).toBeLessThan(155_000);
  });

  it("AT-FML-12 should draw the formulas of the sample documents with less than half of the elements that they may have", () => {
    const texts = ["sample-data.md", "sample-data-2.md"].flatMap((name) => formulasOf(loadSampleLf(name)));
    expect(texts.length).toBeGreaterThan(10);
    for (const tex of texts) {
      const { elements, brackets, levels, numerators } = sizeOf(drawLimited(tex));
      expect([tex, excessOf({ elements: 2 * elements, brackets: 2 * brackets, levels: 2 * levels, numerators: 2 * numerators }, tex.length)]).toEqual([tex, null]);
    }
  });

  it.each([
    ["many letters", "\\def\\a{xxx}\\a\\a", twoLevels("xxx")],
    ...NUMERATORS.map((form): [string, string, string] => [form, nested(form, MOST_NUMERATORS), nested(form, MOST_NUMERATORS + 1)]),
    ...["\\textcolor{red}{X}", "\\phantom{X}", "\\smash{X}", "\\boxed{X}", "x_{\\textcolor{red}{X}}"].map((form): [string, string, string] => {
      const isLight = (count: number) => mathMlOf(draw(nested(form, count), {})).levels <= MOST_MATHML_LEVELS;
      const most = Array.from({ length: MOST_MATHML_LEVELS }, (_, i) => i + 1).findLast(isLight) as number;
      return [form, nested(form, most), nested(form, most + 1)];
    }),
  ])("AT-FML-13 should draw %s far inside itself, and many letters, as before, with the source in place of the large MathML", (_form, light, deep) => {
    expect(drawInPage(light)).toBe(draw(light, {}));
    const [before, after] = [draw(deep, {}), drawInPage(deep)].map((html) => {
      const box = document.createElement("div");
      box.innerHTML = html;
      return box;
    });
    expect(after.querySelector(".katex-html")?.outerHTML).toBe(before.querySelector(".katex-html")?.outerHTML);
    expect(after.querySelector("annotation")?.textContent).toBe(deep);
    expect(after.querySelector("semantics")?.firstElementChild?.outerHTML).toBe(`<mtext>${deep}</mtext>`);
  });

  it.each(["\\smash{X}", "\\boxed{X}", "\\sqrt{X}", "x^{X}", "1+\\cfrac{1}{X}"])("AT-FML-14 should draw %s inside itself down to the limit of the levels, and show the source and the reason of one below it", (form) => {
    const levelsOf = (count: number) => sizeOf(draw(nested(form, count), {})).levels;
    const perForm = (levelsOf(12) - levelsOf(8)) / 4;
    const most = Math.floor((MOST_LEVELS - levelsOf(8)) / perForm) + 8;
    expect(appMarked().marked.parse(`$${nested(form, most)}$`)).not.toContain("katex-error");
    expectSource(nested(form, most + 1), CONFIG.messages.math.tooDeep);
  });

  it.each([
    ["with a command that makes too much", ENDLESS[1][1], "tooLarge"],
    ["with a command that uses itself", "\\def\\a{\\a}\\a", "tooLarge"],
    ["with 1,001 commands of KaTeX that stand for others", many("\\ne", 1001), "tooLarge"],
    ["with so many braces that KaTeX uses up the stack", `${many("{", 50_000)}x${many("}", 50_000)}`, "tooDeep"],
  ] as const)("AT-FML-15 should give the reason in the words of GRSMD for a formula %s", (_name, tex, reason) => {
    expectSource(tex, CONFIG.messages.math[reason]);
  });

  it("AT-FML-16 should keep the reason that KaTeX gives for a wrong formula, and that of another error", () => {
    expect(drawInPage("\\frac{a")).toContain('title="ParseError: KaTeX parse error: ');
    const marked = new Marked();
    const failing = () => {
      throw new TypeError("no such part");
    };
    marked.use(lazyMath(markedKatex, KATEX_OPTIONS, { renderToString: failing }).extension);
    expect(marked.parse("$x$")).toContain('title="TypeError: no such part"');
  });
});

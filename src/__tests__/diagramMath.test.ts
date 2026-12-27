import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { tableMeasurer } from "@mermaid-js/core/text";
import { treeWriter, translate } from "@mermaid-js/core/svg";
import { createMermaid } from "mermaid";
import katex from "katex";
import DompurifyDiagramSanitizer from "../js/classes/DompurifyDiagramSanitizer.ts";
import MermaidDrawer from "../js/classes/MermaidDrawer.ts";
import DiagramMath from "../js/lazy/diagramMath.ts";
import { brotliDecode } from "../js/brotli.ts";
import { markFormulas, withSources } from "../js/diagramFormulaMarks.ts";
import { READ_CLASSES, layOutFormula, workBudget } from "../js/formulaLayout.ts";
import { readGlyphs } from "../js/glyphFont.ts";
import { katexFont } from "../js/katexFonts.ts";
import { formulaTree } from "../js/lazyMath.ts";
import { drawMarkedLabels } from "../js/lazy/markedLabels.ts";
import { openMermaid } from "../js/lazy/openMermaid.ts";
import { COMPARED_FORMULAS } from "./helpers/comparedFormulas.ts";
import { DIAGRAMS_WITH, KINDS_WITHOUT_FORMULAS, NAMES_WITH } from "./helpers/formulaDiagrams.ts";
import { imagePartsOf } from "./helpers/consentParts.ts";
import type { KatexLike } from "../js/lazyMath.ts";
import type { FormulaPort, MermaidLibrary } from "../js/libraryPorts.ts";

// Spec: 5.28.6, INV-135 (9).

const DIST = resolve(import.meta.dirname, "../../node_modules/katex/dist");
const FACES = ["AMS-Regular", "Caligraphic-Bold", "Caligraphic-Regular", "Fraktur-Bold", "Fraktur-Regular", "Main-Bold", "Main-BoldItalic", "Main-Italic", "Main-Regular", "Math-BoldItalic", "Math-Italic", "SansSerif-Bold", "SansSerif-Italic", "SansSerif-Regular", "Script-Regular", "Size1-Regular", "Size2-Regular", "Size3-Regular", "Size4-Regular", "Typewriter-Regular"];
const fontOf = (face: string) => new Uint8Array(readFileSync(`${DIST}/fonts/KaTeX_${face}.woff2`));
const treeOf = (tex: string, wrongColor: string, isDisplay = true) => formulaTree(katex as unknown as KatexLike, tex, wrongColor, isDisplay);
const PORT: FormulaPort = { treeOf, fontOf };
const many = (text: string, count: number) => text.repeat(count);
const nested = (open: string, inside: string, count: number) => `${many(open, count)}${inside}${many("}", count)}`;
/** Summary: The function shall return a short digest of numbers and names, with the numbers rounded so that the last bits of a sum do not count. */
function digestOf(value: unknown): string {
  const rounded = JSON.stringify(value, (_key, part) => (typeof part === "number" ? Number(part.toFixed(3)) + 0 : part));
  return createHash("sha256").update(rounded).digest("hex").slice(0, 12);
}
const node = (tex: string) => `flowchart LR\n  A["$$${tex}$$"] --> B`;

/** Summary: The table shall hold the digest of the glyphs of each font of KaTeX 0.18.11. */
const GLYPH_DIGESTS: Record<string, string> = {
  "AMS-Regular": "a9c3caad5546",
  "Caligraphic-Bold": "0e444d956ca2",
  "Caligraphic-Regular": "361d8b4df3c4",
  "Fraktur-Bold": "125bb224b8a9",
  "Fraktur-Regular": "b292dc519e92",
  "Main-Bold": "57cc159cbdfe",
  "Main-BoldItalic": "5c20e068ee43",
  "Main-Italic": "6dea96f7a394",
  "Main-Regular": "a62a33817924",
  "Math-BoldItalic": "e97838143924",
  "Math-Italic": "2d3f511fd311",
  "SansSerif-Bold": "e1c8dc9196f7",
  "SansSerif-Italic": "ddd73ac182a5",
  "SansSerif-Regular": "da1cd26d1607",
  "Script-Regular": "cd4c831a2866",
  "Size1-Regular": "8ad224e555bf",
  "Size2-Regular": "9d34ed52f0f4",
  "Size3-Regular": "5c18e754ba19",
  "Size4-Regular": "215d9fe2c218",
  "Typewriter-Regular": "1838edacc7d0",
};

describe("AT-DGM the fonts of the formulas (5.28.6)", () => {
  // Why: The reader refuses what KaTeX's fonts of today do not use, so an update of KaTeX that uses it turns this red.
  it.each(FACES)("AT-DGM-01 should read every glyph of %s: a width and outlines inside the font's box", (face) => {
    const glyphs = readGlyphs(fontOf(face));
    expect(glyphs.size).toBeGreaterThan(20);
    for (const { width, contours } of glyphs.values()) {
      expect(width).toBeGreaterThanOrEqual(0);
      for (const [x, y] of contours.flat()) expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(5000);
    }
  });

  // Why: These digests were taken from the reader whose 2,195 glyphs were compared with KaTeX's .ttf files without a difference (5.28.6).
  it("AT-DGM-18 should read each font as when its glyphs were compared with those of another format", () => {
    const digests = Object.fromEntries(FACES.map((face) => [face, digestOf([...readGlyphs(fontOf(face))])]));
    expect(digests).toEqual(GLYPH_DIGESTS);
  });

  it("AT-DGM-02 should decompress the outlines of a font as Node does", () => {
    const font = fontOf("Main-Regular");
    const size = new DataView(font.buffer, font.byteOffset).getUint32(20);
    const wholeFrom = (start: number) => {
      try {
        return brotliDecompressSync(font.subarray(start, start + size));
      } catch {
        return new Uint8Array();
      }
    };
    // Why: The data stands behind a table of unknown length, and some other place can read as a short stream too.
    const start = Array.from({ length: 111 }, (_, i) => 49 + i).find((at) => wholeFrom(at).length >= 30_000) as number;
    expect(Buffer.from(brotliDecode(font.subarray(start), 30_000)).equals(wholeFrom(start).subarray(0, 30_000))).toBe(true);
    // Why: Past the end of the data all bits read as 0, and a length of 0 without an end is a loop without one.
    expect(() => brotliDecode(font.subarray(start, start + 1000), 30_000)).toThrow();
    expect(() => brotliDecode(new Uint8Array(4), 30_000)).toThrow();
  });

  it("AT-DGM-03 should take a font out of the style sheets of the page by its family, weight and slant, and say which one is missing", () => {
    // Why: jsdom drops the src of a font face, so these stand in for the rules of the page.
    const rule = (values: Record<string, string>) => ({ style: { getPropertyValue: (name: string) => values[name] ?? "" } });
    const face = (family: string, style: string, weight: string, text: string) => rule({ "font-family": family, "font-style": style, "font-weight": weight, src: `url(data:font/woff2;base64,${btoa(text)}) format("woff2")` });
    // Why: A style sheet that an extension of the browser adds from another origin refuses to show its rules.
    const closed = {
      /** @throws {Error} always */
      get cssRules() {
        throw new Error("SecurityError");
      },
    };
    const sheets = [closed, { cssRules: [rule({ color: "red" }), {}] }, { cssRules: [face("KaTeX_Main", "normal", "700", "bold"), face("KaTeX_Main", "italic", "400", "italic"), face('"KaTeX_Main"', "normal", "400", "plain"), face("KaTeX_Math", "italic", "bold", "math")] }];
    const textOf = (name: string) => String.fromCharCode(...katexFont(sheets as unknown as CSSStyleSheet[], name));
    expect(["Main-Regular", "Main-Bold", "Main-Italic", "Math-BoldItalic"].map(textOf)).toEqual(["plain", "bold", "italic", "math"]);
    expect(() => textOf("Main-BoldItalic")).toThrow("Main-BoldItalic");
  });
});

/** Summary: The table shall hold the width, the height, the depth, the number and the digest of the shapes of formulas whose pictures were compared with those of KaTeX's page in three browsers (5.28.6). */
const SIZES: [string, number, number, number, number, string][] = [
  ["\\sqrt{x^2+y^2}", 4.120, 1.007, 0.233, 6, "af6ef84097a4"],
  ["\\sqrt[3]{\\frac{a}{b}}", 1.741, 1.545, 0.895, 5, "f4dbf931ade8"],
  ["\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}", 3.521, 1.450, 0.950, 6, "26f102590494"],
  ["\\begin{cases} x & x>0 \\\\ -x & \\text{otherwise} \\end{cases}", 7.395, 1.750, 1.250, 16, "303f7e4c5190"],
  ["\\overbrace{a+b+c}^{n}\\;\\underbrace{x+y+z}_{m}", 8.332, 1.844, 1.344, 18, "5e250c8dba6b"],
  ["\\left\\{\\begin{array}{c|c:c} 1&2&3\\\\ \\hline 4&5&6\\\\ \\hdashline 7&8&9\\end{array}\\right\\}", 6.278, 2.050, 1.550, 23, "ec9d6536f04e"],
  ["\\xrightarrow[under]{over}\\;\\xleftarrow{abc}\\;\\xRightarrow{ab}\\;\\xleftrightarrow{abc}", 8.329, 1.127, 0.608, 22, "388a1869066f"],
  ["\\cancel{x}\\;\\bcancel{abc}\\;\\xcancel{y+z}\\;\\sout{abc}", 6.445, 0.694, 0.194, 15, "53c86504da46"],
  ["\\boxed{E=mc^2}\\;\\fbox{ab}\\;\\colorbox{yellow}{hi}\\;\\fcolorbox{red}{aqua}{ab}", 10.020, 1.204, 0.340, 16, "5e07f60fbfab"],
  ["\\left[\\left\\lfloor\\left\\lceil\\left|\\left\\|\\frac{\\frac{a}{b}}{\\frac{\\frac{c}{d}}{e}}\\right\\|\\right|\\right\\rceil\\right\\rfloor\\right]", 6.480, 1.750, 1.270, 19, "25bd3d51e70f"],
  ["f'(x)\\;f''\\;x_i^j\\;x_{i_{j_k}}^{a^{b^c}}", 6.530, 1.132, 0.522, 18, "6019c07f2e3a"],
  ["\\begin{CD} A @>a>> B \\\\ @VbVV @AAcA \\\\ C @= D \\end{CD}", 5.642, 3.549, 1.756, 15, "842de0cd1c62"],
  ["E = mc^2 \\tag{1}", 7.118, 0.864, 0.250, 8, "8435354a2fe4"],
  ["\\overgroup{AB}\\undergroup{CD}\\overlinesegment{EF}\\Overrightarrow{GH}\\overleftharpoon{IJ}", 7.647, 1.243, 0.342, 18, "8e3811c5ada5"],
  ["\\text{\\textbf{bold} \\textit{it} \\textsf{sf} \\texttt{tt}}", 5.300, 0.694, 0.000, 10, "e16413e58313"],
];

/** Why: These classes place what KaTeX's own heights place here, or KaTeX makes them only for its page. */
const LEFT_OUT = [
  "delimcenter", "fleqn", "fontsize-ensurer", "hide-tail", "katex", "katex-base", "katex-display", "katex-inner",
  "katex-mathml", "katex-overlay", "katex-overline", "katex-sizing", "katex-smash", "katex-thinbox", "katex-underline", "katex-vbox",
  "katex-version", "leqno", "mml-eqn-num", "mover", "mspace", "mtable", "mtr-glue", "mult",
  "munder", "op-symbol", "sqrt", "vlist-t2",
];

describe("AT-DGM the layout of a formula (5.28.6)", () => {
  it.each(SIZES)("AT-DGM-04 should lay out %s as large as before, with the same shapes at the same places", (tex, width, height, depth, count, digest) => {
    const cache = new Map(FACES.map((face) => [face, readGlyphs(fontOf(face))]));
    const drawn = layOutFormula(treeOf(tex, "#cc0000"), { glyphs: (face) => cache.get(face) as ReturnType<typeof readGlyphs>, widthOf: (text) => text.length });
    expect([drawn.width, drawn.height, drawn.depth].map((value) => value.toFixed(3))).toEqual([width, height, depth].map((value) => value.toFixed(3)));
    expect(drawn.shapes).toHaveLength(count);
    expect(digestOf(drawn.shapes)).toBe(digest);
  });

  it("AT-DGM-31 should put every shape of the formulas that were compared with KaTeX's page where it was then", () => {
    const cache = new Map(FACES.map((face) => [face, readGlyphs(fontOf(face))]));
    const letters = { glyphs: (face: string) => cache.get(face) as ReturnType<typeof readGlyphs>, widthOf: (text: string) => text.length };
    const drawn = COMPARED_FORMULAS.map(([tex]) => [tex, digestOf(layOutFormula(treeOf(tex, "#cc0000"), letters).shapes)]);
    expect(drawn).toEqual(COMPARED_FORMULAS);
  });

  it("AT-DGM-32 should turn a mirrored letter round in its own room", () => {
    const glyphs = readGlyphs(fontOf("Main-Regular"));
    const pointsOf = (tex: string) => {
      const { shapes, width } = layOutFormula(treeOf(tex, "#cc0000"), { glyphs: () => glyphs, widthOf: () => 0 });
      const steps = shapes.flatMap((shape) => (shape.kind === "outline" ? shape.steps : []));
      return { width, lefts: steps.flatMap(({ points }) => points.filter((_, index) => index % 2 === 0)) };
    };
    const [plain, turned] = [pointsOf("\\text{L}"), pointsOf("\\reflectbox{L}")];
    expect(turned.width).toBeCloseTo(plain.width, 6);
    expect(turned.lefts.map((x) => x.toFixed(4))).toEqual(plain.lefts.map((x) => (plain.width - x).toFixed(4)));
  });

  it("AT-DGM-05 should know every class of KaTeX's style sheet", () => {
    const rules = readFileSync(`${DIST}/katex.min.css`, "utf8").replace(/@font-face\{[^}]*\}/g, "").replace(/\{[^}]*\}/g, " ");
    const classes = new Set([...rules.matchAll(/\.([a-zA-Z][\w-]*)/g)].map(([, name]) => name));
    const isSize = (name: string) => /^(reset-)?size\d+$/.test(name);
    expect(classes.size).toBeGreaterThan(80);
    expect([...classes].filter((name) => !isSize(name) && !READ_CLASSES.includes(name) && !LEFT_OUT.includes(name))).toEqual([]);
    expect(LEFT_OUT.filter((name) => !classes.has(name) || READ_CLASSES.includes(name))).toEqual([]);
  });
});

describe("AT-DGM the work of a formula (5.28.6, INV-135 (9))", () => {
  it("AT-DGM-16 should stop at the limit, and tell the outer count of the work", () => {
    const outer = vi.fn();
    const spend = workBudget(10, outer);
    spend(4);
    spend(6);
    expect(() => spend(1)).toThrow("too much work");
    expect(outer.mock.calls).toEqual([[4], [6], [1]]);
  });

  // Why: A part that shows nothing leaves no shape, so counting the shapes would let it run for minutes.
  it("AT-DGM-17 should count the work of a part that shows nothing, and that of a formula from documents far below the limit", () => {
    const cache = new Map(FACES.map((face) => [face, readGlyphs(fontOf(face))]));
    const letters = { glyphs: (face: string) => cache.get(face) as ReturnType<typeof readGlyphs>, widthOf: (text: string) => text.length };
    /** @purity semi-pure-mutable */
    const workOf = (tex: string) => {
      const spend = vi.fn();
      layOutFormula(treeOf(tex, "#cc0000"), letters, spend);
      return spend.mock.calls.reduce((sum, [amount]) => sum + amount, 0);
    };
    expect(workOf(nested("\\pmb{", "\\phantom{x}", 7))).toBeGreaterThan(1.9 * workOf(nested("\\pmb{", "\\phantom{x}", 6)));
    for (const [tex] of SIZES) expect(workOf(tex)).toBeLessThan(5000);
  });
});

describe("AT-DGM formulas in the labels of a diagram (5.28.6, INV-135 (9))", () => {
  let mermaid: MermaidLibrary;
  const placeholders = () => imagePartsOf(document.createElement("div")).placeholders;
  const open = (load: (() => Promise<FormulaPort>) | null = async () => PORT) => new MermaidDrawer(mermaid, new DompurifyDiagramSanitizer(), placeholders(), load);
  const draw = (source: string, theme = "light") => open().draw(source, document.createElement("div"), 800, theme);
  const svgOf = async (source: string, theme?: string) => ((await draw(source, theme)).content as DocumentFragment).firstElementChild as SVGSVGElement;
  const boxWidth = (svg: Element) => Number(svg.getAttribute("viewBox")?.split(" ")[2]);

  /** Summary: The function shall check that a drawing shows the source of its formula in red and the rest of the diagram. */
  function expectSource({ content, error }: { content: DocumentFragment | null; error?: unknown }) {
    expect(error).toBeUndefined();
    const texts = [...(content as DocumentFragment).querySelectorAll('[role="math"] text')];
    expect(texts.length).toBeGreaterThan(0);
    expect(new Set(texts.map((text) => text.getAttribute("fill")))).toEqual(new Set(["#e5484d"]));
    expect(content?.textContent).toContain("B");
  }

  beforeAll(async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    mermaid = openMermaid();
    await mermaid.ready;
  });

  afterEach(() => mermaid.useFormulas(PORT));

  it("AT-DGM-06 should show the source of a formula in red and draw the diagram when KaTeX cannot run", async () => {
    const broken = { ...PORT, treeOf: () => expect.unreachable("no KaTeX") };
    mermaid.useFormulas(broken);
    const drawer = open(() => Promise.reject(new Error("no KaTeX")));
    expectSource(await drawer.draw(node("x"), document.createElement("div"), 800, "light"));
    expectSource(drawer.draw(node("x"), document.createElement("div"), 800, "light") as Awaited<ReturnType<typeof draw>>);
  });

  it.each([
    ["a node", node("\\frac{a}{b}")],
    ["an edge", 'flowchart LR\n  A -->|"$$\\frac{a}{b}$$"| B'],
    ["a message", "sequenceDiagram\n  A->>B: $$\\frac{a}{b}$$"],
    ["a state", "stateDiagram-v2\n  s1: Low $$\\frac{a}{b}$$"],
    ["a class", "classDiagram\n  A --> B : $$\\frac{a}{b}$$"],
  ])("AT-DGM-07 should draw the formula of %s as shapes, with its source as the name for a screen reader", async (_name, source) => {
    const svg = await svgOf(source);
    const formula = svg.querySelector('[role="math"]') as Element;
    expect(formula.getAttribute("aria-label")).toBe("\\frac{a}{b}");
    expect(formula.querySelectorAll("path").length).toBeGreaterThan(0);
    expect(svg.textContent).not.toContain("$$");
    expect(svg.querySelector("foreignObject, style, image, a")).toBeNull();
  });

  it("AT-DGM-08 should make the box as wide as the formula needs", async () => {
    const [short, long] = [await svgOf(node("x")), await svgOf(node("a+b+c+d+e+f+g+h+i+j+k+l+m"))];
    expect(boxWidth(long)).toBeGreaterThan(boxWidth(short) + 100);
  });

  it("AT-DGM-09 should give the shapes no color of their own, so that they take the label's in both themes", async () => {
    for (const theme of ["light", "dark"]) {
      const svg = await svgOf(node("x+\\textcolor{red}{y}"), theme);
      const fills = [...svg.querySelectorAll('[role="math"] path')].map((path) => path.getAttribute("fill"));
      expect(fills).toEqual([null, "red"]);
      expect(svg.querySelector('[role="math"]')?.closest("[fill]")?.getAttribute("fill")).toMatch(/^#/);
    }
  });

  it.each([
    ["wrong", "\\frac{a"],
    ["too long", many("x+", 600)],
    ["one with endless commands", "\\def\\a#1{\\a{#1#1}}\\a x"],
    ["one with too many parts", `\\def\\a{${many("\\overbrace x", 5)}}\\def\\b{${many("\\a", 5)}}${many("\\b", 12)}`],
    ["one nested too deeply", `${many("\\sqrt{", 60)}x${many("}", 60)}`],
    ["very wide", many("\\rule{49em}{1em}", 5)],
    ["one that draws nothing a million times", nested("\\pmb{", "\\phantom{x}", 20)],
    ["one that draws an empty part a million times", nested("\\pmb{", "", 26)],
    ["one that draws a space a million times", nested("\\pmb{", "\\ ", 26)],
    ["one with 200 dashed lines", `\\begin{array}{${many(":", 200)}}x${many("\\\\x", 20)}\\end{array}`],
    ["narrower than nothing", "\\!"],
    ["narrower than nothing with a letter", "\\hspace{-50em}x"],
    ["a line of a negative width", "\\rule{-50em}{1em}"],
  ])("AT-DGM-10 should show the source of a formula that is %s in red and draw the rest of the diagram", async (_name, tex) => {
    expectSource(await draw(node(tex)));
  });

  it("AT-DGM-11 should show the source of the formulas that come after 5,000 characters of formulas in one drawing", async () => {
    const lines = Array.from({ length: 7 }, (_, i) => `  N${i}["$$${i}${many("{}", 450)}$$"]`);
    const { content } = await draw(["flowchart LR", ...lines].join("\n"));
    const areShapes = [...(content as DocumentFragment).querySelectorAll('[role="math"]')].map((formula) => formula.querySelector("text") === null);
    expect(areShapes.filter(Boolean)).toHaveLength(5);
    expect(areShapes).toHaveLength(7);
    expect((await svgOf(node("x"))).querySelector('[role="math"] text')).toBeNull();
  });

  /** @purity non-pure */
  const areDrawn = async (source: string) => [...(await svgOf(source)).querySelectorAll('[role="math"]')].map((formula) => formula.querySelector("text") === null);
  const flowchartOf = (formulas: string[]) => ["flowchart LR", ...formulas.map((tex, i) => `  N${i}["$$${tex}$$"]`)].join("\n");
  const messagesOf = (formulas: string[]) => ["sequenceDiagram", ...formulas.map((tex) => `  A->>B: $$${tex}$$`)].join("\n");
  const sums = (count: number) => Array.from({ length: count }, (_, i) => `${i}${many("+x", 45)}`);

  // Why: Mermaid asks twice for the formula of a message, and draws the box of a participant twice.
  it("AT-DGM-14 should count the formula of a message once, as that of a node", async () => {
    for (const sourceOf of [flowchartOf, messagesOf]) {
      expect(await areDrawn(sourceOf(sums(30)))).toEqual(Array(30).fill(true));
      const areAllDrawn = await areDrawn(sourceOf(sums(50)));
      expect(areAllDrawn.slice(0, 32)).not.toContain(false);
      expect(areAllDrawn.slice(-5)).not.toContain(true);
      const same = await areDrawn(sourceOf(Array(50).fill(sums(1)[0])));
      expect(same.filter(Boolean).length).toBe(areAllDrawn.filter(Boolean).length);
    }
    const people = await areDrawn(["sequenceDiagram", ...sums(30).map((tex, i) => `  participant P${i} as $$${tex}$$`), "  P0->>P1: x"].join("\n"));
    expect(people.filter(Boolean).length).toBeLessThanOrEqual(42);
    expect(people.filter(Boolean).length).toBeGreaterThan(30);
  });

  it("AT-DGM-46 should count the name of a participant that has no line of its own twice", async () => {
    const people = await areDrawn(["sequenceDiagram", ...sums(30).map((tex) => `  A->>$$${tex}$$: x`)].join("\n"));
    expect(people.filter(Boolean).length).toBeLessThanOrEqual(42);
    expect(people.filter(Boolean).length).toBeGreaterThan(30);
  });

  it("AT-DGM-55 should let the commands of a formula in a diagram add 3,000 pieces at most, however long the formula is", async () => {
    const formulaOf = (uses: number) => `\\def\\a{${many("\\relax ", 100)}}${many("\\a", uses)} x`.padEnd(900, " ");
    expect(await areDrawn(node(formulaOf(29)))).toEqual([true]);
    expect(await areDrawn(node(formulaOf(31)))).toEqual([false]);
  });

  it("AT-DGM-49 should draw 80 different formulas with letters that KaTeX lacks, which are laid out once more for the font of the diagram", async () => {
    const formulas = Array.from({ length: 80 }, (_, i) => `x_{${i}} = \\frac{a+b}{c} + \\text{\u5024\u306e\u5408\u8a08} + \\sqrt{y}+z`);
    expect(formulas.join("").length).toBeGreaterThan(3500);
    // Why: Formulas of small letters take the most work for their length, and laying them out twice must not turn the last ones red.
    formulas.push(...Array.from({ length: 80 }, (_, i) => `\\text{\u5024}=${many("ab+", 12)}c_{${i}}`));
    for (const [from, count] of [[0, 60], [0, 80], [80, 60], [80, 80]]) {
      const svg = await svgOf(["timeline", ...formulas.slice(from, from + count).map((tex, i) => ` ${i} : $$${tex}$$`)].join("\n"));
      expect(svg.querySelectorAll('[role="math"]')).toHaveLength(count);
      expect(svg.querySelectorAll('[fill="#e5484d"]')).toHaveLength(0);
    }
  });

  it("AT-DGM-15 should draw the other formulas and the diagram when a formula takes too much work, and count anew in the next drawing", async () => {
    const heavy = nested("\\pmb{", "x", 11);
    expect(await areDrawn(flowchartOf([heavy, "x"]))).toEqual([false, true]);
    expect(await areDrawn(flowchartOf([heavy, heavy, "x"]))).toEqual([false, false, expect.any(Boolean)]);
    expect(await areDrawn(node("x"))).toEqual([true]);
  });

  it.each([
    "\\href{https://evil.example/a}{x}",
    "\\url{https://evil.example/a}",
    "\\includegraphics{https://evil.example/a.png}",
    "\\htmlClass{grsmd-x}{y}",
    "\\htmlId{grsmd-x}{y}",
    "\\htmlStyle{background:url(https://evil.example)}{y}",
    "\\htmlData{a=b}{y}",
    "\\text{<img src=x onerror=alert(1)>}",
  ])("AT-DGM-12 should make of %s nothing but shapes", async (tex) => {
    const svg = await svgOf(node(tex));
    const parts = [svg.querySelector('[role="math"]') as Element, ...svg.querySelectorAll('[role="math"] *')];
    expect(new Set(parts.map((part) => part.localName))).toEqual(new Set(["g", "path"]));
    for (const { name } of parts.flatMap((part) => [...part.attributes])) expect(["role", "aria-label", "d", "fill"]).toContain(name);
  });

  /** Summary: The function shall return the formulas of a drawing by their source, and the text around them. */
  async function partsOf(source: string) {
    const svg = await svgOf(source);
    const formulas = [...svg.querySelectorAll('[role="math"]')];
    const isDrawn = (formula: Element) => formula.querySelector("path") !== null && formula.querySelector("text") === null;
    return { svg, sources: formulas.map((formula) => formula.getAttribute("aria-label")), areDrawn: formulas.every(isDrawn), text: svg.textContent ?? "" };
  }
  const X = "$$x^2$$";
  const TITLE = `---\ntitle: T ${X}\n---\n`;

  const WORD = "qzq";
  const WIDE = { formula: "$$\\sum_{i=1}^{n} x_i + \\sum_{i=1}^{n} y_i + abc$$", word: "m".repeat(19) };
  const TITLED = ["flowchart-v2", "classDiagram", "stateDiagram", "er", "requirement", "gitGraph"];

  it("AT-DGM-34 should have a diagram for the test of each kind that mermaid knows", () => {
    const kinds = createMermaid().getRegisteredDiagramsMetadata().map(({ id }) => id);
    expect([...Object.keys(DIAGRAMS_WITH), ...KINDS_WITHOUT_FORMULAS].sort()).toEqual([...kinds].sort());
    for (const [kind, make] of Object.entries(DIAGRAMS_WITH)) expect([kind, createMermaid().detectType(make(WORD))]).toEqual([kind, kind]);
  });

  // Why: The owner does not accept "$$x^2$$" in a picture. A word in the same places tells how many labels the kind draws.
  it.each(Object.keys(DIAGRAMS_WITH))("AT-DGM-19 should draw a formula in each label of the kind %s, and leave no mark and no source in its text", async (kind) => {
    const make = DIAGRAMS_WITH[kind];
    const { sources, areDrawn, text } = await partsOf(make(X));
    const labels = [...(await svgOf(make(WORD))).querySelectorAll("text")].map((label) => label.textContent ?? "");
    const labelCount = labels.join(" ").split(WORD).length - 1;
    expect(labelCount).toBeGreaterThan(0);
    expect(sources).toEqual(Array(labelCount).fill("x^2"));
    expect(areDrawn).toBe(true);
    expect(text).not.toMatch(/[\uE000\uE001]/);
  });

  it.each(TITLED)("AT-DGM-42 should draw a formula in the title above the kind %s", async (kind) => {
    const { sources, areDrawn, text } = await partsOf(`${TITLE}${DIAGRAMS_WITH[kind]("word")}`);
    expect(sources).toEqual(["x^2"]);
    expect(areDrawn).toBe(true);
    expect(text).not.toMatch(/\$\$|[\uE000\uE001]/);
  });

  // Why: Mermaid measures the labels of some kinds, and all titles, as text with the mark in it. No list says which, so every mark must be as wide as its formula.
  it("AT-DGM-35 should make each mark as wide as its formula", () => {
    const math = new DiagramMath();
    math.useFormulas(PORT);
    const font = { family: "Arial", size: 1, weight: 400 };
    const letters = { glyphs: (face: string) => readGlyphs(fontOf(face)), widthOf: (text: string) => tableMeasurer.width(text, font, 0) };
    for (const tex of ["x", "MMMMMMMMMM", "\\text{\u6f22\u5b57}y", ...COMPARED_FORMULAS.slice(0, 20).map(([compared]) => compared)]) {
      const mark = /\uE000[^\uE001]*\uE001/.exec(math.startDrawing(`flowchart LR\n A["$$${tex}$$"]`, 50_000))?.[0] as string;
      const width = layOutFormula(treeOf(tex, "#e5484d"), letters).width * 1.5;
      const least = tableMeasurer.width("\uE0000\uE001", font, 0);
      expect(Math.abs(tableMeasurer.width(mark, font, 0) - Math.max(width, least))).toBeLessThan(0.12);
    }
  });

  it.each(["gitGraph", "zenuml", "treeView", "railroad", "railroadEbnf", "railroadAbnf", "railroadPeg", "eventmodeling"])("AT-DGM-43 should make nearly as much room for a wide formula as for a word in the kind %s", async (kind) => {
    const make = DIAGRAMS_WITH[kind];
    const [narrow, wide, word] = [await svgOf(make("m")), await svgOf(make(WIDE.formula)), await svgOf(make(WIDE.word))].map(boxWidth);
    expect((wide - narrow) / (word - narrow)).toBeGreaterThan(0.7);
  });

  it.each(Object.keys(NAMES_WITH))("AT-DGM-36 should keep %s with a formula in its name one and the same", async (name) => {
    const make = NAMES_WITH[name];
    // Why: A second box, line or point stands in the picture for each name that is taken for another one.
    const shapesOf = async (text: string) => {
      const svg = await svgOf(make(text));
      return ["rect", "circle", "ellipse", "line", "polygon"].map((tag) => `${tag} ${svg.querySelectorAll(tag).length}`);
    };
    expect(await shapesOf(X)).toEqual(await shapesOf(WORD));
  });

  it("AT-DGM-37 should leave room between a tall formula and the arrow under it", async () => {
    const svg = await svgOf("sequenceDiagram\n A->>B: $$\\frac{a}{b}$$");
    const formula = svg.querySelector('[role="math"]') as Element;
    const top = Number(formula.parentElement?.getAttribute("transform")?.match(/,([-\d.]+)/)?.[1]);
    const lowest = Math.max(...[...formula.querySelectorAll("path")].flatMap((path) => [...(path.getAttribute("d") as string).matchAll(/[-\d.]+,([-\d.]+)/g)].map(([, y]) => Number(y))));
    const arrow = Number(svg.querySelector('[class*="messageLine"]')?.getAttribute("y1"));
    expect(arrow - (top + lowest)).toBeGreaterThan(3);
    expect(arrow - (top + lowest)).toBeLessThan(20);
  });

  it("AT-DGM-50 should leave room between the formulas of two lines", async () => {
    for (const text of ["sequenceDiagram\n Note over A: LABEL", "flowchart LR\n A[\"LABEL\"]"]) {
      const svg = await svgOf(text.replace("LABEL", () => "$$\\frac{a}{b}$$<br/>$$\\frac{a}{b}$$"));
      const [first, second] = [...svg.querySelectorAll('[role="math"]')].map((formula) => {
        const top = Number(formula.parentElement?.getAttribute("transform")?.match(/,([-\d.]+)/)?.[1] ?? 0);
        const heights = [...formula.querySelectorAll("path")].flatMap((path) => [...(path.getAttribute("d") as string).matchAll(/[-\d.]+,([-\d.]+)/g)].map(([, y]) => top + Number(y)));
        return { top: Math.min(...heights), foot: Math.max(...heights) };
      });
      expect(second.top - first.foot).toBeGreaterThan(2);
      expect(second.top - first.foot).toBeLessThan(8);
    }
  });

  it("AT-DGM-51 should lay a formula out once when the diagram is over a limit or is drawn a second time", () => {
    const treeOfOnce = vi.fn(treeOf);
    mermaid.useFormulas({ treeOf: treeOfOnce, fontOf });
    const source = `flowchart LR\n A["$$x$$"]\n${Array.from({ length: 501 }, (_, i) => ` B --> C${i}`).join("\n")}`;
    expect(() => mermaid.renderSync(source, { id: "m", config: { theme: "default" } })).toThrow(expect.objectContaining({ code: "LIMIT" }));
    const before = treeOfOnce.mock.calls.length;
    const rows = `treemap-beta\n "$$${many("\\q", 499)}$$"\n${Array.from({ length: 4000 }, (_, i) => `  "${i}": 1`).join("\n")}`;
    expect(() => mermaid.renderSync(rows, { id: "m", config: { theme: "default" } })).toThrow(expect.objectContaining({ code: "LIMIT" }));
    expect([before, treeOfOnce.mock.calls.length]).toEqual([1, 2]);
    mermaid.renderSync('sankey-beta\na,"$$x$$",1', { id: "m", config: { theme: "default" } }); // Why: This kind reads no mark, so it is always drawn a second time.
    expect(treeOfOnce).toHaveBeenCalledTimes(3);
    mermaid.useFormulas(PORT);
  });

  // Why: Each of these places a formula, or the text of one, far more often than the diagram holds it.
  it.each([
    ["a label in 1,000 rows", `packet-beta\n 0-31999: "$$\\begin{array}{c}${many("\\hdashline x\\\\", 10)}\\end{array}$$"`, undefined],
    ["marks written as numbers", `flowchart LR\n A["$$${many("x+", 240)}x$$"]\n${Array.from({ length: 20 }, (_, i) => ` B${i}["${many("#57344;0#57345;", 150)}"]`).join("\n")}`, undefined],
    ["marks written as hexadecimal numbers", `flowchart LR\n A["$$${many("x+", 240)}x$$"]\n${Array.from({ length: 13 }, (_, i) => ` B${i}["${many("&#xE000;0&#xE001;", 200)}"]`).join("\n")}`, undefined],
    ["ids that hold the ids above them", `treemap-beta\n "$$${many("\\q", 499)}$$"\n${Array.from({ length: 4000 }, (_, i) => `  "${i}": 1`).join("\n")}`, "LIMIT"],
  ])("AT-DGM-38 should draw or refuse %s in less than 0.6 seconds, with no more than 4,000,000 characters", async (_name, source, code) => {
    mermaid.useFormulas(PORT);
    const start = performance.now();
    const outcome = await new Promise<{ length: number; code?: string }>((resolve) => {
      try {
        resolve({ length: mermaid.renderSync(source, { id: "m", config: { theme: "default" } }).svg.length });
      } catch (error) {
        resolve({ length: 0, code: (error as { code: string }).code });
      }
    });
    expect(performance.now() - start).toBeLessThan(600);
    expect(outcome.length).toBeLessThanOrEqual(4_000_000);
    expect(outcome.code).toBe(code);
  });

  it.each(["json\n{\"a\": \"$$x^2$$\"}", "yaml\na: \"$$x^2$$\""])("AT-DGM-20 should show the data of a JSON or YAML diagram as written: %s", async (source) => {
    const { sources, text } = await partsOf(source);
    expect(sources).toEqual([]);
    expect(text).toContain(X);
  });

  it.each([
    ["the # and ; of a message", "sequenceDiagram\n A->>B: $$\\color{#ff0000}a;b$$", ["\\color{#ff0000}a;b"]],
    ["the $ at the end of a class member", `classDiagram\n class A {\n +int x ${X}\n }`, ["x^2"]],
    ["characters written as mermaid needs them", "flowchart LR\n A[\"$$a &lt; b$$\"] --> B[\"$$a #gt; b$$\"]", ["a < b", "a > b"]],
    ["a backslash in a string that reads escapes", "pie\n \"$$\\frac{a}{b}$$\" : 1\n \"$$\\\\frac{c}{d}$$\" : 2", ["\\frac{a}{b}", "\\frac{c}{d}"]],
    ["a backslash in the front matter and in the YAML of a node", '---\ntitle: "$$\\\\frac{a}{b}$$"\n---\nflowchart LR\n A@{ label: "$$\\\\frac{c}{d}$$" }', ["\\frac{a}{b}", "\\frac{c}{d}"]],
    ["a new row of a matrix in such a string", "pie\n \"$$\\begin{matrix}a\\\\b\\end{matrix}$$\" : 1", ["\\begin{matrix}a\\\\b\\end{matrix}"]],
    ["a formula of two lines", 'flowchart LR\n A["$$a\n+b$$"]', ["a\n+b"]],
  ])("AT-DGM-21 should give KaTeX %s", async (_name, source, expected) => {
    const { svg, sources, areDrawn, text } = await partsOf(source);
    expect(new Set(sources)).toEqual(new Set(expected));
    expect(areDrawn).toBe(true);
    expect(text).not.toContain("$");
    expect(svg.querySelector("[text-decoration]")).toBeNull();
  });

  it("AT-DGM-22 should draw a formula low where mermaid keeps the height of one line, and in its large form elsewhere", async () => {
    const forms = async (source: string) => {
      const spy = vi.fn(treeOf);
      await open(async () => ({ ...PORT, treeOf: spy })).draw(source, document.createElement("div"), 800, "light");
      return spy.mock.calls.map(([tex, , isDisplay]) => `${tex} ${isDisplay ? "large" : "low"}`);
    };
    expect(await forms("sequenceDiagram\n A->>B: $$a$$\n loop $$b$$\n A->>B: x\n end\n alt $$c$$\n A->>B: y\n else $$d$$\n A->>B: z\n end")).toEqual(expect.arrayContaining(["a large", "b low", "c low", "d low"]));
    expect(await forms('---\ntitle: $$a$$\n---\nflowchart LR\n A["$$b$$"]')).toEqual(["a low", "b large"]);
    for (const kind of ["treeView", "railroad", "railroadPeg", "eventmodeling", "gitGraph", "zenuml", "pie", "kanban"]) expect([kind, new Set(await forms(DIAGRAMS_WITH[kind]("$$a$$")))]).toEqual([kind, new Set(["a low"])]);
    expect(await forms("gantt\n title $$a$$\n dateFormat YYYY-MM-DD\n section $$b$$\n $$c$$ :a, 2026-01-01, 30d")).not.toContainEqual(expect.stringContaining("large"));
  });

  it("AT-DGM-23 should make the box of a git label as wide as the formula, and put a title in the middle", async () => {
    const placeOf = (element: Element | null | undefined) => Number(element?.getAttribute("transform")?.match(/translate\(([-\d.]+)/)?.[1]);
    const widthOf = (tex: string) => layOutFormula(treeOf(tex, "", false), { glyphs: (face) => readGlyphs(fontOf(face)), widthOf: () => 0 }).width * 1.5 * 10;
    for (const tex of ["abcdefgh", "\\sum_{i=1}^{n} x_i + y"]) {
      const svg = await svgOf(`gitGraph\n commit id: "$$${tex}$$"`);
      const box = svg.querySelector(".commit-label-bkg");
      const [boxLeft, boxWidth] = ["x", "width"].map((name) => Number(box?.getAttribute(name)));
      const labelLeft = placeOf(svg.querySelector('[role="math"]')?.parentElement?.parentElement);
      expect(Math.abs(boxWidth - widthOf(tex))).toBeLessThan(12);
      expect(Math.abs(labelLeft + widthOf(tex) / 2 - (boxLeft + boxWidth / 2))).toBeLessThan(0.2);
    }
    const svg = await svgOf(`${TITLE}flowchart LR\n A --> B`);
    const plain = await svgOf("---\ntitle: T\n---\nflowchart LR\n A --> B");
    const middle = Number(plain.querySelector(".flowchartTitleText")?.getAttribute("x"));
    const formula = svg.querySelector('[role="math"]') as Element;
    const [left, start] = [placeOf(formula.parentElement?.parentElement), placeOf(formula.parentElement)];
    const width = start + layOutFormula(treeOf("x^2", "", false), { glyphs: (face) => readGlyphs(fontOf(face)), widthOf: () => 0 }).width * 1.5 * 18;
    expect(Math.abs(left + width / 2 - middle)).toBeLessThan(0.1);
  });

  it("AT-DGM-24 should tell of an error in the text as written, with its place", () => {
    const messageOf = (text: string) => {
      try {
        mermaid.renderSync(text, { id: "m", config: { theme: "default" } });
      } catch (error) {
        return (error as Error).message;
      }
      return expect.unreachable("no error");
    };
    expect(messageOf('flowchart LR\n A["$$x^2$$"] --> [[[')).toMatch(/line 2, column (?:1[89]|2\d)/);
    expect(messageOf("gantt\n section $$x$$\n A :a, $$x^2$$, 3d")).toContain("Invalid date:$$x^2$$");
  });

  it("AT-DGM-29 should put a formula with markup and control characters back into the attributes of the picture as text", () => {
    const { svg } = mermaid.renderSync('gitGraph\n commit id: "$$\u0007<script>\'&$$"', { id: "m", config: { theme: "default" } });
    const page = new DOMParser().parseFromString(svg, "image/svg+xml");
    expect(page.querySelector("parsererror, script")).toBeNull();
    expect(page.querySelector(".commit-bullet")?.getAttribute("data-id")).toBe("$$<script>'&$$");
  });

  // Why: Mermaid takes 32 formulas out of a label and writes the rest as text, some of it in parts of one text.
  it("AT-DGM-30 should draw the formulas of a label after the 32nd one, beside its texts and not in them", async () => {
    const { svg, sources, areDrawn, text } = await partsOf(`flowchart LR\n A["${sums(40).map((_, i) => `$$x_{${i}}$$`).join(" ")}"]`);
    expect(new Set(sources).size).toBe(40);
    expect(areDrawn).toBe(true);
    expect(text).not.toMatch(/\$|[\uE000\uE001]/);
    expect(svg.querySelector("text g, text path")).toBeNull();
    expect((await svgOf(`zenuml\n // note ${X}\n A->B: hi`)).querySelector('text [role="math"]')).toBeNull();
  });

  it("AT-DGM-33 should leave out the dates of a narrow Gantt chart that would cover each other, with formulas in it as without them", async () => {
    const drawer = open();
    const axisOf = async (label: string, width: number) => {
      const source = `gantt\n title G ${label}\n dateFormat YYYY-MM-DD\n section S ${label}\n Task ${label} :a, 2026-01-01, 30d`;
      const { content } = await drawer.draw(source, document.createElement("div"), width, "light");
      const dates = [...(content as DocumentFragment).querySelectorAll(".grid .tick text")].map((date) => Number(date.getAttribute("x")));
      return { dates, lines: content?.querySelectorAll(".grid line").length, formulas: content?.querySelectorAll('[role="math"]').length };
    };
    for (const width of [375, 800]) {
      const [plain, withFormulas] = [await axisOf("word", width), await axisOf("$$\\frac{a}{b}$$", width)];
      expect([plain.formulas, withFormulas.formulas]).toEqual([0, 3]);
      expect(withFormulas.dates).toEqual(plain.dates);
      expect(plain.dates.length).toBeGreaterThan(1);
      expect(plain.dates.length).toBeLessThan(plain.lines as number);
      expect(Math.min(...plain.dates.slice(1).map((x, i) => x - plain.dates[i]))).toBeGreaterThan(51); // Why: A date like 2026-01-11 is 51 px wide in the font of the axis.
    }
  });

  it("AT-DGM-13 should draw at once when KaTeX is there, and a diagram without a formula without asking for KaTeX", async () => {
    const load = vi.fn(async () => PORT);
    const drawer = open(load);
    await Promise.resolve();
    const box = document.createElement("div");
    expect(drawer.draw("flowchart LR\n  A --> B", box, 800, "light")).not.toBeInstanceOf(Promise);
    expect(load).not.toHaveBeenCalled();
    await drawer.draw(node("x"), box, 800, "light");
    expect(drawer.draw(node("y"), box, 800, "light")).not.toBeInstanceOf(Promise);
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe("AT-DGM the marks in the text of a diagram (5.28.6)", () => {
  const marked = (text: string, mostLength = 50_000) => markFormulas(text, () => "mmll", mostLength);
  const textsOf = (text: string) => marked(text).formulas.map(({ tex }) => tex);

  it("AT-DGM-25 should mark the formulas of a line, the same one with the same mark, and give the text back", () => {
    const text = 'flowchart LR\n A["$$a$$ and $$b\\$$$"] --> B["$$a$$"]';
    const { text: forMermaid, formulas } = marked(text);
    expect(formulas.map(({ tex }) => tex)).toEqual(["a", "b\\$"]);
    expect(forMermaid).not.toContain("$");
    expect(forMermaid.match(/\uE0000mmll\uE001/g)).toHaveLength(2);
    expect(withSources(forMermaid, formulas, (source) => source)).toBe(text);
    expect(withSources("\uE0007\uE001", formulas, (source) => source)).toBe("\uE0007\uE001");
  });

  it.each([
    ["two labels with a \"$$\" each", "flowchart LR\n A[$$] --> B[$$]"],
    ["two strings with a \"$$\" each", 'flowchart LR\n A["$$"] & B["$$"]'],
    ["a formula of two lines", 'flowchart LR\n A["$$a\n+b$$"]'],
    ["a formula that is too long", `flowchart LR\n A["$$${many("x", 1001)}$$"]`],
    ["data", 'json\n{"a": "$$x$$"}'],
    ["data under a title", '\n---\ntitle: "$$x$$"\n---\n%% a note\nyaml\na: "$$x$$"'],
    ["data in a flowchart", 'flowchart LR\n mermaid X {\n  json\n  {"a": "$$x$$"}\n }'],
    ["data after notes in a flowchart", 'flowchart LR\n mermaid X {\n  %% one\n\n  %% two\n  json\n  {"a": "$$x$$"}\n }'],
    ["a formula in a note", "flowchart LR\n  %% $$x$$"],
    ["a text that holds a mark as numbers without an end", 'flowchart LR\n A["&#57344&#48;&#57345 $$x$$"]'],
    ["a text that holds a mark itself", "flowchart LR\n A[\"\uE0000\uE001 $$x$$\"]"],
    ["a text that holds a mark as numbers", 'flowchart LR\n A["#57344;0#057345; $$x$$"]'],
    ["a text that holds a mark as hexadecimal numbers", 'flowchart LR\n A["&#xE000;0&#x0e001; $$x$$"]'],
    ["a text that holds a mark as escapes", '---\ntitle: "\\ue0000\\uE001 $$x$$"\n---\nflowchart LR'],
  ])("AT-DGM-26 should leave %s as written", (_name, text) => {
    expect(marked(text)).toEqual({ text, formulas: [] });
  });

  it("AT-DGM-27 should mark an interval, and leave the fillers and then the marks out when the text gets longer than mermaid takes", () => {
    expect(textsOf("flowchart LR\n A[$$[0,1)$$] --> B[$$]0,1[$$]")).toEqual(["[0,1)"]);
    const git = `gitGraph\n commit id: "${many("$$x$$", 100)}"`;
    expect(marked(git).text).toContain("\uE0000mmll\uE001");
    expect(marked(git, git.length)).toMatchObject({ text: `gitGraph\n commit id: "${many("\uE0000\uE001", 100)}"`, formulas: [{ uses: 100 }] });
    expect(marked(git, 100)).toEqual({ text: git, formulas: [] });
  });

  it("AT-DGM-45 should mark the formulas of a diagram of which a line begins with the word json", () => {
    expect(textsOf("sequenceDiagram\n json->>yaml: $$a;b$$")).toEqual(["a;b"]);
    expect(marked('\n---\ntitle: "$$a$$"\n---\ngantt\n json $$b$$ :a, 1d').formulas).toMatchObject([{ tex: "a", isLow: true }, { tex: "b", isLow: true }]);
  });

  it("AT-DGM-48 should take the name of a participant with a colon in its formula for one name, and an indented note for no message", () => {
    const { formulas } = marked("sequenceDiagram\n participant $$f:A$$\n participant $$g$$\n $$f:A$$->>$$g$$: $$h:k$$ $$l$$\n   Note over A: $$n$$");
    expect(formulas.map(({ tex, isOverArrow, copies }) => [tex, isOverArrow, copies])).toEqual([["f:A", false, 2], ["g", false, 2], ["h:k", true, 1], ["l", true, 1], ["n", false, 1]]);
    expect(marked("sequenceDiagram\n Note over A: $$x$$\n A->>$$x$$: hi").formulas).toMatchObject([{ uses: 2, copies: 2 }]);
    expect(marked("sequenceDiagram\n participant A as $$x$$\n participant B as $$x$$").formulas).toMatchObject([{ uses: 2, copies: 2 }]);
  });

  it("AT-DGM-52 should make the mark of a formula that cannot be drawn as wide as the source that is shown", () => {
    const widthOf = (tex: string) => new DiagramMath().startDrawing(`flowchart LR\n A["$$${tex}$$"]`, 50_000).match(/\uE0000(m*)\uE001/)?.[1].length;
    expect(["\\wrong{ab", many("x", 60)].map(widthOf)).toEqual([9, 40]);
  });

  it("AT-DGM-56 should take a formula after the end of a text in quotes as it is, and one in quotes with its escapes", () => {
    expect(textsOf('stateDiagram-v2\n s : "a" $$\\\\x$$ "$$\\\\y$$" $$\\\\z$$')).toEqual(["\\\\x", "\\y", "\\\\z"]);
  });

  it("AT-DGM-53 should mark a formula beside a color that begins like the number of a mark", () => {
    expect(textsOf('flowchart LR\n A["$$x$$"]\n style A fill:#57344a')).toEqual(["x"]);
  });

  it("AT-DGM-54 should read a long line with many quotes and formulas in less than 0.6 seconds", () => {
    const text = `erDiagram\n A {\n string a "${many('"', 20_000)}${many("$$x$$", 5900)}"\n }`;
    const start = performance.now();
    expect(marked(text).formulas).toMatchObject([{ uses: 5900 }]);
    expect(performance.now() - start).toBeLessThan(600);
  });

  it("AT-DGM-28 should search a long line of open formulas in less than a second", () => {
    const text = `flowchart LR\n A["${many("$$\\$", 12_000)}"]`;
    const start = performance.now();
    marked(text);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("AT-DGM the labels that mermaid writes as text (5.28.6)", () => {
  const THEME = { value: () => "Arial", number: () => 14 };
  type Context = Parameters<typeof drawMarkedLabels>[1];
  type BoxOf = Parameters<typeof drawMarkedLabels>[2];
  type Look = Parameters<ReturnType<typeof treeWriter>["open"]>[1];
  const box = { width: 30, height: 20, baseline: 14, node: { tag: "g" as const, attrs: { role: "math" as const }, children: [] } };

  /** Summary: The function shall write one label into a tree, draw its formula, and return the group around it. */
  function drawnLabel(look: Record<string, unknown>, text: string, tag: "text" | "tspan" = "text", boxOf: BoxOf = () => box, theme = THEME) {
    const w = treeWriter();
    w.open("svg", {} as Look);
    w.open("g", { fill: "#123456" } as Look);
    if (tag === "tspan") w.open("text", {} as Look);
    w.open(tag, look as Look);
    w.text(text);
    w.close();
    if (tag === "tspan") w.close();
    w.close();
    w.close();
    drawMarkedLabels(w.tree, { measurer: tableMeasurer, theme } as unknown as Context, boxOf);
    const svg = new DOMParser().parseFromString(w.finish().replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'), "image/svg+xml");
    const row = svg.querySelector('[role="math"]')?.parentElement?.parentElement as Element;
    const [left, baseline] = (row.getAttribute("transform")?.match(/[-\d.]+/g) ?? []).map(Number);
    return { svg, row, left, baseline };
  }

  const MARKED = "ab \uE0000mm\uE001";
  const FONT = { family: "Arial", size: 14, weight: 400 };
  const room = tableMeasurer.width(MARKED, FONT, 0);
  const width = tableMeasurer.width("ab ", FONT, 0) + box.width;

  it.each([
    ["start", 100 + room / 2],
    ["middle", 100],
    ["end", 100 - room / 2],
  ])("AT-DGM-39 should put the label into the middle of its room when its anchor is %s", (anchor, middle) => {
    const { left, baseline } = drawnLabel({ x: 100, y: 50, "text-anchor": anchor }, MARKED);
    expect(left + width / 2).toBeCloseTo(middle, 1);
    expect(baseline).toBe(50);
  });

  it("AT-DGM-40 should keep the color, the turn, the size and the line of the label, with the formula and the letters around it on one baseline", () => {
    const { ascent, descent } = tableMeasurer.metrics(FONT);
    const { svg, row, baseline } = drawnLabel({ x: 0, y: 50, "dominant-baseline": "central", transform: translate(3, 4) }, `${MARKED} \u6f22`);
    expect(baseline).toBeCloseTo(50 + (ascent - descent) / 2, 1);
    expect(row.getAttribute("fill")).toBe("#123456");
    expect(row.parentElement?.getAttribute("transform")).toBe("translate(3,4)");
    expect([...row.querySelectorAll(":scope > text")].map((text) => [text.textContent, text.getAttribute("y"), text.getAttribute("font-size")])).toEqual([["ab ", "0", "14"], [" \u6f22", "0", "14"]]);
    expect(svg.querySelector('[role="math"]')?.parentElement?.getAttribute("transform")).toMatch(/,-14\)$/);
    const own = drawnLabel({ x: 0, y: 50, fill: "#abcdef", "font-weight": "bold", "font-size": 20 }, MARKED).row;
    expect([own.getAttribute("fill"), own.querySelector("text")?.getAttribute("font-weight"), own.querySelector("text")?.getAttribute("font-size")]).toEqual(["#abcdef", "bold", "20"]);
  });

  it("AT-DGM-58 should draw a formula, and the letters beside it, with 100 px at most, however large the theme asks for them", () => {
    const sizesOf = (size: number) => {
      const sizes: unknown[] = [];
      const boxOf: BoxOf = (_index, { font }) => {
        sizes.push(font.size);
        return box;
      };
      const { row } = drawnLabel({ x: 0, y: 50 }, MARKED, "text", boxOf, { ...THEME, number: () => size });
      return [...sizes, row.querySelector("text")?.getAttribute("font-size")];
    };
    expect([sizesOf(99), sizesOf(5000)]).toEqual([[99, "99"], [100, "100"]]);
  });

  it("AT-DGM-44 should put the group beside a text whose part held the label", () => {
    const { svg, row } = drawnLabel({ x: 0, y: 50 }, MARKED, "tspan");
    expect(row.closest("text")).toBeNull();
    expect(svg.querySelector("tspan")).toBeNull();
  });

  it("AT-DGM-47 should keep a mark of no formula as text, and draw the formula beside it", () => {
    const { svg } = drawnLabel({ x: 0, y: 50 }, `${MARKED}\uE0007\uE001 b`, "text", (index) => (index === 0 ? box : null));
    expect(svg.querySelectorAll('[role="math"]')).toHaveLength(1);
    expect(svg.documentElement.textContent).toBe("ab \uE0007\uE001 b");
  });

  it("AT-DGM-57 should give room above and below to a formula, but not where the row keeps the height of one line", () => {
    const math = new DiagramMath();
    math.useFormulas(PORT);
    const heightOf = (isLow: boolean) => math._box({ source: "x", tex: "x", isLow, isOverArrow: false, uses: 1, copies: 1 }, { font: FONT, measurer: tableMeasurer, metrics: tableMeasurer.metrics(FONT) });
    const { height, depth } = layOutFormula(treeOf("x", "", false), { glyphs: (face) => readGlyphs(fontOf(face)), widthOf: () => 0 });
    expect(heightOf(true).height).toBeCloseTo((height + depth) * 1.5 * FONT.size, 6);
    expect(heightOf(false).height).toBeCloseTo((height + depth) * 1.5 * FONT.size + 4, 6);
    expect(heightOf(false).baseline - heightOf(true).baseline).toBeCloseTo(2, 6);
  });

  it("AT-DGM-41 should put a letter that KaTeX lacks on the baseline of the formula", () => {
    const tex = "x\\text{\u6f22}";
    const math = new DiagramMath();
    math.useFormulas(PORT);
    const { height } = layOutFormula(treeOf(tex, "#cc0000"), { glyphs: (face) => readGlyphs(fontOf(face)), widthOf: () => 1 });
    const drawn = math._box({ source: tex, tex, isLow: false, isOverArrow: false, uses: 1, copies: 1 }, { font: FONT, measurer: tableMeasurer, metrics: tableMeasurer.metrics(FONT) });
    const letter = drawn.node.children?.find((part) => typeof part !== "string" && part.tag === "text") as { attrs: { y: number } };
    expect(drawn.baseline).toBeGreaterThan(height * 1.5 * FONT.size);
    expect(letter.attrs.y).toBe(drawn.baseline);
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});

import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import katex from "katex";
import { KATEX_OPTIONS, lazyMath, MATH_PENDING_CLASS } from "../js/lazyMath.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";
import ScrollMemento from "../js/classes/ScrollMemento.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { createDrawingSide } from "../js/drawingSide.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import { CONFIG } from "../js/config.ts";
import { deferred } from "./helpers/fakeFs.ts";
import LibraryLoader from "../js/classes/LibraryLoader.ts";
import { LIBRARY_NAMES } from "../js/libraryNames.ts";
import { fakeBoot, arriveData } from "./helpers/fakeBoot.ts";
import { drawingOf } from "./helpers/fakeDrawer.ts";
import { viewPortOf } from "./helpers/viewPort.ts";
import { shownBy } from "./helpers/codeViewShown.ts";
import type { CodeViewMeta } from "../js/renderingPorts.ts";
import type MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type { CodeColorizerPort, DiagramDrawer, PlantUmlEncoderPort } from "../js/libraryPorts.ts";
import type { ReadingPlace } from "../js/classes/ScrollMemento.ts";

const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
};

const DOC = [
  "# Title $a+b$",
  "",
  "Inline $x^2$ math.",
  "",
  "$$",
  "\\int_0^1 f",
  "$$",
  "",
  "```js",
  "const a = 1;",
  "```",
  "",
  "```mermaid",
  "flowchart LR",
  "  A --> B",
  "```",
  "",
].join("\n");

/** Summary: The function shall make a mermaid stand-in that notes the source of each diagram it is asked for. */
function fakeMermaid() {
  const drawn: string[] = [];
  return {
    drawn,
    draw: vi.fn<DiagramDrawer["draw"]>(async (source) => {
      drawn.push(source);
      return drawingOf();
    }),
  };
}

/** Summary: The type shall add the test's hand to the loader, where arrive(name) brings a library's data and ran lists the ready ones. */
type RealLibraries = LibraryLoader & { ran: string[]; arrive: (name: string) => HTMLScriptElement };

/**
 * Summary: The function shall give the real LibraryLoader (11-g) on a stand-in receiver.
 * Why: Data arrives when the test says (arrive), a library given as an Error cannot run, idle turns run on setTimeout 0 (settle() lets them run) and ran lists the libraries that are ready.
 */
function realLibraries(libs: Record<string, object | Error>) {
  const boot = fakeBoot();
  const doc = document.implementation.createHTMLDocument("");
  const loader = new LibraryLoader(boot, doc, { idle: (task) => setTimeout(task, 0) });
  Object.assign(loader, { boot, doc, arrive: (name: string) => arriveData(boot, name, libs[name]) });
  Object.defineProperty(loader, "ran", { get: () => LIBRARY_NAMES.filter((name) => loader.libraryState(name) === "ready") });
  return loader as RealLibraries;
}

/** Summary: The function shall compose the render side as main.ts does, with on-demand libraries, after the core has started (page loading). */
function stack(libs = {}) {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const preview = document.createElement("div");
  preview.id = "preview";
  document.body.replaceChildren(preview);
  const mermaidLib = fakeMermaid();
  const all = { katex, hljs: new HljsColorizer(), mermaid: mermaidLib, plantuml: { encode: (c: string) => `enc(${c.length})` }, ...libs };
  const libraries = realLibraries(all);
  const marked = new Marked();
  const math = lazyMath(markedKatex, { throwOnError: false });
  marked.use(math.extension);
  const markdownRenderer = new MarkdownRenderer(preview, new MarkedParser(marked), null, new DompurifyDocumentSanitizer(), undefined, math);
  const mermaidRenderer = new MermaidRenderer(preview, null);
  const plantumlRenderer = new PlantUMLRenderer(preview, null);
  const sourceFileRenderer = new SourceFileRenderer(CONFIG, preview, null, false, vi.fn(), () => libraries.get("hljs") as Promise<CodeColorizerPort>);
  const scrollManager = new ScrollMemento(preview);
  const state = new ApplicationState();
  const drawing = createDrawingSide(state, markdownRenderer, mermaidRenderer, plantumlRenderer, scrollManager, viewPortOf(preview), sourceFileRenderer, new EventTurn(), libraries);
  libraries.connect(drawing.redrawing);
  libraries.dispatchPage("coreStarted", {});
  return { preview, libraries, drawing, markdownRenderer, mermaidRenderer, plantumlRenderer, sourceFileRenderer, mermaidLib, scrollManager };
}

const count = (preview: HTMLDivElement, selector: string) => preview.querySelectorAll(selector).length;

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("lazyMath (INV-81 (3))", () => {
  const plain = () => {
    const m = new Marked();
    m.use(markedKatex({ throwOnError: false }));
    return m;
  };

  it("AT-FAST-14 should give the same tokens with or without KaTeX, with only the drawing waiting", () => {
    const waiting = new Marked();
    waiting.use(lazyMath(markedKatex, { throwOnError: false }).extension);
    expect(waiting.lexer(DOC)).toEqual(plain().lexer(DOC));
  });

  it("AT-FAST-15 should draw a formula as its TeX source (escaped) in a pending box before KaTeX, and as marked-katex-extension draws it after", () => {
    const math = lazyMath(markedKatex, { throwOnError: false });
    const m = new Marked();
    m.use(math.extension);
    expect(math.isReady()).toBe(false);
    const src = "Inline $a<b$ here.\n\n$$\nx&y\n$$\n";
    const html = m.parse(src);
    // Why: data-tex holds the TeX without delimiters, as KaTeX's annotation does (the Index, INV-77).
    expect(html).toContain(`<span class="${MATH_PENDING_CLASS}" data-tex="a&lt;b">$a&lt;b$</span>`);
    expect(html).toContain(`<div class="${MATH_PENDING_CLASS}" data-tex="x&amp;y">$$\nx&amp;y\n$$</div>`);
    expect(math.pendingCount()).toBe(2);
    math.useKatex(katex);
    expect(math.isReady()).toBe(true);
    expect(m.parse(src)).toBe(plain().parse(src));
    expect(math.pendingCount()).toBe(2);
  });
});

describe("formulas at the start of a line (INV-81 (3))", () => {
  const formulasOf = (text: string) => {
    const marked = new Marked();
    marked.use(lazyMath(markedKatex, KATEX_OPTIONS).extension);
    const found: string[] = [];
    marked.walkTokens(marked.lexer(text), (token) => {
      if (token.type === "inlineKatex") found.push(token.raw);
    });
    return found;
  };

  it.each([
    ["the second line of a paragraph", "one\n$x$ two", ["$x$"]],
    ["an indented line", "one\n   $x$ two", ["$x$"]],
    ["a line of a list item", "- one\n  $x$ two", ["$x$"]],
    ["a line after a formula", "a $x$ b\n$y$ c $z$", ["$x$", "$y$", "$z$"]],
    ["a line with a space on both inner sides", "one\n$ x $ two", ["$ x $"]],
    ["a Japanese sentence without a space before the formula", "$G$ \u3092\u5b9a\u7fa9\u3059\u308b\u3002$V$ \u306f\u96c6\u5408 $E$ \u306e\u5024", ["$G$", "$V$", "$E$"]],
  ])("AT-FAST-66 (INV-81) should read the formula in %s", (_name, text, formulas) => {
    expect(formulasOf(text)).toEqual(formulas);
  });

  it.each([
    ["two amounts of money", "It costs\n$90k a year (L1), $ only, not the why"],
    ["one amount of money", "It costs\n$5 a day"],
    ["two amounts of money in a list item", "- It costs\n  $90k a year (L1), $ only"],
    ["two amounts of money in a quote", "> It costs\n> $90k a year (L1), $ only"],
    ["two amounts of money in Japanese text", "\u8cbb\u7528\u306f\n$90k \u304b\u3089 $100k \u307e\u3067"],
    ["two amounts of money in Japanese text of a list item", "- \u8cbb\u7528\u306f\n  $90k \u304b\u3089 $100k \u307e\u3067"],
    ["two amounts of money in Japanese text of a quote", "> \u8cbb\u7528\u306f\n> $90k \u304b\u3089 $100k \u307e\u3067"],
    ["two amounts of money in a table cell", "| \u8cbb\u7528 |\n| --- |\n| $90k \u304b\u3089 $100k \u307e\u3067 |"],
    ["shell variables", "Set\n$HOME and $PATH first"],
  ])("AT-FAST-67 (INV-81) should leave %s at the start of a line as text", (_name, text) => {
    expect(formulasOf(text)).toEqual([]);
  });
});

describe("the search for the next formula (INV-81 (3))", () => {
  it("AT-FAST-70 (INV-81) should keep an amount of money at the start of a line as text when a formula follows it", () => {
    const marked = new Marked();
    marked.use(lazyMath(markedKatex, KATEX_OPTIONS).extension);
    expect(marked.parse("Prices\n$8k b $ a $x$ b")).toMatch(/^<p>Prices\n\$8k b /);
  });

  it.each([
    ["no formula", ""],
    ["one formula at the end", " $x$"],
  ])("AT-FAST-71 (INV-81) should try each dollar sign a few times only in a long paragraph with %s", (_name, end) => {
    const LINES = 3000;
    let tries = 0;
    const counted: typeof markedKatex = (options) => {
      const extension = markedKatex(options);
      for (const ext of extension.extensions as { tokenizer: (...args: unknown[]) => unknown }[]) {
        const { tokenizer } = ext;
        ext.tokenizer = (...args) => {
          if ((args[0] as string).startsWith("$")) tries++;
          return tokenizer(...args);
        };
      }
      return extension;
    };
    const marked = new Marked();
    marked.use(lazyMath(counted, KATEX_OPTIONS).extension);
    marked.lexer("$HOME *x*\n".repeat(LINES) + end);
    expect(tries).toBeGreaterThan(LINES);
    expect(tries).toBeLessThan(LINES * 5);
  });
});

describe("rendering with libraries that run on demand (INV-81 (3), spec 5.17.3)", () => {
  it("AT-FAST-16 should show TeX source, plain code and a Loading box, and run nothing, when nothing has arrived", async () => {
    const { preview, libraries, drawing } = stack();
    drawing.rendering.state.setMarkdownText(DOC);
    await drawing.rendering.renderAll();
    expect(libraries.ran).toEqual([]);
    expect(count(preview, `.${MATH_PENDING_CLASS}`)).toBe(3);
    expect(count(preview, ".katex")).toBe(0);
    expect(count(preview, "code.hljs")).toBe(0);
    const box = preview.querySelector(".mermaid.mermaid-loading") as Element;
    expect(box.textContent).toBe(CONFIG.messages.diagram.loading);
    expect(CONFIG.messages.diagram.loading).toBe("Loading diagram...");
  });

  it("AT-FAST-17 should draw what waited for each library that arrives later, in the render queue", async () => {
    const { preview, libraries, drawing, mermaidLib } = stack();
    drawing.rendering.state.setMarkdownText(DOC);
    await drawing.rendering.renderAll();
    const heading = preview.querySelector("h1");
    libraries.arrive("katex");
    await settle();
    expect(count(preview, `.${MATH_PENDING_CLASS}`)).toBe(0);
    expect(count(preview, ".katex")).toBe(3);
    expect(preview.querySelector("h1")).not.toBe(heading);
    libraries.arrive("hljs");
    await settle();
    expect(count(preview, "code.hljs .hljs-keyword")).toBe(1);
    libraries.arrive("mermaid");
    await settle();
    expect(mermaidLib.drawn).toEqual(["flowchart LR\n  A --> B\n"]);
    expect(count(preview, ".mermaid svg")).toBe(1);
    expect(count(preview, ".mermaid-loading")).toBe(0);
    expect(libraries.ran.sort()).toEqual(["hljs", "katex", "mermaid"]);
  });

  it("AT-FAST-18 should run what the render needs and draw it at once (no pending frame) when the data is already in the page", async () => {
    const { preview, libraries, drawing, mermaidLib } = stack();
    for (const name of ["mermaid", "hljs", "katex", "plantuml"]) libraries.arrive(name);
    drawing.rendering.state.setMarkdownText(DOC);
    await drawing.rendering.renderAll();
    expect(count(preview, `.${MATH_PENDING_CLASS}`)).toBe(0);
    expect(count(preview, ".katex")).toBe(3);
    expect(count(preview, "code.hljs")).toBe(1);
    expect(mermaidLib.drawn).toHaveLength(1);
    expect(libraries.ran.sort()).toEqual(["hljs", "katex", "mermaid"]);
  });

  it("AT-FAST-19 should run no library for a document with no math, code or diagram", async () => {
    const { libraries, drawing } = stack();
    for (const name of ["mermaid", "hljs", "katex", "plantuml"]) libraries.arrive(name);
    drawing.rendering.state.setMarkdownText("# Plain\n\nJust text, a [link](https://example.com) and $ 5.\n");
    await drawing.rendering.renderAll();
    expect(libraries.ran).toEqual([]);
  });

  it("AT-FAST-20 should draw the first formula an edit brings in the same partial render when KaTeX's data is in", async () => {
    const { preview, libraries, drawing } = stack();
    libraries.arrive("katex");
    drawing.rendering.state.setMarkdownText("# A\n\nPara.\n");
    await drawing.rendering.renderAll();
    expect(libraries.ran).toEqual([]);
    const para = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[1];
    await drawing.editing.commitBlock(para.id, "Para $y$.\n"); // Why: A formula that a later redraw brings would still be a pending box here.
    expect(count(preview, ".katex")).toBe(1);
    expect(count(preview, `.${MATH_PENDING_CLASS}`)).toBe(0);
    expect(libraries.ran).toEqual(["katex"]);
  });

  it("AT-FAST-21 should redraw only what waited for a library that ran on an idle turn (11-g idleTurnGranted, redrawShownWithout)", async () => {
    const { preview, libraries, drawing, markdownRenderer } = stack();
    drawing.rendering.state.setMarkdownText("# A\n\nInline $x$.\n");
    await drawing.rendering.renderAll();
    const heading = preview.querySelector("h1");
    const replace = vi.spyOn(markdownRenderer, "replaceBlocks");
    libraries.arrive("hljs"); // Why: Nothing on screen waits for it, so an idle turn runs it.
    expect(libraries.ran).toEqual([]);
    await settle();
    expect(libraries.ran).toEqual(["hljs"]);
    expect(replace).not.toHaveBeenCalled();
    libraries.arrive("katex"); // Why: The math waits for it, so it runs at once and is drawn in the queue.
    expect(libraries.ran).toEqual(["hljs", "katex"]);
    await settle();
    expect(replace).toHaveBeenCalledTimes(1);
    expect(count(preview, ".katex")).toBe(1);
    expect(preview.querySelector("h1")).toBe(heading); // Why: A block with no math is kept.
    libraries.dispatch("katex", "libraryRequested"); // Why: The library is ready, so nothing more is drawn.
    await settle();
    expect(replace.mock.results.slice(1).every((r) => r.value.length === 0)).toBe(true);
    expect(count(preview, ".katex")).toBe(1);
  });

  it("AT-FAST-22 should say so in the Loading boxes for mermaid that cannot run", async () => {
    const { preview, libraries, drawing } = stack({ mermaid: new Error("blocked") });
    drawing.rendering.state.setMarkdownText("```mermaid\nflowchart LR\n  A --> B\n```\n");
    await drawing.rendering.renderAll();
    libraries.arrive("mermaid");
    await settle();
    expect((preview.querySelector(".mermaid-loading") as Element).textContent).toBe(`${CONFIG.messages.diagram.loadFailed}\n\nflowchart LR\n  A --> B\n`);
  });

  it("AT-FAST-49 should say so at once, not Loading, on the next render (a theme switch) after mermaid failed (M3)", async () => {
    const { preview, libraries, drawing } = stack({ mermaid: new Error("blocked") });
    drawing.rendering.state.setMarkdownText("```mermaid\nflowchart LR\n  A --> B\n```\n");
    await drawing.rendering.renderAll();
    libraries.arrive("mermaid");
    await settle();
    await drawing.rendering.reRender("dark");
    expect((preview.querySelector(".mermaid-loading") as Element).textContent).toBe(`${CONFIG.messages.diagram.loadFailed}\n\nflowchart LR\n  A --> B\n`);
  });

  it("AT-FAST-23 should never draw or change the text of a user-written .mermaid-loading", async () => {
    const { preview, libraries, drawing, mermaidLib } = stack();
    drawing.rendering.state.setMarkdownText('<div id="user" class="mermaid mermaid-loading">graph TD; X-->Y</div>\n\n```mermaid\nflowchart LR\n  A --> B\n```\n');
    await drawing.rendering.renderAll();
    libraries.arrive("mermaid");
    await settle();
    expect(mermaidLib.drawn).toEqual(["flowchart LR\n  A --> B\n"]);
    expect((preview.querySelector(".md-block #user") as Element).textContent).toBe("graph TD; X-->Y");
  });

  it("AT-FAST-24 should draw again, when KaTeX runs, a block written in place with a pending formula", () => {
    const { preview, markdownRenderer } = stack();
    const block = { id: 1, raw: "| a |\n|---|\n| $x$ |\n", type: "table" };
    const model = { links: {}, getBlocks: () => [block], startsWithBom: () => false };
    markdownRenderer.renderBlocks(model as unknown as MarkdownBlockModel);
    expect(count(preview, `.${MATH_PENDING_CLASS}`)).toBe(1);
    markdownRenderer.markWrittenInPlace(block, model.links);
    markdownRenderer.useLibrary("katex", katex);
    const replaced = markdownRenderer.replaceBlocks(model as unknown as MarkdownBlockModel, model as unknown as MarkdownBlockModel);
    expect(replaced).toHaveLength(1);
    expect(count(preview, ".katex")).toBe(1);
  });
});

describe("the look before a library has run (INV-81 (3))", () => {
  it("AT-FAST-43 should give the Loading box and the TeX box light and dark rules (screen), with the copy bar waiting for the drawing", async () => {
    const { readFileSync } = await import("node:fs");
    const { fileURLToPath } = await import("node:url");
    const { dirname, resolve } = await import("node:path");
    const file = resolve(dirname(fileURLToPath(import.meta.url)), "../css/style.css");
    const css = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
    expect(css).toMatch(/\.mermaid\.mermaid-loading,\s*\.plantuml-loading \{[^}]*border: 2px dashed/);
    expect(css).toMatch(/\n\.math-pending \{[^}]*border: 1px dashed/);
    expect(css).toMatch(/div\.math-pending \{[^}]*white-space: pre-wrap/);
    expect(css).toMatch(/@media screen \{\s*\.dark \.mermaid\.mermaid-loading,\s*\.dark \.plantuml-loading,\s*\.dark \.math-pending \{/);
    expect(css).toMatch(/\.diagram-copy-bar:has\(\+ \.mermaid-loading\) \{\s*visibility: hidden;/);
  });
});

describe("what else waits (INV-81 (3), spec 5.17.3)", () => {
  it("AT-FAST-50 should drop on sanitizing a document's id with the app's prefix (grsmd-) and keep other ids (C1)", () => {
    const { markdownRenderer } = stack();
    const html = markdownRenderer.documentHtml('<span id="grsmd-lib-katex">x</span> <b id="GRSMD-x">y</b> <i id="note-1">z</i>').html;
    expect(html).not.toMatch(/grsmd-/i);
    expect(html).toContain('id="note-1"');
  });

  it("AT-FAST-51 should list a heading's math in the Index as its TeX, the same before and after KaTeX (L1)", async () => {
    const { default: DocumentIndex } = await import("../js/classes/DocumentIndex.ts");
    const { preview, libraries, drawing, scrollManager } = stack();
    const panel = document.createElement("div");
    panel.hidden = true;
    const column = document.createElement("div");
    column.append(panel);
    document.body.append(column);
    const button = document.createElement("button");
    const index = new DocumentIndex({ button, panel, column, preview }, scrollManager, { emptyText: "none" });
    drawing.rendering.state.setMarkdownText("# Fast $a+b$\n\nText.\n");
    await drawing.rendering.renderAll();
    index.setAvailable(true);
    index.show();
    expect(panel.textContent).toBe("Fast a+b");
    libraries.arrive("katex");
    await settle();
    await new Promise((r) => requestAnimationFrame(r));
    expect(preview.querySelector("h1 .katex")).not.toBeNull();
    expect(panel.textContent).toBe("Fast a+b");
    index.hide();
  });

  it("AT-FAST-52 should redraw a block with math when KaTeX arrives later, hold its PlantUML and send it once after the one dialog of answering (the libraries are settled) (L2, AQ7)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    vi.spyOn(plantumlRenderer, "waitForImageLoad").mockResolvedValue(true);
    const createImage = vi.spyOn(plantumlRenderer, "createImage");
    drawing.rendering.state.setMarkdownText("- $x$\n\n  ```plantuml\n  @startuml\n  A -> B\n  @enduml\n  ```\n");
    await drawing.rendering.renderAll();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(1);
    libraries.arrive("katex");
    await settle();
    expect(preview.querySelector(".katex")).not.toBeNull();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(1); // Why: The diagram is held again, not sent.
    expect(confirm).not.toHaveBeenCalled();
    expect(createImage).not.toHaveBeenCalled();
    for (const name of ["mermaid", "hljs", "plantuml"]) libraries.arrive(name);
    await settle();
    expect(libraries.isSettled()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(createImage).toHaveBeenCalledTimes(1);
    expect(preview.querySelector("img.plantuml-diagram")).not.toBeNull();
    expect(preview.querySelector(".plantuml-pending, .plantuml-loading")).toBeNull();
  });

  it("AT-FAST-56 should never send a PlantUML diagram a commit added when KaTeX arrives later, leaving it [Render] (N1, AQ7, INV-23, INV-02)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    vi.spyOn(plantumlRenderer, "waitForImageLoad").mockResolvedValue(true);
    const sent: string[] = [];
    const createImage = plantumlRenderer.createImage.bind(plantumlRenderer);
    vi.spyOn(plantumlRenderer, "createImage").mockImplementation((code) => {
      sent.push(code);
      return createImage(code);
    });
    drawing.rendering.state.setMarkdownText("```plantuml\n@startuml\nA -> B\n@enduml\n```\n\n- $x$\n");
    await drawing.rendering.renderAll();
    const list = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[1];
    drawing.editing.commitBlock(list.id, "- $x$\n\n  ```plantuml\n  @startuml\n  SECRET -> D\n  @enduml\n  ```\n");
    await settle();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(2); // Why: Both are held, as there is no dialog yet.
    libraries.arrive("katex"); // Why: The redraw of KaTeX replaces the committed block.
    await settle();
    expect(preview.querySelector(".katex")).not.toBeNull();
    for (const name of ["mermaid", "hljs", "plantuml"]) libraries.arrive(name);
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent.map((c) => c.includes("A -> B"))).toEqual([true]);
    expect(sent.some((c) => c.includes("SECRET"))).toBe(false);
    expect(preview.querySelectorAll(".plantuml-pending")).toHaveLength(1); // Why: The commit's diagram stays [Render] (INV-23).
  });

  it("AT-FAST-57 should show 'not sent' for the held diagram and send nothing on Cancel in the dialog of answering (the libraries are settled) (N1, AQ7, INV-03)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    const createImage = vi.spyOn(plantumlRenderer, "createImage");
    drawing.rendering.state.setMarkdownText("- $x$\n\n  ```plantuml\n  @startuml\n  A -> B\n  @enduml\n  ```\n");
    await drawing.rendering.renderAll();
    libraries.arrive("katex");
    await settle();
    for (const name of ["mermaid", "hljs", "plantuml"]) libraries.arrive(name);
    await settle();
    expect(preview.querySelector(".katex")).not.toBeNull();
    expect(preview.textContent).toContain(CONFIG.messages.plantuml.canceled);
    expect(createImage).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it("AT-FAST-53 should keep a block open in the editor as it was when KaTeX comes, and draw it when released (L6, Q-d1)", async () => {
    const { preview, libraries, drawing, markdownRenderer } = stack();
    drawing.rendering.state.setMarkdownText("# A\n\nInline $x$.\n");
    await drawing.rendering.renderAll();
    const para = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[1];
    drawing.rendering.holdBlock(para.id);
    libraries.arrive("katex");
    await settle();
    expect((markdownRenderer.getBlockElement(para.id) as HTMLElement).querySelector(`.${MATH_PENDING_CLASS}`)).not.toBeNull();
    expect(markdownRenderer.isStale(para.id)).toBe(true);
    drawing.rendering.releaseBlock();
    await settle();
    expect((markdownRenderer.getBlockElement(para.id) as HTMLElement).querySelector(".katex")).not.toBeNull();
    void preview;
  });
});

describe("renderers that wait for their library (INV-81 (3))", () => {
  it("AT-FAST-25 should show a Loading box with no dialog and nothing sent for PlantUML before the libraries are settled (loading), and ask once and draw it on runWaiting (M2, AQ7)", async () => {
    const preview = document.createElement("div");
    document.body.replaceChildren(preview);
    preview.innerHTML = '<pre><code class="language-plantuml">@startuml\nA -> B\n@enduml</code></pre>';
    const r = new PlantUMLRenderer(preview, null);
    const ask = vi.spyOn(r, "askConsent").mockReturnValue(true);
    vi.spyOn(r, "waitForImageLoad").mockResolvedValue(true);
    r.hold("light", preview, "consent");
    expect((preview.querySelector(".plantuml-loading") as Element).textContent).toBe("Loading diagram...");
    expect(preview.querySelector("img")).toBeNull();
    expect(ask).not.toHaveBeenCalled();
    r.useLibrary("plantuml", { encode: () => "ENC" });
    await expect(r.runWaiting()).resolves.toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(preview.querySelector(".plantuml-loading")).toBeNull();
    expect((preview.querySelector("img") as HTMLImageElement).src).toBe(`${CONFIG.plantuml.serverUrl}ENC`);
    await expect(r.runWaiting()).resolves.toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("AT-FAST-47 should not hold the render queue and ask nothing on a full render with PlantUML before the libraries are settled (loading) (M2, AQ7)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, drawing } = stack();
    drawing.rendering.state.setMarkdownText("# A\n\n```plantuml\n@startuml\nA -> B\n@enduml\n```\n");
    await drawing.rendering.renderAll(); // Why: The render settles though the encoder has not arrived.
    expect(preview.querySelector(".plantuml-loading")).not.toBeNull();
    const heading = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[0];
    drawing.editing.commitBlock(heading.id, "# B\n");
    await settle();
    expect((preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("B");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("AT-FAST-48 should start the dialog and the image request inside the click of PlantUML [Render] with the encoder (L6, AQ7)", () => {
    const preview = document.createElement("div");
    document.body.replaceChildren(preview);
    const r = new PlantUMLRenderer(preview, { encode: () => "ENC" });
    const ask = vi.spyOn(r, "askConsent").mockReturnValue(true);
    vi.spyOn(r, "waitForImageLoad").mockResolvedValue(true);
    const box = r.createPendingElement("@startuml\nA -> B\n@enduml", "light");
    preview.append(box);
    (box.querySelector("button") as HTMLButtonElement).click();
    expect(ask).toHaveBeenCalledTimes(1);
    expect((preview.querySelector("img") as HTMLImageElement).src).toBe(`${CONFIG.plantuml.serverUrl}ENC`);
  });

  it("AT-FAST-26 should show the encoding error with no dialog on [Render] and runWaiting for PlantUML without the encoder (it could not run) (AQ7)", async () => {
    const preview = document.createElement("div");
    document.body.replaceChildren(preview);
    const r = new PlantUMLRenderer(preview, null);
    const ask = vi.spyOn(r, "askConsent").mockReturnValue(true);
    const box = r.createPendingElement("@startuml\nA -> B\n@enduml", "light");
    preview.append(box);
    await expect(r.renderPending(box)).resolves.toBe(false);
    expect(preview.textContent).toContain(CONFIG.messages.plantuml.encodingFailed);
    preview.innerHTML = '<pre><code class="language-plantuml">@startuml\nC -> D\n@enduml</code></pre>';
    r.hold("light");
    await r.runWaiting();
    expect(preview.querySelectorAll(".plantuml-error")).toHaveLength(1);
    expect(preview.textContent).toBe(CONFIG.messages.plantuml.encodingFailed);
    expect(ask).not.toHaveBeenCalled();
  });

  it("AT-FAST-27 should wait for highlight.js in the code view and draw it once, colored, with its language (owner ruling 2026-10-25)", async () => {
    const preview = document.createElement("div");
    const load = deferred<CodeColorizerPort | null>();
    const r = new SourceFileRenderer(CONFIG, preview, null, false, vi.fn(), () => load.promise);
    const file = new File(["const a = 1;\n"], "a.js", { lastModified: 0 });
    const rendering = shownBy((onShown) => r.render(file, () => true, "const a = 1;\n", onShown));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(preview.innerHTML).toBe("");
    load.resolve(new HljsColorizer());
    const meta = await rendering as CodeViewMeta;
    expect(meta.language).not.toBe("plaintext");
    expect(preview.querySelector(".hljs-keyword")).not.toBeNull();
  });

  it("AT-FAST-54 should wait at most highlightWaitMs in the code view, then show plain, and color it (with its language) when highlight.js comes (M2)", async () => {
    vi.useFakeTimers();
    try {
      const { preview, libraries, drawing, sourceFileRenderer } = stack();
      const recolored: CodeViewMeta[] = [];
      sourceFileRenderer.setColoringListener({ viewRecolored: (m) => recolored.push(m), editorColorsChanged() {} });
      const file = new File(["const a = 1;\n"], "a.js", { lastModified: 0 });
      const rendering = shownBy((onShown) => drawing.viewKind.renderCodeView(file, "const a = 1;\n", onShown));
      await vi.advanceTimersByTimeAsync(CONFIG.codeView.highlightWaitMs);
      const meta = await rendering as CodeViewMeta;
      expect(meta.language).toBe("plaintext");
      expect(preview.querySelector(".hljs-keyword")).toBeNull();
      expect(preview.textContent).toContain("const a = 1;");
      libraries.arrive("hljs");
      await vi.advanceTimersByTimeAsync(10);
      expect(preview.querySelector(".hljs-keyword")).not.toBeNull();
      expect(recolored).toHaveLength(1);
      expect(recolored[0].language).not.toBe("plaintext");
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-FAST-55 should keep shown, when highlight.js comes, a Markdown document opened while the code view waits for it (M1)", async () => {
    const { preview, libraries, drawing } = stack();
    const file = new File(["const a = 1;\n"], "a.js", { lastModified: 0 });
    const coding = shownBy((onShown) => drawing.viewKind.renderCodeView(file, "const a = 1;\n", onShown));
    await drawing.viewKind.loadMarkdown("# Markdown B\n", "light");
    libraries.arrive("hljs");
    await expect(coding).resolves.toBeNull();
    await settle();
    expect((preview.querySelector("h1") as HTMLHeadingElement).textContent).toBe("Markdown B");
    expect(drawing.viewKind.isCodeViewActive()).toBe(false);
  });

  it("AT-FAST-58 (INV-81 (2)) should answer true in the renderers' queries while something is drawn without the library, and false after it ran (11-g isShownWithout, review L13)", async () => {
    const { preview, libraries, drawing, markdownRenderer, mermaidRenderer } = stack();
    drawing.rendering.state.setMarkdownText(DOC);
    await drawing.rendering.renderAll();
    expect(markdownRenderer.hasPendingMath()).toBe(true);
    expect(markdownRenderer.hasPendingHighlight()).toBe(true);
    expect(mermaidRenderer.hasLoadingBoxes()).toBe(true);
    for (const name of ["katex", "hljs", "mermaid"]) expect(drawing.redrawing.isShownWithout(name)).toBe(true);
    expect(drawing.redrawing.isShownWithout("plantuml")).toBe(false);
    for (const name of LIBRARY_NAMES) libraries.arrive(name);
    await settle();
    expect(markdownRenderer.hasPendingMath()).toBe(false);
    expect(markdownRenderer.hasPendingHighlight()).toBe(false);
    expect(mermaidRenderer.hasLoadingBoxes()).toBe(false);
    for (const name of ["katex", "hljs", "mermaid"]) expect(drawing.redrawing.isShownWithout(name)).toBe(false);
    // Why: A box the document wrote itself is not one the renderer made.
    const own = document.createElement("div");
    own.className = "mermaid-loading";
    preview.append(own);
    expect(mermaidRenderer.hasLoadingBoxes()).toBe(false);
  });

  it("AT-FAST-78 (INV-81 (3)) should name what the drawings lacked at every question until it is forgotten, and again after a later drawing that lacks it", async () => {
    vi.useFakeTimers();
    try {
      const { preview, markdownRenderer, mermaidRenderer, sourceFileRenderer } = stack();
      const lacked = () => [markdownRenderer, mermaidRenderer, sourceFileRenderer].map((renderer) => renderer.missingLibraries());
      const forget = () => [markdownRenderer, mermaidRenderer, sourceFileRenderer].forEach((renderer) => renderer.forgetMissingLibraries());
      const draw = async (formula: string) => {
        markdownRenderer.render(`${formula}\n\n${DOC}`);
        await mermaidRenderer.render("light");
        const code = document.createElement("div");
        preview.append(code);
        const drawing = sourceFileRenderer.render(new File(["const a = 1;\n"], "a.js", { lastModified: 0 }), () => true, "const a = 1;\n", () => {});
        await vi.advanceTimersByTimeAsync(CONFIG.codeView.highlightWaitMs);
        await drawing;
      };
      const all = [["hljs", "katex"], ["mermaid"], ["hljs"]];
      expect(lacked()).toEqual([[], [], []]);
      await draw("$x$");
      expect([lacked(), lacked()]).toEqual([all, all]); // Why: A question changes nothing.
      forget();
      expect(lacked()).toEqual([[], [], []]);
      await draw("$y$");
      expect(lacked()).toEqual(all);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-FAST-59 (INV-81 (3)) should answer true from isWaitingForHljs in the code view while any of two overlapping waits goes on, and while the code is shown plain (11-g isShownWithout, review L12)", async () => {
    vi.useFakeTimers();
    try {
      const preview = document.createElement("div");
      const load = deferred<CodeColorizerPort | null>();
      const r = new SourceFileRenderer(CONFIG, preview, null, false, vi.fn(), () => load.promise);
      const file = new File(["const a = 1;\n"], "a.js", { lastModified: 0 });
      expect(r.isWaitingForHljs()).toBe(false);
      const first = shownBy((onShown) => r.render(file, () => false, "const a = 1;\n", onShown)); // Why: Another document was opened meanwhile.
      await vi.advanceTimersByTimeAsync(1000);
      const second = shownBy((onShown) => r.render(file, () => true, "const a = 1;\n", onShown));
      expect(r.isWaitingForHljs()).toBe(true);
      await vi.advanceTimersByTimeAsync(CONFIG.codeView.highlightWaitMs - 1000);
      await expect(first).resolves.toBeNull(); // Why: The first wait is over, with nothing shown.
      expect(r.isWaitingForHljs()).toBe(true);
      await vi.advanceTimersByTimeAsync(1000);
      await expect(second).resolves.toMatchObject({ language: "plaintext" });
      expect(r.isWaitingForHljs()).toBe(true); // Why: The code is shown plain.
      r.useLibrary("hljs", new HljsColorizer());
      expect(r.isWaitingForHljs()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("AT-FAST-28 should show the code view as plain text without highlight.js (it could not load)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const preview = document.createElement("div");
    const r = new SourceFileRenderer(CONFIG, preview, null, false, vi.fn(), () => Promise.reject(new Error("no")));
    await r.render(new File(["const a = 1;\n"], "a.js", { lastModified: 0 }), () => true, "const a = 1;\n", () => {});
    expect(preview.textContent).toContain("const a = 1;");
    expect(preview.querySelector(".hljs-keyword")).toBeNull();
  });
});

describe("AT-LSM PlantUML waits for the four libraries to be settled (answering, then settled) (11-g, INV-81 (3), INV-02, INV-23, owner ruling AQ7)", () => {
  const PUML = (name: string) => `\`\`\`plantuml\n@startuml\n${name} -> B\n@enduml\n\`\`\`\n`;
  const allArrive = (libraries: RealLibraries) => {
    for (const name of LIBRARY_NAMES) if (libraries.libraryState(name) === "notArrived") libraries.arrive(name);
  };
  const sentCodes = (plantumlRenderer: PlantUMLRenderer) => {
    const sent: string[] = [];
    const createImage = plantumlRenderer.createImage.bind(plantumlRenderer);
    vi.spyOn(plantumlRenderer, "createImage").mockImplementation((code) => {
      sent.push(code);
      return createImage(code);
    });
    vi.spyOn(plantumlRenderer, "waitForImageLoad").mockResolvedValue(true);
    return sent;
  };

  it("AT-LSM-12 (INV-02, INV-23) should show no dialog and send nothing before the libraries are settled, and in answering show one dialog in the render queue, send the full render's diagrams, keep a commit's diagram [Render] and keep the reading place", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer, scrollManager } = stack();
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText(`# T\n\n${PUML("FULL1")}\n${PUML("FULL2")}\nText.\n`);
    await drawing.rendering.renderAll();
    const text = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[3];
    drawing.editing.commitBlock(text.id, PUML("COMMIT"));
    await settle();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(3);
    expect(confirm).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    const restore = vi.spyOn(scrollManager, "restoreReadingAnchor");
    const place = { blockId: 1, offset: 3 };
    vi.spyOn(scrollManager, "captureReadingAnchor").mockReturnValue(place as unknown as ReadingPlace);
    allArrive(libraries);
    expect(confirm).not.toHaveBeenCalled(); // Why: In answering, runWaiting waits for its turn in the queue.
    await settle();
    expect(libraries.isSettled()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent.map((c) => (c.match(/(\w+) -> B/) as RegExpMatchArray)[1]).sort()).toEqual(["FULL1", "FULL2"]);
    expect(preview.querySelectorAll(".plantuml-pending")).toHaveLength(1);
    expect((preview.querySelector(".plantuml-pending") as Element).previousElementSibling).toBeNull();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(0);
    expect(restore).toHaveBeenCalledWith(place);
    // Why: After settled, each full render asks again with no hold (INV-02).
    await drawing.rendering.reRender("dark");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(0);
  });

  it("AT-LSM-13 (INV-03) should show 'not sent' for the held diagrams, send nothing and keep a commit's diagram [Render] on Cancel in answering (the libraries are settled)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText(`${PUML("FULL")}\nText.\n`);
    await drawing.rendering.renderAll();
    drawing.editing.commitBlock((drawing.body.getModel() as MarkdownBlockModel).getBlocks()[1].id, PUML("COMMIT"));
    await settle();
    allArrive(libraries);
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    expect(preview.textContent).toContain(CONFIG.messages.plantuml.canceled);
    expect(preview.querySelectorAll(".plantuml-pending")).toHaveLength(1);
  });

  it("AT-LSM-14 (INV-81 (3)) should show no dialog in answering and the encoding error on every held diagram and on later renders when the encoder could not run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer } = stack({ plantuml: new Error("blocked") });
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText(`${PUML("FULL")}\nText.\n`);
    await drawing.rendering.renderAll();
    drawing.editing.commitBlock((drawing.body.getModel() as MarkdownBlockModel).getBlocks()[1].id, PUML("COMMIT"));
    await settle();
    allArrive(libraries);
    await settle();
    expect(libraries.isFailed("plantuml")).toBe(true);
    expect(libraries.isSettled()).toBe(true);
    expect(preview.querySelectorAll(".plantuml-error")).toHaveLength(2);
    await drawing.rendering.reRender("dark");
    expect(preview.querySelectorAll(".plantuml-error")).toHaveLength(2);
    expect(confirm).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  it("AT-LSM-15 (INV-81 (3)) should drop the held boxes, show no dialog and settle the page on Clear, or another document, before the libraries are settled (review N5)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const cleared = stack();
    cleared.drawing.rendering.state.setMarkdownText(PUML("CLEARED"));
    await cleared.drawing.rendering.renderAll();
    expect(cleared.preview.querySelectorAll(".plantuml-loading")).toHaveLength(1);
    cleared.drawing.viewKind.clear(); // Why: The page is still loading.
    expect(cleared.libraries.currentPageStartupState).toBe("loading");
    expect(cleared.preview.querySelectorAll(".plantuml-loading")).toHaveLength(0);
    allArrive(cleared.libraries);
    await settle();
    expect(cleared.libraries.currentPageStartupState).toBe("settled");
    expect(confirm).not.toHaveBeenCalled();

    const replaced = stack();
    replaced.drawing.rendering.state.setMarkdownText(PUML("OLD"));
    await replaced.drawing.rendering.renderAll();
    expect(replaced.preview.querySelectorAll(".plantuml-loading")).toHaveLength(1);
    await replaced.drawing.viewKind.loadMarkdown("# New\n\nNo diagram.\n", "light");
    expect(replaced.libraries.currentPageStartupState).toBe("loading");
    expect(replaced.preview.querySelectorAll(".plantuml-loading")).toHaveLength(0);
    allArrive(replaced.libraries);
    await settle();
    expect(replaced.libraries.currentPageStartupState).toBe("settled");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("AT-LSM-25 (INV-81 (3), INV-02) should go from answering to settled with no held box (a document without PlantUML), and ask once and send on a later full render (review N4)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText("# Title\n\nNo diagram.\n");
    await drawing.rendering.renderAll();
    allArrive(libraries);
    await settle();
    expect(libraries.currentPageStartupState).toBe("settled");
    expect(confirm).not.toHaveBeenCalled();
    await drawing.viewKind.loadMarkdown(PUML("LATER"), "light");
    await settle();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(0);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent.map((c) => (c.match(/(\w+) -> B/) as RegExpMatchArray)[1])).toEqual(["LATER"]);
  });

  it("AT-LSM-18 (INV-02, INV-81 (3)) should run KaTeX's queued redraw in answering, before runWaiting, when KaTeX is the last library, and still give the full render one dialog for all its diagrams (G6)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText(`- $x$\n\n  \`\`\`plantuml\n  @startuml\n  MATH -> B\n  @enduml\n  \`\`\`\n\n${PUML("OTHER")}`);
    await drawing.rendering.renderAll();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(2);
    for (const name of ["mermaid", "hljs", "plantuml"]) libraries.arrive(name);
    await settle();
    expect(libraries.isSettled()).toBe(false);
    expect(confirm).not.toHaveBeenCalled();
    libraries.arrive("katex"); // Why: Ready, the redraw is queued and then answering queues runWaiting.
    await settle();
    expect(libraries.isSettled()).toBe(true);
    expect(preview.querySelector(".katex")).not.toBeNull();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent.map((c) => (c.match(/(\w+) -> B/) as RegExpMatchArray)[1]).sort()).toEqual(["MATH", "OTHER"]);
    expect(preview.querySelectorAll(".plantuml-loading, .plantuml-pending")).toHaveLength(0);
  });

  it("AT-LSM-19 (INV-03) should show one dialog, both diagrams 'not sent' and send nothing on Cancel in the same case (G6)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const { preview, libraries, drawing, plantumlRenderer } = stack();
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText(`- $x$\n\n  \`\`\`plantuml\n  @startuml\n  MATH -> B\n  @enduml\n  \`\`\`\n\n${PUML("OTHER")}`);
    await drawing.rendering.renderAll();
    for (const name of ["mermaid", "hljs", "plantuml"]) libraries.arrive(name);
    await settle();
    libraries.arrive("katex");
    await settle();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([]);
    expect(preview.querySelectorAll(".plantuml-error")).toHaveLength(2);
    expect(preview.textContent).toContain(CONFIG.messages.plantuml.canceled);
  });

  it("AT-LSM-23 (INV-02, INV-81 (3)) should join the full render's PlantUML step and the queued KaTeX redraw into one dialog when the libraries settle while the full render draws its diagrams (G6, review L1)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const mermaid = fakeMermaid();
    const { draw } = mermaid;
    let libraries = null as unknown as RealLibraries;
    // Why: The full render yields inside mermaid's step, and KaTeX and the encoder arrive and run meanwhile.
    mermaid.draw = vi.fn(async (...args) => {
      if (libraries.libraryState("plantuml") === "notArrived") {
        libraries.arrive("katex");
        libraries.arrive("plantuml");
        await settle();
      }
      return draw(...args);
    });
    const parts = stack({ mermaid });
    libraries = parts.libraries;
    const { preview, drawing, plantumlRenderer } = parts;
    const sent = sentCodes(plantumlRenderer);
    libraries.arrive("mermaid");
    libraries.arrive("hljs");
    await settle();
    drawing.rendering.state.setMarkdownText(`- $x$\n\n  \`\`\`plantuml\n  @startuml\n  MATH -> B\n  @enduml\n  \`\`\`\n\n${PUML("OTHER")}\n\`\`\`mermaid\nflowchart LR\n  A --> B\n\`\`\`\n`);
    await drawing.rendering.renderAll();
    await settle();
    expect(mermaid.draw).toHaveBeenCalled();
    expect(libraries.isSettled()).toBe(true);
    expect(preview.querySelector(".katex")).not.toBeNull();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent.map((c) => (c.match(/(\w+) -> B/) as RegExpMatchArray)[1]).sort()).toEqual(["MATH", "OTHER"]);
    expect(preview.querySelectorAll(".plantuml-loading, .plantuml-pending")).toHaveLength(0);
  });

  it("AT-LSM-24 (INV-23, INV-81 (3)) should turn the held diagram of a block open in the editor into [Render] when the editor closes, show one dialog for the others and send nothing of it (review M2)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { preview, libraries, drawing, plantumlRenderer, markdownRenderer } = stack();
    const sent = sentCodes(plantumlRenderer);
    drawing.rendering.state.setMarkdownText(`${PUML("OPEN")}\n${PUML("OTHER")}`);
    await drawing.rendering.renderAll();
    expect(preview.querySelectorAll(".plantuml-loading")).toHaveLength(2);
    const block = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[0];
    const wrapper = markdownRenderer.getBlockElement(block.id) as HTMLElement;
    // Why: When the editor opens, the block is held and its children are kept aside (BlockEditController, 5.14.6).
    drawing.rendering.holdBlock(block.id);
    const saved = [...wrapper.childNodes];
    wrapper.replaceChildren(document.createElement("textarea"));
    allArrive(libraries);
    await settle();
    expect(libraries.isSettled()).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent.map((c) => (c.match(/(\w+) -> B/) as RegExpMatchArray)[1])).toEqual(["OTHER"]);
    // Why: With Esc and nothing changed the children come back and the hold is released.
    wrapper.replaceChildren(...saved);
    drawing.rendering.releaseBlock();
    await settle();
    expect(wrapper.querySelector(".plantuml-loading")).toBeNull();
    expect((wrapper.querySelector(".plantuml-pending button") as Element).textContent).toBe(CONFIG.messages.edit.plantumlRenderButton);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it("AT-LSM-16 (INV-02, INV-81 (3)) should hand KaTeX in the full render's step when settled from the start (dev server), with one dialog and each diagram sent once, never again by the math redraw (AQ7, no resend)", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const preview = document.createElement("div");
    preview.id = "preview";
    document.body.replaceChildren(preview);
    const provided = { katex, hljs: new HljsColorizer(), mermaid: fakeMermaid(), plantuml: { encode: (c: string) => `enc(${c.length})` } };
    const libraries = new LibraryLoader(fakeBoot({ provided }), document.implementation.createHTMLDocument(""), { idle: (t) => setTimeout(t, 0) });
    const marked = new Marked();
    const math = lazyMath(markedKatex, { throwOnError: false });
    marked.use(math.extension);
    const markdownRenderer = new MarkdownRenderer(preview, new MarkedParser(marked), null, new DompurifyDocumentSanitizer(), undefined, math);
    const plantumlRenderer = new PlantUMLRenderer(preview, libraries.peek("plantuml") as unknown as PlantUmlEncoderPort);
    const sent = sentCodes(plantumlRenderer);
    const drawing = createDrawingSide(new ApplicationState(), markdownRenderer, new MermaidRenderer(preview, null), plantumlRenderer, new ScrollMemento(preview), viewPortOf(preview), new SourceFileRenderer(CONFIG, preview, null, false, vi.fn(), () => libraries.get("hljs") as Promise<CodeColorizerPort>), new EventTurn(), libraries);
    libraries.connect(drawing.redrawing);
    libraries.dispatchPage("coreStarted", {});
    expect(libraries.isSettled()).toBe(true);
    drawing.rendering.state.setMarkdownText(`- $x$\n\n  \`\`\`plantuml\n  @startuml\n  A -> B\n  @enduml\n  \`\`\`\n\n${PUML("C")}`);
    await drawing.rendering.renderAll();
    await settle();
    expect(preview.querySelectorAll(".katex")).toHaveLength(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(2);
    // Why: A commit in the math block draws it again, its diagram is [Render] and nothing is sent.
    const list = (drawing.body.getModel() as MarkdownBlockModel).getBlocks()[0];
    drawing.editing.commitBlock(list.id, "- $y$\n\n  ```plantuml\n  @startuml\n  A -> B\n  @enduml\n  ```\n");
    await settle();
    expect(preview.querySelectorAll(".plantuml-pending")).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

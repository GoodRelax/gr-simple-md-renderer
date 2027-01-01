import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, relative, resolve } from "node:path";
import { errorNameForLog } from "../js/textTransforms.ts";
import { Marked } from "marked";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import type MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MermaidRenderer from "../js/classes/MermaidRenderer.ts";
import type PlantUMLRenderer from "../js/classes/PlantUMLRenderer.ts";
import EventTurn from "../js/classes/EventTurn.ts";
import { connectedDrawing } from "./helpers/connectedDrawing.ts";
import ApplicationState from "../js/classes/ApplicationState.ts";
import { listFiles } from "./helpers/listFiles.ts";
import { isAstNode, parseRuntimeAst } from "./helpers/runtimeAst.ts";
import type { CodeColorizerPort, DiagramDrawer } from "../js/libraryPorts.ts";
import type { ESTree } from "vite";
import type { AstNode } from "./helpers/runtimeAst.ts";
import { drawingOf } from "./helpers/fakeDrawer.ts";
import { viewPortOf } from "./helpers/viewPort.ts";
import { markdownRendererOf } from "./helpers/markdownRendererOf.ts";
import { plantUmlPartsOf, sentBy } from "./helpers/consentParts.ts";
import type ScrollMemento from "../js/classes/ScrollMemento.ts";
import type SourceFileRenderer from "../js/classes/SourceFileRenderer.ts";

// Spec: CON-03, AT-ELN-01, AT-ELN-02, AT-ELN-03, AT-ELN-04, AT-ELN-11, AT-ELN-12, AT-ELN-13, AT-ELN-14, AT-ELN-15.

const here = dirname(fileURLToPath(import.meta.url));
const srcJs = resolve(here, "../js");

describe("AT-ELN errorNameForLog: a console line names an error and leaves its message out (CON-03, RVF-52)", () => {
  it("AT-ELN-01 CON-03 should give the name of the error, or the type for a thrown non-object, in letters, digits and _ only", () => {
    expect(errorNameForLog(new SyntaxError("Parse error on line 2: secret"))).toBe("SyntaxError");
    expect(errorNameForLog(new DOMException("a.md was changed", "NotAllowedError"))).toBe("NotAllowedError");
    expect(errorNameForLog("Parse error on line 2: secret")).toBe("string");
    expect(errorNameForLog(undefined)).toBe("undefined");
    expect(errorNameForLog(null)).toBe("object");
    expect(errorNameForLog({ name: "Bad <name> 1" })).toBe("Badname1");
    expect(errorNameForLog({ name: "!!" })).toBe("unknown");
    expect(errorNameForLog({ name: "x".repeat(100) })).toBe("x".repeat(64));
  });

  it("AT-ELN-02 CON-03 should put only the error's name on the console for a Mermaid syntax error that quotes the diagram", async () => {
    const preview = document.createElement("div");
    preview.innerHTML = '<div data-block-id="4"><pre><code class="language-mermaid">flowchart TD\n  secret text --&gt;</code></pre></div>';
    const mermaid = { draw: async () => ({ content: null, error: new Error("Parse error on line 2: secret text -->") }) };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await new MermaidRenderer(preview, mermaid).render("light");
    expect(logged.mock.calls).toEqual([["Mermaid drawing of diagram 1 in block 4 failed:", "Error"]]);
    logged.mockRestore();
  });

  it("AT-ELN-03 CON-03 should use the console in src/js only in direct calls, with each argument a text, errorNameForLog(...) or a listed value", () => {
    const uses = listFiles(srcJs, /\.[jt]s$/).map((file) => ({ file: relative(srcJs, file).replace(/\\/g, "/"), ...consoleUses(readFileSync(file, "utf8")) }));
    const offenders = uses.flatMap(({ file, calls, others }) => [
      ...others.map((text) => `${file}: ${text}`),
      ...calls.filter((call) => !call.args.every((arg) => isSafeArgument(arg, LISTED_VALUES[file] ?? []))).map((call) => `${file}: ${call.text}`),
    ]);
    expect(offenders).toEqual([]);
    // Why: With no call found the check above would pass on nothing.
    expect(uses.flatMap(({ calls }) => calls).length).toBeGreaterThan(20);
  });

  it.each([
    ["error", 'try { f(); } catch (error) { console.error("x", error); }'],
    ["e", 'try { f(); } catch (e) { console.error("x", e); }'],
    ["reason", 'f().catch((reason) => console.warn("x:", reason));'],
    ["a message", 'try { f(); } catch (caught) { console.error("x", caught.message); }'],
    ["a template", "try { f(); } catch (e) { console.log(`x ${e}`); }"],
    ["a sum", 'try { f(); } catch (e) { console.log("x" + e); }'],
    ["a spread", 'console.log(...parts);'],
    ["a method handed over", "f().catch(console.error);"],
    ["the console under another name", "const c = console; c.log(1);"],
    ["the console of the window", "window.console.log(text);"],
    ["a computed method", 'console[level]("x");'],
  ])("AT-ELN-04 CON-03 should catch %s in the check of AT-ELN-03", (_label, src) => {
    const { calls, others } = consoleUses(src);
    expect(others.length > 0 || calls.some((call) => !call.args.every((arg) => isSafeArgument(arg, [])))).toBe(true);
  });
});

describe("AT-ELN a console line of an error names its step and the item it was at (CON-03, RVF-51)", () => {
  const FILES = listFiles(srcJs, /\.ts$/).map((file) => relative(srcJs, file).replace(/\\/g, "/")).filter((file) => /console\.error\(/.test(readFileSync(resolve(srcJs, file), "utf8")));
  // Summary: These lines shall name an item that is there once, so they have no number.
  const ONLY_ONE = ["Markdown parse of the whole document failed:", "Markdown block split failed: the document is edited as one block.", "Loading highlight.js for the code view failed:", "Preparing the print failed:",
    "Linked folder check failed", "Linked receipt check failed", "Linked channel opening failed", "Linked document receipt failed", "Copying the path of the folder failed:", "Opening the linked document failed:"];

  /** Summary: The function shall run work and return the console lines it left. */
  async function linesOf(work: () => unknown): Promise<unknown[][]> {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await work();
      return logged.mock.calls;
    } finally {
      logged.mockRestore();
    }
  }
  // Why: marked.Lexer is called with new, so this is no arrow function.
  function fail(): never {
    throw new RangeError("secret text of the document");
  }
  const previewOf = (html: string) => {
    const preview = document.createElement("div");
    preview.innerHTML = html;
    return preview;
  };

  it.each(FILES)("AT-ELN-11 should hold in every error line of %s the number, the id or the name of its item, or name an item that is there once (RVF-51)", (file) => {
    const { calls } = consoleUses(readFileSync(resolve(srcJs, file), "utf8"));
    expect(calls.length).toBeGreaterThan(0);
    const without = calls.filter(({ text }) => text.startsWith("console.error")).filter(({ args: [first] }) => !(first.type === "TemplateLiteral" && first.expressions.length > 0) && !(first.type === "Literal" && ONLY_ONE.includes(String(first.value))));
    expect(without.map((call) => call.text)).toEqual([]);
  });

  it("AT-ELN-12 CON-03 should name the second of two failing Mermaid diagrams by its block, also while the block above is open in an editor", async () => {
    const html = '<div data-block-id="3"><pre><code class="language-mermaid">secret one</code></pre></div><div data-block-id="5"><pre><code class="language-mermaid">secret two</code></pre></div>';
    const second = "Mermaid drawing of diagram 1 in block 5 failed:";
    const mermaid: DiagramDrawer = { draw: async (source) => (source === "secret two" ? { content: null, error: new RangeError("secret") } : drawingOf()) };
    expect(await linesOf(() => new MermaidRenderer(previewOf(html), mermaid).render("light"))).toEqual([[second, "RangeError"]]);
    const edited = previewOf(html.replace(/<pre>.*?<\/pre>/, "<textarea></textarea>"));
    expect(await linesOf(() => new MermaidRenderer(edited, mermaid).render("light"))).toEqual([[second, "RangeError"]]);
  });

  it("AT-ELN-13 CON-03 should name diagram 2 of the block in both lines when the second of two PlantUML diagrams cannot be encoded and the step fails at the second one", async () => {
    const html = '<div data-block-id="6"><pre><code class="language-plantuml">secret one</code></pre><pre><code class="language-puml">secret two</code></pre></div>';
    const encoder = { encode: (text: string) => (text === "secret two" ? fail() : "x") as unknown as string };
    vi.stubGlobal("confirm", () => true);
    const encoding = plantUmlPartsOf(previewOf(html), encoder);
    sentBy(encoding.renderer);
    expect(await linesOf(() => encoding.sending.runPlantUmlStep({ theme: "light", mode: "consent" }))).toEqual([["PlantUML encoding of diagram 2 in block 6 failed:", "RangeError"]]);
    vi.unstubAllGlobals();
    const placing = plantUmlPartsOf(previewOf(html), encoder);
    const showRenderBox = placing.renderer.showRenderBox.bind(placing.renderer);
    vi.spyOn(placing.renderer, "showRenderBox").mockImplementation((place, press) => (place.textContent === "secret two" ? fail() : showRenderBox(place, press)) as HTMLElement);
    expect(await linesOf(() => placing.sending.runPlantUmlStep({ theme: "light", mode: "placeholder" }))).toEqual([["PlantUML placeholder step failed at diagram 2 in block 6:", "RangeError"]]);
  });

  it("AT-ELN-14 CON-03 should name the block, the document or the code block in the line for a failed parse of a block, of a table cell and of the document, and a failed coloring of a code block", async () => {
    const marked = new Marked();
    const preview = document.createElement("div");
    const colorizer: CodeColorizerPort = { isKnownLanguage: () => true, detect: () => null, color: fail, prepare: fail, hasLanguageName: () => true, colorBlock: fail };
    const renderer = markdownRendererOf(preview, new MarkedParser(marked), { colorizer });
    const model = MarkdownBlockModel.fromBody("secret one\n\n```js\nsecret two\n```\n", (src) => marked.lexer(src), 7);
    expect(await linesOf(() => renderer.renderBlocks(model))).toEqual([["Coloring of code block 1 in block 8 failed:", "RangeError"]]);
    vi.spyOn(marked, "Lexer").mockImplementation(fail);
    vi.spyOn(marked, "parse").mockImplementation(fail);
    expect(await linesOf(() => renderer.renderBlocks(model))).toEqual([7, 8].map((id) => [`Markdown parse of block ${id} failed:`, "RangeError"]));
    expect(await linesOf(() => renderer.inlineHtml("secret cell", undefined, 8))).toEqual([["Markdown parse of a table cell in block 8 failed:", "RangeError"]]);
    expect(await linesOf(() => renderer.render("secret"))).toEqual([["Markdown parse of the whole document failed:", "RangeError"]]);
    vi.restoreAllMocks();
  });

  it("AT-ELN-15 CON-03 should name the step and the render generation it began in when a render step or a near draw fails", async () => {
    const drawing = connectedDrawing(
      new ApplicationState(),
      { lex: () => [] } as unknown as MarkdownRenderer,
      { drawNearest: fail } as unknown as MermaidRenderer,
      { boxesOf: fail } as unknown as PlantUMLRenderer,
      { readScrollTop: fail, captureReadingAnchor: () => null, watchUserMoves: () => ({ place: () => null, stop: vi.fn() }) } as unknown as ScrollMemento,
      viewPortOf(document.createElement("div")),
      {} as SourceFileRenderer,
      new EventTurn(),
    );
    expect(await linesOf(() => drawing.viewKind.startEmptyDocument())).toEqual(["failed", "again failed"].map((end) => [`Drawing the document of render generation 1 ${end}:`, "RangeError"]));
    expect(await linesOf(() => { drawing.sending.runWaitingPlantUml(); return drawing.queue.rendered(); })).toEqual([['Render step "waiting PlantUML" of render generation 1 failed:', "RangeError"]]);
    vi.useFakeTimers();
    expect(await linesOf(() => { drawing.diagrams.drawNearDiagrams(); return vi.runAllTimersAsync(); })).toEqual([["Drawing the diagrams near the view of render generation 1 failed:", "RangeError"]]);
    vi.spyOn(drawing.redrawing.mermaidRenderer, "drawNearest").mockImplementation(async () => {
      drawing.viewKind._clearDocument();
      await null;
      return fail();
    });
    expect(await linesOf(() => { drawing.diagrams.drawNearDiagrams(); return vi.runAllTimersAsync(); })).toEqual([["Drawing the diagrams near the view of render generation 1 failed:", "RangeError"]]);
    vi.useRealTimers();
  });
});

/**
 * Summary: The constant shall hold per file the values that a console call may print besides fixed text: a library's name, a step's name, an editor's name, a part of the page to print, which of two waits ended (inserted or empty), a number of milliseconds, the place of a diagram or a code block (its number in its block and the id of the block), the id of a block, the number of a document or of a render generation since the start, and the save log's line (INV-109 (4)).
 */
const LISTED_VALUES: Record<string, string[]> = {
  "attemptEach.ts": ["number", "count", "where"],
  "classes/BackgroundTask.ts": ["kind"],
  "classes/BlockEditController.ts": ["opened", "openedOn", "now"],
  "classes/BlockTextarea.ts": ["blockId"],
  "classes/BrowserImagePaste.ts": ["requestNumber"],
  "classes/DiagramCopyController.ts": ["place"],
  "classes/SwitchDocument.ts": ["name", "documentId"],
  "classes/EditCodeText.ts": ["openedOn", "now"],
  "classes/FollowLauncherLink.ts": ["trigger", "source"],
  "classes/FindReplacement.ts": ["event", "currentFindReplaceState", "documentId"],
  "classes/DocumentIndex.ts": ["event", "currentIndexStageState"],
  "classes/OpenLinkedDocument.ts": ["openingNumber"],
  "classes/TabHandover.ts": ["sendFailure", "tabNumber"],
  "classes/TellFullPathLinks.ts": ["documentId"],
  "classes/JsonWindowLayer.ts": ["event", "currentJsonLayerState"],
  "runLinkedTransitions.ts": ["event", "currentLinkedState"],
  "classes/LibraryLoader.ts": ["name", "action"],
  "classes/MarkdownRenderer.ts": ["id", "blockId", "place"],
  "classes/MermaidRenderer.ts": ["place"],
  "classes/PaperLayout.ts": ["part"],
  "classes/AskToSendDiagrams.ts": ["mode", "place"],
  "classes/PlantUMLRenderer.ts": ["where"],
  "classes/RenderQueue.ts": ["step", "generation"],
  "classes/DrawDiagrams.ts": ["generation"],
  "classes/RenderDocument.ts": ["generation", "id", "event", "currentDocumentDrawingState"],
  "classes/SaveCodeDocument.ts": ["generation"],
  "classes/SaveMarkdownDocument.ts": ["documentId"],
  "classes/SaveTrace.ts": ["line"],
  "editSteps.ts": ["step"],
  "classes/TableCellEditor.ts": ["openedOn", "now"],
  "classes/TopEditor.ts": ["documentId", "openedOn", "now"],
  "utils.ts": ["timeout"],
};

type ConsoleCall = { text: string; args: ESTree.Argument[] };

/**
 * Summary: The function shall return the direct calls console.method(...) of a source and the text around every other use of the console.
 */
function consoleUses(src: string): { calls: ConsoleCall[]; others: string[] } {
  const calls: ConsoleCall[] = [];
  const others: string[] = [];
  const visit = (node: unknown, parents: AstNode[]) => {
    if (!isAstNode(node)) return;
    const [parent, grandparent] = parents;
    const isKey = parent?.type === "Property" && parent.key === node && !parent.computed && !parent.shorthand;
    if (node.type === "Identifier" && node.name === "console" && !isKey) {
      const isDirect = parent?.type === "MemberExpression" && parent.object === node && !parent.computed && grandparent?.type === "CallExpression" && grandparent.callee === parent;
      if (isDirect) calls.push({ text: src.slice(grandparent.start, grandparent.end), args: grandparent.arguments });
      else others.push(src.slice((parent ?? node).start, (parent ?? node).end));
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach((child) => visit(child, [node, ...parents.slice(0, 1)]));
      else if (value && typeof value === "object") visit(value, [node, ...parents.slice(0, 1)]);
    }
  };
  visit(parseRuntimeAst(src), []);
  return { calls, others };
}

/**
 * @param arg - an argument of a console call
 * @param listed - the names of the file's listed values
 */
function isSafeArgument(arg: ESTree.Argument, listed: string[]): boolean {
  if (arg.type === "Literal") return true;
  if (arg.type === "TemplateLiteral") return arg.expressions.every((part) => isSafeArgument(part, listed));
  if (arg.type === "CallExpression") return arg.callee.type === "Identifier" && arg.callee.name === "errorNameForLog";
  return arg.type === "Identifier" && listed.includes(arg.name);
}

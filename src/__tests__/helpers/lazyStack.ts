import { vi } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import katex from "katex";
import ApplicationState from "../../js/classes/ApplicationState.ts";
import DompurifyDocumentSanitizer from "../../js/classes/DompurifyDocumentSanitizer.ts";
import EventTurn from "../../js/classes/EventTurn.ts";
import HljsColorizer from "../../js/classes/HljsColorizer.ts";
import LibraryLoader from "../../js/classes/LibraryLoader.ts";
import MarkdownRenderer from "../../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../../js/classes/MarkedParser.ts";
import MermaidRenderer from "../../js/classes/MermaidRenderer.ts";
import PlantUMLRenderer from "../../js/classes/PlantUMLRenderer.ts";
import ScrollMemento from "../../js/classes/ScrollMemento.ts";
import SourceFileRenderer from "../../js/classes/SourceFileRenderer.ts";
import { CONFIG } from "../../js/config.ts";
import { createDrawingSide } from "../../js/drawingSide.ts";
import { lazyMath } from "../../js/lazyMath.ts";
import { LIBRARY_NAMES } from "../../js/libraryNames.ts";
import { arriveData, fakeBoot } from "./fakeBoot.ts";
import { drawingOf } from "./fakeDrawer.ts";
import { viewPortOf } from "./viewPort.ts";
import type { CodeColorizerPort, DiagramDrawer } from "../../js/libraryPorts.ts";

/** Summary: The function shall wait until all has run that waits for no more than a turn. */
export const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
};

/** Summary: The function shall make a mermaid stand-in that notes the source of each diagram it is asked for. */
export function fakeMermaid() {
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
export type RealLibraries = LibraryLoader & { ran: string[]; arrive: (name: string) => HTMLScriptElement };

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
export function stack(libs = {}) {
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

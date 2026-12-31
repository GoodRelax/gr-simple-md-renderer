// Why: Only the dev server (vite.config.js, devLibraries) runs this file, before main.ts, to provide the receiver and the on-demand libraries at once.
import { installBoot } from "../boot.ts";
import HljsColorizer from "../classes/HljsColorizer.ts";
import PlantUmlTextEncoder from "../classes/PlantUmlTextEncoder.ts";
import katex from "katex";
import packed from "grsmd-spell-dictionary";
import hljsSource from "grsmd-hljs-source";
import mermaidSource from "grsmd-mermaid-source";
import { WORKER_LIBRARY_NAME } from "../libraryNames.ts";

installBoot(window);
const boot = globalThis.__grsmdBoot;
boot.provide("hljs", new HljsColorizer());
boot.provide("katex", katex);
boot.provide("plantuml", new PlantUmlTextEncoder());
boot.provide("spell", { packed });

/** @purity non-pure */
function putData(name: string, code: string) {
  const data = document.createElement("script");
  data.type = "text/plain";
  data.textContent = code;
  boot.data.set(name, data);
}

// Spec: INV-129.
// Why: The built page has highlight.js as a data block for the worker; here an element of the same shape stands in for it, and the loader never runs it because the library is provided.
putData(WORKER_LIBRARY_NAME, hljsSource);
// Spec: 5.28.
// Why: The loader adapts mermaid when it has run, so here too it runs from the text of its script.
putData("mermaid", mermaidSource);
boot.arrived.add("mermaid");
// Spec: 5.28.6.
console.info("The dev server gives KaTeX's fonts as files, so each formula in a diagram is shown as its source in red. The built page draws it.");

// Why: Only the dev server (vite.config.js, devLibraries) runs this file, before main.ts, to provide the receiver and the on-demand libraries at once.
import { installBoot } from "../boot.ts";
import mermaid from "mermaid";
import hljs from "highlight.js/lib/common";
import katex from "katex";
import plantumlEncoder from "plantuml-encoder";
import packed from "grsmd-spell-dictionary";
import hljsSource from "grsmd-hljs-source";
import { WORKER_LIBRARY_NAME } from "../libraryNames.ts";

installBoot(window);
const boot = globalThis.__grsmdBoot;
boot.provide("mermaid", mermaid);
boot.provide("hljs", hljs);
boot.provide("katex", katex);
boot.provide("plantuml", plantumlEncoder);
boot.provide("spell", { packed });

// Spec: INV-129.
// Why: The built page has highlight.js as a data block for the worker; here an element of the same shape stands in for it, and the loader never runs it because the library is provided.
const data = document.createElement("script");
data.type = "text/plain";
data.textContent = hljsSource;
boot.data.set(WORKER_LIBRARY_NAME, data);

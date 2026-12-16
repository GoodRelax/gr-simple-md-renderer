// Why: Only the dev server (vite.config.js, devLibraries) runs this file, before main.js, to provide the receiver and the on-demand libraries at once.
import { installBoot } from "../boot.js";
import mermaid from "mermaid";
import hljs from "highlight.js/lib/common";
import katex from "katex";
import plantumlEncoder from "plantuml-encoder";
import packed from "grsmd-spell-dictionary";

installBoot(window);
const boot = globalThis.__grsmdBoot;
boot.provide("mermaid", mermaid);
boot.provide("hljs", hljs);
boot.provide("katex", katex);
boot.provide("plantuml", plantumlEncoder);
boot.provide("spell", { packed });

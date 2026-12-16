// Spec: INV-81.
// Why: The core keeps the math tokenizer (marked-katex-extension, src/js/lazyMath.js), so this file is KaTeX itself; see mermaid.js.
import katex from "katex";

globalThis.__grsmdBoot.provide("katex", katex);

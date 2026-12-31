// Spec: INV-81.
// Why: The core keeps the math tokenizer (marked-katex-extension, src/js/lazyMath.ts), so this file is KaTeX itself; see mermaid.ts.
import katex from "katex";

globalThis.__grsmdBoot.provide("katex", katex);

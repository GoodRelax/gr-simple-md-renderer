import katex from "katex";
import markedKatex from "marked-katex-extension";
import { lazyMath } from "../../js/lazyMath.ts";

/**
 * Summary: The function shall return the math extension for a marked instance of a test, with KaTeX there from the start.
 * Why: The product reads math by its own rules (lazyMath.ts), so a test that reads a document takes them too and not those of marked-katex-extension.
 */
export const mathExtension = () => lazyMath(markedKatex, { throwOnError: false }, katex).extension;

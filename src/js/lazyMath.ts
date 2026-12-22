// Spec: INV-81 (3), INV-77.
// Why: marked-katex-extension finds the math ($...$, $$...$$) as it always does, so the tokens, the
// blocks and the edit model are the same with or without KaTeX; only drawing waits.
// Why: Until KaTeX has run, a formula is shown as its TeX source in a pending box (owner ruling
// 2026-10-25), and the renderer draws it again later.
// Why: The box keeps the formula's TeX (no delimiters) in data-tex, as KaTeX keeps it in its annotation, for the Index.

import { escapeHtml } from "./textTransforms.ts";
import type { MarkedExtension, Tokens } from "marked";
import type markedKatexExtension from "marked-katex-extension";
import type { MarkedKatexOptions } from "marked-katex-extension";
import type { KatexOptions } from "katex";

type MacroExpander = { consumeArgs(count: number): unknown; popToken(): unknown };

/**
 * Why: KaTeX calls it for \message and \errmessage, which take one argument and draw nothing.
 * @param context - KaTeX's macro expander
 * @purity non-pure
 */
const dropArgument = (context: MacroExpander): string => {
  context.consumeArgs(1);
  return "";
};

// Spec: CON-03.
// Why: KaTeX writes the text of a formula to the console: its default strict mode warns about a character that LaTeX does not take in math, and \message, \errmessage and \show print their arguments. These macros take the same arguments and draw the same nothing.
export const KATEX_OPTIONS: KatexOptions = Object.freeze({
  throwOnError: false,
  strict: "ignore",
  macros: Object.freeze({
    "\\message": dropArgument,
    "\\errmessage": dropArgument,
    /**
     * @param context - KaTeX's macro expander
     * @purity non-pure
     */
    "\\show": (context: MacroExpander): string => {
      context.popToken();
      return "";
    },
  }),
});

/** Summary: The class shall mark a formula shown as its TeX source until KaTeX runs. */
export const MATH_PENDING_CLASS = "math-pending";

export type KatexLike = { renderToString(tex: string, options?: KatexOptions): string };

export type LazyMath = ReturnType<typeof lazyMath>;

const KATEX_ERROR_COLOR = "#cc0000"; // Why: This is KaTeX's own default errorColor, so both kinds of failed formula look the same.

/**
 * Spec: INV-122 (5).
 * Summary: The function shall return the formula as KaTeX draws it, or its TeX source as KaTeX shows a wrong formula when KaTeX throws.
 * Why: KaTeX calls itself for each level of braces and turns only its own ParseError into that source, so a stack used up by a formula of very many levels came out as an exception and made the whole block around the formula an error.
 * @purity non-pure
 */
function drawFormula(katex: KatexLike, tex: string, options: KatexOptions): string {
  try {
    return katex.renderToString(tex, options);
  } catch (error) {
    return `<span class="katex-error" title="${escapeHtml(String(error))}" style="color:${KATEX_ERROR_COLOR}">${escapeHtml(tex)}</span>`;
  }
}

/**
 * @purity non-pure
 * @param markedKatex - marked-katex-extension
 * @param options - KaTeX options, as for markedKatex
 * @param katex - KaTeX, when it is there from the start
 */
export function lazyMath(
  markedKatex: typeof markedKatexExtension,
  options: MarkedKatexOptions,
  katex: KatexLike | null = null,
): { extension: MarkedExtension; useKatex: (library: KatexLike) => void; isReady: () => boolean; pendingCount: () => number } {
  let current: KatexLike | null = katex;
  let pending = 0;
  const extension = markedKatex(options);
  for (const ext of extension.extensions as Array<{ level: string; renderer: (token: Tokens.Generic) => string }>) {
    const block = ext.level === "block";
    // Why: The renderer draws as marked-katex-extension does, with the KaTeX of now.
    /** @purity non-pure */
    ext.renderer = (token) => {
      // Why: KaTeX writes a \gdef of the formula into the macros object, so each formula gets its own copy.
      if (current) return drawFormula(current, token.text, { ...options, macros: { ...options.macros }, displayMode: token.displayMode }) + (block ? "\n" : "");
      pending++;
      const tag = block ? "div" : "span";
      return `<${tag} class="${MATH_PENDING_CLASS}" data-tex="${escapeHtml(token.text)}">${escapeHtml(token.raw.trim())}</${tag}>${block ? "\n" : ""}`;
    };
  }
  return {
    extension,
    /**
     * @param library - KaTeX
     * @purity non-pure
     */
    useKatex(library: KatexLike) {
      current = library;
    },
    /** @purity semi-pure-mutable */
    isReady(): boolean {
      return current !== null;
    },
    /**
     * Why: The count of formulas drawn pending so far only grows, so a caller compares it before and after making HTML.
     * @purity semi-pure-mutable
     */
    pendingCount(): number {
      return pending;
    },
  };
}

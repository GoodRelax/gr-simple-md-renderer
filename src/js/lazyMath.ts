// Spec: INV-81 (3), INV-77.
// Why: marked-katex-extension finds the math ($...$, $$...$$) as it always does, so the tokens, the
// blocks and the edit model are the same with or without KaTeX; only drawing waits.
// Why: Until KaTeX has run, a formula is shown as its TeX source in a pending box (owner ruling
// 2026-10-25), and the renderer draws it again later.
// Why: The box keeps the formula's TeX (no delimiters) in data-tex, as KaTeX keeps it in its annotation, for the Index.

import { escapeHtml } from "./utils.ts";
import type { MarkedExtension, Tokens } from "marked";
import type markedKatexExtension from "marked-katex-extension";
import type { MarkedKatexOptions } from "marked-katex-extension";
import type { KatexOptions } from "katex";

/** Summary: The class marks a formula shown as its TeX source until KaTeX runs. */
export const MATH_PENDING_CLASS = "math-pending";

export type KatexLike = { renderToString(tex: string, options?: KatexOptions): string };

export type LazyMath = ReturnType<typeof lazyMath>;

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
      if (current) return current.renderToString(token.text, { ...options, displayMode: token.displayMode }) + (block ? "\n" : "");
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

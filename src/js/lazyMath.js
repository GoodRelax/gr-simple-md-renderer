// Spec: INV-81 (3), INV-77.
// Why: marked-katex-extension finds the math ($...$, $$...$$) as it always does, so the tokens, the
// blocks and the edit model are the same with or without KaTeX; only drawing waits.
// Why: Until KaTeX has run, a formula is shown as its TeX source in a pending box (owner ruling
// 2026-10-25), and the renderer draws it again later.
// Why: The box keeps the formula's TeX (no delimiters) in data-tex, as KaTeX keeps it in its annotation, for the Index.

import { escapeHtml } from "./utils.js";

/** Summary: The class marks a formula shown as its TeX source until KaTeX runs. */
export const MATH_PENDING_CLASS = "math-pending";

/**
 * @typedef {{renderToString(tex: string, options?: import("katex").KatexOptions): string}} KatexLike
 */

/** @typedef {ReturnType<typeof lazyMath>} LazyMath */

/**
 * @purity non-pure
 * @param {typeof import("marked-katex-extension").default} markedKatex - marked-katex-extension
 * @param {import("marked-katex-extension").MarkedKatexOptions} options - KaTeX options, as for markedKatex
 * @param {KatexLike|null} [katex] - KaTeX, when it is there from the start
 * @returns {{extension: import("marked").MarkedExtension, useKatex: (library: KatexLike) => void, isReady: () => boolean, pendingCount: () => number}}
 */
export function lazyMath(markedKatex, options, katex = null) {
  /** @type {KatexLike|null} */
  let current = katex;
  let pending = 0;
  const extension = markedKatex(options);
  for (const ext of /** @type {Array<{level: string, renderer: (token: import("marked").Tokens.Generic) => string}>} */ (extension.extensions)) {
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
     * @param {KatexLike} library - KaTeX
     * @purity non-pure
     */
    useKatex(library) {
      current = library;
    },
    /**
     * @returns {boolean}
     * @purity semi-pure-mutable
     */
    isReady() {
      return current !== null;
    },
    /**
     * Why: The count of formulas drawn pending so far only grows, so a caller compares it before and after making HTML.
     * @returns {number}
     * @purity semi-pure-mutable
     */
    pendingCount() {
      return pending;
    },
  };
}

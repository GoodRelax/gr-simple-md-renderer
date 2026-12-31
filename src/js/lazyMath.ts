// Spec: INV-81 (3), INV-77.
// Why: marked-katex-extension finds the math ($...$, $$...$$) as it always does, so the tokens, the
// blocks and the edit model are the same with or without KaTeX; only drawing waits.
// Why: Until KaTeX has run, a formula is shown as its TeX source in a pending box (owner ruling
// 2026-10-25), and the renderer draws it again later.
// Why: The box keeps the formula's TeX (no delimiters) in data-tex, as KaTeX keeps it in its annotation, for the Index.

import { Tokenizer } from "marked";
import { CONFIG } from "./config.ts";
import { blockDelimiterAt, blockFormulaAt, characterBefore, firstFormulaIn, formulaAt, paragraphStop } from "./formulaRules.ts";
import { limitedMacros } from "./formulaLimits.ts";
import { escapeHtml } from "./textTransforms.ts";
import type { MarkedExtension, Token, Tokens } from "marked";
import type markedKatexExtension from "marked-katex-extension";
import type { MarkedKatexOptions } from "marked-katex-extension";
import type { KatexOptions } from "katex";
import type { FormulaNode } from "./libraryPorts.ts";
import type { Formula } from "./formulaRules.ts";
import { excessOf, sizeOf, withLightMathMl } from "./formulaSize.ts";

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

export type KatexLike = {
  renderToString(tex: string, options?: KatexOptions): string;
  /** Why: KaTeX has no documented way to its layout without the HTML around it, so AT-DGM looks at this one when KaTeX is updated. */
  __renderToHTMLTree?: (tex: string, options?: KatexOptions) => FormulaNode;
};

export type LazyMath = ReturnType<typeof lazyMath>;

const KATEX_ERROR_COLOR = "#cc0000"; // Why: This is KaTeX's own default errorColor, so both kinds of failed formula look the same.

// Why: KaTeX writes such a formula in red itself, with a text of its own for programmers as the reason; the limits end a formula in the same way (limitedMacros).
const TOO_MANY_COMMANDS = '<span class="katex-error" title="ParseError: KaTeX parse error: Too many expansions';
const STACK_ERRORS = ["RangeError", "InternalError"]; // Why: Firefox has a name of its own for a stack that is used up.

/** @purity pure */
const isStackUsedUp = (error: unknown) => error instanceof Error && STACK_ERRORS.includes(error.name);

/**
 * Spec: INV-122 (5), INV-138 (1)(2)(3)(4)(6).
 * Summary: The function shall return the formula as KaTeX draws it, or its TeX source as KaTeX shows a wrong formula, with the reason as its tooltip, when KaTeX throws or the formula is over a limit.
 * Why: KaTeX calls itself for each level of braces and turns only its own ParseError into that source, so a stack used up by a formula of very many levels came out as an exception and made the whole block around the formula an error.
 * @purity non-pure
 */
function formulaHtml(katex: KatexLike, tex: string, options: KatexOptions): string {
  let reason = "";
  try {
    const html = withLightMathMl(katex.renderToString(tex, options), tex.length);
    // Why: The page takes far longer to lay out a large formula than KaTeX takes to write it, so it is measured before it gets there.
    const excess = html.startsWith(TOO_MANY_COMMANDS) ? "tooLarge" : excessOf(sizeOf(html), tex.length);
    if (excess === null) return html;
    reason = CONFIG.messages.math[excess];
  } catch (error) {
    reason = isStackUsedUp(error) ? CONFIG.messages.math.tooDeep : String(error);
  }
  return `<span class="katex-error" title="${escapeHtml(reason)}" style="color:${KATEX_ERROR_COLOR}">${escapeHtml(tex)}</span>`;
}

const MOST_COUNTED_LENGTH = 200; // Why: The commands of a formula may add pieces for each of its characters (INV-138), and KaTeX takes 0.3 s for 10,000 costly ones; a diagram has room for a third of them.
const MOST_EM = 50; // Why: A length written in a formula (\\rule, \\hspace) must not make a diagram of any width.

/**
 * Spec: 5.28.6, INV-138.
 * Summary: The function shall return the formula of a diagram as KaTeX lays it out, within the limits of a formula in the text.
 * @throws {Error} KaTeX cannot read the formula, or the formula is over a limit
 * @purity non-pure
 */
export function formulaTree(katex: KatexLike, tex: string, wrongColor: string, isDisplay: boolean): FormulaNode {
  const macros = limitedMacros(KATEX_OPTIONS.macros ?? {}, Math.min(tex.length, MOST_COUNTED_LENGTH)) as KatexOptions["macros"];
  const tree = katex.__renderToHTMLTree?.(tex, { ...KATEX_OPTIONS, displayMode: isDisplay, errorColor: wrongColor, maxSize: MOST_EM, macros });
  if (!tree?.toMarkup) throw new Error("KaTeX gives no layout");
  const excess = excessOf(sizeOf(tree.toMarkup()), tex.length);
  if (excess !== null) throw new Error(excess);
  return tree;
}

type MathExtension = {
  name: string;
  level: string;
  start?: (src: string) => number | undefined;
  tokenizer: (src: string, tokens: Token[]) => Tokens.Generic | undefined;
  renderer: (token: Tokens.Generic) => string;
};

/** @purity pure */
const tokenOf = (type: string, { raw, tex, isDisplay }: Formula): Tokens.Generic => ({ type, raw, text: tex, displayMode: isDisplay });

const SHORT_TEXT = 1000;

/**
 * Spec: INV-81 (3), 5.13.6.
 * Summary: The function shall return the function that tells marked where to end a text token before the next formula of a line.
 * Why: marked asks again for the rest of the same text after each token, so the last answer is kept; a new search each time takes seconds for 100 KB of lines such as "$HOME *x*".
 * @purity non-pure
 */
function inlineStart(): (src: string) => number | undefined {
  let text = "";
  let place = -1; // Summary: The variable shall hold where the first formula of text begins, or -1.
  /** @purity non-pure */
  return (src) => {
    let passed = text.length - src.length;
    let next = place;
    // Why: "===" on the slice is ten times faster than endsWith here (Node 24, 100 KB).
    const isPlaceStale = passed < 0 || (place >= 0 && place < passed) || text.slice(passed) !== src;
    if (isPlaceStale) {
      next = firstFormulaIn(src);
      passed = 0;
      // Why: A short text (inside an emphasis, say) is quick to search and must not push out the long one around it.
      if (src.length >= SHORT_TEXT) {
        text = src;
        place = next;
      }
    }
    return next < 0 ? undefined : next - passed;
  };
}

type BlockReader = { read: (src: string, at: number) => Formula | null; startIn: (src: string) => number };

/**
 * Spec: INV-81 (3), 5.13.6.
 * Summary: The function shall return the reader of block formulas: the one at a place, and where the first one under the first line of a paragraph begins (-1 without one).
 * Why: marked asks at every block for the rest of the text, so the reader keeps the last paragraph it measured, and the last opening line that nothing closes: no later one in the same text is closed either.
 * @purity non-pure
 */
function blockReader(): BlockReader {
  const openEnds: Record<string, string> = {}; // Summary: The object shall hold, for each delimiter, the longest text that begins with an opening line that nothing closes.
  let measured = ""; // Summary: The variable shall hold the last paragraph measured, with the line that ends it.
  let measuredStop = 0; // Summary: The variable shall hold where that line begins.
  let restLength = 0; // Summary: The variable shall hold how many characters its text has from that line on.
  /** @purity non-pure */
  const read = (src: string, at: number) => {
    const delimiter = blockDelimiterAt(src, at);
    if (!delimiter) return null;
    const rest = src.slice(at);
    const known = openEnds[delimiter] ?? "";
    const isKnownOpen = known.length >= rest.length && known.slice(known.length - rest.length) === rest;
    if (isKnownOpen) return null;
    const formula = blockFormulaAt(rest, 0);
    if (!formula) openEnds[delimiter] = rest;
    return formula;
  };
  /** @purity non-pure */
  const stopOf = (src: string) => {
    const stop = src.length - restLength;
    const isInMeasured = stop > 0 && stop <= measuredStop && measured.slice(measuredStop - stop) === src.slice(0, measured.length - measuredStop + stop);
    if (isInMeasured) return stop;
    const found = paragraphStop(src);
    const lineEnd = src.indexOf("\n", found);
    measured = lineEnd < 0 ? src : src.slice(0, lineEnd + 1);
    measuredStop = found;
    restLength = src.length - found;
    return found;
  };
  return {
    read,
    /** @purity non-pure */
    startIn(src) {
      const stop = stopOf(src);
      return read(src, stop) ? stop : -1;
    },
  };
}

const originalHeading = Tokenizer.prototype.lheading;

/**
 * Spec: 5.13.6.
 * Summary: The function shall read a heading that is underlined with "=" or "-" as marked does, unless a block of an extension begins between its first line and that underline.
 * Why: marked ends a paragraph before such a block, but not a heading, so a line "=" inside a formula made a heading of all that stood before it.
 * Why: marked skips a search that takes seconds for 100 KB only while the tokenizer's own functions are those of the prototype (nestingLimit.ts), so the function goes there and not into the extension.
 * @purity non-pure
 */
function headingBeforeBlocks(this: Tokenizer<string, string>, src: string): ReturnType<typeof originalHeading> {
  const { lexer, rules } = this;
  const starts = lexer.options.extensions?.startBlock ?? [];
  const places = starts.map((start) => start.call({ lexer }, src.slice(1)) ?? -1).filter((place) => place >= 0);
  if (places.length === 0) return originalHeading.call(this, src);
  const heading = rules.block.lheading.exec(src) ?? rules.block.lheadingAfterDef.exec(src);
  const isOverBlock = heading !== null && heading[0].length > Math.min(...places) + 1;
  return isOverBlock ? undefined : originalHeading.call(this, src);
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
  const blocks = blockReader();
  const findInline = inlineStart();
  Tokenizer.prototype.lheading = headingBeforeBlocks;
  for (const ext of extension.extensions as MathExtension[]) {
    const block = ext.level === "block";
    /** @purity non-pure */
    ext.tokenizer = (src, tokens) => {
      const formula = block ? blocks.read(src, 0) : formulaAt(src, 0, characterBefore(tokens));
      return formula ? tokenOf(ext.name, formula) : undefined;
    };
    ext.start = block ? blocks.startIn : findInline;
    // Why: The renderer draws as marked-katex-extension does, with the KaTeX of now.
    /** @purity non-pure */
    ext.renderer = (token) => {
      // Spec: INV-138.
      // Why: KaTeX writes a \gdef of the formula into the macros object, so each formula gets its own copy.
      if (current) return formulaHtml(current, token.text, { ...options, macros: limitedMacros(options.macros ?? {}, token.text.length) as KatexOptions["macros"], displayMode: token.displayMode }) + (block ? "\n" : "");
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

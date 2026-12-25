// Spec: INV-81 (3), INV-77.
// Why: marked-katex-extension finds the math ($...$, $$...$$) as it always does, so the tokens, the
// blocks and the edit model are the same with or without KaTeX; only drawing waits.
// Why: Until KaTeX has run, a formula is shown as its TeX source in a pending box (owner ruling
// 2026-10-25), and the renderer draws it again later.
// Why: The box keeps the formula's TeX (no delimiters) in data-tex, as KaTeX keeps it in its annotation, for the Index.

import { CONFIG } from "./config.ts";
import { excessOf, limitedMacros, sizeOf, withLightMathMl } from "./formulaLimits.ts";
import { occurrences } from "./ranges.ts";
import { escapeHtml } from "./textTransforms.ts";
import type { MarkedExtension, Tokens } from "marked";
import type markedKatexExtension from "marked-katex-extension";
import type { MarkedKatexOptions } from "marked-katex-extension";
import type { KatexOptions } from "katex";
import type { FormulaNode } from "./libraryPorts.ts";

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
  level: string;
  start?: (src: string) => number | undefined;
  tokenizer: (src: string, tokens: never[]) => Tokens.Generic | undefined;
  renderer: (token: Tokens.Generic) => string;
};

/**
 * Summary: The function shall tell whether the text between two "$" looks like two amounts of money: a character right after the first "$" and a space before the second one ("$90 a year, $ only").
 * @purity pure
 */
function looksLikeMoney(raw: string): boolean {
  return /^\$+[^$\s]/.test(raw) && /\s\$+$/.test(raw);
}

const SHORT_TEXT = 1000;

/** Summary: The type shall hold where a text's first formula is, where the last "$" before it ends, and where the last line that starts with "$" before it begins (its line break); 0 for none. */
type FormulaPlace = { at: number; dollarEnd: number; line: number };

/**
 * Spec: INV-81 (3).
 * Summary: The function shall find the first formula of a text: at its start, after a space, or at the start of a line when it does not look like money.
 * @param formulaAt - returns the source of the formula at the start of a text, or null
 * @purity pure
 */
function firstFormula(src: string, formulaAt: (text: string) => string | null): FormulaPlace | null {
  let dollarEnd = 0;
  let line = 0;
  for (const at of occurrences(src, "$")) {
    const before = src[at - 1];
    const canStartHere = at === 0 || before === " " || before === "\n";
    if (canStartHere) {
      const formula = formulaAt(src.slice(at));
      const isFormula = formula !== null && (before !== "\n" || !looksLikeMoney(formula));
      if (isFormula) return { at, dollarEnd, line };
    }
    dollarEnd = at + 1;
    if (before === "\n") line = at - 1;
  }
  return null;
}

/**
 * Spec: INV-81 (3).
 * Summary: The function shall return the function that tells marked where to end a text token before the next formula.
 * Why: marked-katex-extension looks for a "$" after a space only, and marked (from 18.4 on) takes the spaces off the start of each line of a paragraph, so a formula at the start of an indented line would no longer be found.
 * Why: marked asks again for the rest of the same text after each token, so the last answer is kept; a new search each time takes seconds for 100 KB of lines such as "$HOME *x*".
 * Why: The extension counts from the last "$" before the formula and not from the start of the text, so the token often ends too early and marked tries the characters after it one by one; formulas without a space before them, as in Japanese sentences, are found that way, so the count stays.
 * @purity non-pure
 */
function startAtLines({ tokenizer }: MathExtension): (src: string) => number | undefined {
  let text = "";
  let place: FormulaPlace | null = null;
  /** @purity non-pure */
  return (src) => {
    let passed = text.length - src.length;
    let next = place;
    // Why: "===" on the slice is ten times faster than endsWith here (Node 24, 100 KB).
    const isPlaceStale = passed < 0 || (place && place.at < passed) || text.slice(passed) !== src;
    if (isPlaceStale) {
      next = firstFormula(src, (text) => tokenizer(text, [])?.raw ?? null);
      passed = 0;
      // Why: A short text (inside an emphasis, say) is quick to search and must not push out the long one around it.
      if (src.length >= SHORT_TEXT) {
        text = src;
        place = next;
      }
    }
    if (src.startsWith("$") && tokenizer(src, [])) return 0;
    if (!next) return undefined;
    const { at, dollarEnd, line } = next;
    if (src[at - passed - 1] === "\n") return at - passed;
    return Math.max(line - passed, 0) + at - Math.max(dollarEnd, passed);
  };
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
  for (const ext of extension.extensions as MathExtension[]) {
    const block = ext.level === "block";
    if (!block) ext.start = startAtLines(ext);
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

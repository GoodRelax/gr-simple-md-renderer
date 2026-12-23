// Spec: INV-136, 5.13.2.
// Why: The regular expression engine of a browser keeps a place to come back to for each character that a repeated choice such as (?:\\.|[^x])* took, and it gives up with "Maximum call stack size exceeded" when these fill its 64 MB, so a paragraph of about 8 million characters (one embedded picture) made the whole document an error.
// Why: A run of characters needs one place only, so the patterns here take a run where marked's take one character, and match the same text.

import { Lexer } from "marked";

// Summary: The table shall name, for each pattern of marked, the character sets that its repeated choices take one character at a time.
// Why: A run may stand in for the single characters only when nothing else in the choice, nor what comes after the repetition, can begin with a character of the set; that holds for each of these (and not for marked's pattern "del", which marked does not use).
const LABEL = String.raw`[^\[\]\\]`;
const ONE_LINE_LABEL = String.raw`[^\[\]\\\n]`;
const INLINE_LABEL = "[^\\[\\]\\\\`]";
const ANGLE_ADDRESS = String.raw`[^\n<>\\]`;
const BARE_ADDRESS = String.raw`[^ \t\n\x00-\x1f\\()]`;
export const BLOCK_SETS = {
  lheading: ["."],
  lheadingAfterDef: ["."],
  def: [ONE_LINE_LABEL, ANGLE_ADDRESS, String.raw`[^"\\\n]`, String.raw`[^'\\\n]`, String.raw`[^()\\\n]`],
};
export const INLINE_SETS = {
  blockSkip: ["[^\\[\\]`]", String.raw`[^\\\(\)]`],
  link: [LABEL, INLINE_LABEL, ANGLE_ADDRESS, BARE_ADDRESS, String.raw`[^"\\]`, String.raw`[^'\\]`, String.raw`[^()\\]`],
  reflink: [LABEL, ONE_LINE_LABEL, INLINE_LABEL],
  nolink: [ONE_LINE_LABEL],
  reflinkSearch: [LABEL],
};

/**
 * Summary: The function shall return the pattern in which each choice that repeats without a limit takes a whole run of the set instead of one character of it.
 * Why: The run ends only where no character of the set follows, so there is one way to split a text into runs, and a text that does not match costs no more than before.
 * @purity pure
 */
export function takeRuns(rule: RegExp, sets: readonly string[]): RegExp {
  let { source } = rule;
  for (const set of sets) {
    const literal = set.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
    const one = new RegExp(String.raw`(\(\?:|\|)${literal}(?=\)[*+]|\|)`, "g");
    source = source.replace(one, (_match, before: string) => `${before}${set}+(?!${set})`);
  }
  return new RegExp(source, rule.flags);
}

/**
 * Spec: INV-136.
 * Summary: The function shall give marked the patterns that read a long text without using up the stack.
 * Why: The lexer reads one pattern (blockSkip) before it calls any tokenizer, so an extension comes too late, and the tables that every lexer starts from are the one place that serves them all.
 * @purity non-pure
 */
export function useLongTextRules(): void {
  const block = Lexer.rules.block.gfm;
  for (const [name, sets] of Object.entries(BLOCK_SETS)) {
    const key = name as keyof typeof BLOCK_SETS;
    block[key] = takeRuns(block[key], sets);
  }
  const inline = Lexer.rules.inline.gfm;
  for (const [name, sets] of Object.entries(INLINE_SETS)) {
    const key = name as keyof typeof INLINE_SETS;
    inline[key] = takeRuns(inline[key], sets);
  }
}

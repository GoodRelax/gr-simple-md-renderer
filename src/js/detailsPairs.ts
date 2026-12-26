// Spec: INV-41 (5).
// Summary: The module shall tell which token of a document closes the <details> that another one opens.
// Why: marked gives a paragraph as one token, whatever tags stand in its text, so a block model has to find them itself.

import type { DocumentToken } from "./documentTokens.ts";

const BACKTICKS_RE = /\\\\|(\\?)(`+)/g;
const DETAILS_RE = /\\[\\<]|<!--[\s\S]*?(?:-->|$)|<(\/?)details\b[^<>]*>/gi;

/**
 * Summary: The function shall return the text of a paragraph without its code: a run of backticks up to the next run of the same length.
 * Why: The runs are read from the end, with the nearest run of each length kept, so the time grows with the length of the text only.
 * @purity pure
 */
function withoutCode(text: string): string {
  const spans: { start: number; end: number }[] = [];
  const nextEnds = new Map<number, number>();
  for (const { index, 0: whole, 1: backslash, 2: run } of [...text.matchAll(BACKTICKS_RE)].reverse()) {
    if (!run) continue;
    const escaped = backslash.length; // Why: A backslash takes the first backtick from a run that would open code, but not from one that closes it.
    spans.push({ start: index + 2 * escaped, end: nextEnds.get(run.length - escaped) ?? 0 });
    nextEnds.set(run.length, index + whole.length);
  }
  let out = "";
  let at = 0;
  for (const { start, end } of spans.reverse()) {
    if (start < at || end === 0) continue;
    out += text.slice(at, start);
    at = end;
  }
  return out + text.slice(at);
}

/**
 * Summary: The function shall return, for each token that leaves a <details> open, the index of the later token that closes it (the outermost one where it leaves more than one open), and for each paragraph how many more it opens for a later token than it closes for an earlier one.
 * Why: A heading is not looked into, because its end closes a <details> in it.
 * @purity pure
 */
export function pairDetails(tokens: DocumentToken[]): { ends: Map<number, number>; balances: Map<number, number> } {
  const ends = new Map<number, number>();
  const balances = new Map<number, number>();
  const open: number[] = [];
  for (const [i, { type, raw }] of tokens.entries()) {
    const isText = type === "paragraph";
    if (!isText && type !== "html") continue;
    for (const { 1: slash } of (isText ? withoutCode(raw) : raw).matchAll(DETAILS_RE)) {
      if (slash === "") open.push(i);
      if (slash !== "/") continue; // Why: The pattern takes an escaped character and a comment too, so that no tag is found in them.
      const opener = open.pop();
      if (opener === undefined || opener === i) continue;
      ends.set(opener, i);
      balances.set(opener, (balances.get(opener) ?? 0) + 1);
      balances.set(i, (balances.get(i) ?? 0) - 1);
    }
  }
  return { ends, balances };
}

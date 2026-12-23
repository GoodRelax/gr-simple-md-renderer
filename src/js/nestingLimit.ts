// Spec: INV-122, INV-123, 5.13.1.
// Why: marked calls itself once for each level of a quote, a list, an emphasis or a link, so a line of very many marks used up the stack and the whole document became an error.

import { Tokenizer } from "marked";
import type { MarkedExtension } from "marked";

export type NestingLimits = { maxLevels: number; maxRereadChars: number; maxRereadTimes: number; maxShortRereadTimes: number };

// Why: A second reading of a very short text costs about as much as one of this many characters, so it counts as at least that many.
const MIN_REREAD_CHARS = 200;

// Why: marked's rule line pattern tries a long line of bullets again from each bullet before it gives up (26 ms for 100 KB in WebKit, twice at each level, so 10 s in all); a line with any other character is no rule line, and this finds that in one pass.
const ONLY_RULE_MARKS = "(?=^ {0,3}(?:-[- \\t]*|_[_ \\t]*|\\*[* \\t]*)(?:\\n|$))";
const quickRules = new WeakMap<RegExp, RegExp>();

/**
 * Summary: The function shall return a pattern that matches exactly what marked's rule line pattern matches.
 * @purity non-pure
 */
function createQuickRulePattern(rule: RegExp): RegExp {
  let quick = quickRules.get(rule);
  if (!quick) {
    quick = new RegExp(ONLY_RULE_MARKS + rule.source, rule.flags);
    quickRules.set(rule, quick);
    quickRules.set(quick, quick);
  }
  return quick;
}

type ContainerReader = <T>(src: string, read: () => T) => T | undefined;

const originalList = Tokenizer.prototype.list;
const listReaders = new WeakMap<Tokenizer<string, string>, ContainerReader>();

/**
 * Summary: The function shall read a list as marked does, inside the limit of a tokenizer that has one.
 * Why: marked skips a search for headings (seconds for 100 KB of table-like lines after a list item) only while a tokenizer's "list" and "hr" are those of the prototype, so the limit of lists sits here and not in an override of the tokenizer.
 * Why: The prototype is shared with the marked of Mermaid, whose tokenizer has no limit here and so reads as before.
 * @purity non-pure
 */
function listInLimit(this: Tokenizer<string, string>, src: string): ReturnType<typeof originalList> {
  const read = () => originalList.call(this, src);
  const inLimit = listReaders.get(this);
  return inLimit ? inLimit(src, read) : read();
}

/**
 * Spec: INV-122, INV-123.
 * Summary: The function shall return the marked extension that leaves a mark deeper than maxLevels, and every further nested quote or list of a block whose second readings passed their limit, as text.
 * Why: When a line without its quote mark goes on an inner quote or list, marked reads that inner part a second time, at every level again, so the readings double with each level (about 1.6 s for 20 short lines); the sum of those second readings is counted for each outermost block, so that a block read alone gives the same tokens as in its document.
 * Why: The limit is the smaller of a fixed sum and a multiple of the block's own length, so many short quotes together cost no more than the length of the document allows; one sum for the whole document would make the HTML of a block depend on the blocks before it, which the HTML cache and the partial renders rule out.
 * Why: The second readings come from marked's own quote code, which needs their token, so they are never refused; only the marks inside them are.
 * @purity non-pure
 */
export function createNestingLimiter({ maxLevels, maxRereadChars, maxRereadTimes, maxShortRereadTimes }: NestingLimits): MarkedExtension {
  let blockLevel = 0;
  let inlineLevel = 0;
  let rereadChars = 0;
  let longestReread = 0;
  let lexerSrc: string | null = null; // Summary: The variable shall hold the text the lexer asks about now, so a call with another text is a second reading.

  /** @purity semi-pure-mutable */
  const isRereadSpent = () =>
    rereadChars >
    Math.min(maxRereadChars + maxRereadTimes * longestReread, maxShortRereadTimes * Math.max(longestReread, MIN_REREAD_CHARS));

  /** @purity non-pure */
  const container: ContainerReader = (src, read) => {
    if (src !== lexerSrc) {
      rereadChars += Math.max(src.length, MIN_REREAD_CHARS);
      longestReread = Math.max(longestReread, src.length);
    } else if (blockLevel === 0) {
      rereadChars = 0;
      longestReread = 0;
    } else if (blockLevel >= maxLevels || isRereadSpent()) {
      return undefined;
    }
    blockLevel++;
    try {
      return read();
    } finally {
      blockLevel--;
    }
  };

  /** @purity non-pure */
  const span = <T>(read: () => T): T | undefined => {
    if (inlineLevel >= maxLevels) return undefined;
    inlineLevel++;
    try {
      return read();
    } finally {
      inlineLevel--;
    }
  };

  const original: Tokenizer<string, string> = Tokenizer.prototype;
  original.list = listInLimit;
  return {
    tokenizer: {
      // Why: The lexer asks for a heading before a rule line, a quote and a list, with the same text, so this is where its text is noted; false keeps marked's own reading.
      /** @purity non-pure */
      heading(src) {
        lexerSrc = src;
        listReaders.set(this, container);
        const { block } = this.rules;
        const rule = createQuickRulePattern(block.hr);
        // Why: marked's rules are shared by every Marked instance, so this lexer gets its own copy; the list code reads the same rule.
        if (block.hr !== rule) this.rules = { ...this.rules, block: { ...block, hr: rule } };
        return false;
      },
      /** @purity non-pure */
      blockquote(src) {
        return container(src, () => original.blockquote.call(this, src));
      },
      /** @purity non-pure */
      emStrong(src, maskedSrc, prevChar) {
        return span(() => original.emStrong.call(this, src, maskedSrc, prevChar));
      },
      /** @purity non-pure */
      del(src, maskedSrc, prevChar) {
        return span(() => original.del.call(this, src, maskedSrc, prevChar));
      },
      /** @purity non-pure */
      link(src) {
        return span(() => original.link.call(this, src));
      },
      /** @purity non-pure */
      reflink(src, links) {
        return span(() => original.reflink.call(this, src, links));
      },
    },
  };
}

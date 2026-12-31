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
 * Why: The prototype is shared by every marked of the page, and a tokenizer without a limit here reads as before.
 * @purity non-pure
 */
function listInLimit(this: Tokenizer<string, string>, src: string): ReturnType<typeof originalList> {
  const read = () => originalList.call(this, src);
  const inLimit = listReaders.get(this);
  return inLimit ? inLimit(src, read) : read();
}

/**
 * Spec: INV-123.
 * Summary: The function shall return a count of the second readings of one outermost block, which tells when they passed their limit.
 * Why: The limit is the smaller of a fixed sum and a multiple of the block's own length, so many short quotes together cost no more than the length of the document allows.
 * @purity non-pure
 */
function createRereadCount({ maxRereadChars, maxRereadTimes, maxShortRereadTimes }: NestingLimits): { reset: () => void; add: (chars: number) => void; isSpent: () => boolean } {
  let sum = 0;
  let longest = 0;
  return {
    /** @purity non-pure */
    reset() {
      sum = 0;
      longest = 0;
    },
    /** @purity non-pure */
    add(chars) {
      sum += Math.max(chars, MIN_REREAD_CHARS);
      longest = Math.max(longest, chars);
    },
    /** @purity semi-pure-mutable */
    isSpent: () => sum > Math.min(maxRereadChars + maxRereadTimes * longest, maxShortRereadTimes * Math.max(longest, MIN_REREAD_CHARS)),
  };
}

/**
 * Spec: INV-122, INV-123.
 * Summary: The function shall return the reader that lets marked read a quote or a list, or returns undefined where it is too deep or the second readings of its block are spent.
 * Why: The second readings come from marked's own quote code, which needs their token, so they are never refused; only the marks inside them are.
 * @param askedText - returns the text the lexer asks about now, so a call with another text is a second reading
 * @purity non-pure
 */
function createContainerReader(limits: NestingLimits, askedText: () => string | null): ContainerReader {
  const rereads = createRereadCount(limits);
  let level = 0;
  /** @purity non-pure */
  return (src, read) => {
    if (src !== askedText()) rereads.add(src.length);
    else if (level === 0) rereads.reset();
    else if (level >= limits.maxLevels || rereads.isSpent()) return undefined;
    level++;
    try {
      return read();
    } finally {
      level--;
    }
  };
}

/**
 * Spec: INV-122.
 * Summary: The function shall return the reader that lets marked read an emphasis or a link, or returns undefined where it is too deep.
 * @purity non-pure
 */
function createSpanReader(maxLevels: number): <T>(read: () => T) => T | undefined {
  let level = 0;
  /** @purity non-pure */
  return (read) => {
    if (level >= maxLevels) return undefined;
    level++;
    try {
      return read();
    } finally {
      level--;
    }
  };
}

/**
 * Spec: INV-122, INV-123.
 * Summary: The function shall return the marked extension that leaves a mark deeper than maxLevels, and every further nested quote or list of a block whose second readings passed their limit, as text.
 * Why: When a line without its quote mark goes on an inner quote or list, marked reads that inner part a second time, at every level again, so the readings double with each level (about 1.6 s for 20 short lines); the sum of those second readings is counted for each outermost block, so that a block read alone gives the same tokens as in its document.
 * Why: One sum for the whole document would make the HTML of a block depend on the blocks before it, which the HTML cache and the partial renders rule out.
 * @purity non-pure
 */
export function createNestingLimiter(limits: NestingLimits): MarkedExtension {
  let askedText: string | null = null; // Summary: The variable shall hold the text the lexer asks about now.
  /** @purity semi-pure-mutable */
  const container = createContainerReader(limits, () => askedText);
  const span = createSpanReader(limits.maxLevels);
  const original: Tokenizer<string, string> = Tokenizer.prototype;
  original.list = listInLimit;
  return {
    tokenizer: {
      // Why: The lexer asks for a heading before a rule line, a quote and a list, with the same text, so this is where its text is noted; false keeps marked's own reading.
      /** @purity non-pure */
      heading(src) {
        askedText = src;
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

import { endOfRun, firstIndexIn, forEachIndex, indexRange, occurrences, startOfRun, walkWhile } from "../ranges.ts";
import type { DocumentToken, LinkToken } from "../documentTokens.ts";
import { toDestination } from "../linkMarkdown.ts";
import { isLinkableUrl } from "../linkAddresses.ts";

// Spec: INV-67 (1).
// Summary: The constant shall hold the formats of the normal form, from the outside in.
const LEVELS: Array<"color" | "link" | "del" | "strong" | "em"> = ["color", "link", "del", "strong", "em"];
const EMPHASIS_KINDS = ["del", "strong", "em"] as const;
// Why: A marker that does not work is seldom more than two stretches of one look away from where the reading goes wrong, and a small number keeps the tries few.
const NEAR_STRETCHES = 2;
// Why: One reading of a long part takes some milliseconds, and the user waits for the commit of a cell.
const MAX_READS = Object.freeze({ least: 60, most: 600, characters: 300000 });
const URL_START = /(?:https?|ftp):\/\/|www\./i;
// Why: marked takes the pipe behind an even number of backslashes for the end of the cell, and a cell needs one more backslash before each pipe.
const ODD_BACKSLASHES_AT_PIPE = /(?:^|[^\\])(?:\\\\)*\\\|/;
const LINE_BREAK_TAG = /^<br\s*\/?>$/i;
const DELIMITERS = Object.freeze({ del: "~~", strong: "**", em: "*" });
export const COLOR_OPEN = /^<span style="color: (#[0-9A-Fa-f]{6})">$/;
export const SPAN_OPEN = /^<span(?:\s[^>]*)?>$/i;
export const SPAN_CLOSE = /^<\/span\s*>$/i;
// Summary: The patterns shall test CommonMark 0.31.2 delimiter runs as marked 18 does: [\s\p{P}\p{S}].
const WHITESPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;
// Spec: INV-72 (d).
// Summary: LITERAL_DELIMITERS shall be the emphasis delimiters that _escapeBeforeLink escapes, and ESCAPED_CHARS the characters escaped in text written without a source.
const LITERAL_DELIMITERS = new Set(["*", "_", "~"]);
const ESCAPED_CHARS = new Set(["\\", "`", "*", "_", "[", "]", "<", "|", "~", "$", "&"]);
const NO_MARKS = Object.freeze({ color: null, link: null, del: false, strong: false, em: false });
// Why: An entity or numeric character reference is one run, so it is never split.
const ENTITY = /&(?:#[0-9]{1,7}|#[xX][0-9A-Fa-f]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/g;
// Spec: INV-67 (6).
// Why: An inline HTML tag that opens or closes an element (not a void element, not self-closing) is matched so that markers never cut an element in two.
const HTML_TAG = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)(?=[\s/>])/;
const VOID_ELEMENTS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export type InlineLink = {
  kind: string;
  href: string;
  title: string | null;
  innerFrom: number;
  innerSrc: string;
  dest?: string;
  label?: string;
  textMap?: number[];
};

export type InlineMarks = { color: string | null; link: InlineLink | null; del: boolean; strong: boolean; em: boolean };

export type InlineRun = {
  type: "text" | "code" | "br" | "atom";
  text: string;
  src?: string | null;
  marks: InlineMarks;
  srcFrom?: number;
  srcTo?: number;
  top?: number;
  tag?: { name: string; isClosing: boolean };
};

export type InlineNode = {
  kind: string;
  text?: string;
  children?: InlineNode[];
  link?: number | null;
  style?: string | null;
};

export type InlineContext = {
  before?: string;
  after?: string;
  isInTableCell?: boolean;
  isLinkableUrl?: (text: string) => boolean;
  literalUrls?: string[];
};

export type InlineEdit = { runs: InlineRun[]; start: number; end: number };

export type InlineOp = {
  kind: "strong" | "em" | "color" | "link" | "unlink";
  value?: string | null;
  link?: InlineLink;
  url?: string;
  hasStrictEnds?: boolean;
};

type InlineDelimiter = {
  kind: "del" | "strong" | "em";
  from: number;
  to: number;
  open: number;
  close: number;
  length: number;
};

type NearFormat = { kind: "del" | "strong" | "em"; ranges: Array<{ from: number; to: number }> };

type InlineLayout = { text: string; unitFrom: number[]; unitTo: number[]; delimiters: InlineDelimiter[] };

type InlineSpan = { kind: string; value?: string; index: number };

/** Summary: The type shall hold what the runs of a list of tokens share: the formats around them, the palette colors, and the list they go into. */
type Collecting = { marks: InlineMarks; colors: string[]; runs: InlineRun[] };

/** Summary: The type shall hold where a token stands in the source, and the index of its top-level token. */
type TokenPlace = { from: number; to: number; top: number };

/**
 * Summary: The function shall return the source that the tokens cover, joined ("" without tokens, for a token without child tokens).
 * @purity pure
 */
export function rawOf(tokens?: ReadonlyArray<{ raw: string }>): string {
  return (tokens ?? []).map((t) => t.raw).join("");
}

/**
 * @purity pure
 * @returns the first code point, or ""
 */
function firstChar(s: string): string {
  return s === "" ? "" : String.fromCodePoint(s.codePointAt(0) as number);
}

/**
 * @purity pure
 * @returns the last code point, or ""
 */
function lastChar(s: string): string {
  const chars = Array.from(s.slice(-2));
  return chars.length === 0 ? "" : chars[chars.length - 1];
}

/** @purity pure */
function isLeftFlanking(before: string, after: string): boolean {
  if (after === "" || WHITESPACE.test(after)) return false;
  return !PUNCTUATION.test(after) || before === "" || WHITESPACE.test(before) || PUNCTUATION.test(before);
}

/** @purity pure */
function isRightFlanking(before: string, after: string): boolean {
  if (before === "" || WHITESPACE.test(before)) return false;
  return !PUNCTUATION.test(before) || after === "" || WHITESPACE.test(after) || PUNCTUATION.test(after);
}

/**
 * Spec: 5.14.14, INV-66, INV-67, INV-72 (a), INV-72 (d), INV-67 (1), INV-67 (2).
 * Why: The class is pure, with no DOM and no CONFIG, so the palette colors come in as an argument.
 * Summary: In a run, text shall be what it shows ("" for a line break, the source for an atom), and src its source as written, or null for new text.
 */
export default class InlineRuns {
  /**
   * Summary: The method shall return runs from marked inline tokens, with srcFrom / srcTo as source offsets (from options.offset) and top as the index of the top-level token, and read a color span as a color only for a palette color (options.colors).
   * @purity pure
   */
  static fromTokens(tokens: DocumentToken[], options: { colors?: string[]; offset?: number } = {}): InlineRun[] {
    const colors = (options.colors ?? []).map((c) => c.toLowerCase());
    const runs: InlineRun[] = [];
    InlineRuns._collect(tokens, options.offset ?? 0, { marks: NO_MARKS, colors, runs }, null);
    return runs;
  }

  /**
   * Spec: INV-62, INV-63, INV-72 (a), INV-70.
   * Summary: tree shall be a copy of a table cell's DOM (TableCellEditor.snapshotNodes), where node.link is the index in linkInfo of a link that was there when the cell opened.
   * Why: All runs are new text (src null), so they are written in the normal form.
   * @purity pure
   * @param tree - {kind: "text", text} | {kind: "br"} |
   *   {kind: "strong"|"em"|"del"|"code"|"a"|"span"|"mark"|"other", children, link?, style?}
   * @param linkInfo - the link notations, by index (InlineRuns link objects)
   */
  static fromNodes(
    tree: InlineNode[],
    linkInfo: Array<InlineLink | null> = [],
    options: { colors?: string[] } = {},
  ): InlineRun[] {
    const colors = (options.colors ?? []).map((c) => c.toLowerCase());
    const runs: InlineRun[] = [];
    InlineRuns._collectNodes(tree, NO_MARKS, linkInfo, colors, runs, false);
    return InlineRuns.withWritableCodes(runs);
  }

  /**
   * Spec: INV-72 (a).
   * Summary: The method shall return a link token's notation {kind, href, title, innerFrom, innerSrc, ...}, or null when its text cannot be found in its source.
   * @purity pure
   */
  static linkOf(token: LinkToken): InlineLink | null {
    return InlineRuns._linkOf(token);
  }

  /**
   * Spec: INV-72 (a).
   * Summary: The method shall return the links of inline tokens in source order (the a elements of the rendered HTML in the same order), each with its notation, or null for a link whose notation is not known.
   * @purity pure
   */
  static linksOf(tokens: DocumentToken[]): Array<InlineLink | null> {
    const out: Array<InlineLink | null> = [];
    for (const token of tokens) {
      if (token.type === "link") out.push(InlineRuns._linkOf(token as LinkToken));
      else if (token.tokens) out.push(...InlineRuns.linksOf(token.tokens));
    }
    return out;
  }

  /**
   * Spec: INV-69, INV-67 (6), 5.14.15.
   * Summary: With start and end as offsets in the shown text (a line break counts 0), the method shall return null when the range holds no run, only spaces for Bold / Italic or no link to take off, or when an end is inside a piece kept whole with op.hasStrictEnds (the Ctrl+V link).
   * @purity pure
   * @param context - before / after: the text around the runs
   * @returns start / end: the range after INV-67 (6)
   */
  static apply(
    runs: InlineRun[],
    start: number,
    end: number,
    op: InlineOp,
    context: InlineContext = {},
  ): InlineEdit | null {
    const offsets = InlineRuns._offsets(runs);
    const isRunCut = op.hasStrictEnds && (InlineRuns._isInsideRun(offsets, start) || InlineRuns._isInsideRun(offsets, end));
    if (isRunCut) return null;
    /** @purity pure */
    const isPicked = (_: InlineRun, k: number) => InlineRuns._isRunInRange(offsets, k, start, end);
    const isCaret = start === end && op.kind === "unlink";
    const from = isCaret ? InlineRuns._linkRunAt(runs, offsets, start) : runs.findIndex(isPicked);
    if (from < 0) return null;
    const to = (isCaret ? from : runs.findLastIndex(isPicked)) + 1;
    const result = InlineRuns.applyUnits(runs, from, to, op, context);
    if (!result) return null;
    const after = InlineRuns._offsets(result.runs);
    return { runs: InlineRuns.withWritableCodes(result.runs), start: after[result.from], end: after[result.to] };
  }

  /**
   * Spec: 5.15.5.
   * @purity pure
   */
  static hasLinkAt(runs: InlineRun[], start: number, end: number): boolean {
    const offsets = InlineRuns._offsets(runs);
    if (start === end) return InlineRuns._linkRunAt(runs, offsets, start) >= 0;
    return runs.some((run, k) => run.marks.link && InlineRuns._isRunInRange(offsets, k, start, end));
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall make an inline link [text](destination) whose href is what marked reads from the destination (without the angle brackets).
   * @purity pure
   * @param destination - toDestination
   * @returns a link of the runs (as InlineRuns._linkOf makes them)
   */
  static inlineLink(destination: string): InlineLink {
    const angle = destination.startsWith("<") && destination.endsWith(">");
    return { kind: "inline", innerFrom: 1, href: angle ? destination.slice(1, -1) : destination, title: null, innerSrc: "", dest: `(${destination})` };
  }

  /**
   * Spec: INV-69 (b).
   * Summary: The method shall make a new link before run index i with label as its text and the other formats of the run before it (or after it), and return null when the label is empty or i is not a place a link can go (inside a link, or not a run boundary).
   * Why: Owner ruling F-R1: the link needs no selection.
   * Why: A "!" right before it is written \! (else it would make an image) and a lone backslash is doubled.
   * @purity pure
   * @param runs - not changed
   * @param link - inlineLink()
   */
  static insertLinkAt(
    runs: InlineRun[],
    i: number,
    label: string,
    link: InlineLink,
    context: InlineContext = {},
  ): InlineEdit | null {
    if (!InlineRuns.canInsertLinkAt(runs, i) || !label) return null;
    const marks = { ...((runs[i - 1] ?? runs[i])?.marks ?? NO_MARKS), link };
    /** @purity pure */
    const copy = (r: InlineRun): InlineRun => ({ ...r, marks: { ...r.marks } });
    /** @purity pure */
    const run = (ch: string): InlineRun => ({ type: "text", text: ch, src: null, marks: { ...marks } });
    const added = Array.from(label).map(run);
    const out = [...runs.slice(0, i).map(copy), ...added, ...runs.slice(i).map(copy)];
    InlineRuns._escapeBeforeLink(out, i);
    const normalized = InlineRuns._normalizedRuns(out, context);
    const after = InlineRuns._offsets(normalized);
    return { runs: normalized, start: after[i], end: after[i + added.length] };
  }

  /**
   * Summary: The method shall tell whether a new link can go before run index i: i is a run boundary, and not inside a link (owner ruling F-R1).
   * @purity pure
   */
  static canInsertLinkAt(runs: InlineRun[], i: number): boolean {
    const isRunBoundary = Number.isInteger(i) && i >= 0 && i <= runs.length;
    if (!isRunBoundary) return false;
    const link = runs[i - 1]?.marks.link;
    return !link || runs[i]?.marks.link !== link;
  }

  /**
   * Summary: The method shall return the run index where the shown offset at falls between two runs, or -1 when at is inside a run (a code span or another piece kept whole).
   * Why: A line break counts brWidth, which is 1 for a caret in a cell's DOM, so that the end of a line and the start of the next are two offsets.
   * @purity pure
   */
  static runIndexAt(runs: InlineRun[], at: number, brWidth = 0): number {
    let pos = 0;
    /** @purity non-pure */
    const index = endOfRun(runs, 0, (run) => {
      if (pos >= at) return false;
      pos += run.type === "br" ? brWidth : run.text.length;
      return true;
    });
    return pos === at ? index : -1;
  }

  /**
   * Spec: INV-67, INV-67 (6), INV-67 (3), INV-67 (4), INV-67 (5), INV-69.
   * Summary: The method shall do as apply() on the runs [from, to) by index (the block editor's path), where a bare URL or an autolink in the range of a new link gives its text up for op.url.
   * @purity pure
   * @param runs - not changed
   * @param to - exclusive
   * @param context - before / after / isInTableCell
   */
  static applyUnits(
    runs: InlineRun[],
    from: number,
    to: number,
    op: InlineOp,
    context: InlineContext = {},
  ): { runs: InlineRun[]; from: number; to: number } | null {
    if (!(from < to)) return null;
    const { from: i, to: j } = InlineRuns.expandRange(runs, from, to);
    const out = runs.map((r) => ({ ...r, marks: { ...r.marks } }));
    if (op.kind === "link") return InlineRuns._applyLinkToUnits(out, i, j, op, context);
    if (op.kind === "unlink") return InlineRuns._unlinkUnits(out, i, j, context);
    if (op.kind === "strong" || op.kind === "em") {
      const { kind } = op;
      const shown = out.slice(i, j).filter((r) => !InlineRuns.isBlank(r));
      if (shown.length === 0) return null;
      const on = !shown.every((r) => r.marks[kind]);
      for (const run of out.slice(i, j)) run.marks[kind] = on;
      const normalized = InlineRuns._normalizedRuns(out, context);
      // Spec: INV-67 (5).
      // Why: On punctuation alone the marker may work nowhere, and then the other formats must not change either.
      const isNothingOn = on && !normalized.slice(i, j).some((r) => r.marks[kind]);
      return isNothingOn ? null : { runs: normalized, from: i, to: j };
    }
    if (op.kind === "color") {
      for (const run of out.slice(i, j)) run.marks.color = op.value ?? null;
    } else {
      throw new Error(`Unknown inline format: ${op.kind}`);
    }
    return { runs: InlineRuns._normalizedRuns(out, context), from: i, to: j };
  }

  /**
   * Spec: INV-67 (6).
   * Summary: The method shall return the range [from, to) grown so that it holds a link whole and both tags of an inline HTML element it touches.
   * @purity pure
   * @param to - exclusive
   */
  static expandRange(runs: InlineRun[], from: number, to: number): { from: number; to: number } {
    const partner = InlineRuns._tagPartners(runs);
    let range = { from, to };
    for (let isGrowing = true; isGrowing; ) {
      const grown = InlineRuns._grownOnce(runs, partner, range);
      isGrowing = grown.from < range.from || grown.to > range.to;
      range = grown;
    }
    return range;
  }

  /**
   * Spec: INV-67 (1), INV-72.
   * @purity pure
   * @param options - isInTableCell, isLinkableUrl(text)
   */
  static serialize(runs: InlineRun[], options: InlineContext = {}): string {
    return InlineRuns.layout(runs, options).text;
  }

  /**
   * Spec: INV-67 (10).
   * Summary: The method shall return the source of runs that the user typed into, in which marked reads every character and format of the runs; where the formats cannot be written so, the fewest of them come off, and no character ever goes.
   * Why: A space or punctuation typed at the end of bold text, or formats that overlap by a part, make markers that do not work, and they would show as text.
   * @purity pure
   * @param runs - not changed
   * @param readSource - reads a written source as runs, with their places in the source without the backslashes before the pipes of a table cell
   */
  static writeReadable(runs: InlineRun[], options: InlineContext, readSource: (source: string) => InlineRun[]): string {
    const known: Map<string, InlineRun[]> = new Map();
    // Why: Of the tries on a cell where formats overlap, one in four gives a source that was read before.
    /** @purity non-pure */
    const read = (source: string): InlineRun[] => {
      const found = known.get(source) ?? readSource(source);
      known.set(source, found);
      return found;
    };
    const linked = InlineRuns._withOwnLinks(InlineRuns.withWritableCodes(runs), options, read);
    const parts = InlineRuns._withReadableParts(InlineRuns._withPlainUrls(linked, options, read), options, read);
    // Why: A character that left a format can stand beside a URL now, so the links are looked at again.
    const whole = InlineRuns._withOwnLinks(InlineRuns._withReadableFormats(parts, options, read), options, read);
    if (InlineRuns._misreadAt(whole, options, read) < 0) return InlineRuns.serialize(whole, options);
    // Why: What stands right behind a URL can go into the link that marked makes of it, so then the URL stays text.
    const text = InlineRuns._copyOf(linked);
    InlineRuns._breakAutolinks(text, 0, text.length);
    // Why: A URL that was a link before stays one, so the links are looked at again beside the new text.
    return InlineRuns.serialize(InlineRuns._withOwnLinks(InlineRuns._withReadableFormats(text, options, read), options, read), options);
  }

  /**
   * Spec: INV-72 (d-7), INV-72 (d-8).
   * Summary: The method shall return copies of the runs of a table cell where neighbouring code spans of the same formats are one, and where a code span that would end the cell is text.
   * Why: Two code spans side by side read as one with backticks in it.
   * Why: A backslash in a code span escapes nothing, so a code span cannot hold an odd number of backslashes before a pipe in a cell.
   * @purity pure
   */
  static withWritableCodes(runs: InlineRun[]): InlineRun[] {
    /** @purity pure */
    const isOneCode = (first: InlineRun, run: InlineRun) => first.type === "code" && run.type === "code" && LEVELS.every((key) => InlineRuns._isSameMark(key, first.marks[key], run.marks[key]));
    /** @purity pure */
    const writable = ({ from, to }: { from: number; to: number }): InlineRun[] => {
      const copy = { ...runs[from], marks: { ...runs[from].marks } };
      const text = InlineRuns._textOf(runs.slice(from, to));
      if (copy.type === "code" && ODD_BACKSLASHES_AT_PIPE.test(text)) return Array.from(text).map((ch) => ({ type: "text", text: ch, src: null, marks: { ...copy.marks } }));
      return [to - from === 1 ? copy : { ...copy, text, src: null }];
    };
    return InlineRuns._groupsOf(runs, 0, runs.length, isOneCode).flatMap(writable);
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall return the text of serialize() with the place of each run in it (unitFrom, unitTo) and the emphasis markers (delimiters).
   * @purity pure
   * @param options - also literalUrls: texts taken off a link
   *   that stay text where they stand outside a link (a table cell written
   *   again from its DOM, INV-69)
   */
  static layout(runs: InlineRun[], options: InlineContext = {}): InlineLayout {
    const out = InlineRuns._emptyLayout(runs.length);
    const written = options.literalUrls?.length ? InlineRuns._withLiteralUrls(runs, options.literalUrls) : runs;
    InlineRuns._writeLevel(written, 0, written.length, 0, options, out);
    return out;
  }

  /**
   * Spec: INV-67 (8).
   * Summary: The method shall return what marked shows of the runs, without how it is written, to check a rewrite against marked.
   * @purity pure
   */
  static signature(runs: InlineRun[]): Array<Array<string | boolean | null>> {
    let group = 0;
    let previous: InlineLink | null = null;
    /** @purity pure */
    return runs.map((r) => {
      const m = r.marks;
      if (m.link !== previous) {
        if (m.link) group++;
        previous = m.link;
      }
      const link = m.link ? `${group}:${m.link.href}:${m.link.title ?? ""}` : null;
      const shown = r.type === "atom" ? (r.src ?? r.text) : r.text;
      return [r.type, shown, m.strong, m.em, m.del, m.color ? m.color.toLowerCase() : null, link];
    });
  }

  /**
   * @purity pure
   * @returns indices, to exclusive
   */
  static unitRangeOfSource(runs: InlineRun[], srcFrom: number, srcTo: number): { from: number; to: number } | null {
    /** @purity pure */
    const isPicked = (run: InlineRun) => (run.srcTo as number) > srcFrom && (run.srcFrom as number) < srcTo;
    const from = runs.findIndex(isPicked);
    return from < 0 ? null : { from, to: runs.findLastIndex(isPicked) + 1 };
  }

  /**
   * Summary: The method shall return runs[from, to) grown over the text runs next to it that are in no link and are no white space: the word an autolink of marked could take.
   * @purity pure
   * @param to - exclusive
   */
  static textAround(runs: InlineRun[], from: number, to: number): { from: number; to: number } {
    /** @purity pure */
    const isPlain = (r: InlineRun): boolean => r.type === "text" && !r.marks.link && !WHITESPACE.test(r.text);
    return { from: startOfRun(runs, from, isPlain), to: endOfRun(runs, to, isPlain) };
  }

  /** @purity pure */
  static textParts(raw: string): string[] {
    const parts = [];
    let last = 0;
    for (const m of raw.matchAll(ENTITY)) {
      parts.push(...Array.from(raw.slice(last, m.index)), m[0]);
      last = m.index + m[0].length;
    }
    parts.push(...Array.from(raw.slice(last)));
    return parts;
  }

  /**
   * Spec: INV-67 (4).
   * @purity pure
   */
  static isBlank(run: InlineRun): boolean {
    return run.type === "br" || (run.type === "text" && WHITESPACE.test(run.text));
  }

  /**
   * Spec: INV-69, INV-72 (d).
   * Summary: In a table cell (options.isInTableCell), the method shall write each pipe not escaped by a backslash as \|, and elsewhere return the text as it is.
   * @purity pure
   */
  static escapeCellPipes(text: string, options: InlineContext): string {
    if (!options.isInTableCell || !text.includes("|")) return text;
    let out = "";
    let backslashes = 0;
    for (const ch of text) {
      out += ch === "|" && backslashes % 2 === 0 ? "\\|" : ch;
      backslashes = ch === "\\" ? backslashes + 1 : 0;
    }
    return out;
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall return whether the run is a backslash that is written as it is and escapes nothing.
   * Why: A backslash of a URL shown as text belongs to the URL, where it escapes nothing.
   * @purity pure
   */
  static isBareBackslash(run: InlineRun): boolean {
    const isBackslash = run.type === "text" && run.text === "\\" && run.src === "\\";
    return isBackslash && !InlineRuns._isUrlAsText(run.marks.link);
  }

  /**
   * Summary: The method shall return the range grown over the links at its ends, then over the other tag of each tag in it.
   * @purity pure
   * @param partner - from _tagPartners
   */
  static _grownOnce(runs: InlineRun[], partner: number[], { from, to }: { from: number; to: number }): { from: number; to: number } {
    const firstLink = runs[from].marks.link;
    const lastLink = runs[to - 1].marks.link;
    const start = firstLink ? startOfRun(runs, from, (run) => run.marks.link === firstLink) : from;
    const end = lastLink ? endOfRun(runs, to, (run) => run.marks.link === lastLink) : to;
    let first = start;
    let last = end - 1;
    for (const index of partner.slice(start, end)) {
      if (index < 0) continue;
      first = Math.min(first, index);
      last = Math.max(last, index);
    }
    return { from: first, to: last + 1 };
  }

  /**
   * Summary: The method shall return the index of the first run that marked reads otherwise than it is, or -1.
   * @purity pure
   */
  static _misreadAt(runs: InlineRun[], options: InlineContext, read: (source: string) => InlineRun[]): number {
    /** @purity pure */
    const shown = (run: InlineRun): InlineRun[] => {
      // Why: marked shows "&amp;" in a URL as these five characters.
      const isInUrl = run.type === "text" && InlineRuns._isUrlAsText(run.marks.link);
      return isInUrl ? Array.from(run.text).map((ch) => ({ ...run, text: ch })) : [run];
    };
    return InlineRuns._firstDifference(runs, read(InlineRuns.serialize(runs, options)).flatMap(shown));
  }

  /**
   * Spec: INV-72 (d-6), INV-72 (a-8).
   * Summary: The method shall return runs where each bare URL whose link would take in what stands beside it is written as <URL>, and as [text](URL) where <URL> is no link, and each [text] that would take what stands behind it for its label or its address as [text][].
   * @purity pure
   */
  static _withOwnLinks(runs: InlineRun[], options: InlineContext, read: (source: string) => InlineRun[]): InlineRun[] {
    /** @purity pure */
    const ownForm = (link: InlineLink): InlineLink => {
      if (link.kind === "shortcut") return { ...link, kind: "collapsed" };
      if (link.kind === "bare") return { ...link, kind: "autolink" };
      return { ...InlineRuns.inlineLink(InlineRuns._writeDestination(link.href)), href: link.href, title: link.title };
    };
    const own = new Map(InlineRuns._linksReadOtherwise(runs, options, read).map((link) => [link, ownForm(link)]));
    if (own.size === 0) return runs;
    const next = InlineRuns._copyOf(runs);
    for (const { marks } of next) marks.link = own.get(marks.link as InlineLink) ?? marks.link;
    // Why: The new form of one link can stand in the way of the one before it; each link changes its form twice at most, so this ends.
    return InlineRuns._withOwnLinks(next, options, read);
  }

  /**
   * Summary: The method shall return the links written as a URL or a [text] alone that marked reads from another place of the source than theirs or not as links, or a [text] with what stands behind it.
   * @purity pure
   */
  static _linksReadOtherwise(runs: InlineRun[], options: InlineContext, read: (source: string) => InlineRun[]): InlineLink[] {
    const groups = InlineRuns._groupsOf(runs, 0, runs.length, (first, run) => first.marks.link === run.marks.link);
    /** @purity pure */
    const isShort = (link: InlineLink | null) => link?.kind === "shortcut";
    const alone = groups.filter(({ from }) => InlineRuns._isUrlAsText(runs[from].marks.link) || isShort(runs[from].marks.link));
    if (alone.length === 0) return [];
    const { text, unitFrom, unitTo } = InlineRuns.layout(runs, options);
    const again = read(text);
    const linksRead = InlineRuns._groupsOf(again, 0, again.length, (first, run) => first.marks.link === run.marks.link).filter(({ from }) => again[from].marks.link);
    const linkAt = new Map(linksRead.map(({ from, to }) => [`${again[from].srcFrom}-${again[to - 1].srcTo}`, again[from].marks.link]));
    // Why: marked reads a cell without the backslashes before its pipes, so the places of what it read are smaller by them.
    /** @purity pure */
    const readAt = (at: number) => (options.isInTableCell ? at - [...occurrences(text.slice(0, at), "\\|")].length : at);
    /** @purity pure */
    const isReadOtherwise = ({ from, to }: { from: number; to: number }) => {
      const link = runs[from].marks.link as InlineLink;
      const found = linkAt.get(`${readAt(unitFrom[from])}-${readAt(unitTo[to - 1])}`);
      if (!found) return true;
      // Why: <www.a.example/@b.example> is a mail address, so the address of a text that did not change is compared too.
      const isUnchanged = InlineRuns._textOf(runs.slice(from, to)) === link.innerSrc;
      if (isUnchanged && found.href !== link.href) return true;
      // Why: A label or an address behind a [text] leaves its text in place, so its kind is compared too.
      return isShort(link) && !isShort(found);
    };
    return alone.filter(isReadOtherwise).map(({ from }) => runs[from].marks.link as InlineLink);
  }

  /**
   * Summary: The method shall return runs where each part that has emphasis, with the plain text around it, reads as it is when it stands alone.
   * Why: A part is short, so that many tries on it cost little also in a long cell; a URL is not cut, because its link can take in the marker behind it.
   * @purity pure
   */
  static _withReadableParts(runs: InlineRun[], options: InlineContext, read: (source: string) => InlineRun[]): InlineRun[] {
    /** @purity pure */
    const isPlain = ({ type, marks }: InlineRun) => type === "text" && !marks.link && !InlineRuns._hasEmphasis(marks);
    const words = InlineRuns._groupsOf(runs, 0, runs.length, (first, run) => WHITESPACE.test(first.text) === WHITESPACE.test(run.text));
    /** @purity pure */
    const isUrlIn = (text: string) => URL_START.test(text) || text.includes("@");
    const inUrl = words.flatMap(({ from, to }) => new Array<boolean>(to - from).fill(isUrlIn(InlineRuns._textOf(runs.slice(from, to)))));
    const parts: InlineRun[][] = [];
    for (const [k, run] of runs.entries()) {
      const isInOneUrl = inUrl[k - 1] && inUrl[k];
      const isBetweenPlain = k > 0 && isPlain(runs[k - 1]) && isPlain(run);
      const isCut = k === 0 || (isBetweenPlain && !isInOneUrl);
      if (isCut) parts.push([run]);
      else parts[parts.length - 1].push(run);
    }
    /** @purity pure */
    const readable = (part: InlineRun[]) => {
      if (!part.some(({ marks }) => InlineRuns._hasEmphasis(marks))) return part;
      const written = InlineRuns._normalizedRuns(part, options);
      return InlineRuns._withReadableFormats(InlineRuns.withWritableCodes(written), options, read);
    };
    return parts.flatMap(readable);
  }

  /**
   * Summary: The method shall return runs with the formats taken off that keep marked from reading them as they are, one by one at first, all those of the rarest kind near the wrong place at once when that took many readings, and all from the wrong place on in the end.
   * Why: The readings of a long part take longer, so it gets fewer of them.
   * @purity pure
   * @param reads - the readings that earlier rounds took
   */
  static _withReadableFormats(runs: InlineRun[], options: InlineContext, read: (source: string) => InlineRun[], reads = 0): InlineRun[] {
    const at = InlineRuns._misreadAt(runs, options, read);
    if (at < 0) return runs;
    const formats = InlineRuns._formatsNear(runs, at);
    if (formats.length === 0) return runs;
    const limit = Math.max(MAX_READS.least, Math.min(MAX_READS.most, MAX_READS.characters / runs.length));
    if (reads > limit * 1.5) return InlineRuns._withoutFormatsFrom(runs, at, options, read);
    /** @purity pure */
    const without = (...taken: NearFormat[]) => InlineRuns._withoutFormats(runs, taken, options, read);
    if (reads + formats.length > limit) {
      // Why: The format that covers the fewest characters is the one that stands in the way inside the others.
      const kinds = [...EMPHASIS_KINDS].filter((kind) => formats.some((format) => format.kind === kind)).sort((a, b) => InlineRuns._formatCount(runs, a) - InlineRuns._formatCount(runs, b));
      const rarest = formats.filter(({ kind }) => kind === kinds[0]);
      return InlineRuns._withReadableFormats(without(...rarest).next, options, read, Math.max(reads, limit) + 2);
    }
    /** @purity pure */
    const better = (best: ReturnType<typeof without>, one: ReturnType<typeof without>) => {
      const isBothBetter = one.readTo > at && best.readTo > at;
      if (isBothBetter && one.kept !== best.kept) return one.kept > best.kept ? one : best;
      return one.readTo > best.readTo ? one : best;
    };
    // Why: Each round takes at least one format off, so it ends at the latest when no format is left.
    return InlineRuns._withReadableFormats(formats.map((format) => without(format)).reduce(better).next, options, read, reads + 1 + formats.length);
  }

  /**
   * Summary: The method shall return runs without the formats on their ranges, with how far marked reads them as they are and how many formats they keep.
   * @purity pure
   */
  static _withoutFormats(
    runs: InlineRun[],
    formats: NearFormat[],
    options: InlineContext,
    read: (source: string) => InlineRun[],
  ): { next: InlineRun[]; readTo: number; kept: number } {
    const written = InlineRuns._copyOf(runs);
    for (const { kind, ranges } of formats) for (const { from, to } of ranges) for (const run of written.slice(from, to)) run.marks[kind] = false;
    const next = InlineRuns.withWritableCodes(InlineRuns._normalizedRuns(written, options));
    const at = InlineRuns._misreadAt(next, options, read);
    return { next, readTo: at < 0 ? next.length + 1 : at, kept: EMPHASIS_KINDS.reduce((count, kind) => count + InlineRuns._formatCount(next, kind), 0) };
  }

  /**
   * Summary: The method shall return runs without emphasis from the formats at run at on, or without any when marked reads them otherwise still.
   * @purity pure
   */
  static _withoutFormatsFrom(runs: InlineRun[], at: number, options: InlineContext, read: (source: string) => InlineRun[]): InlineRun[] {
    const start = Math.min(at, ...InlineRuns._formatsNear(runs, at).flatMap(({ ranges }) => ranges.map(({ from }) => from)));
    /** @purity pure */
    const plainFrom = (first: number) => InlineRuns.withWritableCodes(runs.map((run, k) => (k < first ? run : { ...run, marks: { ...run.marks, del: false, strong: false, em: false } })));
    const next = plainFrom(start);
    return InlineRuns._misreadAt(next, options, read) < 0 ? next : plainFrom(0);
  }

  /** @purity pure */
  static _isRunInRange(offsets: number[], k: number, start: number, end: number): boolean {
    const a = offsets[k];
    const b = offsets[k + 1];
    return b > a ? a < end && b > start : a > start && a < end;
  }

  /** @purity pure */
  static _isInsideRun(offsets: number[], x: number): boolean {
    return offsets.some((from, k) => from < x && x < offsets[k + 1]);
  }

  /**
   * Summary: The method shall return the run of a link the caret at c is on (inside it, else the run that ends at c, else the one that starts at c), or -1.
   * @purity pure
   */
  static _linkRunAt(runs: InlineRun[], offsets: number[], c: number): number {
    let edge = -1;
    for (const [k, run] of runs.entries()) {
      if (!run.marks.link || offsets[k + 1] === offsets[k]) continue;
      if (offsets[k] < c && c < offsets[k + 1]) return k;
      if (offsets[k + 1] === c) edge = k;
      else if (offsets[k] === c && edge < 0) edge = k;
    }
    return edge;
  }

  /**
   * Spec: INV-69.
   * @purity pure
   * @param out - copies owned by the caller
   */
  static _applyLinkToUnits(
    out: InlineRun[],
    i: number,
    j: number,
    op: InlineOp,
    context: InlineContext,
  ): { runs: InlineRun[]; from: number; to: number } {
    const middle: InlineRun[] = [];
    let replaced: InlineLink | null = null; // Summary: The variable shall hold the link whose text op.url has just taken the place of.
    for (const run of out.slice(i, j)) {
      const old = run.marks.link;
      if (old && old === replaced) continue;
      const isUrlShownAsText: boolean = (old?.kind === "bare" || old?.kind === "autolink") && Boolean(op.url);
      replaced = isUrlShownAsText ? (old as InlineLink) : null;
      run.marks.link = op.link as InlineLink;
      if (replaced) {
        for (const ch of Array.from(op.url as string)) middle.push({ type: "text", text: ch, src: null, marks: { ...run.marks } });
        continue;
      }
      // Why: A bracket written as it was would close or open the link's text.
      const isWrittenBracket = run.type === "text" && (run.src === "[" || run.src === "]");
      if (isWrittenBracket) run.src = null;
      // Why: A "(" after such a "]" would start a link destination, so _sourceOf writes it as \(.
      const isParenAfterBracket = run.type === "text" && run.src === "(" && middle[middle.length - 1]?.text === "]";
      if (isParenAfterBracket) run.src = null;
      middle.push(run);
    }
    const runs = [...out.slice(0, i), ...middle, ...out.slice(j)];
    InlineRuns._escapeBeforeLink(runs, i);
    return { runs: InlineRuns._normalizedRuns(runs, context), from: i, to: i + middle.length };
  }

  /**
   * Spec: INV-69, INV-72 (d).
   * Why: A "!" right before a new link would make it an image, and literal "*" "_" "~" there could close emphasis once a "[" follows them, so they are written as they were but escaped (\! \* \_ \~); runs without source are escaped by _sourceOf.
   * @purity pure
   * @param out - copies owned by the caller, changed in place
   */
  static _escapeBeforeLink(out: InlineRun[], i: number) {
    const isBang = (run: InlineRun) => run.type === "text" && run.text === "!" && (run.src ?? "!") === "!";
    const end = i > 0 && isBang(out[i - 1]) ? i - 1 : i;
    const isUnescapedDelimiter = (run: InlineRun) => run.type === "text" && LITERAL_DELIMITERS.has(run.text) && run.src === run.text;
    const start = startOfRun(out, end, isUnescapedDelimiter);
    for (const run of out.slice(start, i)) run.src = `\\${run.text}`;
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall take the links of out[i, j) off, writing the text of each so that it is no autolink, and return null when there is no link there.
   * @purity pure
   * @param out - copies owned by the caller
   */
  static _unlinkUnits(
    out: InlineRun[],
    i: number,
    j: number,
    context: InlineContext,
  ): { runs: InlineRun[]; from: number; to: number } | null {
    const links = InlineRuns._groupsOf(out, i, j, (a, b) => a.marks.link === b.marks.link).filter(({ from }) => out[from].marks.link);
    if (links.length === 0) return null;
    for (const { from, to } of links) {
      for (const run of out.slice(from, to)) run.marks.link = null;
      // Why: The text right next to it can join it into an autolink: "www" + ".example", "a" + "@b.example".
      const around = InlineRuns.textAround(out, from, to);
      InlineRuns._breakAutolinks(out, around.from, around.to);
    }
    return { runs: InlineRuns._normalizedRuns(out, context), from: i, to: j };
  }

  /**
   * Summary: The method shall cut runs[from, to) into groups {from, to} of neighbours that are the same as the first of their group.
   * @purity pure
   * @param to - exclusive
   */
  static _groupsOf(runs: InlineRun[], from: number, to: number, isSame: (first: InlineRun, run: InlineRun) => boolean): Array<{ from: number; to: number }> {
    const groups: Array<{ from: number; to: number }> = [];
    /** @purity non-pure */
    walkWhile(from, to, (start) => {
      const end = firstIndexIn(start + 1, to, (index) => !isSame(runs[start], runs[index]));
      groups.push({ from: start, to: end });
      return end;
    });
    return groups;
  }

  /**
   * Summary: The method shall escape what would make out[from, to) an autolink of marked (GFM): the colon of a scheme, the dot of every "www." and "@" (each written with a leading backslash).
   * Why: marked makes "www." an autolink after any character, so every "www." is escaped.
   * @purity pure
   * @param out - copies owned by the caller, changed in place
   */
  static _breakAutolinks(out: InlineRun[], from: number, to: number) {
    const runs = out.slice(from, to);
    const at: number[] = [];
    let text = "";
    for (const run of runs) {
      at.push(text.length);
      text += run.text;
    }
    const targets = new Set();
    for (const m of text.matchAll(/(?:https?|ftp|mailto):/gi)) targets.add(m.index + m[0].length - 1);
    for (const m of text.matchAll(/www\./gi)) targets.add(m.index + 3);
    for (const m of text.matchAll(/@/g)) targets.add(m.index);
    for (const [n, run] of runs.entries()) {
      if (run.marks.link) continue; // Why: The text of a link holds no autolink.
      const isAutolinkMark = run.type === "text" && run.text.length === 1 && targets.has(at[n]);
      if (!isAutolinkMark) continue;
      if (typeof run.src === "string" && run.src.startsWith("\\")) continue; // Why: The run is escaped already, so it is not escaped twice.
      run.src = `\\${run.text}`;
    }
  }

  /**
   * Summary: The method shall return copies of runs where each literal URL text standing outside a link is written so that it is no autolink (layout's literalUrls).
   * @purity pure
   */
  static _withLiteralUrls(runs: InlineRun[], literals: string[]): InlineRun[] {
    const out = runs.map((r) => ({ ...r }));
    /** @purity pure */
    const isFree = (r: InlineRun) => r.type === "text" && !r.marks.link;
    for (const group of InlineRuns._groupsOf(out, 0, out.length, (a, b) => isFree(a) === isFree(b))) {
      if (!isFree(out[group.from])) continue;
      const starts: number[] = [];
      let text = "";
      for (const run of out.slice(group.from, group.to)) {
        starts.push(text.length);
        text += run.text;
      }
      for (const literal of literals) {
        if (!literal) continue;
        for (const p of occurrences(text, literal)) {
          const a = endOfRun(starts, 0, (start) => start < p);
          const b = endOfRun(starts, a, (start) => start < p + literal.length);
          InlineRuns._breakAutolinks(out, group.from + a, group.from + b);
        }
      }
    }
    return out;
  }

  /**
   * Summary: The method shall add the runs of the tokens, the first of which starts at start, and color those between the tags of a palette color span.
   * @purity pure
   * @param into - into.runs is changed in place (runs being built)
   * @param top - the index of the top-level token that holds them, or null at the top level
   */
  static _collect(tokens: DocumentToken[], start: number, into: Collecting, top: number | null) {
    let from = start;
    const spans: InlineSpan[] = [];
    for (const [index, token] of tokens.entries()) {
      const place = { from, to: from + token.raw.length, top: top ?? index };
      from = place.to;
      const span = InlineRuns._collectToken(token, place, into);
      if (span) spans.push(span);
    }
    InlineRuns._pairColorSpans(into.runs, spans);
  }

  /**
   * Summary: The method shall add the runs of one token, and return the tag of a span when the token is one, else null.
   * @purity pure
   * @param into - into.runs is changed in place
   */
  static _collectToken(token: DocumentToken, place: TokenPlace, into: Collecting): InlineSpan | null {
    switch (token.type) {
      case "text":
        InlineRuns._collectText(token.raw, place, into);
        return null;
      case "escape":
        InlineRuns._addRun("text", token.text as string, token.raw, place, into);
        return null;
      case "codespan":
        InlineRuns._addRun("code", token.text as string, token.raw, place, into);
        return null;
      case "br":
        InlineRuns._addRun("br", "", token.raw, place, into);
        return null;
      case "strong":
      case "em":
      case "del":
        InlineRuns._collectFormat(token, place, into);
        return null;
      case "link":
        InlineRuns._collectLink(token as LinkToken, place, into);
        return null;
      case "html":
        return InlineRuns._collectTag(token.raw, place, into);
      default:
        InlineRuns._addRun("atom", token.raw, token.raw, place, into);
        return null;
    }
  }

  /**
   * @purity pure
   * @param into - into.runs is changed in place
   */
  static _addRun(type: InlineRun["type"], text: string, src: string, { from, to, top }: TokenPlace, { runs, marks }: Collecting) {
    runs.push({ type, text, src, srcFrom: from, srcTo: to, top, marks: { ...marks } });
  }

  /**
   * Summary: The method shall add a run for each part of a text (textParts).
   * @purity pure
   * @param into - into.runs is changed in place
   */
  static _collectText(raw: string, place: TokenPlace, into: Collecting) {
    let { from } = place;
    for (const part of InlineRuns.textParts(raw)) {
      const to = from + part.length;
      InlineRuns._addRun("text", part, part, { ...place, from, to }, into);
      from = to;
    }
  }

  /**
   * Summary: The method shall add the runs inside a bold, an italic or a strikethrough, or keep the token whole when its text does not stand between two marks of the same length.
   * @purity pure
   * @param into - into.runs is changed in place
   */
  static _collectFormat(token: DocumentToken, place: TokenPlace, into: Collecting) {
    const { raw, tokens } = token;
    const inner = rawOf(tokens);
    const markLength = (raw.length - inner.length) / 2;
    const isBetweenMarkers = tokens && Number.isInteger(markLength) && markLength > 0 && raw.slice(markLength, raw.length - markLength) === inner;
    if (isBetweenMarkers) InlineRuns._collect(tokens, place.from + markLength, { ...into, marks: { ...into.marks, [token.type]: true } }, place.top);
    else InlineRuns._addRun("atom", raw, raw, place, into);
  }

  /**
   * Summary: The method shall add the runs of the text of a link, or keep the link whole when its text cannot be placed on the source.
   * @purity pure
   * @param into - into.runs is changed in place
   */
  static _collectLink(token: LinkToken, place: TokenPlace, into: Collecting) {
    const link = InlineRuns._linkOf(token);
    const base = place.from + (link?.innerFrom ?? 0);
    const marks = { ...into.marks, link };
    if (link && !link.textMap) {
      InlineRuns._collect(token.tokens, base, { ...into, marks }, place.top);
      return;
    }
    // Why: marked reads the text with \[ \] as brackets, so its tokens are placed on the text without those backslashes and mapped back here.
    const inner: InlineRun[] = [];
    if (link) InlineRuns._collect(token.tokens, 0, { ...into, marks, runs: inner }, place.top);
    const mapped = link && InlineRuns._mapLinkRunsToSource(inner, link, base);
    if (mapped) into.runs.push(...mapped);
    else InlineRuns._addRun("atom", token.raw, token.raw, place, into);
  }

  /**
   * Summary: The method shall add an HTML token, kept whole and with the name of its tag when the tag has a partner, and return it as a span when it is a tag of one, else null.
   * @purity pure
   * @param into - into.runs is changed in place
   */
  static _collectTag(raw: string, place: TokenPlace, into: Collecting): InlineSpan | null {
    const { runs, colors } = into;
    InlineRuns._addRun("atom", raw, raw, place, into);
    const index = runs.length - 1;
    const tag = HTML_TAG.exec(raw);
    const isPairedTag = tag && !VOID_ELEMENTS.has(tag[2].toLowerCase()) && !/\/>$/.test(raw);
    if (isPairedTag) runs[index].tag = { name: tag[2].toLowerCase(), isClosing: tag[1] === "/" };
    const span = InlineRuns._parseSpanTag(raw, colors);
    return span ? { index, ...span } : null;
  }

  /** @purity pure */
  static _collectNodes(
    nodes: InlineNode[],
    marks: InlineMarks,
    linkInfo: Array<InlineLink | null>,
    colors: string[],
    runs: InlineRun[],
    textOnly: boolean,
  ) {
    for (const node of nodes) {
      if (node.kind === "text") {
        for (const ch of Array.from(node.text as string)) runs.push({ type: "text", text: ch, src: null, marks: { ...marks } });
        continue;
      }
      if (node.kind === "br") {
        if (!textOnly) runs.push({ type: "br", text: "", src: null, marks: { ...marks } });
        continue;
      }
      if (node.kind === "code" && !textOnly) {
        runs.push(...InlineRuns._codeRuns(InlineRuns._nodeText(node.children ?? []), marks));
        continue;
      }
      const inner = textOnly ? null : InlineRuns._nodeMarks(node, marks, linkInfo, colors);
      InlineRuns._collectNodes(node.children ?? [], inner ?? marks, linkInfo, colors, runs, textOnly || inner === null);
    }
  }

  /**
   * Spec: INV-63.
   * Summary: The method shall return the marks inside a format node, or null for a node that only gives its text.
   * @purity pure
   */
  static _nodeMarks(
    node: InlineNode,
    marks: InlineMarks,
    linkInfo: Array<InlineLink | null>,
    colors: string[],
  ): InlineMarks | null {
    switch (node.kind) {
      case "strong":
      case "em":
      case "del":
        return { ...marks, [node.kind]: true };
      case "mark":
        return marks;
      case "a": {
        const link = Number.isInteger(node.link) ? linkInfo[node.link as number] : undefined;
        return link ? { ...marks, link } : null;
      }
      case "span": {
        const m = /^color: (#[0-9A-Fa-f]{6})$/.exec(node.style ?? "");
        return m && colors.includes(m[1].toLowerCase()) ? { ...marks, color: m[1] } : null;
      }
      default:
        return null;
    }
  }

  /**
   * Spec: INV-72 (d-9), INV-72 (d-10).
   * Summary: The method shall return a code run for each line of the text that has characters, with a line break between the lines.
   * Why: A code span cannot hold a line break, and one without characters would be written as two backticks that show as text.
   * @purity pure
   */
  static _codeRuns(text: string, marks: InlineMarks): InlineRun[] {
    /** @purity pure */
    return text.split("\n").flatMap((line, i) => {
      const lineBreak: InlineRun[] = i === 0 ? [] : [{ type: "br", text: "", src: null, marks: { ...marks } }];
      return line === "" ? lineBreak : [...lineBreak, { type: "code", text: line, src: null, marks: { ...marks } }];
    });
  }

  /**
   * Summary: The method shall return the text of the nodes, with a newline for each line break.
   * @purity pure
   */
  static _nodeText(nodes: InlineNode[]): string {
    /** @purity pure */
    const textOf = (node: InlineNode): string => {
      if (node.kind === "br") return "\n";
      return node.kind === "text" ? (node.text as string) : InlineRuns._nodeText(node.children ?? []);
    };
    return nodes.map(textOf).join("");
  }

  /**
   * Summary: The method shall return, for each run, the index of the run with the other tag of its inline HTML element, or -1.
   * Why: Tags are matched by name, and an unclosed tag inside a pair is dropped, as an HTML parser does.
   * @purity pure
   */
  static _tagPartners(runs: InlineRun[]): number[] {
    const partner = new Array(runs.length).fill(-1);
    const open: number[] = [];
    /** @purity non-pure */
    runs.forEach(({ tag }, k) => {
      if (!tag) return;
      if (!tag.isClosing) {
        open.push(k);
        return;
      }
      const d = open.findLastIndex((index) => (runs[index].tag as { name: string }).name === tag.name);
      if (d < 0) return;
      partner[k] = open[d];
      partner[open[d]] = k;
      open.length = d;
    });
    return partner;
  }

  /**
   * Summary: The method shall return {kind: "color", value} for a span tag of inline HTML with a palette color, {kind: "open"}, {kind: "close"}, or null.
   * @purity pure
   */
  static _parseSpanTag(raw: string, colors: string[]): { kind: string; value?: string } | null {
    if (SPAN_CLOSE.test(raw)) return { kind: "close" };
    const color = COLOR_OPEN.exec(raw);
    if (color && colors.includes(color[1].toLowerCase())) return { kind: "color", value: color[1] };
    return SPAN_OPEN.test(raw) ? { kind: "open" } : null;
  }

  /**
   * Summary: The method shall give the runs between a palette color span's tags its color (an inner span wins) and remove the two tags; other spans stay atoms.
   * @purity pure
   * @param runs - changed in place (runs being built)
   */
  static _pairColorSpans(runs: InlineRun[], spans: InlineSpan[]) {
    const stack = [];
    const pairs: Array<[number, number, string]> = [];
    for (const span of spans) {
      if (span.kind !== "close") {
        stack.push(span);
        continue;
      }
      const open = stack.pop();
      if (open && open.kind === "color") pairs.push([open.index, span.index, open.value as string]);
    }
    if (pairs.length === 0) return;
    const removed = new Set();
    for (const [a, b, value] of pairs) {
      for (const i of indexRange(a + 1, b)) if (!removed.has(i) && runs[i].marks.color === null) runs[i].marks.color = value;
      removed.add(a);
      removed.add(b);
    }
    const kept = runs.filter((_, k) => !removed.has(k));
    for (const [k, run] of kept.entries()) runs[k] = run;
    runs.length = kept.length;
  }

  /**
   * Spec: INV-72 (a).
   * @purity pure
   */
  static _linkOf(token: LinkToken): InlineLink | null {
    if (!token.tokens) return null;
    const raw = token.raw;
    const inner = rawOf(token.tokens);
    const base: { href: string; title: string | null; innerSrc: string; textMap?: number[] } = { href: token.href, title: token.title ?? null, innerSrc: inner };
    if (raw.startsWith("<")) return raw === `<${inner}>` ? { kind: "autolink", innerFrom: 1, ...base } : null;
    if (!raw.startsWith("[")) return raw === inner ? { kind: "bare", innerFrom: 0, ...base } : null;
    if (raw.slice(1, 1 + inner.length) !== inner || raw[1 + inner.length] !== "]") {
      // Why: The text has \[ or \], which marked reads as brackets before lexing it.
      const textMap = InlineRuns._escapedTextMap(raw, inner);
      if (!textMap) return null;
      base.innerSrc = raw.slice(1, 1 + textMap[inner.length]);
      base.textMap = textMap;
    }
    const rest = raw.slice(base.innerSrc.length + 2);
    if (rest === "") return { kind: "shortcut", innerFrom: 1, ...base };
    if (rest === "[]") return { kind: "collapsed", innerFrom: 1, ...base };
    if (rest.startsWith("[")) return { kind: "reference", innerFrom: 1, label: rest.slice(1, -1), ...base };
    return { kind: "inline", innerFrom: 1, dest: rest, ...base };
  }

  /**
   * Summary: The method shall return, for each offset of a link's text as marked lexed it (its \[ \] read as brackets), where it is in the link's source text (raw from index 1): an array of inner.length + 1 offsets, or null when the source does not read so.
   * @purity pure
   * @param raw - the link token's source
   * @param inner - its text as marked lexed it
   */
  static _escapedTextMap(raw: string, inner: string): number[] | null {
    const map = [0];
    let i = 1;
    // Why: The offsets are in UTF-16 units, so the text is cut into units, not code points.
    for (const unit of inner.split("")) {
      const isEscapedBracket = (unit === "[" || unit === "]") && raw[i] === "\\";
      const source = isEscapedBracket ? `\\${unit}` : unit;
      if (!raw.startsWith(source, i)) return null;
      i += source.length;
      map.push(i - 1);
    }
    return raw[i] === "]" ? map : null;
  }

  /**
   * Summary: The method shall put the runs of a link's text, collected at 0 on the text marked lexed, back on the source (link.textMap), giving each text run its source (a bracket is written \[ or \] again), and return null when any other run would cover a backslash marked took off; the link is then kept whole.
   * @purity pure
   * @param inner - runs owned by the caller, changed in place
   * @param base - where the link's text starts in the source
   */
  static _mapLinkRunsToSource(inner: InlineRun[], link: InlineLink, base: number): InlineRun[] | null {
    const map = link.textMap as number[];
    for (const run of inner) {
      const source = link.innerSrc.slice(map[run.srcFrom as number], map[run.srcTo as number]);
      if (run.type === "text") run.src = source;
      else if (source !== run.src) return null;
      run.srcFrom = base + map[run.srcFrom as number];
      run.srcTo = base + map[run.srcTo as number];
    }
    return inner;
  }

  /**
   * @purity pure
   * @returns offsets[k] = shown length before run k (length + 1 entries)
   */
  static _offsets(runs: InlineRun[]): number[] {
    const offsets = [0];
    for (const r of runs) offsets.push(offsets[offsets.length - 1] + r.text.length);
    return offsets;
  }

  /**
   * Spec: INV-67 (4), INV-67 (5).
   * @purity pure
   */
  static _normalizedRuns(runs: InlineRun[], context: InlineContext): InlineRun[] {
    let normalized: InlineRun[] | null = null;

    /** @purity non-pure */
    const _dropOneEnd = (currentRuns: InlineRun[], layout: InlineLayout): boolean => {
      for (const d of layout.delimiters) {
        const first = d.from;
        const last = d.to - 1;
        let at: number;
        if (InlineRuns.isBlank(currentRuns[first])) at = first;
        else if (InlineRuns.isBlank(currentRuns[last])) at = last;
        else if (d.kind !== "del" && !InlineRuns._isFlankingDelimiter(layout.text, d.open, d.length, context, isLeftFlanking)) at = first;
        else if (d.kind !== "del" && !InlineRuns._isFlankingDelimiter(layout.text, d.close, d.length, context, isRightFlanking)) at = last;
        else continue;
        const run = currentRuns[at];
        normalized ??= runs.slice();
        normalized[at] = { ...run, marks: { ...run.marks, [d.kind]: false } };
        return true;
      }
      return false;
    };

    /** @purity non-pure */
    const isDone = () => {
      const currentRuns = normalized ?? runs;
      return !_dropOneEnd(currentRuns, InlineRuns.layout(currentRuns, context));
    };
    firstIndexIn(0, runs.length * 3 + 1, isDone);
    return normalized ?? runs;
  }

  /**
   * Summary: The method shall return whether the run of "*" around text[at, at + length) is flanking on the needed side, with the text around the runs from context.
   * @purity pure
   */
  static _isFlankingDelimiter(
    text: string,
    at: number,
    length: number,
    context: InlineContext,
    flanking: (before: string, after: string) => boolean,
  ): boolean {
    const s = startOfRun(text, at, (ch, k) => ch === "*" && text[k - 1] !== "\\");
    const e = endOfRun(text, at + length, (ch) => ch === "*");
    const before = s > 0 ? lastChar(text.slice(0, s)) : lastChar(context.before ?? "");
    const after = e < text.length ? firstChar(text.slice(e)) : firstChar(context.after ?? "");
    return flanking(before, after);
  }

  /**
   * Spec: INV-72 (d-4), INV-72 (d-5).
   * Summary: The method shall return runs where each URL that the user typed stands without the backslashes of escaped text, or as text that is no link when marked would then read other characters.
   * Why: marked makes a typed URL a link and takes a backslash in it as a character of the URL.
   * @purity pure
   */
  static _withPlainUrls(runs: InlineRun[], options: InlineContext, read: (source: string) => InlineRun[]): InlineRun[] {
    /** @purity pure */
    const isInWord = (run: InlineRun) => run.type === "text" && !run.marks.link && !WHITESPACE.test(run.text) && run.text !== "<";
    const now = InlineRuns._copyOf(runs);
    for (const { from, to } of InlineRuns._groupsOf(runs, 0, runs.length, (a, b) => isInWord(a) && isInWord(b))) {
      const word = runs.slice(from, to).map((run) => run.text);
      const start = URL_START.exec(word.join(""))?.index;
      if (start === undefined || !word.some((ch) => ESCAPED_CHARS.has(ch))) continue;
      const first = from + Array.from(word.join("").slice(0, start)).length;
      for (const run of now.slice(first, to)) run.src = options.isInTableCell && run.text === "|" ? "\\|" : run.text;
      // Why: The formats have their own check, so the word is read here without them.
      const plain = now.slice(from, to).map((run) => ({ ...run, marks: NO_MARKS }));
      const isPlainWritable = !InlineRuns._endsCell(word.join(""), options);
      if (isPlainWritable && InlineRuns._misreadAt(plain, options, read) < 0) continue;
      for (const run of now.slice(first, to)) run.src = null;
      InlineRuns._breakAutolinks(now, from, to);
    }
    return now;
  }

  /**
   * Summary: The method shall return whether the text of a URL, written as it is, would end its table cell.
   * Why: With the backslash that a cell needs before a pipe, a backslash of the URL makes two, and marked takes the pipe behind two for the end of the cell.
   * @purity pure
   */
  static _endsCell(url: string, options: InlineContext): boolean {
    return Boolean(options.isInTableCell) && url.includes("\\|");
  }

  /** @purity pure */
  static _copyOf(runs: InlineRun[]): InlineRun[] {
    return runs.map((run) => ({ ...run, marks: { ...run.marks } }));
  }

  /**
   * Summary: The method shall return the index of the first run that was read otherwise than it is, or -1.
   * Why: A link is not compared, because a URL that the user typed is read as a link.
   * @purity pure
   */
  static _firstDifference(runs: InlineRun[], read: InlineRun[]): number {
    /** @purity pure */
    const isBreak = (run: InlineRun) => run.type === "br" || (run.type === "atom" && LINE_BREAK_TAG.test(run.text));
    /** @purity pure */
    const isSameLook = (a: InlineMarks, b: InlineMarks) => InlineRuns._isSameMark("color", a.color, b.color) && EMPHASIS_KINDS.every((kind) => a[kind] === b[kind]);
    /** @purity pure */
    const isSame = (a: InlineRun | undefined, b: InlineRun | undefined) => {
      if (!a || !b) return false;
      const isSameText = isBreak(a) ? isBreak(b) : a.type === b.type && a.text === b.text;
      return isSameText && isSameLook(a.marks, b.marks);
    };
    const count = Math.max(runs.length, read.length);
    const at = firstIndexIn(0, count, (k) => !isSame(runs[k], read[k]));
    return at < count ? at : -1;
  }

  /**
   * Summary: The method shall return the ranges where a format can stand in the way at run at: for each kind of emphasis of the stretches near it, and of those at the ends of the markers around it, the whole stretch, the punctuation at each of its ends, and that at both.
   * Why: A marker beside a letter does not work with punctuation right inside it, so often only the punctuation has to lose the format.
   * @purity pure
   */
  static _formatsNear(runs: InlineRun[], at: number): NearFormat[] {
    const stretches = InlineRuns._groupsOf(runs, 0, runs.length, (first, run) => LEVELS.every((key) => InlineRuns._isSameMark(key, first.marks[key], run.marks[key])));
    /** @purity pure */
    const indexAt = (k: number) => stretches.findIndex(({ to }) => k < to);
    const places = InlineRuns.layout(runs).delimiters.filter(({ from, to }) => from <= at && at <= to).flatMap(({ from, to }) => [indexAt(from), indexAt(to - 1)]);
    const middle = at < runs.length ? indexAt(at) : stretches.length - 1;
    const isNear = (n: number) => Math.abs(n - middle) <= NEAR_STRETCHES || places.some((place) => Math.abs(n - place) <= 1);
    /** @purity pure */
    const formatsOf = ({ from, to }: { from: number; to: number }) => {
      const start = endOfRun(runs, from, (run, k) => k < to && InlineRuns._isPunctuation(run));
      const end = startOfRun(runs, to, (run, k) => k >= from && InlineRuns._isPunctuation(run));
      const ends = [...(start > from && start < to ? [{ from, to: start }] : []), ...(end < to && end > from ? [{ from: end, to }] : [])];
      const choices = [[{ from, to }], ...ends.map((range) => [range]), ...(ends.length === 2 ? [ends] : [])];
      return EMPHASIS_KINDS.filter((kind) => runs[from].marks[kind]).flatMap((kind) => choices.map((ranges) => ({ kind, ranges })));
    };
    const near = stretches.filter((_, n) => isNear(n)).flatMap(formatsOf);
    return near.length > 0 ? near : EMPHASIS_KINDS.filter((kind) => runs.some((run) => run.marks[kind])).map((kind) => ({ kind, ranges: [{ from: 0, to: runs.length }] }));
  }

  /** @purity pure */
  static _isPunctuation(run: InlineRun): boolean {
    return run.type === "text" && PUNCTUATION.test(run.text);
  }

  /** @purity pure */
  static _textOf(runs: InlineRun[]): string {
    return runs.map((run) => run.text).join("");
  }

  /** @purity pure */
  static _hasEmphasis(marks: InlineMarks): boolean {
    return EMPHASIS_KINDS.some((kind) => marks[kind]);
  }

  /** @purity pure */
  static _formatCount(runs: InlineRun[], kind: NearFormat["kind"]): number {
    return runs.filter(({ marks }) => marks[kind]).length;
  }

  /** @purity pure */
  static _emptyLayout(n: number): InlineLayout {
    return { text: "", unitFrom: new Array(n).fill(0), unitTo: new Array(n).fill(0), delimiters: [] };
  }

  /** @purity pure */
  static _writeLevel(runs: InlineRun[], from: number, to: number, level: number, options: InlineContext, out: InlineLayout) {
    if (level === LEVELS.length) {
      /** @purity non-pure */
      forEachIndex(from, to, (i) => {
        out.unitFrom[i] = out.text.length;
        out.text += InlineRuns._sourceOf(runs, i, options);
        out.unitTo[i] = out.text.length;
      });
      return;
    }
    const key = LEVELS[level];
    /** @purity non-pure */
    walkWhile(from, to, (i) => {
      const value = runs[i].marks[key];
      const j = firstIndexIn(i + 1, to, (index) => !InlineRuns._isSameMark(key, runs[index].marks[key], value));
      if (!value) {
        InlineRuns._writeLevel(runs, i, j, level + 1, options, out);
      } else if (key === "color") {
        out.text += `<span style="color: ${value}">`;
        InlineRuns._writeLevel(runs, i, j, level + 1, options, out);
        out.text += "</span>";
      } else if (key === "link") {
        InlineRuns._writeLink(runs, i, j, value as InlineLink, level, options, out);
      } else {
        const d = DELIMITERS[key];
        const open = out.text.length;
        out.text += d;
        InlineRuns._writeLevel(runs, i, j, level + 1, options, out);
        const close = out.text.length;
        out.text += d;
        out.delimiters.push({ kind: key, from: i, to: j, open, close, length: d.length });
      }
      return j;
    });
  }

  /**
   * Spec: INV-72 (a), 5.14.14.
   * @purity pure
   */
  static _writeLink(
    runs: InlineRun[],
    i: number,
    j: number,
    link: InlineLink,
    level: number,
    options: InlineContext,
    out: InlineLayout,
  ) {
    const inner = InlineRuns._emptyLayout(runs.length);
    InlineRuns._writeLevel(runs, i, j, level + 1, options, inner);
    // Why: In a table cell the notation came from the cell with its \| read as | (as marked reads a cell), so every pipe of it is written \| again.
    /** @purity pure */
    const pipes = (text: string): string => InlineRuns.escapeCellPipes(text, options);
    const innerSrc = pipes(link.innerSrc);
    const same = inner.text === innerSrc;
    let prefix = "[";
    let suffix = "]";
    switch (link.kind) {
      case "inline":
        suffix = `]${pipes(link.dest as string)}`;
        break;
      case "reference":
        suffix = `][${pipes(link.label as string)}]`;
        break;
      case "collapsed":
        suffix = same ? "][]" : `][${innerSrc}]`;
        break;
      case "shortcut":
        suffix = same ? "]" : `][${innerSrc}]`;
        break;
      default: {
        const angle = link.kind === "autolink";
        if (same) {
          [prefix, suffix] = angle ? ["<", ">"] : ["", ""];
          break;
        }
        const shown = runs.slice(i, j);
        const text = InlineRuns._textOf(shown);
        const isPlainText = (r: InlineRun) => r.type === "text" && !r.marks.del && !r.marks.strong && !r.marks.em;
        const isWritable = shown.every(isPlainText) && !InlineRuns._endsCell(text, options);
        // Why: marked shows a URL as it is written, so a text that did not change is written as it was.
        const isUrl = text === link.innerSrc || options.isLinkableUrl?.(text);
        if (isWritable && isUrl) {
          InlineRuns._appendLayout(out, InlineRuns._plainLayout(runs, i, j, options), angle ? "<" : "", angle ? ">" : "", i, j);
          return;
        }
        suffix = `](${pipes(InlineRuns._writeDestination(link.href))})`;
        break;
      }
    }
    InlineRuns._appendLayout(out, inner, prefix, suffix, i, j);
  }

  /** @purity pure */
  static _plainLayout(runs: InlineRun[], i: number, j: number, options: InlineContext): InlineLayout {
    const out = InlineRuns._emptyLayout(runs.length);
    for (const k of indexRange(i, j)) {
      out.unitFrom[k] = out.text.length;
      out.text += InlineRuns.escapeCellPipes(runs[k].text, options);
      out.unitTo[k] = out.text.length;
    }
    return out;
  }

  /** @purity pure */
  static _appendLayout(out: InlineLayout, part: InlineLayout, prefix: string, suffix: string, i: number, j: number) {
    const shift = out.text.length + prefix.length;
    for (const k of indexRange(i, j)) {
      out.unitFrom[k] = part.unitFrom[k] + shift;
      out.unitTo[k] = part.unitTo[k] + shift;
    }
    for (const d of part.delimiters) out.delimiters.push({ ...d, open: d.open + shift, close: d.close + shift });
    out.text += prefix + part.text + suffix;
  }

  /**
   * Summary: The method shall return a link destination, in <...> when it has a space, a parenthesis or an angle bracket.
   * @purity pure
   */
  static _writeDestination(href: string): string {
    if (!/[\s()<>]/.test(href)) return href;
    return `<${href.replace(/</g, "%3C").replace(/>/g, "%3E")}>`;
  }

  /** @purity pure */
  static _isSameMark(key: string, a: string | boolean | InlineLink | null, b: string | boolean | InlineLink | null): boolean {
    if (key === "color") return (a ? (a as string).toLowerCase() : null) === (b ? (b as string).toLowerCase() : null);
    return a === b;
  }

  /**
   * Summary: The method shall return whether the link is a bare URL or an autolink, which is written without a marker of the link.
   * @purity pure
   */
  static _isUrlAsText(link: InlineLink | null): boolean {
    return link?.kind === "bare" || link?.kind === "autolink";
  }

  /**
   * Summary: The method shall return whether the text of the runs gets a marker of a format right after run i: one that opens or closes there, or that closes at the end.
   * Why: A bare URL and an autolink are written without a marker that a backslash could escape.
   * @purity pure
   */
  static _isMarkerAfter(runs: InlineRun[], i: number): boolean {
    const { marks } = runs[i];
    const next = runs[i + 1]?.marks ?? NO_MARKS;
    const hasUrlAsText = InlineRuns._isUrlAsText(marks.link) || InlineRuns._isUrlAsText(next.link);
    const hasMarker = (key: (typeof LEVELS)[number]) => !(key === "link" && hasUrlAsText) && !InlineRuns._isSameMark(key, marks[key], next[key]);
    return LEVELS.some(hasMarker);
  }

  /**
   * Spec: INV-72 (d).
   * @purity pure
   */
  static _sourceOf(runs: InlineRun[], i: number, options: InlineContext): string {
    const run = runs[i];
    // Why: The marker right after a backslash that stands for itself would be escaped by it, so that backslash is written escaped too.
    if (InlineRuns.isBareBackslash(run) && InlineRuns._isMarkerAfter(runs, i)) return "\\\\";
    if (run.src !== null && run.src !== undefined) return run.src;
    switch (run.type) {
      case "text": {
        // Why: A "!" right before a link's "[" would make it an image.
        const isBangBeforeLink = run.text === "!" && runs[i + 1]?.marks.link && runs[i + 1].marks.link !== run.marks.link;
        if (isBangBeforeLink) return "\\!";
        // Why: In a link's text marked reads \[ \] as brackets before lexing it, so "\[x\](y)" would be a link inside the link, and "(" after "]" is written \(.
        const isParenAfterBracket = run.text === "(" && run.marks.link && runs[i - 1]?.type === "text" && runs[i - 1].text === "]" && runs[i - 1].marks.link === run.marks.link;
        if (isParenAfterBracket) return "\\(";
        return InlineRuns._escapeChar(run.text, runs[i - 1], runs[i + 1]);
      }
      case "code":
        return InlineRuns._codeSpan(options.isInTableCell ? run.text.replace(/\|/g, "\\|") : run.text);
      case "br":
        return options.isInTableCell ? "<br>" : "  \n";
      default:
        return run.text;
    }
  }

  /**
   * Spec: INV-72 (d).
   * Summary: The method shall return a backslash before a character that would be syntax, and leave "_" inside a word as it is.
   * @purity pure
   */
  static _escapeChar(ch: string, previous: InlineRun | undefined, next: InlineRun | undefined): string {
    if (ch === "_") {
      const p = previous?.type === "text" ? previous.text : "";
      const n = next?.type === "text" ? next.text : "";
      return WORD_CHAR.test(p) && WORD_CHAR.test(n) ? "_" : "\\_";
    }
    return ESCAPED_CHARS.has(ch) ? `\\${ch}` : ch;
  }

  /**
   * Summary: The method shall return a code span with a fence longer than any backtick run inside, and a space inside each fence when the content starts or ends with a backtick, or has a space at both ends.
   * @purity pure
   */
  static _codeSpan(content: string): string {
    const longest = Math.max(0, ...(content.match(/`+/g) ?? []).map((m) => m.length));
    const fence = "`".repeat(longest + 1);
    const isPadNeeded = /^`|`$/.test(content) || (/^ /.test(content) && / $/.test(content) && content.trim() !== "");
    const pad = isPadNeeded ? " " : "";
    return fence + pad + content + pad + fence;
  }
}

/**
 * Spec: INV-69 (iii).
 * Summary: The op shall put an inline link to toDestination(url) on a selection, where url is also the new text of a bare URL or an autolink there, and hasStrictEnds (the Ctrl+V link) keeps out of a code span, an HTML tag and a link destination.
 * @purity pure
 */
export function linkOp(url: string, hasStrictEnds = false): { kind: "link"; link: InlineLink; url: string; hasStrictEnds: boolean } {
  const text = String(url).trim();
  return { kind: "link", link: InlineRuns.inlineLink(toDestination(text)), url: text, hasStrictEnds };
}

/**
 * Spec: INV-69.
 * Summary: The function shall return the op that makes the selected text a link to the pasted URL, or null when the selected text is a URL itself, which the pasted one replaces.
 * @purity pure
 * @param limits - which URLs can be a link
 */
export function pastedLinkOp(selected: string, url: string, { schemes, maxLength }: { schemes: string[]; maxLength: number }): ReturnType<typeof linkOp> | null {
  return isLinkableUrl(selected, schemes, maxLength) ? null : linkOp(url, true);
}

import InlineRuns, { COLOR_OPEN, SPAN_CLOSE, SPAN_OPEN, pastedLinkOp, rawOf } from "./InlineRuns.ts";
import { countBefore, endOfRun, firstInOrder, indexRange, placesOf, sameTextEnd, sameTextStart, sizeBefore, startOfRun } from "../ranges.ts";
import { canOpenAfter, fenceOf, isClearAfter } from "../formulaRules.ts";
import { normalizeLineEndings, trailingRunLength, trimTrailingRun } from "../textTransforms.ts";
import type { DocumentToken, LinkToken } from "../documentTokens.ts";
import { DELIMITER_CELL, hasTableHeader } from "../tableHeader.ts";
import { joinTableRow } from "../tableRowText.ts";
import type { InlineLink, InlineMarks, InlineOp, InlineRun } from "./InlineRuns.ts";

export { DELIMITER_CELL };

// Spec: INV-67 (6).
const INLINE_LEAVES = new Set(["paragraph", "text", "heading", "table"]);
// Summary: The constant shall hold the token types of paragraph text (a top-level paragraph, a list item, a paragraph in a quote).
const PARAGRAPH_LEAVES = new Set(["paragraph", "text"]);
// Spec: INV-71 (6).
// Why: The line end spaces of these leaves may be removed on commit; in code, HTML or math the spaces are content and are never tried.
const STRIPPABLE_LEAVES = new Set(["paragraph", "text", "heading", "table"]);
const QUOTE_MARKS = /^[ \t]*(?:>[ \t]*)+/;
// Spec: INV-118 (3).
// Summary: The patterns shall match a list mark and the box of a task among the marks in front of a line's text, and the box of a task that has no text yet.
const LIST_MARK = /(?:[-+*]|\d{1,9}[.)])(?=[ \t])/g;
const TASK_BOX = /\[[ xX]\][ \t]*$/;
const TASK_BOX_ALONE = /^\[[ xX]\][ \t]*$/;
// Why: Runs at the end of a text are counted from the end (trailingRunLength), because a pattern like /[ \t]+$/ is quadratic in a long run that is not at the end.
const BLANKS = " \t";
// Spec: INV-52.
// Why: Insert table / Mermaid / math boxes refuse in an editor opened on these blocks, or with the caret in such a block of the editor text at any depth (top level, a list item, a quote; a table there too: owner ruling D7).
const REFUSING_BLOCKS = new Set(["code", "html", "blockKatex", "table"]);
// Spec: INV-52, INV-71 (6).
// Why: The line end spaces of these blocks are content, so a cut never takes them away (as INV-71 (6) never tries them).
const SPACE_CONTENT_BLOCKS = new Set(["code", "html", "blockKatex"]);
// Spec: INV-52.
// Why: An insert never cuts these inline spans in two (strict review M1), because a cut through one would show its marks as text or lose its look.
const UNCUT_INLINE = new Set(["strong", "em", "del", "link", "image", "codespan", "inlineKatex"]);
const CUT_LEAVES = new Set(["paragraph", "text"]);
const INLINE_TAG = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)\b[^>]*?(\/?)>$/;
// Spec: INV-52.
const CUT_BLOCKS = new Set(["paragraph", "list", "blockquote"]);
// Spec: INV-71, INV-70.
const HARD_BREAK_TYPES = new Set(["paragraph", "list", "blockquote"]);
// Spec: INV-71 (6), INV-51.
// Why: A block is lexed at most this many times (about 300 ms on a 1,000-line block); the candidates not decided by then stay as they are, so what is shown does not change.
const STRIP_MAX_LEXES = 8;

type Tok = DocumentToken;

type ListTok = Tok & { items: Tok[] };

export type Lexer = (src: string) => Tok[];

type LexContext = { lexBlocks: Lexer; lexInline: Lexer; leafTableOf?: LeafTableReader; colors?: string[]; checksLocally?: boolean };

type Run = InlineRun & { srcFrom: number; top: number };

export type TextEdit = { text: string; selStart: number; selEnd: number };

type Seg = { from: number; to: number };

type Region = { from: number; to: number; srcFrom: number; srcTo: number };

type LeafInfo = { leaf: Tok | null; index: number; count: number; prefix: number; isInQuote: boolean; isInList: boolean };

type LeafTable = { info: Array<LeafInfo | null>; lines: string[]; starts: number[] };

/** Summary: The function shall return the leaf table of a text, worked out or kept by the caller, or null when the tokens do not add up to the text. */
export type LeafTableReader = (text: string) => LeafTable | null;

type InlineRange = { segments: Seg[]; s: number; e: number; isInTableCell: boolean };

type Lexed = { range: InlineRange; segments: Seg[]; inline: string; tokens: Tok[]; runs: Run[]; colors: string[] };

type TokenShape = { breaks: number; spaceBreaks: number; signature: string };

type StripState = { text: string; shape: TokenShape; lexes: number };

type RewriteWork = {
  text: string;
  segments: Seg[];
  inline: string;
  runs: Run[];
  picked: { from: number; to: number };
  op: InlineOp;
  colors: string[];
  isInTableCell: boolean;
  lexInline: Lexer;
  checksLocally: boolean;
};

/** @purity pure */
function countNewlines(s: string): number {
  return countBefore(s, "\n");
}

/**
 * Summary: The function shall return the number of lines a block token's text takes, without the blank lines after it, so a block that starts on line start takes the lines [start, start + count).
 * @purity pure
 */
function textLineCount(token: Tok): number {
  return countNewlines(trimTrailingRun(token.raw, "\n")) + 1;
}

/** @purity pure */
function hasToken(tokens: Tok[], type: string, raw: string): boolean {
  /** @purity pure */
  return tokens.some((t) => {
    const isSearchedToken = t.type === type && t.raw === raw;
    return isSearchedToken || (Array.isArray(t.tokens) && hasToken(t.tokens, type, raw));
  });
}

/**
 * Summary: The function shall return an ATX heading's text without its closing sequence (the #s at the end with the spaces and tabs around them, when the #s start the text or follow a space or tab), or the text as it is when there is none.
 * @purity pure
 */
function withoutClosingHashes(text: string): string {
  const body = trimTrailingRun(text, BLANKS);
  const before = trimTrailingRun(body, "#");
  if (before.length === body.length) return text;
  const kept = trimTrailingRun(before, BLANKS);
  return before === "" || kept.length < before.length ? kept : text;
}

/**
 * Spec: 5.14.5, INV-52, INV-67, INV-71.
 * Summary: An edit shall return a TextEdit { text, selStart, selEnd }, or null when it does not apply, while planBlockInsert() returns where an insert goes, insertOffset() that place as an offset, and lineEndBreakLength() how many characters of a line break go before it.
 * Why: The class is pure: no DOM, no CONFIG (templates, colors and lexers come in as arguments) and no state; a caller that asks often keeps the leaf tables and hands their reader in (leafTableOf).
 */
export default class MarkdownTextOps {
  // Section: pure

  /**
   * Summary: The method shall insert an empty row under the caret line of a table, right under the delimiter on the header or the delimiter line (Q6 b), with the caret at the end of the new row.
   * @purity pure
   */
  static insertTableRow(tableRaw: string, caretOffset: number): TextEdit {
    const lines = tableRaw.split("\n");
    const caretLine = MarkdownTextOps._lineIndexAt(tableRaw, caretOffset);
    const after = Math.max(caretLine, 1);
    const header = MarkdownTextOps.splitTableRow(lines[0]);
    const cells = header.segments.slice(header.start, header.end).map(() => "  ");
    const row = joinTableRow(header, cells);
    lines.splice(after + 1, 0, row);
    const text = lines.join("\n");
    const end = MarkdownTextOps._lineStart(lines, after + 1) + row.length;
    return { text, selStart: end, selEnd: end };
  }

  /**
   * Summary: The method shall insert an empty column right of the caret column on every table line, with the caret at the end of the new cell on the caret line and the default alignment in the new column.
   * Why: Cells are split only at pipes without a backslash in front (a pipe inside a code span is a separator, as in marked).
   * @purity pure
   */
  static insertTableColumn(tableRaw: string, caretOffset: number): TextEdit {
    const lines = tableRaw.split("\n");
    const keepsEmptyLastCell = hasTableHeader(lines, MarkdownTextOps.splitTableRow);
    const offset = MarkdownTextOps._clamp(caretOffset, tableRaw);
    const caretLine = MarkdownTextOps._lineIndexAt(tableRaw, offset);
    const caretCol = offset - MarkdownTextOps._lineStart(lines, caretLine);
    const caretRow = MarkdownTextOps.splitTableRow(lines[caretLine]);
    const pipesBefore = MarkdownTextOps._pipePositions(lines[caretLine]).filter((p) => p < caretCol).length;
    const cellCount = caretRow.end - caretRow.start;
    const column = Math.min(Math.max(pipesBefore - caretRow.start, 0), Math.max(cellCount - 1, 0));
    const leftCount = column + 1; // Summary: The number of cells left of the new one shall count the caret's cell too.

    let caretEnd = offset;
    let pos = 0;
    const out: string[] = [];
    for (const [i, line] of lines.entries()) {
      if (line.trim() === "") {
        out.push(line);
        pos += line.length + 1;
        continue;
      }
      const row = MarkdownTextOps.splitTableRow(line);
      const cells = row.segments.slice(row.start, row.end);
      const before = cells.slice(0, leftCount);
      const last = before.at(-1);
      if (last?.endsWith("\\")) before[before.length - 1] = `${last} `;
      const upToNew = [...before, i === 1 ? "---" : "  "];
      const joined = joinTableRow(row, [...upToNew, ...cells.slice(leftCount)], keepsEmptyLastCell);
      if (i === caretLine) {
        const head = row.start === 1 ? [row.segments[0]] : [];
        caretEnd = pos + [...head, ...upToNew].join("|").length;
      }
      out.push(joined);
      pos += joined.length + 1;
    }
    const text = out.join("\n");
    return { text, selStart: caretEnd, selEnd: caretEnd };
  }

  /**
   * Summary: The method shall insert a block (template) at the caret, adding blank lines before and after only where they are missing (never three newlines in a row), with the caret at the end of the inserted block (Q6 c).
   * Why: At the end of a text that ends with a newline, the block ends with one too, so the file keeps its last newline (UI fixes review L1).
   * @purity pure
   */
  static insertBlockText(
    text: string,
    caretOffset: number,
    blockText: string,
  ): TextEdit {
    const o = MarkdownTextOps._clamp(caretOffset, text);
    const before = text.slice(0, o);
    const after = text.slice(o);
    let lead = "\n\n";
    if (before === "" || before.endsWith("\n\n")) lead = "";
    else if (before.endsWith("\n")) lead = "\n";
    let trail = "\n\n";
    if (after === "") trail = before.endsWith("\n") ? "\n" : "";
    else if (after.startsWith("\n\n")) trail = "";
    else if (after.startsWith("\n")) trail = "\n";
    const end = before.length + lead.length + blockText.length;
    return { text: before + lead + blockText + trail + after, selStart: end, selEnd: end };
  }

  /**
   * Spec: INV-52, INV-71.
   * Summary: The method shall plan where Insert table / Mermaid / math boxes go in an open block editor: the text is cut at a line boundary, after the caret line (before it when the caret is at the start of the line), and a side that would be blank is not made ("above" / "below").
   * Why: Lines are counted, not offsets, because marked strips a list's indent and a quote's marks before it lexes their inside, but keeps the lines.
   * Why: When the tokens do not hold all the lines (marked drops a duplicate definition's title line), the lines cannot be counted, so the block goes below (owner ruling D8).
   * Why: A paragraph of more than maxInlineChars characters is not lexed inline (as the huge blocks of INV-71), so it is cut by line (re-check N2).
   * @purity pure
   * @param text - the editor text
   * @param caret - the selection end
   * @param blockType - the block the editor was opened on
   */
  static planBlockInsert(
    text: string,
    caret: number,
    blockType: string | null,
    { lexBlocks, lexInline, maxInlineChars = Infinity }: { lexBlocks: Lexer; lexInline: Lexer; maxInlineChars?: number },
  ): { kind: "refuse" } | { kind: "above" | "below" | "split"; line: number } {
    if (REFUSING_BLOCKS.has(blockType as string)) return { kind: "refuse" };
    const lines = text.split("\n");
    if (text.trim() === "") return { kind: "above", line: 0 };
    const o = MarkdownTextOps._clamp(caret, text);
    const caretLine = MarkdownTextOps._lineIndexAt(text, o);
    const atLineStart = o === MarkdownTextOps._lineStart(lines, caretLine);
    const tokens = lexBlocks(text);
    if (countNewlines(rawOf(tokens)) !== countNewlines(normalizeLineEndings(text))) return { kind: "below", line: lines.length };
    const found = MarkdownTextOps._blockAtLine(tokens, caretLine);
    if (found.refuse) return { kind: "refuse" };
    let line = atLineStart ? caretLine : caretLine + 1;
    const top = found.top;
    if (top && top.token.type === "list") {
      const item = MarkdownTextOps._listItemAtLine(top.token as ListTok, top.start, caretLine);
      if (item) line = atLineStart && caretLine === item.start ? item.start : item.end;
    } else if (top && !CUT_BLOCKS.has(top.token.type)) {
      line = atLineStart && caretLine === top.start ? top.start : top.end;
    } else if (top) {
      const leaf = MarkdownTextOps._leafAcrossCut([top.token], top.start, line);
      const small = leaf && (leaf.token.text as string).length <= maxInlineChars;
      if (small && MarkdownTextOps._isSpanCut(lexInline(leaf.token.text as string), line - leaf.start)) line = leaf.end;
    }
    if (lines.slice(0, line).join("\n").trim() === "") return { kind: "above", line: 0 };
    if (lines.slice(line).join("\n").trim() === "") return { kind: "below", line: lines.length };
    return { kind: "split", line };
  }

  /**
   * Spec: INV-61, INV-71 (6).
   * Why: The committed text has the editor's lines (INV-61 and INV-71 (6) change no line count); its trailing newlines are not in the block (replaceBlock), so "below" is the end of its last text.
   * Why: A cut is at the end of the line before it, so its line end spaces can go then (lineEndBreakLength).
   * @purity pure
   * @param text - the committed text
   */
  static insertOffset(text: string, plan: { kind: string; line: number }): number {
    const editable = trimTrailingRun(text, "\n");
    if (plan.kind === "above") return 0;
    if (plan.kind === "below") return editable.length;
    return Math.min(MarkdownTextOps._lineStart(text.split("\n"), plan.line) - 1, editable.length);
  }

  /**
   * Spec: INV-71 (6), INV-52, INV-51.
   * Summary: The method shall return how many characters at the end of the line before a cut stop making a line break once the block is cut there (0 when nothing goes): two spaces or more, or else a backslash (an odd run of them; an even run is escaped backslashes, text; strict review L1).
   * Why: At the end of the text before the cut neither makes a line break, so it goes, unless that line is in code, HTML or math (at any depth), where it is content.
   * Why: The backslash goes only when it was a line break: the lines on both sides of the cut are in one paragraph (at the end of a block, such as a list item, a paragraph before a blank line or a heading, it is shown as text and stays; re-check N1).
   * Why: Only that last line is judged (an earlier line may keep meaningless spaces of its own: an editor closed unchanged is not stripped), with one block lexing of the whole text (a block cut short would not read as its kind; no inline lexing).
   * @purity pure
   * @param text - the committed text
   */
  static lineEndBreakLength(text: string, plan: { kind: string; line: number }, lexBlocks: Lexer): number {
    if (plan.kind !== "split") return 0;
    const upper = text.slice(0, MarkdownTextOps.insertOffset(text, plan));
    let count = MarkdownTextOps.lineBreakSpaceCount(upper);
    let isBackslash = false;
    if (count === 0 && trailingRunLength(upper, "\\") % 2 === 1) [count, isBackslash] = [1, true];
    if (count === 0) return 0;
    const tokens = lexBlocks(text);
    if (MarkdownTextOps._blockAtLine(tokens, countNewlines(upper), SPACE_CONTENT_BLOCKS).refuse) return 0;
    if (isBackslash && !MarkdownTextOps._leafAcrossCut(tokens, 0, plan.line)) return 0;
    return count;
  }

  /**
   * Spec: INV-27.
   * @purity pure
   */
  static insertTextAt(text: string, caretOffset: number, insertText: string): TextEdit {
    const o = MarkdownTextOps._clamp(caretOffset, text);
    const end = o + insertText.length;
    return { text: text.slice(0, o) + insertText + text.slice(o), selStart: end, selEnd: end };
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall return the range that gives after when text replaces before[start, end).
   * Why: Only the range that differs goes through the browser's undoable insertText.
   * @purity pure
   */
  static changedRange(before: string, after: string): { start: number; end: number; text: string } {
    const start = sameTextStart(before, after);
    const same = sameTextEnd(before, after, Math.min(before.length, after.length) - start);
    return { start, end: before.length - same, text: after.slice(start, after.length - same) };
  }

  /**
   * Spec: INV-43 (6).
   * Summary: The method shall return true when no more than half of the characters of before are still in after, not counting white space.
   * Summary: The method shall count as still there the start and the end that both texts share, and between them each whole line that after has too.
   * Why: Half is counted as replaced, so a blank text, of which nothing can be left, is replaced by every text.
   * @purity pure
   */
  static isMostlyReplaced(before: string, after: string): boolean {
    /** @purity pure */
    const inkOf = (text: string) => text.replace(/\s+/g, "");
    const { start, end, text } = MarkdownTextOps.changedRange(before, after);
    const unmatched = new Map<string, number>(); // Summary: The variable shall hold how often each line of after is still free to match one of before.
    for (const line of text.split("\n").map(inkOf)) unmatched.set(line, (unmatched.get(line) ?? 0) + 1);
    let gone = 0;
    for (const line of before.slice(start, end).split("\n").map(inkOf)) {
      const count = unmatched.get(line) ?? 0;
      if (count > 0) unmatched.set(line, count - 1);
      else gone += line.length;
    }
    return gone * 2 >= inkOf(before).length;
  }

  /**
   * Spec: INV-66, INV-67 (6)(7), INV-69, INV-67 (8).
   * Summary: The method shall apply Bold / Italic / text color / a link to the selection, and return null when it does not apply (no inline range, nothing selected, nothing would change; with op.hasStrictEnds, the Ctrl+V link, an end inside a code span, an inline HTML tag or a link destination or label).
   * @purity pure
   */
  static formatRange(text: string, selStart: number, selEnd: number, op: {
    kind: "strong" | "em" | "color" | "link" | "unlink";
    value?: string | null;
    link?: InlineLink;
    url?: string;
    hasStrictEnds?: boolean;
  }, context: LexContext): TextEdit | null {
    const lexed = MarkdownTextOps._lexedRange(text, selStart, selEnd, context, false);
    if (!lexed) return null;
    const { range, segments, tokens, runs } = lexed;
    const s = MarkdownTextOps._inlineOffsetOf(segments, range.s);
    const e = MarkdownTextOps._inlineOffsetOf(segments, range.e);
    const isLinkCut = op.hasStrictEnds && (MarkdownTextOps._isInsideLinkSyntax(tokens, 0, s) || MarkdownTextOps._isInsideLinkSyntax(tokens, 0, e));
    if (isLinkCut) return null;
    const touched = InlineRuns.unitRangeOfSource(runs, s, e);
    if (!touched) return null;
    return MarkdownTextOps._rewritePicked(text, lexed, InlineRuns.expandRange(runs, touched.from, touched.to), op, context);
  }

  /**
   * Spec: INV-69 (b), INV-72 (d), INV-67 (8).
   * Summary: The method shall insert a new link at the caret with label as its text (escaped; in a table row the destination's pipes are \|) and select the label, or return null when it does not apply.
   * Why: Owner ruling F-R1: only with the caret in the text of one inline range (not on the marks of a line), and not inside a code span, an inline HTML tag, a link, an image, inline math, an entity, an escape or the markers of emphasis.
   * @purity pure
   * @param link - InlineRuns.inlineLink
   */
  static insertLink(
    text: string,
    caret: number,
    label: string,
    link: InlineLink,
    context: LexContext,
  ): TextEdit | null {
    const c = MarkdownTextOps._clamp(caret, text);
    const place = MarkdownTextOps._inlineInsertPlace(text, c, context);
    if (!place) return null;
    if (!place.lexed) return MarkdownTextOps._insertLinkOnBlankLine(text, c, label, link, context);
    const { lexed, offset: o } = place;
    const { segments, inline, tokens, runs, colors } = lexed;
    // Summary: The method shall write again only the top-level tokens at the caret (a palette color span with its content is one group).
    const groupStart = MarkdownTextOps._tokenGroups(tokens, colors);
    const groupEnd = MarkdownTextOps._tokenGroupEnds(groupStart);
    const touched: number[] = [];
    let pos = 0;
    for (const [k, token] of tokens.entries()) {
      const from = pos;
      pos += token.raw.length;
      if (from <= o && o <= pos) touched.push(k);
    }
    const group = touched.length > 0 ? { start: groupStart[touched[0]], end: groupEnd[touched[touched.length - 1]] } : null;
    const srcFrom = group ? rawOf(tokens.slice(0, group.start)).length : o;
    const srcTo = group ? srcFrom + rawOf(tokens.slice(group.start, group.end)).length : o;
    const rf = endOfRun(runs, 0, (run) => (group ? run.top < group.start : run.srcFrom < o));
    const rt = group ? endOfRun(runs, rf, (run) => run.top < group.end) : rf;
    const index = endOfRun(runs, rf, (run, k) => k < rt && run.srcFrom < o);
    const options = { before: inline.slice(0, srcFrom), after: inline.slice(srcTo), isInTableCell: lexed.range.isInTableCell };
    const result = InlineRuns.insertLinkAt(runs.slice(rf, rt), index - rf, label, link, options);
    if (!result) return null;
    const layout = InlineRuns.layout(result.runs, options);
    const next = inline.slice(0, srcFrom) + layout.text + inline.slice(srcTo);
    const work = { runs, colors, lexInline: context.lexInline };
    const local = Boolean(context.checksLocally);
    if (!MarkdownTextOps._isLexedAsExpected(local ? layout.text : next, local ? result.runs : null, work, { from: rf, to: rt }, result.runs)) return null;
    const first = index - rf;
    const end = first + Array.from(label).length;
    return MarkdownTextOps._writeInline(text, segments, next, srcFrom + layout.unitFrom[first], srcFrom + layout.unitTo[end - 1]);
  }

  /**
   * Spec: 5.15.5.
   * Summary: The method shall return whether Paste link with no selection can run: insertLink would put a link at the caret (owner ruling F-R1).
   * @purity pure
   */
  static canInsertLink(text: string, caret: number, context: LexContext): boolean {
    return MarkdownTextOps.insertLink(text, caret, "x", InlineRuns.inlineLink("u"), { ...context, checksLocally: true }) !== null;
  }

  /**
   * Spec: INV-52, INV-67 (8).
   * Summary: The method shall insert the palette's inline math at the caret, where a link could go in (owner ruling F-R1), or as a paragraph of its own on a line with only spaces that is in no block, with the caret right after the math, and return null when it does not apply (owner ruling 2026-10-25).
   * Why: A space goes only between it and a letter or digit of ASCII, where a "$" is no math for sure (formulaRules.ts) and where people write one; Japanese text gets none.
   * Why: The inner edges of emphasis count as the start and the end, because marked lexes its inside on its own ("**Note $...$**"; review L1).
   * @purity pure
   */
  static insertInlineMath(
    text: string,
    caret: number,
    math: string,
    context: LexContext,
  ): TextEdit | null {
    const c = MarkdownTextOps._clamp(caret, text);
    const place = MarkdownTextOps._inlineInsertPlace(text, c, context);
    if (!place) return null;
    if (!place.lexed) return MarkdownTextOps._insertMathOnBlankLine(text, c, math, context);
    const { segments, inline, tokens, runs, colors } = place.lexed;
    const o = place.offset;
    const before = inline.slice(0, o);
    const after = inline.slice(o);
    const edge = MarkdownTextOps._emphasisEdgeAt(tokens, 0, o);
    const canOpenMath = edge.start || canOpenAfter(before.slice(-1));
    const canCloseMath = edge.end || isClearAfter(after.slice(0, 1));
    const lead = canOpenMath ? "" : " ";
    const trail = canCloseMath ? "" : " ";
    const at = o + lead.length;
    const next = before + lead + math + trail + after;
    const check = context.lexInline(next);
    if (rawOf(check) !== next || !hasToken(check, "inlineKatex", math)) return null;
    // Summary: Without the inserted runs (spaces and the math atom), the runs shall read as before.
    const added = math.length + lead.length + trail.length;
    const now = InlineRuns.fromTokens(check, { colors }) as Run[];
    const isInsertedPiece = (r: Run) => r.srcFrom >= o && r.srcFrom < o + added && !(r.type === "text" && r.text === " ");
    const atom = now.filter(isInsertedPiece);
    const isMathInPlace = atom.length === 1 && atom[0].type === "atom" && atom[0].src === math && atom[0].srcFrom === at;
    if (!isMathInPlace) return null;
    const rest = now.filter((r) => r.srcFrom < o || r.srcFrom >= o + added);
    if (JSON.stringify(InlineRuns.signature(rest)) !== JSON.stringify(InlineRuns.signature(runs))) return null;
    return MarkdownTextOps._writeInline(text, segments, next, at + math.length, at + math.length);
  }

  /**
   * Spec: 5.15.5, INV-51.
   * Why: Only the place is checked (one inline lexing, as Paste link); the reading of the result is checked when pressed.
   * @purity pure
   */
  static canInsertInlineMath(text: string, caret: number, context: LexContext): boolean {
    return MarkdownTextOps._inlineInsertPlace(text, MarkdownTextOps._clamp(caret, text), context) !== null;
  }

  /** Spec: INV-151 (3). @purity pure */
  static textWithEmbeddedPicture(text: string, start: number, end: number, marker: string, context: LexContext): string | null {
    const place = MarkdownTextOps._inlineInsertPlace(text, start, context);
    if (!place) return null;
    if (start !== end && !MarkdownTextOps._inlineInsertPlace(text, end, context)) return null;
    if (start === end && place.lexed === null) {
      return MarkdownTextOps._paragraphOnBlankLine(text, start, marker, context.lexBlocks)?.text ?? null;
    }
    return text.slice(0, start) + marker + text.slice(end);
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall remove every link the selection touches, or the link the caret is on (its text, edges included, or anywhere in its source), keeping its text and other formats, and return null when there is none.
   * Why: The text is written so that marked does not make it an autolink again.
   * @purity pure
   */
  static removeLink(
    text: string,
    selStart: number,
    selEnd: number,
    context: LexContext,
  ): TextEdit | null {
    if (selStart !== selEnd) return MarkdownTextOps.formatRange(text, selStart, selEnd, { kind: "unlink" }, context);
    const lexed = MarkdownTextOps._lexedRange(text, selStart, selEnd, context, true);
    const at = lexed && MarkdownTextOps._linkAt(lexed.tokens, 0, MarkdownTextOps._inlineOffsetOf(lexed.segments, lexed.range.s));
    const touched = at && InlineRuns.unitRangeOfSource(lexed.runs, at.from, at.to);
    if (!touched) return null;
    return MarkdownTextOps._rewritePicked(text, lexed, InlineRuns.expandRange(lexed.runs, touched.from, touched.to), { kind: "unlink" }, context);
  }

  /**
   * Spec: 5.15.5, INV-51.
   * @purity pure
   */
  static canRemoveLink(text: string, selStart: number, selEnd: number, context: LexContext): boolean {
    const range = MarkdownTextOps._inlineRangeAt(text, selStart, selEnd, MarkdownTextOps._leafReaderOf(context), selStart === selEnd);
    if (!range) return false;
    // Why: No link can be written without one of these, so no inline lexing is needed then.
    if (!range.segments.some((g) => /[[<:@]|www\./i.test(text.slice(g.from, g.to)))) return false;
    return MarkdownTextOps.removeLink(text, selStart, selEnd, { ...context, checksLocally: true }) !== null;
  }

  /**
   * Spec: 5.15.5.
   * Why: Bold / Italic / colors need the selection in one inline range; only the blocks are lexed.
   * @purity pure
   */
  static canFormatRange(text: string, selStart: number, selEnd: number, lexBlocks: Lexer, leafTableOf?: LeafTableReader): boolean {
    return MarkdownTextOps._inlineRangeAt(text, selStart, selEnd, MarkdownTextOps._leafReaderOf({ lexBlocks, leafTableOf })) !== null;
  }

  /**
   * Spec: INV-71 (1)-(5).
   * Summary: The method shall return null when Enter stays the browser's normal newline.
   * Why: Owner ruling 2026-10-22 keeps the normal newline inside a code span, an inline HTML tag, inline math or other inline syntax.
   * @purity pure
   */
  static insertHardBreak(text: string, selStart: number, selEnd: number, lexers: LexContext): TextEdit | null {
    return MarkdownTextOps._insertBreak(text, selStart, selEnd, lexers, false);
  }

  /**
   * Spec: INV-118 (1)-(4).
   * Summary: The method shall put a newline without the line break mark at the selection, so that the lines stay one in the preview, and return null where insertHardBreak does.
   * @purity pure
   */
  static insertSoftBreak(text: string, selStart: number, selEnd: number, lexers: LexContext): TextEdit | null {
    return MarkdownTextOps._insertBreak(text, selStart, selEnd, lexers, true);
  }

  /**
   * Spec: INV-27, INV-71, INV-118.
   * Summary: The method shall return the edit that Enter makes in a block editor: a line break for the preview too, or with Shift one in the source only, and in a table's source with Shift the text of a break inside the cell; null leaves the key to the browser's newline.
   * Why: Enter in a table is the browser's newline (owner ruling B2), and a huge block keeps the browser's newline, because its whole text is not lexed at a key (owner ruling 2026-10-23); the break in a table lexes nothing, so it works in a huge table too.
   * @purity pure
   */
  static editForEnter(
    { text, selStart, selEnd }: TextEdit,
    { blockType, isShift, isHuge, tableLineBreak }: { blockType: string | null; isShift: boolean; isHuge: boolean; tableLineBreak: string },
    lexers: LexContext,
  ): TextEdit | null {
    if (blockType === "table") return isShift ? MarkdownTextOps.insertTextAt(text.slice(0, selStart) + text.slice(selEnd), selStart, tableLineBreak) : null;
    if (isHuge || !MarkdownTextOps.canHoldHardBreaks(blockType)) return null;
    return isShift ? MarkdownTextOps.insertSoftBreak(text, selStart, selEnd, lexers) : MarkdownTextOps.insertHardBreak(text, selStart, selEnd, lexers);
  }

  /**
   * Spec: INV-70, INV-71.
   * Summary: The method shall return the reader of the lines that end with a line break, for the marks behind a block editor, or null when the block's type has no such marks.
   * @purity pure
   */
  static hardBreakMarksFor(blockType: string | null, { lexBlocks, leafTableOf }: Pick<LexContext, "lexBlocks" | "leafTableOf">): ((text: string) => boolean[]) | null {
    if (!MarkdownTextOps.canHoldHardBreaks(blockType)) return null;
    return (text) => MarkdownTextOps.hardBreakLines(text, lexBlocks, leafTableOf);
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall return the edit that makes the selected text a link to the pasted URL, or null when the paste stays the browser's: with no selection, on a selected URL, or where no link can go in.
   * @purity pure
   */
  static editForPastedUrl({ text, selStart, selEnd }: TextEdit, url: string, limits: { schemes: string[]; maxLength: number }, context: LexContext): TextEdit | null {
    if (selStart === selEnd) return null;
    const op = pastedLinkOp(text.slice(selStart, selEnd), url, limits);
    return op && MarkdownTextOps.formatRange(text, selStart, selEnd, op, context);
  }

  /**
   * Spec: INV-118 (6).
   * Summary: The method shall return the offset at the end of the text of the cell below, in the same column of a table's source, or null when the row of the offset is the last one.
   * Why: The rows are read line by line, because a table that is being typed is not always one for marked.
   * @purity pure
   */
  static cellBelowInSource(text: string, offset: number): number | null {
    const lines = text.split("\n");
    const at = countNewlines(text.slice(0, offset));
    const next = at + 1;
    const isDelimiterNext = at === 0 && next < lines.length && MarkdownTextOps._isDelimiterRow(lines[next]);
    const below = isDelimiterNext ? next + 1 : next;
    if (below >= lines.length || lines[below].trim() === "") return null;
    const from = MarkdownTextOps.splitTableRow(lines[at]);
    const caret = offset - MarkdownTextOps._lineStart(lines, at);
    const pipesBefore = MarkdownTextOps._pipePositions(lines[at]).filter((pipe) => pipe < caret).length;
    const column = Math.max(0, pipesBefore - from.start);
    const to = MarkdownTextOps.splitTableRow(lines[below]);
    const index = Math.min(to.start + column, Math.max(to.start, to.end - 1));
    const cell = to.segments[index];
    const shown = trimTrailingRun(cell, BLANKS).length;
    const inCell = shown > 0 ? shown : Math.min(1, cell.length); // Why: In an empty cell the caret stands after the space that follows the pipe.
    return MarkdownTextOps._lineStart(lines, below) + sizeBefore(to.segments, index, (segment) => segment.length + 1) + inCell;
  }

  /**
   * Spec: INV-71 (6).
   * @purity pure
   * @param lexFull - blocks and inline tokens
   * @param walkTokens - marked.walkTokens
   * @param lexBlocks - blocks only; given, a text of many blocks is decided block by block
   */
  static stripMeaninglessHardBreaks(
    raw: string,
    lexFull: Lexer,
    walkTokens: (tokens: Tok[], fn: (token: Tok) => void) => void,
    lexBlocks: Lexer | null = null,
  ): string {
    const candidates: number[] = [];
    // Why: the spaces after a "$" or "$$" line decide whether it opens or closes a math block, with the other end anywhere in the document (review N1, L1); they stay, but still count as line breaks below (review N3)
    const fenced: number[] = [];
    const lines = raw.split("\n");
    for (const [n, line] of lines.entries()) {
      if (MarkdownTextOps.lineBreakSpaceCount(line) > 0) (MarkdownTextOps._mathFenceOf(line) ? fenced : candidates).push(n);
    }
    if (candidates.length === 0) return raw;
    const blocks = lexBlocks ? lexBlocks(raw) : [];
    if (blocks.filter((block) => block.type !== "space").length > 1 && rawOf(blocks) === raw) {
      // Why: a lexing of the whole text costs more than its length (a gap editor's paste of 400 kB: 8 lexings, over 2 s in jsdom); one block at a time costs its length (review G10)
      const joined = MarkdownTextOps._linesByBlock(blocks)
        .map((block) => (SPACE_CONTENT_BLOCKS.has(block.type) ? block.raw : MarkdownTextOps.stripMeaninglessHardBreaks(block.raw, lexFull, walkTokens)))
        .join("");
      // Why: a block alone does not show what joins it to another block, so when the blocks change, the whole text decides (review N1)
      const after = (lexBlocks as Lexer)(joined);
      if (after.length === blocks.length && after.every((block, k) => block.type === blocks[k].type)) return joined;
    }
    const tokens = lexFull(raw);
    const state = { text: raw, shape: MarkdownTextOps._tokenShape(tokens, walkTokens), lexes: 1 };
    // Spec: INV-51.
    // Why: A line of paragraph text that is not the last line of its paragraph is expected to make a line break; the others are expected not to.
    // Why: Each group is tried at once and halved only when that fails, so a usual block is lexed two or three times.
    const info = MarkdownTextOps.leafTable(raw, tokens)?.info;
    /** @purity pure */
    const isBreakAt = (n: number) =>
      PARAGRAPH_LEAVES.has(info?.[n]?.leaf?.type as string) &&
      (info as LeafInfo[])[n].index < (info as LeafInfo[])[n].count - 1;
    // Why: the kept $ / $$ lines are counted as develop counts them: all of them in the first check (each line of end spaces makes a break), the ones expected to break in the second; a guess of which kept line breaks failed in a setext heading and without the per-line table (review N3, N7)
    const keptBreaks = fenced.filter(isBreakAt).length;
    // Why: Every candidate makes a line break, so none can go.
    if (state.shape.spaceBreaks === candidates.length + fenced.length) return raw;
    const breaking: number[] = [];
    const others: number[] = [];
    for (const n of candidates) {
      const at = info?.[n];
      const isLineToKeep = at && !(at.leaf && STRIPPABLE_LEAVES.has(at.leaf.type));
      if (isLineToKeep) continue;
      if (isBreakAt(n)) breaking.push(n);
      else others.push(n);
    }
    MarkdownTextOps._stripBreaksOfGroup(state, others, lexFull, walkTokens);
    if (state.shape.spaceBreaks !== breaking.length + keptBreaks) MarkdownTextOps._stripBreaksOfGroup(state, breaking, lexFull, walkTokens);
    return state.text;
  }

  /**
   * Spec: INV-71, INV-70.
   * Summary: The method shall return the number of spaces of a line break mark at the end of text when there are two or more, else 0.
   * Why: They are counted from the end (trailingRunLength), so the work is linear in a long run of spaces.
   * @purity pure
   * @param text - one line
   */
  static lineBreakSpaceCount(text: string): number {
    const n = trailingRunLength(text, " ");
    return n >= 2 ? n : 0;
  }

  /**
   * Spec: INV-70.
   * Summary: The method shall return, per line, whether it ends with a line break mark (two or more spaces) in paragraph text, not in code, HTML or math.
   * @purity pure
   */
  static hardBreakLines(text: string, lexBlocks: Lexer, leafTableOf?: LeafTableReader): boolean[] {
    const lines = text.split("\n");
    const ends = lines.map((line) => MarkdownTextOps.lineBreakSpaceCount(line) > 0);
    if (!ends.includes(true)) return ends; // Why: There is nothing to mark, so the cost of lexing is saved.
    const info = MarkdownTextOps._leafReaderOf({ lexBlocks, leafTableOf })(text)?.info;
    return ends.map((end, n) => end && PARAGRAPH_LEAVES.has(info?.[n]?.leaf?.type as string));
  }

  /**
   * Summary: The method shall split a table line into segments at separating pipes (not escaped with a backslash; a pipe inside a code span separates too, as in marked), with the first and last segments the (empty) outside parts when there are outer pipes.
   * @purity pure
   */
  static splitTableRow(line: string): { segments: string[]; start: number; end: number } {
    const segments = [];
    let from = 0;
    for (const p of MarkdownTextOps._pipePositions(line)) {
      segments.push(line.slice(from, p));
      from = p + 1;
    }
    segments.push(line.slice(from));
    const start = segments.length > 1 && segments[0].trim() === "" ? 1 : 0;
    const end =
      segments.length - 1 > start && segments[segments.length - 1].trim() === ""
        ? segments.length - 1
        : segments.length;
    return { segments, start, end };
  }

  /**
   * Summary: The method shall return the lines of text, where each starts (starts has one more entry: the end) and per line its leaf block, or null when the tokens do not add up to the text.
   * Why: In info, index is the line within the leaf and prefix the length of the list / quote marks in front; a leaf is null where its line is not found in the text, and the whole entry is null for a blank line.
   * @purity pure
   * @param tokens - the block tokens of text
   */
  static leafTable(text: string, tokens: Tok[]): LeafTable | null {
    if (rawOf(tokens) !== text) return null;
    const lines = text.split("\n");
    const starts = [0];
    for (const line of lines) starts.push(starts[starts.length - 1] + line.length + 1);
    const info = new Array(lines.length).fill(null);
    MarkdownTextOps._fillLeafLines(tokens, 0, lines, info, { isInQuote: false, isInList: false });
    return { info, lines, starts };
  }

  /**
   * Spec: INV-69, INV-52, 5.14.15.
   * Summary: The method shall return {lexed, offset} when an inline piece (a link, inline math) can go in at the caret c (offset is c in the inline range's own text), {lexed: null} on a blank line in no block, where the piece starts a paragraph (_paragraphOnBlankLine), else null.
   * Why: Owner ruling F-R1 sets the places.
   * @purity pure
   */
  static _inlineInsertPlace(
    text: string,
    c: number,
    context: LexContext,
  ): { lexed: Lexed; offset: number } | { lexed: null } | null {
    const lexed = MarkdownTextOps._lexedRange(text, c, c, context, true);
    if (!lexed) {
      const lines = text.split("\n");
      const n = MarkdownTextOps._lineIndexAt(text, c);
      if (lines[n].trim() !== "") return null;
      if (text.trim() !== "" && MarkdownTextOps._leafReaderOf(context)(text)?.info[n]?.leaf) return null;
      return { lexed: null };
    }
    if (!lexed.segments.some((g) => g.from <= c && c <= g.to)) return null;
    if (lexed.range.isInTableCell && MarkdownTextOps._isOutsideRowPipes(text, c)) return null;
    const offset = MarkdownTextOps._inlineOffsetOf(lexed.segments, c);
    if (MarkdownTextOps._isInsideInlineToken(lexed.tokens, 0, offset)) return null;
    return { lexed, offset };
  }

  /**
   * Summary: The method shall put paragraph on the blank line of the caret c (a place of _inlineInsertPlace with no inline range) as a paragraph of its own and return {text, at} (at: where paragraph starts), or null when the result does not add just that paragraph.
   * Why: The line's spaces go (four would make a code block); a blank line is kept on each side that has a block.
   * @purity pure
   */
  static _paragraphOnBlankLine(
    text: string,
    c: number,
    paragraph: string,
    lexBlocks: Lexer,
  ): { text: string; at: number } | null {
    const lines = text.split("\n");
    const n = MarkdownTextOps._lineIndexAt(text, c);
    const before = n > 0 && lines[n - 1].trim() !== "" ? "\n" : "";
    const after = n + 1 < lines.length && lines[n + 1].trim() !== "" ? "\n" : "";
    const start = MarkdownTextOps._lineStart(lines, n);
    const next = text.slice(0, start) + before + paragraph + after + text.slice(start + lines[n].length);
    if (!MarkdownTextOps._isOneParagraphAdded(text, next, paragraph, lexBlocks)) return null;
    return { text: next, at: start + before.length };
  }

  /** @purity pure */
  static _insertLinkOnBlankLine(
    text: string,
    c: number,
    label: string,
    link: InlineLink,
    context: LexContext,
  ): TextEdit | null {
    const result = InlineRuns.insertLinkAt([], 0, label, link);
    if (!result) return null;
    const layout = InlineRuns.layout(result.runs);
    const check = context.lexInline(layout.text);
    if (rawOf(check) !== layout.text) return null;
    if (JSON.stringify(InlineRuns.signature(InlineRuns.fromTokens(check))) !== JSON.stringify(InlineRuns.signature(result.runs))) return null;
    const put = MarkdownTextOps._paragraphOnBlankLine(text, c, layout.text, context.lexBlocks);
    if (!put) return null;
    return { text: put.text, selStart: put.at + layout.unitFrom[0], selEnd: put.at + layout.unitTo[result.runs.length - 1] };
  }

  /**
   * Why: A caret on a table row before its leading pipe or after its trailing one is outside every cell: text there would be a cell too many, or the row's first cell.
   * @purity pure
   */
  static _isOutsideRowPipes(text: string, c: number): boolean {
    const lines = text.split("\n");
    const n = MarkdownTextOps._lineIndexAt(text, c);
    const start = MarkdownTextOps._lineStart(lines, n);
    const pipes = MarkdownTextOps._pipePositions(lines[n]);
    if (pipes.length === 0) return false;
    const line = lines[n];
    const lead = line.replace(/^[ \t]*(?:>[ \t]*)*/, "").startsWith("|");
    const trail = line.trimEnd().endsWith("|") && pipes[pipes.length - 1] === line.trimEnd().length - 1;
    return (lead && c <= start + pipes[0]) || (trail && c > start + pipes[pipes.length - 1]);
  }

  /** @purity pure */
  static _isOneParagraphAdded(text: string, next: string, paragraph: string, lexBlocks: Lexer): boolean {
    /** @purity pure */
    const blocks = (src: string) => lexBlocks(src).filter((t) => t.type !== "space").map((t) => [t.type, t.raw.trimEnd()]);
    const was = blocks(text);
    const now = blocks(next);
    if (now.length !== was.length + 1) return false;
    const k = now.findIndex((b) => b[0] === "paragraph" && b[1] === paragraph);
    if (k < 0) return false;
    return JSON.stringify([...now.slice(0, k), ...now.slice(k + 1)]) === JSON.stringify(was);
  }

  /**
   * Summary: The method shall run insertInlineMath on a blank line in no block, so the math is a paragraph of its own, and return null when it would not read so.
   * @purity pure
   */
  static _insertMathOnBlankLine(
    text: string,
    c: number,
    math: string,
    context: LexContext,
  ): TextEdit | null {
    const check = context.lexInline(math);
    const isReadAsMath = check.length === 1 && check[0].type === "inlineKatex" && check[0].raw === math;
    if (!isReadAsMath) return null;
    const put = MarkdownTextOps._paragraphOnBlankLine(text, c, math, context.lexBlocks);
    if (!put) return null;
    const end = put.at + math.length;
    return { text: put.text, selStart: end, selEnd: end };
  }

  /**
   * Summary: The method shall return whether the offset o (a place of _inlineInsertPlace) is right inside the markers of emphasis (strong, em, del; at any depth): at the start of its inside (start) or at the end (end).
   * Why: marked lexes that inside on its own, so those edges are the start and the end of an inline text there.
   * @purity pure
   */
  static _emphasisEdgeAt(tokens: Tok[], start: number, o: number): { start: boolean; end: boolean } {
    let pos = start;
    for (const token of tokens) {
      const from = pos;
      const to = pos + token.raw.length;
      pos = to;
      const isInsideEmphasis = from < o && o < to && ["strong", "em", "del"].includes(token.type);
      if (!isInsideEmphasis) continue;
      const inner = MarkdownTextOps._innerRangeOf(token);
      if (!inner) continue;
      const deeper = MarkdownTextOps._emphasisEdgeAt(token.tokens as Tok[], from + inner.from, o);
      return { start: deeper.start || o === from + inner.from, end: deeper.end || o === from + inner.to };
    }
    return { start: false, end: false };
  }

  /**
   * Spec: INV-67 (8), INV-51.
   * Summary: With localRuns null, source shall be the whole inline range written again, and with localRuns (for a button state per frame) the rewritten part alone, checked against those runs.
   * @purity pure
   */
  static _isLexedAsExpected(
    source: string,
    localRuns: InlineRun[] | null,
    work: { runs: InlineRun[]; colors: string[]; lexInline: Lexer },
    region: { from: number; to: number },
    rewritten: InlineRun[],
  ): boolean {
    const check = work.lexInline(source);
    if (rawOf(check) !== source) return false;
    const expected = localRuns ?? [...work.runs.slice(0, region.from), ...rewritten, ...work.runs.slice(region.to)];
    return JSON.stringify(InlineRuns.signature(InlineRuns.fromTokens(check, { colors: work.colors }))) === JSON.stringify(InlineRuns.signature(expected));
  }

  /**
   * Why: A new link's region also takes the top-level token right before it when that ends with a literal "!", "*", "_" or "~" (they are escaped there; InlineRuns._escapeBeforeLink), because written as they are, a "!" would make the link an image and the others could close emphasis.
   * @purity pure
   */
  static _widenBeforeLink(tokens: Tok[], runs: Run[], region: Region, colors: string[]): Region {
    const prev = runs[region.from - 1];
    const isUnescapedMark = prev && prev.type === "text" && prev.src === prev.text && ["!", "*", "_", "~"].includes(prev.text);
    return isUnescapedMark ? MarkdownTextOps._withRunBefore(tokens, runs, region, colors) : region;
  }

  /**
   * Spec: INV-69.
   * Why: A backslash right before the region would escape the marker that the region starts with, so it is written again too (InlineRuns._sourceOf doubles it).
   * @purity pure
   */
  static _widenAtBackslash(tokens: Tok[], runs: Run[], region: Region, colors: string[]): Region {
    const before = runs[region.from - 1];
    return before && InlineRuns.isBareBackslash(before) ? MarkdownTextOps._withRunBefore(tokens, runs, region, colors) : region;
  }

  /**
   * Summary: The method shall return the region with the top-level tokens of the run right before it.
   * @purity pure
   */
  static _withRunBefore(tokens: Tok[], runs: Run[], region: Region, colors: string[]): Region {
    const group = MarkdownTextOps._tokenGroups(tokens, colors)[runs[region.from - 1].top];
    const from = startOfRun(runs, region.from, (run) => run.top >= group);
    return { from, to: region.to, srcFrom: rawOf(tokens.slice(0, group)).length, srcTo: region.srcTo };
  }

  /**
   * Why: Taking a link off, the region also takes the text tokens right before and after it, because the text of the link and its neighbours could make an autolink together ("[www](u).example"; InlineRuns escapes them).
   * @purity pure
   */
  static _widenAroundUnlink(tokens: Tok[], runs: Run[], region: Region, colors: string[]): Region {
    const groupStart = MarkdownTextOps._tokenGroups(tokens, colors);
    let { from, to, srcFrom, srcTo } = region;
    const before = runs[from - 1];
    if (before?.type === "text" && !before.marks.link) {
      const ta = groupStart[before.top];
      from = startOfRun(runs, from, (run) => run.top >= ta);
      srcFrom = rawOf(tokens.slice(0, ta)).length;
    }
    const after = runs[to];
    if (after?.type === "text" && !after.marks.link) {
      const end = MarkdownTextOps._tokenGroupEnds(groupStart)[after.top];
      to = endOfRun(runs, to, (run) => run.top < end);
      srcTo = rawOf(tokens.slice(0, end)).length;
    }
    return { from, to, srcFrom, srcTo };
  }

  /**
   * Summary: The method shall return the lexed inline range of a selection (or of a caret, with allowEmpty): {range, segments, inline, tokens, runs, colors}, or null.
   * @purity pure
   */
  static _lexedRange(text: string, selStart: number, selEnd: number, context: LexContext, allowEmpty: boolean): Lexed | null {
    const range = MarkdownTextOps._inlineRangeAt(text, selStart, selEnd, MarkdownTextOps._leafReaderOf(context), allowEmpty);
    if (!range) return null;
    const { segments } = range;
    const inline = segments.map((g) => text.slice(g.from, g.to)).join("\n");
    const tokens = context.lexInline(inline);
    if (rawOf(tokens) !== inline) return null;
    const colors = context.colors ?? [];
    return { range, segments, inline, tokens, runs: InlineRuns.fromTokens(tokens, { colors }) as Run[], colors };
  }

  /** @purity pure */
  static _rewritePicked(
    text: string,
    lexed: Lexed,
    picked: { from: number; to: number },
    op: InlineOp,
    context: LexContext,
  ): TextEdit | null {
    const { range, segments, inline, tokens, runs, colors } = lexed;
    const work = { text, segments, inline, runs, picked, op, colors, isInTableCell: range.isInTableCell, lexInline: context.lexInline, checksLocally: Boolean(context.checksLocally) };
    // Spec: INV-67 (7).
    // Why: First without a neighbour the format does not merge with (its notation stays); when that cannot be written so that marked reads it as meant, with the neighbours that have the format, and then with those that have any emphasis, whose markers would touch the new ones.
    let strict = MarkdownTextOps._regionToRewrite(tokens, runs, picked, colors, op, "merging");
    if (op.kind === "link") strict = MarkdownTextOps._widenBeforeLink(tokens, runs, strict, colors);
    if (op.kind === "unlink") strict = MarkdownTextOps._widenAroundUnlink(tokens, runs, strict, colors);
    strict = MarkdownTextOps._widenAtBackslash(tokens, runs, strict, colors);
    const edit = MarkdownTextOps._rewrite(work, strict);
    if (edit) return edit;
    let tried = strict;
    for (const neighbours of ["sameFormat", "anyEmphasis"] as const) {
      const wider = MarkdownTextOps._widenAtBackslash(tokens, runs, MarkdownTextOps._regionToRewrite(tokens, runs, picked, colors, op, neighbours), colors);
      if (wider.from === tried.from && wider.to === tried.to) continue;
      const widerEdit = MarkdownTextOps._rewrite(work, wider);
      if (widerEdit) return widerEdit;
      tried = wider;
    }
    return null;
  }

  /**
   * Spec: INV-67 (8).
   * @purity pure
   */
  static _rewrite(work: RewriteWork, region: Region): TextEdit | null {
    const { inline, runs, picked, op } = work;
    const options = { before: inline.slice(0, region.srcFrom), after: inline.slice(region.srcTo), isInTableCell: work.isInTableCell };
    const result = InlineRuns.applyUnits(runs.slice(region.from, region.to), picked.from - region.from, picked.to - region.from, op, options);
    if (!result) return null;
    const layout = InlineRuns.layout(result.runs, options);
    const next = inline.slice(0, region.srcFrom) + layout.text + inline.slice(region.srcTo);
    if (next === inline) return null;
    if (!MarkdownTextOps._isLexedAsExpected(work.checksLocally ? layout.text : next, work.checksLocally ? result.runs : null, work, region, result.runs)) return null;
    // Spec: INV-67 (4)(5), 5.14.14.
    // Why: The selection is the characters that got the format (inside the markers; the punctuation and spaces left out are not selected), so that the same button takes it off again.
    let from = result.from;
    let to = result.to;
    if (op.kind !== "color" && result.runs.slice(from, to).some((r) => r.marks[op.kind as keyof InlineMarks])) {
      from = endOfRun(result.runs, from, (r) => !r.marks[op.kind as keyof InlineMarks]);
      to = startOfRun(result.runs, to, (r) => !r.marks[op.kind as keyof InlineMarks]);
    }
    const selFrom = region.srcFrom + layout.unitFrom[from];
    const selTo = region.srcFrom + layout.unitTo[to - 1];
    return MarkdownTextOps._writeInline(work.text, work.segments, next, selFrom, selTo);
  }

  /** @purity pure */
  static _insertBreak(text: string, selStart: number, selEnd: number, lexers: LexContext, isSoft: boolean): TextEdit | null {
    const s = MarkdownTextOps._clamp(Math.min(selStart, selEnd), text);
    const e = MarkdownTextOps._clamp(Math.max(selStart, selEnd), text);
    const table = MarkdownTextOps._leafReaderOf(lexers)(text);
    if (!table) return null;
    const { info } = table;
    const n = MarkdownTextOps._findLineIndex(table.starts, s);
    const lineStart = table.starts[n];
    const before = text.slice(lineStart, s);
    /** @purity pure */
    const isParagraph = (k: number) => k >= 0 && PARAGRAPH_LEAVES.has(info[k]?.leaf?.type as string);
    // Why: The selection's end must be in the same paragraph as its start.
    const ne = MarkdownTextOps._findLineIndex(table.starts, e);
    /** @purity pure */
    const isInLeaf = (leaf: Tok | null | undefined) => ne === n || info[ne]?.leaf === leaf;
    if (!/^[ \t]*(?:>[ \t]*)*$/.test(before)) {
      if (!isParagraph(n)) return null;
      if (MarkdownTextOps._isMathOpener(table, n)) return null;
      // Why: In or right after the list marks of the line, the text is not paragraph text, so no break is inserted there.
      if (s <= lineStart + (info[n] as LeafInfo).prefix || !isInLeaf((info[n] as LeafInfo).leaf)) return null;
      // Why: A soft break drops the blanks before the caret, so the spaces of a line break mark there are not what the caret cuts.
      const from = isSoft ? trimTrailingRun(text.slice(0, s), BLANKS).length : s;
      if (MarkdownTextOps._isInlineSyntaxCut(text, table, n, [from, s === e ? from : e], lexers.lexInline)) return null;
      const lead = lineStart + (info[n] as LeafInfo).prefix;
      // Why: Right behind a list mark or a task's box, a newline before the tag would leave the mark alone on its line, which loses the box or underlines the item above.
      const isBehindListMark = text.slice(lineStart, lead).search(LIST_MARK) >= 0;
      const isLineOfTag = (info[n] as LeafInfo).index === 0 && !isBehindListMark && lexers.lexBlocks(text.slice(lead, s))[0]?.type === "html";
      if (isLineOfTag) return MarkdownTextOps._editBeforeTag(text, { lead, start: s, end: e }, MarkdownTextOps._continuationMarks(table, n));
      // Why: A task's box with no text behind it is no box any more when its line ends there.
      if (isSoft && TASK_BOX_ALONE.test(before.slice((info[n] as LeafInfo).prefix))) return null;
      if (isSoft) return MarkdownTextOps._editWithSoftBreak(text, s, e, MarkdownTextOps._continuationMarks(table, n));
      const lineEnd = text.indexOf("\n", s) < 0 ? text.length : text.indexOf("\n", s);
      const marks = (info[n] as LeafInfo).isInQuote ? (QUOTE_MARKS.exec(text.slice(lineStart, lineEnd))?.[0] ?? "") : "";
      const insert = `  \n${marks}`;
      return { text: text.slice(0, s) + insert + text.slice(e), selStart: s + insert.length, selEnd: s + insert.length };
    }
    const here = info[n];
    const isAtParagraph = isParagraph(n) || (!here?.leaf && isParagraph(n - 1));
    if (!isAtParagraph) return null;
    if (!isInLeaf(isParagraph(n) ? (here as LeafInfo).leaf : (info[n - 1] as LeafInfo).leaf)) return null;
    if (MarkdownTextOps._isMathOpener(table, isParagraph(n) ? n : n - 1)) return null;
    // Spec: INV-71 (1).
    // Why: At the start of a paragraph line, the line break of the line before may be inside a code span or an attribute value.
    if (isParagraph(n) && MarkdownTextOps._isInlineSyntaxCut(text, table, n, [s, e], lexers.lexInline)) return null;
    const inQuote = Boolean(here?.isInQuote || info[n - 1]?.isInQuote);
    let head = text.slice(0, s);
    if (isParagraph(n - 1)) {
      const prevEnd = lineStart - 1;
      const prevStart = text.lastIndexOf("\n", prevEnd - 1) + 1;
      const mark = MarkdownTextOps.lineBreakSpaceCount(text.slice(prevStart, prevEnd));
      if (mark > 0) head = text.slice(0, prevEnd - mark) + text.slice(prevEnd, s);
    }
    const insert = `\n${inQuote && before.includes(">") ? before : ""}`;
    const caret = head.length + insert.length;
    return { text: head + insert + text.slice(e), selStart: caret, selEnd: caret };
  }

  /**
   * Spec: INV-71 (1).
   * Summary: The method shall put the newline before the tag that alone stands between the start of a paragraph (lead) and the caret.
   * Why: A first line with nothing but a tag starts an HTML block, in which marked reads no Markdown.
   * @purity pure
   * @param marks - what the new line starts with
   */
  static _editBeforeTag(text: string, { lead, start, end }: { lead: number; start: number; end: number }, marks: string): TextEdit {
    const newline = `\n${marks}`;
    const caret = start + newline.length;
    return { text: text.slice(0, lead) + newline + text.slice(lead, start) + text.slice(end), selStart: caret, selEnd: caret };
  }

  /**
   * Spec: INV-118 (1).
   * Why: Spaces left at the line end would be a line break mark, spaces that ended the line would make a line of only spaces, and a single backslash there is another way to write one, so it is written escaped, which shows the same.
   * @purity pure
   * @param marks - what the new line starts with
   */
  static _editWithSoftBreak(text: string, start: number, end: number, marks: string): TextEdit {
    const line = trimTrailingRun(text.slice(0, start), BLANKS);
    const isBreakMark = trailingRunLength(line, "\\") % 2 === 1;
    const head = `${line}${isBreakMark ? "\\" : ""}\n${marks}`;
    const rest = text.slice(end);
    return { text: head + rest.replace(/^[ \t]+(?=\n|$)/, ""), selStart: head.length, selEnd: head.length };
  }

  /**
   * Spec: INV-118 (2)(3).
   * Summary: The method shall return the marks for a new line in the paragraph that holds line n: its quote marks, and spaces as wide as its list marks.
   * @purity pure
   */
  static _continuationMarks({ info, lines }: LeafTable, n: number): string {
    const { prefix, isInQuote, isInList } = info[n] as LeafInfo;
    if (!isInQuote && !isInList) return "";
    return lines[n]
      .slice(0, prefix)
      .replace(TASK_BOX, "")
      .replace(LIST_MARK, (mark) => " ".repeat(mark.length));
  }

  /** @purity pure */
  static _isDelimiterRow(line: string): boolean {
    const { segments, start, end } = MarkdownTextOps.splitTableRow(line);
    return segments.slice(start, end).every((cell) => DELIMITER_CELL.test(cell.trim()));
  }

  /**
   * Spec: INV-71 (1).
   * Summary: The method shall tell whether a math block that is typed but not closed yet begins in the paragraph that holds line k, at that line or before it: at a line of only "$$", or of only "$" when it is the first one.
   * Why: Such a line opens a math block only when it ends there, so two spaces would keep it a paragraph.
   * @purity pure
   * @param table - from leafTable
   * @param k - a line of paragraph text
   */
  static _isMathOpener(table: { info: Array<LeafInfo | null>; lines: string[] }, k: number): boolean {
    const at = table.info[k] as LeafInfo;
    const first = k - at.index;
    /** @purity pure */
    const fenceAt = (n: number) => (table.info[n]?.leaf === at.leaf ? MarkdownTextOps._mathFenceOf(table.lines[n].slice((table.info[n] as LeafInfo).prefix)) : "");
    return fenceAt(first) !== "" || indexRange(first + 1, k + 1).some((n) => fenceAt(n) === "$$");
  }

  /**
   * Spec: INV-71 (6).
   * Summary: The method shall return the top-level blocks as pieces that hold their own lines whole, with the spaces and tabs at the head of a space token, before its first newline, given back to a block that ends inside its last line.
   * Why: marked moves the end spaces of a list's last line into the space token after it; alone, that token would lose them past the kinds of line that keep them ($ / $$, code, HTML) (review N6)
   * @purity pure
   * @param blocks - top-level block tokens whose raw adds up to the text
   */
  static _linesByBlock(blocks: { type: string; raw: string }[]): { type: string; raw: string }[] {
    const pieces: { type: string; raw: string }[] = [];
    for (const block of blocks) {
      const isPieceOfItsOwn = block.type !== "space" || pieces.length === 0 || pieces[pieces.length - 1].raw.endsWith("\n");
      if (isPieceOfItsOwn) {
        pieces.push({ type: block.type, raw: block.raw });
        continue;
      }
      const cut = block.raw.indexOf("\n");
      const head = cut < 0 ? block.raw : block.raw.slice(0, cut);
      pieces[pieces.length - 1].raw += head;
      if (head.length < block.raw.length) pieces.push({ type: "space", raw: block.raw.slice(head.length) });
    }
    return pieces;
  }

  /**
   * Spec: INV-71 (1), INV-71 (6).
   * Summary: The method shall return the "$" or "$$" that a line holds alone after its list and quote marks, nested ones too ("- > $$", "1. - $$"), or ""; spaces around it may be there.
   * Why: one rule for the Enter of a math block being typed and for the spaces the clean-up keeps (review N5)
   * @purity pure
   */
  static _mathFenceOf(line: string): string {
    const markAtStart = /^[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t]))/;
    let rest = line;
    for (let mark = markAtStart.exec(rest); mark; mark = markAtStart.exec(rest)) rest = rest.slice(mark[0].length);
    return fenceOf(rest);
  }

  /**
   * @purity pure
   * @returns offset clamped to [0, text.length] (Q6 d)
   */
  static _clamp(offset: number, text: string): number {
    const n = Number.isFinite(offset) ? Math.trunc(offset) : 0;
    return Math.min(Math.max(n, 0), text.length);
  }

  /**
   * @purity pure
   * @returns index of the line that holds the offset
   */
  static _lineIndexAt(text: string, offset: number): number {
    const o = MarkdownTextOps._clamp(offset, text);
    return text.slice(0, o).split("\n").length - 1;
  }

  /**
   * Spec: INV-52.
   * Summary: top shall be the top-level block token on the line with its lines [start, end), or null on a blank line between blocks, and refuse is true when the token is one of types or the line is in one of them nested inside it.
   * @purity pure
   * @param tokens - lexBlocks output
   */
  static _blockAtLine(
    tokens: Tok[],
    line: number,
    types: Set<string> = REFUSING_BLOCKS,
  ): { refuse: boolean; top: { token: Tok; start: number; end: number } | null } {
    let start = 0;
    for (const token of tokens) {
      const end = start + textLineCount(token);
      const isBlockOfLine = token.type !== "space" && start <= line && line < end;
      if (isBlockOfLine) {
        const refuse = types.has(token.type) || MarkdownTextOps._isLineInNestedBlockOfTypes(token, start, line, types);
        return { refuse, top: { token, start, end } };
      }
      start += countNewlines(token.raw);
    }
    return { refuse: false, top: null };
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall return the paragraph leaf (at the top or in a quote, at any depth) whose lines hold both sides of a cut before line cut, with its lines [start, end), or null when the cut is not inside one (strict review M1).
   * @purity pure
   * @param start - the line the tokens start on
   */
  static _leafAcrossCut(tokens: Tok[], start: number, cut: number): { token: Tok; start: number; end: number } | null {
    let pos = start;
    for (const token of tokens) {
      const end = pos + textLineCount(token);
      const isCutInside = token.type !== "space" && pos < cut && cut < end;
      if (isCutInside) {
        if (CUT_LEAVES.has(token.type)) return { token, start: pos, end };
        if (token.type === "blockquote") return MarkdownTextOps._leafAcrossCut(token.tokens || [], pos, cut);
        return null;
      }
      pos += countNewlines(token.raw);
    }
    return null;
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall return true when an inline span of the paragraph text runs across the start of line cut (counted in the text): an UNCUT_INLINE token, an html token whose own text runs across it, or an inline HTML tag opened before it and closed on it or after.
   * @purity pure
   * @param tokens - inline tokens of the paragraph text
   */
  static _isSpanCut(tokens: Tok[], cut: number): boolean {
    let next = 0;
    const open: { name: string; line: number }[] = [];
    for (const token of tokens) {
      const line = next;
      next += countNewlines(token.raw);
      const isUncutKind = UNCUT_INLINE.has(token.type) || token.type === "html";
      const isAcrossCut = line < cut && next >= cut;
      if (isUncutKind && isAcrossCut) return true;
      const tag = token.type === "html" ? INLINE_TAG.exec(token.raw) : null;
      if (!tag || tag[3]) continue;
      const name = tag[2].toLowerCase();
      if (!tag[1]) {
        open.push({ name, line });
        continue;
      }
      const at = open.map((o) => o.name).lastIndexOf(name);
      if (at < 0) continue;
      if (open[at].line < cut && line >= cut) return true;
      open.splice(at);
    }
    return false;
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall return the text lines [start, end) of the item of a list token (the list starting on listStart, the blank lines after an item's text belonging to it) whose lines hold line, or null on none (owner ruling D6).
   * @purity pure
   */
  static _listItemAtLine(list: ListTok, listStart: number, line: number): { start: number; end: number } | null {
    let start = listStart;
    for (const item of list.items) {
      const next = start + countNewlines(item.raw);
      const isItemOfLine = line >= start && (line < next || item === list.items.at(-1));
      if (isItemOfLine) return { start, end: start + textLineCount(item) };
      start = next;
    }
    return null;
  }

  /**
   * Spec: INV-52.
   * Summary: The method shall return whether the line is in a block of types (code, math, HTML, a table) inside a list or a quote token that starts on line start (at any depth).
   * Why: A list item's tokens and a quote's tokens are lexed from their text without the indent or the marks, line for line.
   * @purity pure
   */
  static _isLineInNestedBlockOfTypes(token: Tok, start: number, line: number, types: Set<string>): boolean {
    let children: Tok[] | undefined;
    if (token.type === "list") {
      let itemStart = start;
      for (const item of token.items as Tok[]) {
        const itemEnd = itemStart + textLineCount(item);
        if (itemStart <= line && line < itemEnd) return MarkdownTextOps._isLineInBlockOfTypes(item.tokens || [], itemStart, line, types);
        itemStart += countNewlines(item.raw);
      }
      return false;
    }
    if (token.type === "blockquote") children = token.tokens || [];
    return children ? MarkdownTextOps._isLineInBlockOfTypes(children, start, line, types) : false;
  }

  /** @purity pure */
  static _isLineInBlockOfTypes(tokens: Tok[], start: number, line: number, types: Set<string>): boolean {
    let pos = start;
    for (const token of tokens) {
      const end = pos + textLineCount(token);
      const isBlockOfLine = token.type !== "space" && pos <= line && line < end;
      if (isBlockOfLine) {
        return types.has(token.type) || MarkdownTextOps._isLineInNestedBlockOfTypes(token, pos, line, types);
      }
      pos += countNewlines(token.raw);
    }
    return false;
  }

  /**
   * @purity pure
   * @returns offset where line i starts
   */
  static _lineStart(lines: string[], i: number): number {
    return sizeBefore(lines, i, (line) => line.length + 1);
  }

  /**
   * @purity pure
   * @returns the indexes of the pipes that no backslash escapes: an even number of backslashes stands before each
   */
  static _pipePositions(line: string): number[] {
    return placesOf(line, "|").filter((pipe) => (pipe - startOfRun(line, pipe, (character) => character === "\\")) % 2 === 0);
  }

  /**
   * Spec: INV-51.
   * Summary: The method shall return the reader that the caller handed in, or one that works each table out.
   * @purity pure
   */
  static _leafReaderOf({ lexBlocks, leafTableOf }: Pick<LexContext, "lexBlocks" | "leafTableOf">): LeafTableReader {
    return leafTableOf ?? ((text) => MarkdownTextOps.leafTable(text, lexBlocks(text)));
  }

  /**
   * @purity pure
   * @param starts - where each line starts, and the end (LeafTable)
   * @param offset - in [0, text length]
   */
  static _findLineIndex(starts: number[], offset: number): number {
    const lineCount = starts.length - 1; // Why: The last entry of starts is the end of the text, no line.
    const firstAfter = firstInOrder(0, lineCount, (line) => starts[line] > offset);
    return firstAfter - 1;
  }

  /**
   * @purity pure
   * @param info - filled in place (being built)
   */
  static _fillLeafLines(
    tokens: Tok[],
    firstLine: number,
    lines: string[],
    info: Array<LeafInfo | null>,
    where: { isInQuote: boolean; isInList: boolean },
  ) {
    let line = firstLine;
    for (const token of tokens) {
      if (token.type === "list") {
        let at = line;
        for (const item of token.items ?? []) {
          MarkdownTextOps._fillLeafLines(item.tokens ?? [], at, lines, info, { ...where, isInList: true });
          at += countNewlines(item.raw);
        }
      } else if (token.type === "blockquote") {
        MarkdownTextOps._fillLeafLines(token.tokens ?? [], line, lines, info, { ...where, isInQuote: true });
      } else if (token.type !== "space") {
        const own = trimTrailingRun(token.raw, "\n").split("\n");
        for (const [k, part] of own.slice(0, Math.max(0, lines.length - line)).entries()) {
          const n = line + k;
          // Why: marked may leave the spaces at a line end to a space token and turns the tabs that indent a line into spaces, so the line and the token text are compared after trimming.
          const original = trimTrailingRun(lines[n], BLANKS);
          const shown = trimTrailingRun(part, BLANKS).replace(/^[ \t]+/, "");
          info[n] = original.endsWith(shown)
            ? { leaf: token, index: k, count: own.length, prefix: original.length - shown.length, ...where }
            : ({ leaf: null, ...where } as LeafInfo);
        }
      }
      line += countNewlines(token.raw);
    }
  }

  /**
   * Spec: INV-71 (1).
   * Summary: The method shall return true when one of the offsets cuts inline syntax of the paragraph that holds line n, and also when that paragraph cannot be lexed back to itself.
   * @purity pure
   */
  static _isInlineSyntaxCut(text: string, table: LeafTable, n: number, offsets: number[], lexInline: Lexer): boolean {
    const { info, lines, starts } = table;
    const at = info[n] as LeafInfo;
    const segments = MarkdownTextOps._leafSegments(lines, starts, info, n - at.index, at.count, at.leaf);
    if (!segments) return true;
    const inline = segments.map((g) => text.slice(g.from, g.to)).join("\n");
    const tokens = lexInline(inline);
    if (rawOf(tokens) !== inline) return true;
    const insides = MarkdownTextOps._syntaxInsides(tokens, 0);
    /** @purity pure */
    return offsets.some((offset) => {
      const o = MarkdownTextOps._inlineOffsetOf(segments, offset);
      return insides.some(({ start, end }) => o >= start && o < end);
    });
  }

  /**
   * Summary: The method shall return the insides of the parts of a text token that are written with more than one character (an escape, an entity), where the token starts at start.
   * @purity pure
   */
  static _textPartInsides(raw: string, start: number): Array<{ start: number; end: number }> {
    const insides: Array<{ start: number; end: number }> = [];
    let from = start;
    for (const part of InlineRuns.textParts(raw)) {
      const to = from + part.length;
      if (part.length > 1) insides.push({ start: from + 1, end: to });
      from = to;
    }
    return insides;
  }

  /**
   * Summary: The method shall return the ranges [start, end) of the offsets a line break must not go to: the inside of a token kept whole, and the inside of the markers of emphasis and of the brackets of a link.
   * @purity pure
   */
  static _syntaxInsides(tokens: Tok[], start: number): Array<{ start: number; end: number }> {
    const insides: Array<{ start: number; end: number }> = [];
    let pos = start;
    for (const token of tokens) {
      const from = pos;
      const to = pos + token.raw.length;
      pos = to;
      if (token.type === "text") {
        for (const inside of MarkdownTextOps._textPartInsides(token.raw, from)) insides.push(inside);
        continue;
      }
      const inner = MarkdownTextOps._innerRangeOf(token);
      if (inner) {
        // Why: A break right before the inner text is after the opening marker's first character, so it is inside the marker too.
        insides.push({ start: from + 1, end: from + inner.from + 1 }, { start: from + inner.to, end: to });
        for (const inside of MarkdownTextOps._syntaxInsides(token.tokens as Tok[], from + inner.from)) insides.push(inside);
        continue;
      }
      insides.push({ start: from + 1, end: to });
    }
    return insides;
  }

  /**
   * Spec: INV-69.
   * Summary: The method shall return whether the offset o of an inline range is inside a link's destination or label (after the "]" of its text), or inside a piece kept whole (a code span, an inline HTML tag, an image, inline math, an escape, an entity), at any depth, for the Ctrl+V link (owner ruling F-R3).
   * @purity pure
   */
  static _isInsideLinkSyntax(tokens: Tok[], start: number, o: number): boolean {
    let pos = start;
    for (const token of tokens) {
      const from = pos;
      const to = pos + token.raw.length;
      pos = to;
      if (!(from < o && o < to)) continue;
      if (token.type === "text") return MarkdownTextOps._isInsideTextPart(token.raw, o - from);
      if (!["link", "strong", "em", "del"].includes(token.type)) return true; // Why: Any other token is kept whole, so every offset inside it counts as inside.
      const inner = MarkdownTextOps._innerRangeOf(token);
      if (!inner) {
        if (token.type !== "link") return true;
        // Why: A text with \[ \] (InlineRuns.linkOf maps it) has the destination after its "]", so o is compared with the end of the mapped text.
        if (token.raw.startsWith("[")) {
          const link = InlineRuns.linkOf(token as LinkToken);
          return !link || o > from + 1 + link.innerSrc.length;
        }
        return false; // Why: A bare URL or an autolink has its text as characters (the brackets are at its edges).
      }
      if (token.type === "link" && o > from + inner.to) return true;
      // Why: On the markers of emphasis, formatRange takes the emphasis as it is.
      if (o < from + inner.from || o > from + inner.to) return false;
      return MarkdownTextOps._isInsideLinkSyntax(token.tokens as Tok[], from + inner.from, o);
    }
    return false;
  }

  /**
   * Why: Owner ruling F-R1 for a new link at the caret: the offset o is inside any token but plain text and the text between the markers of emphasis (a link, a code span, an HTML tag, an image, math, an escape, an entity, or the markers themselves).
   * @purity pure
   */
  static _isInsideInlineToken(tokens: Tok[], start: number, o: number): boolean {
    let pos = start;
    for (const token of tokens) {
      const from = pos;
      const to = pos + token.raw.length;
      pos = to;
      if (!(from < o && o < to)) continue;
      if (token.type === "text") return MarkdownTextOps._isInsideTextPart(token.raw, o - from);
      if (!["strong", "em", "del"].includes(token.type)) return true;
      const inner = MarkdownTextOps._innerRangeOf(token);
      const isBetweenMarkers = inner && o >= from + inner.from && o <= from + inner.to;
      if (!isBetweenMarkers) return true;
      return MarkdownTextOps._isInsideInlineToken(token.tokens as Tok[], from + inner.from, o);
    }
    return false;
  }

  /**
   * Summary: The method shall return whether the offset k of a text token's source is inside one of its parts (an entity reference kept whole).
   * @purity pure
   */
  static _isInsideTextPart(raw: string, k: number): boolean {
    let p = 0;
    for (const part of InlineRuns.textParts(raw)) {
      if (p < k && k < p + part.length) return true;
      p += part.length;
    }
    return false;
  }

  /**
   * Summary: The method shall return the source span {from, to} of the link the caret at o is on (inside its source, or on its text's edges; inside emphasis too), or null when none.
   * @purity pure
   */
  static _linkAt(tokens: Tok[], start: number, o: number): { from: number; to: number } | null {
    let pos = start;
    for (const token of tokens) {
      const from = pos;
      const to = pos + token.raw.length;
      pos = to;
      if (o < from || o > to) continue;
      if (token.type === "link") {
        const link = InlineRuns.linkOf(token as LinkToken);
        const textFrom = from + (link ? link.innerFrom : 0);
        const textTo = link ? textFrom + link.innerSrc.length : to;
        const isInsideLink = from < o && o < to;
        const isAtLinkText = link && textFrom <= o && o <= textTo;
        if (isInsideLink || isAtLinkText) return { from, to };
        continue;
      }
      const inner = token.type === "link" ? null : MarkdownTextOps._innerRangeOf(token);
      const found = inner ? MarkdownTextOps._linkAt(token.tokens as Tok[], from + inner.from, o) : null;
      if (found) return found;
    }
    return null;
  }

  /**
   * Summary: The method shall return where the child tokens of emphasis or a bracketed link are in its source ({from, to}, relative), or null for a token kept whole.
   * @purity pure
   */
  static _innerRangeOf(token: Tok): { from: number; to: number } | null {
    if (!token.tokens || !["strong", "em", "del", "link"].includes(token.type)) return null;
    const inner = rawOf(token.tokens);
    if (token.type === "link") {
      if (!token.raw.startsWith("[") || token.raw.slice(1, 1 + inner.length) !== inner) return null;
      return { from: 1, to: 1 + inner.length };
    }
    const d = (token.raw.length - inner.length) / 2;
    const isBetweenMarkers = Number.isInteger(d) && d > 0 && token.raw.slice(d, token.raw.length - d) === inner;
    if (!isBetweenMarkers) return null;
    return { from: d, to: d + inner.length };
  }

  /**
   * Spec: INV-67 (6).
   * Summary: The method shall return the inline range that holds [selStart, selEnd): {segments: [{from, to}] (its text, one per line, without the list / quote marks), s, e (the selection moved off the marks, a newline at either end left out), isInTableCell}.
   * Summary: The method shall return null when the selection is empty (unless allowEmpty, for a caret) or not in one paragraph, heading or table cell.
   * @purity pure
   */
  static _inlineRangeAt(
    text: string,
    selStart: number,
    selEnd: number,
    leafTableOf: LeafTableReader,
    allowEmpty = false,
  ): InlineRange | null {
    let s = MarkdownTextOps._clamp(Math.min(selStart, selEnd), text);
    let e = MarkdownTextOps._clamp(Math.max(selStart, selEnd), text);
    if (e > s && text[e - 1] === "\n") e--;
    if (e > s && text[s] === "\n") s++;
    if (allowEmpty ? s > e : s >= e) return null;
    const table = leafTableOf(text);
    if (!table) return null;
    const { info, lines, starts } = table;
    const ls = MarkdownTextOps._findLineIndex(starts, s);
    const le = MarkdownTextOps._findLineIndex(starts, e);
    const a = info[ls];
    const leaf = a?.leaf;
    const isInOneText = a && leaf && info[le]?.leaf === leaf && INLINE_LEAVES.has(leaf.type);
    if (!isInOneText) return null;
    const first = ls - a.index;
    let segments: Seg[] | null;
    if (leaf.type === "table") {
      if (ls !== le || a.index === 1) return null;
      segments = MarkdownTextOps._cellSegment(lines[ls], starts[ls], a.prefix, s, e);
    } else if (leaf.type === "heading") {
      segments = MarkdownTextOps._headingSegments(lines, starts, info, first, a);
    } else {
      segments = MarkdownTextOps._leafSegments(lines, starts, info, first, a.count, leaf);
    }
    if (!segments || segments.length === 0) return null;
    // Why: A selection end on the marks of a line moves to the text next to it, so the range holds text only.
    const into = segments.find((g) => g.to >= s);
    const outOf = [...segments].reverse().find((g) => g.from <= e);
    if (!into || !outOf) return null;
    s = Math.max(s, into.from);
    e = Math.min(e, outOf.to);
    if (allowEmpty ? s > e : s >= e) return null;
    return { segments, s, e, isInTableCell: leaf.type === "table" };
  }

  /** @purity pure */
  static _leafSegments(
    lines: string[],
    starts: number[],
    info: Array<LeafInfo | null>,
    first: number,
    count: number,
    leaf: Tok | null,
  ): Seg[] | null {
    const out: Seg[] = [];
    for (const n of indexRange(first, first + count)) {
      if (info[n]?.leaf !== leaf) return null;
      out.push({ from: starts[n] + (info[n] as LeafInfo).prefix, to: starts[n] + lines[n].length });
    }
    return out;
  }

  /** @purity pure */
  static _headingSegments(
    lines: string[],
    starts: number[],
    info: Array<LeafInfo | null>,
    first: number,
    at: LeafInfo,
  ): Seg[] | null {
    if (at.count > 1) return MarkdownTextOps._leafSegments(lines, starts, info, first, at.count - 1, at.leaf);
    const line = lines[first].slice(at.prefix);
    const open = /^ {0,3}#{1,6}(?=[ \t]|$)[ \t]*/.exec(line);
    if (!open) return null;
    const rest = line.slice(open[0].length);
    const body = trimTrailingRun(withoutClosingHashes(rest), BLANKS);
    const from = starts[first] + at.prefix + open[0].length;
    return [{ from, to: from + body.length }];
  }

  /**
   * Summary: The method shall return the cell of a table line that holds [s, e), without the spaces and tabs around its text, or null across cells.
   * @purity pure
   */
  static _cellSegment(line: string, lineStart: number, prefix: number, s: number, e: number): Seg[] | null {
    const content = line.slice(prefix);
    const base = lineStart + prefix;
    const pipes = MarkdownTextOps._pipePositions(content);
    /** @purity pure */
    const cellOf = (offset: number): [number, number] => {
      const c = offset - base;
      const left = pipes.filter((p) => p < c).pop();
      const right = pipes.find((p) => p >= c);
      return [left === undefined ? 0 : left + 1, right === undefined ? content.length : right];
    };
    const [from, to] = cellOf(s);
    const [from2, to2] = cellOf(e);
    if (from !== from2 || to !== to2) return null;
    const cell = content.slice(from, to);
    const lead = cell.length - cell.replace(/^[ \t]+/, "").length;
    const trail = trailingRunLength(cell, BLANKS);
    return [{ from: base + from + lead, to: base + to - trail }];
  }

  /** @purity pure */
  static _inlineOffsetOf(segments: Seg[], offset: number): number {
    let base = 0;
    for (const g of segments) {
      if (offset <= g.to) return base + Math.max(0, offset - g.from);
      base += g.to - g.from + 1;
    }
    return base - 1;
  }

  /**
   * Spec: INV-67 (2), INV-67 (7).
   * Summary: The region shall hold the token groups (_tokenGroups) of the picked runs, and the group right before or after them when the run next to them has the format being put on, so that the two merge.
   * Summary: With neighbours "sameFormat", the method shall take a neighbour that has the format also when the format comes off, and with "anyEmphasis" one with bold, italics or a strikethrough.
   * @purity pure
   */
  static _regionToRewrite(
    tokens: Tok[],
    runs: Run[],
    picked: { from: number; to: number },
    colors: string[],
    op: InlineOp,
    neighbours: "merging" | "sameFormat" | "anyEmphasis",
  ): Region {
    const groupStart = MarkdownTextOps._tokenGroups(tokens, colors);
    const groupEnd = MarkdownTextOps._tokenGroupEnds(groupStart);
    // Why: Bold / Italic merge only when they go on (not every selected character has them already); a color only when it is set.
    const shown = runs.slice(picked.from, picked.to).filter((r) => !InlineRuns.isBlank(r));
    const turnsOn = op.kind === "color" ? Boolean(op.value) : !shown.every((r) => r.marks[op.kind as keyof InlineMarks]);
    /** @purity pure */
    const isMergeable = (run: Run) => {
      if (op.kind === "link" || op.kind === "unlink") return false; // Why: A link is not merged with its neighbours, so each link keeps its own notation.
      const hasEmphasis = run.marks.strong || run.marks.em || run.marks.del;
      if (neighbours === "anyEmphasis" && hasEmphasis) return true;
      if (!turnsOn && neighbours === "merging") return false;
      const hasSameColor = op.value && run.marks.color && run.marks.color.toLowerCase() === op.value.toLowerCase();
      if (op.kind === "color") return Boolean(hasSameColor);
      return Boolean(run.marks[op.kind]);
    };
    let start = groupStart[runs[picked.from].top];
    let end = groupEnd[runs[picked.to - 1].top];
    const before = runs[picked.from - 1];
    const after = runs[picked.to];
    const isMergedWithBefore = before && before.top < start && isMergeable(before);
    if (isMergedWithBefore) start = groupStart[before.top];
    const isMergedWithAfter = after && after.top >= end && isMergeable(after);
    if (isMergedWithAfter) end = groupEnd[after.top];
    const from = endOfRun(runs, 0, (run) => run.top < start);
    const to = endOfRun(runs, from, (run) => run.top < end);
    const srcFrom = rawOf(tokens.slice(0, start)).length;
    const srcTo = srcFrom + rawOf(tokens.slice(start, end)).length;
    return { from, to, srcFrom, srcTo };
  }

  /**
   * Summary: The method shall return, for each top-level token, the index of the first token of its group, where the tokens from a palette color span's opening tag to its closing tag are one group.
   * @purity pure
   */
  static _tokenGroups(tokens: Tok[], colors: string[]): number[] {
    const groupStart = tokens.map((_, k) => k);
    const stack: { k: number; color: boolean }[] = [];
    const palette = colors.map((c) => c.toLowerCase());
    for (const [k, t] of tokens.entries()) {
      if (t.type !== "html") continue;
      if (SPAN_CLOSE.test(t.raw)) {
        const open = stack.pop();
        if (open?.color) groupStart.fill(groupStart[open.k], open.k, k + 1);
      } else if (SPAN_OPEN.test(t.raw)) {
        const color = COLOR_OPEN.exec(t.raw);
        stack.push({ k, color: Boolean(color && palette.includes(color[1].toLowerCase())) });
      }
    }
    return groupStart;
  }

  /**
   * Summary: The method shall return, for each top-level token, the index after the last token of its group, so the group is [groupStart[k], end).
   * @purity pure
   * @param groupStart - _tokenGroups
   */
  static _tokenGroupEnds(groupStart: number[]): number[] {
    const endOf: number[] = [];
    for (const [k, start] of groupStart.entries()) endOf[start] = k + 1;
    return groupStart.map((start) => endOf[start]);
  }

  /**
   * Summary: The method shall put an inline range's new text back into its lines (the list / quote marks between them stay), map the selection to the new text, and return null when the line count changed.
   * @purity pure
   */
  static _writeInline(
    text: string,
    segments: Seg[],
    next: string,
    selFrom: number,
    selTo: number,
  ): TextEdit | null {
    const pieces = next.split("\n");
    if (pieces.length !== segments.length) return null;
    let out = "";
    let last = 0;
    const newStarts: number[] = [];
    for (const [k, segment] of segments.entries()) {
      out += text.slice(last, segment.from);
      newStarts.push(out.length);
      out += pieces[k];
      last = segment.to;
    }
    out += text.slice(last);
    /** @purity pure */
    const toText = (o: number) => {
      let base = 0;
      for (const [k, piece] of pieces.entries()) {
        if (o <= base + piece.length) return newStarts[k] + (o - base);
        base += piece.length + 1;
      }
      return out.length;
    };
    return { text: out, selStart: toText(selFrom), selEnd: toText(selTo) };
  }

  /**
   * Spec: INV-71 (6).
   * Summary: The method shall remove the line end spaces of the lines in group when that changes neither the line breaks nor what the tokens hold, and, when removing them all does change one of the two, tries each half on its own (down to single lines) while the number of lexings is under STRIP_MAX_LEXES.
   * @purity pure
   * @param state - updated in place (the caller's working value)
   */
  static _stripBreaksOfGroup(
    state: StripState,
    group: number[],
    lexFull: Lexer,
    walkTokens: (tokens: Tok[], fn: (token: Tok) => void) => void,
  ) {
    if (group.length === 0 || state.lexes >= STRIP_MAX_LEXES) return;
    state.lexes++;
    const lines = state.text.split("\n");
    for (const n of group) lines[n] = trimTrailingRun(lines[n], " ");
    const next = lines.join("\n");
    const shape = MarkdownTextOps._tokenShape(lexFull(next), walkTokens);
    // Why: The kind of each break counts too: a backslash before the spaces must not become a backslash break.
    const same =
      shape.breaks === state.shape.breaks && shape.spaceBreaks === state.shape.spaceBreaks && shape.signature === state.shape.signature;
    if (same) {
      state.text = next;
      state.shape = shape;
      return;
    }
    if (group.length === 1) return;
    const half = Math.ceil(group.length / 2);
    MarkdownTextOps._stripBreaksOfGroup(state, group.slice(0, half), lexFull, walkTokens);
    MarkdownTextOps._stripBreaksOfGroup(state, group.slice(half), lexFull, walkTokens);
  }

  /**
   * Spec: INV-71 (6).
   * @purity pure
   */
  static _tokenShape(tokens: Tok[], walkTokens: (tokens: Tok[], fn: (token: Tok) => void) => void): TokenShape {
    let breaks = 0;
    let spaceBreaks = 0;
    const entries: Array<Array<string | number | boolean>> = [];
    /** @purity pure */
    walkTokens(tokens, (token) => {
      if (token.type === "br") {
        breaks++;
        if (token.raw.startsWith(" ")) spaceBreaks++;
      }
      if (token.type === "text" || token.type === "space") return;
      const entry: Array<string | number | boolean> = [token.type];
      for (const [key, value] of Object.entries(token)) {
        const isLeftOut = key === "raw" || key === "type" || key === "tokens";
        if (isLeftOut) continue;
        if (key === "text" && Array.isArray(token.tokens)) continue;
        const isPlainValue = typeof value === "string" || typeof value === "number" || typeof value === "boolean";
        if (isPlainValue) entry.push(key, value);
      }
      entries.push(entry);
    });
    return { breaks, spaceBreaks, signature: JSON.stringify(entries) };
  }

  // Section: semi-pure-immutable

  /**
   * Spec: INV-71, INV-70, INV-73 (5).
   * Summary: The method shall tell whether a block editor of this type takes the line break mark on Enter, its line end marks and the clean-up on commit, where null is an editor with no type (a gap editor, the empty block of an empty document), whose type the typed text decides.
   * Why: insertHardBreak lexes the text itself, so code, HTML and math lines keep the browser's newline and their spaces
   * @purity semi-pure-immutable
   */
  static canHoldHardBreaks(blockType: string | null): boolean {
    return blockType === null || HARD_BREAK_TYPES.has(blockType);
  }
}

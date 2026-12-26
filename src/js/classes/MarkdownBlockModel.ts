import BlockDiff from "./BlockDiff.ts";
import MarkdownTextOps from "./MarkdownTextOps.ts";
import { sizeBefore, walkWhile, firstIndexIn } from "../ranges.ts";
import { trailingRun, trimTrailingRun } from "../textTransforms.ts";
import type { DocumentToken, DocumentTokens, LinkDefinitions } from "../documentTokens.ts";

/** Summary: The type shall be a block before it gets an id. */
type RawBlock = { type: string; raw: string; separatorAfter: string };

/** Summary: The type shall hold one block of a model: its id, the marked token type, the raw text and the blank lines that follow it. */
export type MarkdownBlock = { id: number; type: string; raw: string; separatorAfter: string };

/** Summary: The type shall hold the reference link definitions (marked tokens.links). */
export type BlockLinks = LinkDefinitions;

/** Summary: The function shall be marked.lexer, which gives the top-level tokens of a text, with links. */
export type BlockLexer = (src: string) => DocumentTokens;

/**
 * Summary: The type shall hold the result of a change of a model, where body is the body of the new model.
 * Why: The change was made from that body, so nobody joins it again; body is left out when the change made none (nothing changed, or an Undo).
 */
export type BlockChange = { model: MarkdownBlockModel; body?: string; isChanged: boolean; anchorBlockId: number | null };

export type TableReplacePlan = BlockChange & { isIdKept: boolean };

/** Summary: insertedBlockId shall be the first inserted block and lastInsertedBlockId the last one (the same block when raw holds one block). */
export type BlockInsertChange = BlockChange & { insertedBlockId: number | null; lastInsertedBlockId: number | null };

// Spec: INV-41.
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);
const TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9-]*)\b[^>]*?(\/?)>/g;
const COMMENT_RE = /<!--[\s\S]*?(?:-->|$)/g;

// Spec: INV-41 (5).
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
 * Spec: INV-41 (5).
 * Summary: The function shall return, for each token that leaves a <details> open, the index of the later token that closes it (the outermost one where it leaves more than one open), and for each paragraph how many more it opens for a later token than it closes for an earlier one.
 * Why: A heading is not looked into, because its end closes a <details> in it.
 * @purity pure
 */
function pairDetails(tokens: DocumentToken[]): { ends: Map<number, number>; balances: Map<number, number> } {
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

/** @purity pure */
function tagBalance(raw: string): number {
  const text = raw.replace(COMMENT_RE, "");
  // Why: A tag ends at a ">", so the text after the last ">" holds none. Leaving it out keeps TAG_RE linear: from each "<" there, [^>]*? read the rest of the text and then failed (quadratic in a long text of "<" without ">"). The tags found are the same.
  const tags = text.slice(0, text.lastIndexOf(">") + 1);
  let depth = 0;
  for (const m of tags.matchAll(TAG_RE)) {
    const [, closing, name, selfClosing] = m;
    if (selfClosing || VOID_ELEMENTS.has(name.toLowerCase())) continue;
    depth += closing ? -1 : 1;
  }
  return depth;
}

/**
 * Spec: INV-41.
 * Summary: The function shall merge an html token whose tags are not closed with the following tokens until they are, merge a paragraph that leaves a <details> open with the following tokens up to the one that closes it (none when nothing closes it), and turn space tokens into the separator after the previous block (or the leading text).
 * @purity pure
 * @param tokens - marked.lexer() output
 */
function tokensToBlocks(tokens: DocumentToken[]): { leading: string; blocks: RawBlock[] } {
  let leading = "";
  const blocks: RawBlock[] = [];
  const { ends: detailsEnds, balances: detailsBalances } = pairDetails(tokens);
  let depth = 0; // Summary: The variable shall count the tags that the last block, begun by an html token, still leaves open.
  let detailsEnd = -1; // Summary: The variable shall hold the index of the last token of a block begun by a paragraph that leaves a <details> open.
  for (const [i, t] of tokens.entries()) {
    const block = blocks[blocks.length - 1];
    if (i <= detailsEnd) {
      block.raw += t.raw;
      detailsEnd = Math.max(detailsEnd, detailsEnds.get(i) ?? -1);
    } else if (depth > 0) {
      block.raw += t.raw;
      depth += t.type === "html" ? tagBalance(t.raw) : (detailsBalances.get(i) ?? 0);
    } else if (t.type !== "space") {
      if (t.type === "paragraph") detailsEnd = detailsEnds.get(i) ?? -1;
      blocks.push({ type: detailsEnd > i ? "html" : t.type, raw: t.raw, separatorAfter: "" });
      if (t.type === "html") depth = tagBalance(t.raw);
    } else if (block) block.separatorAfter += t.raw;
    else leading += t.raw;
  }
  const last = tokens[tokens.length - 1];
  if (depth > 0 && last.type === "space") {
    // Why: When an html block is never closed, the blank lines merged in at its end belong to the separator.
    const block = blocks[blocks.length - 1];
    block.raw = block.raw.slice(0, block.raw.length - last.raw.length);
    block.separatorAfter = last.raw;
  }
  return { leading, blocks };
}

/**
 * Summary: The function shall return the longest form of a token raw that the body has at pos (the raw itself, or the raw without trailing newlines that are not in the body), or null if none.
 * @purity pure
 */
function rawAt(body: string, pos: number, raw: string): string | null {
  let candidate = raw;
  while (candidate.length > 0) {
    if (body.startsWith(candidate, pos)) return candidate;
    if (!candidate.endsWith("\n")) return null;
    candidate = candidate.slice(0, -1);
  }
  return null;
}

// Why: A skipped definition ends at the next blank line at the latest (a title cannot contain one), so its gap is lexed on its own from a window up to that blank line; a window longer than this is not used.
const GAP_WINDOW_MAX = 4096;

/**
 * Summary: The function shall return the first token of a short window of the body (up to and including the next blank line), lexed on its own, when it is a reference definition or a blank, else null.
 * @purity pure
 */
function gapToken(body: string, pos: number, lexer: BlockLexer): DocumentToken | null {
  const blank = body.slice(pos, pos + GAP_WINDOW_MAX).indexOf("\n\n");
  if (blank < 0 && pos + GAP_WINDOW_MAX < body.length) return null;
  const end = blank < 0 ? body.length : pos + blank + 2;
  const first = lexer(body.slice(pos, end))[0];
  const isGap = first && (first.type === "def" || first.type === "space");
  if (!isGap) return null;
  const raw = rawAt(body, pos, first.raw);
  return raw === null ? null : { ...first, raw };
}

/**
 * Summary: The function shall line up the tokens of one lexing (part, lexed from start) with the body, filling each gap that marked left with gap tokens and going on with the tokens of part after it, and stop where a gap cannot be filled that way.
 * @purity pure
 */
function alignTokensToBody(body: string, start: number, part: DocumentTokens, lexer: BlockLexer): { tokens: DocumentToken[]; pos: number } {
  const tokens: DocumentToken[] = [];
  /** @purity non-pure */
  const fillGapAt = (at: number): number => {
    const filler = gapToken(body, at, lexer);
    if (!filler) return at;
    tokens.push(filler);
    return at + filler.raw.length;
  };
  let pos = start;
  for (const token of part) {
    pos = walkWhile(pos, body.length, (at) => (rawAt(body, at, token.raw) === null ? fillGapAt(at) : at));
    const raw = rawAt(body, pos, token.raw);
    if (raw === null) return { tokens, pos };
    tokens.push(raw === token.raw ? token : { ...token, raw });
    pos += raw.length;
  }
  return { tokens, pos: walkWhile(pos, body.length, fillGapAt) };
}

/**
 * Spec: INV-41.
 * Summary: The function shall return tokens whose raws join back to the body, or null when no such tokens were found.
 * Why: marked skips a reference definition whose label is already defined (case-insensitive) and adds the newline after it to a neighbouring token, so the raws no longer cover the body.
 * Why: Each such gap is lexed on its own from a short window and becomes a token of its own (one per skipped definition, as marked gives one token per definition), so the body is lexed about once (R5 Algorithms and Data Structures); only where a gap cannot be filled that way is the rest of the body lexed again.
 * Why: The first definition of a label wins in links, as in one parse of the whole body.
 * @purity pure
 */
function lexAligned(body: string, lexer: BlockLexer): { tokens: DocumentToken[]; links: BlockLinks } | null {
  let tokens: DocumentToken[] = [];
  const links: BlockLinks = {};
  /** @purity non-pure */
  const end = walkWhile(0, body.length, (at) => {
    const part = lexer(body.slice(at));
    for (const [label, link] of Object.entries(part.links || {})) {
      if (!(label in links)) links[label] = link;
    }
    const aligned = alignTokensToBody(body, at, part, lexer);
    tokens = tokens.concat(aligned.tokens);
    return aligned.pos;
  });
  return end < body.length ? null : { tokens, links };
}

/**
 * Spec: INV-41.
 * Why: If the blocks cannot reproduce the body (or the lexer throws), the whole body becomes one block, so the body is never rewritten.
 * @purity pure
 */
function splitBody(
  body: string,
  lexer: BlockLexer,
): { leading: string; blocks: RawBlock[]; links: BlockLinks; isWholeDocument: boolean } {
  let aligned = null;
  try {
    aligned = lexAligned(body, lexer);
  } catch {
    aligned = null;
  }
  if (aligned) {
    const { leading, blocks } = tokensToBlocks(aligned.tokens);
    const joined = leading + blocks.map((b) => b.raw + b.separatorAfter).join("");
    if (joined === body) return { leading, blocks, links: aligned.links, isWholeDocument: false };
  }
  const whole = body === "" ? [] : [{ type: "document", raw: body, separatorAfter: "" }];
  return { leading: "", blocks: whole, links: aligned ? aligned.links : {}, isWholeDocument: body !== "" };
}

/** @purity pure */
function freezeLinks(links: BlockLinks): BlockLinks {
  if (links && Object.isFrozen(links)) return links; // Why: A model's own (frozen) copy needs no new copy.
  const copy: BlockLinks = {};
  // Why: The lexer's strings may be cut from the whole body, so ownString gives each its own copy.
  for (const [label, link] of Object.entries(links || {})) {
    copy[ownString(label)] = Object.freeze({ href: ownString(link.href), title: ownString(link.title) });
  }
  return Object.freeze(copy);
}

/**
 * Spec: INV-48.
 * Why: The frozen links of a model are returned when fresh lexer links say the same, so the models of the undo record share one value.
 * @purity pure
 * @param kept - a model's frozen links
 * @param fresh - marked tokens.links
 */
function keptOrFreshLinks(kept: BlockLinks, fresh: BlockLinks): BlockLinks {
  const keys = Object.keys(fresh || {});
  if (keys.length !== Object.keys(kept).length) return fresh;
  for (const key of keys) {
    const a = kept[key];
    const b = fresh[key];
    const isSameLink = a && a.href === b.href && a.title === b.title;
    if (!isSameLink) return fresh;
  }
  return kept;
}

// Why: Below this length an engine copies a substring anyway (V8: 13), so a shorter string needs no own copy.
const SHORT_STRING = 16;

/**
 * Spec: INV-48.
 * Why: A raw cut from a new 1 MB body may be a view on that body, and the undo record keeps 30 models, so each would keep its own body alive without a string of its own.
 * @purity pure
 */
function ownString<T>(s: T): T {
  return typeof s !== "string" || s.length < SHORT_STRING ? s : JSON.parse(JSON.stringify(s));
}

/**
 * Spec: 5.14.2, INV-41, INV-48.
 */
export default class MarkdownBlockModel {
  declare _leading: string;
  declare _blocks: readonly Readonly<MarkdownBlock>[];
  declare _nextBlockId: number;
  declare links: BlockLinks;
  declare isWholeDocument: boolean;

  /**
   * @purity pure
   * @param leading - blank lines before the first block
   * @param links - reference link definitions (marked tokens.links)
   * @param isWholeDocument - the body could not be split (one block)
   */
  constructor(
    leading: string,
    blocks: ReadonlyArray<Readonly<MarkdownBlock>>,
    nextBlockId: number,
    links: BlockLinks,
    isWholeDocument = false,
  ) {
    this._leading = leading;
    // Spec: INV-48.
    // Why: A frozen block is a model's own and is shared as it is, because the undo record holds many models of mostly the same blocks.
    this._blocks = Object.freeze(blocks.map((b) => (Object.isFrozen(b) ? b : Object.freeze({ ...b }))));
    this._nextBlockId = nextBlockId;
    this.links = freezeLinks(links);
    this.isWholeDocument = isWholeDocument;
    Object.freeze(this);
  }

  /**
   * @purity pure
   * @param bodyText - LF body
   * @param lexer - marked.lexer
   */
  static fromBody(bodyText: string, lexer: BlockLexer, firstBlockId = 1): MarkdownBlockModel {
    const { leading, blocks, links, isWholeDocument } = splitBody(bodyText, lexer);
    let id = firstBlockId;
    const numbered = blocks.map((b) => ({ id: id++, ...b }));
    return new MarkdownBlockModel(leading, numbered, id, links, isWholeDocument);
  }

  /**
   * Why: The editor shows the raw without its trailing newlines, so replaceBlock() puts the original ones back.
   * @purity pure
   */
  static toEditableText(raw: string): string {
    return trimTrailingRun(raw, "\n");
  }

  /** @purity pure */
  getBlocks(): ReadonlyArray<Readonly<MarkdownBlock>> {
    return this._blocks;
  }

  /**
   * @purity pure
   * @returns the id the next new block will get
   */
  getNextBlockId(): number {
    return this._nextBlockId;
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall return a new value of this model, with the blocks shared, whose next id is at least n.
   * Why: Undo keeps the app-wide counter, so an id given later never repeats one given elsewhere.
   * Why: The value is new even when no id moves, because who waits for a render, and the undo record, tell one state of the document from another by its model.
   * @purity pure
   */
  withNextBlockId(n: number): MarkdownBlockModel {
    return new MarkdownBlockModel(this._leading, this._blocks, Math.max(n, this._nextBlockId), this.links, this.isWholeDocument);
  }

  /**
   * @purity pure
   * @returns index of the block, or -1
   */
  findIndexById(blockId: number): number {
    return this._blocks.findIndex((b) => b.id === blockId);
  }

  /**
   * Spec: INV-41, INV-51.
   * Why: Each call joins the text again, so who often asks for the current body reads MarkdownBody.getBody(), which keeps it.
   * @purity pure
   */
  toBody(): string {
    return this._leading + this._blocks.map((b) => b.raw + b.separatorAfter).join("");
  }

  /**
   * Why: The first character tells it, so the body is not joined for it.
   * @purity pure
   */
  startsWithBom(): boolean {
    return (this._leading || (this._blocks[0]?.raw ?? "")).charCodeAt(0) === 0xfeff;
  }

  /**
   * Spec: INV-46.
   * @purity pure
   */
  withBody(bodyText: string, lexer: BlockLexer, maxCells: number): BlockChange {
    const model = this._relex(bodyText, lexer, maxCells);
    const first = model._blocks[0];
    return { model, body: bodyText, isChanged: bodyText !== this.toBody(), anchorBlockId: first ? first.id : null };
  }

  /**
   * Summary: The method shall replace one block with the new text from its editor, keep the trailing newlines of the old raw, remove the block and its separator for an empty text, and return isChanged false (and this model) when the body would not change.
   * @purity pure
   * @param newRaw - editor text
   */
  replaceBlock(blockId: number, newRaw: string, lexer: BlockLexer, maxCells: number): BlockChange {
    const index = this.findIndexById(blockId);
    if (index < 0) return { model: this, isChanged: false, anchorBlockId: null };
    const { body, start, isChanged } = this._bodyReplacing(index, newRaw);
    if (!isChanged) return { model: this, isChanged: false, anchorBlockId: blockId };
    const model = this._relex(body, lexer, maxCells);
    return { model, body, isChanged: true, anchorBlockId: model._blockIdAt(start) };
  }

  /**
   * Spec: INV-42, INV-62, 11-c.
   * Summary: The method shall behave as replaceBlock() for a table block edited by cell or by a table operation, with isIdKept true when the new table block keeps the table's id.
   * Why: The guard of 11-c (canKeepTableId) reads the plan first and the commit then applies the same plan, so nothing is applied here.
   * @purity pure
   * @param newRaw - the table's new text
   */
  planTableReplace(blockId: number, newRaw: string, lexer: BlockLexer, maxCells: number): TableReplacePlan {
    const index = this.findIndexById(blockId);
    if (index < 0) return { model: this, isChanged: false, anchorBlockId: null, isIdKept: false };
    const { body, start, isChanged } = this._bodyReplacing(index, newRaw);
    if (!isChanged) return { model: this, isChanged: false, anchorBlockId: blockId, isIdKept: true };
    const local = this._localTableModel(index, newRaw, lexer);
    if (local) return { model: local, body, isChanged: true, anchorBlockId: blockId, isIdKept: true };
    const split = splitBody(body, lexer);
    const kept = this._keptTableBlocks(index, split.blocks);
    if (!kept) {
      const model = this._relex(body, lexer, maxCells);
      return { model, body, isChanged: true, anchorBlockId: model._blockIdAt(start), isIdKept: false };
    }
    const model = new MarkdownBlockModel(
      ownString(split.leading),
      this._sharedBlocks(kept),
      this._nextBlockId,
      keptOrFreshLinks(this.links, split.links),
      split.isWholeDocument,
    );
    return { model, body, isChanged: true, anchorBlockId: blockId, isIdKept: true };
  }

  /**
   * Spec: INV-52.
   * Summary: When blockId is null or unknown, the method shall insert at the end of the body.
   * @purity pure
   */
  insertAfter(blockId: number | null, raw: string, lexer: BlockLexer, maxCells: number): BlockInsertChange {
    const index = blockId === null ? -1 : this.findIndexById(blockId);
    const offset = index < 0 ? this._offsetOf(this._blocks.length) : this._endOf(index);
    return this.insertAt(offset, raw, lexer, maxCells);
  }

  /**
   * Spec: INV-52, INV-71 (6).
   * Summary: The method shall insert a block at a body offset (a line end; inside a block it cuts that block in two), taking removeBefore characters right before the offset in the same change, with the block at anchorOffset (the inserted block by default) as the anchor.
   * Why: removeBefore takes line end spaces that no longer break a line in the same change (INV-71 (6)).
   * @purity pure
   */
  insertAt(
    offset: number,
    raw: string,
    lexer: BlockLexer,
    maxCells: number,
    { anchorOffset = undefined, removeBefore = 0 }: { anchorOffset?: number; removeBefore?: number } = {},
  ): BlockInsertChange {
    const body = this.toBody();
    const at = offset - removeBefore;
    const edit = MarkdownTextOps.insertBlockText(body.slice(0, at) + body.slice(offset), at, raw);
    const model = this._relex(edit.text, lexer, maxCells);
    const insertedBlockId = model._blockIdAt(edit.selEnd - raw.length);
    const lastInsertedBlockId = raw === "" ? insertedBlockId : model._blockIdAt(edit.selEnd - 1);
    const anchorBlockId = anchorOffset === undefined ? insertedBlockId : model._blockIdAt(anchorOffset);
    return { model, body: edit.text, isChanged: true, anchorBlockId, insertedBlockId, lastInsertedBlockId };
  }

  /**
   * Spec: INV-74.
   * Summary: The method shall remove the blocks from firstId to lastId (both in the range) with their separators as one change, anchored at the block that now starts where the first removed block started, and return isChanged false and this model for unknown ids or lastId before firstId.
   * Why: The body is lexed again as for replaceBlock() with an empty text, so neighbours may join (two lists).
   * @purity pure
   */
  removeRange(firstId: number, lastId: number, lexer: BlockLexer, maxCells: number): BlockChange {
    const first = this.findIndexById(firstId);
    const last = this.findIndexById(lastId);
    if (first < 0 || last < first) return { model: this, isChanged: false, anchorBlockId: null };
    const start = this._offsetOf(first);
    const oldBody = this.toBody();
    const body = oldBody.slice(0, start) + oldBody.slice(this._endOf(last));
    const model = this._relex(body, lexer, maxCells);
    return { model, body, isChanged: true, anchorBlockId: model._blockIdAt(start) };
  }

  /**
   * Spec: INV-74.
   * Summary: The method shall return the body from the start of the first block to the end of the last block's raw, with the blank lines between as they are and without the trailing newlines of the last (as its editor shows it), or null for unknown ids or lastId before firstId.
   * @purity pure
   */
  rangeSource(firstId: number, lastId: number): string | null {
    const first = this.findIndexById(firstId);
    const last = this.findIndexById(lastId);
    if (first < 0 || last < first) return null;
    const end = this._offsetOf(last) + MarkdownBlockModel.toEditableText(this._blocks[last].raw).length;
    return this.toBody().slice(this._offsetOf(first), end);
  }

  /**
   * Spec: INV-73.
   * Summary: The method shall return the body offset where the next block starts after the given block (the end of the body after the last one), the offset after the leading blank lines for null, and the end for an unknown id.
   * @purity pure
   */
  gapOffset(afterBlockId: number | null): number {
    if (afterBlockId === null) return this._offsetOf(0);
    const index = this.findIndexById(afterBlockId);
    return index < 0 ? this._offsetOf(this._blocks.length) : this._endOf(index);
  }

  /**
   * Summary: The method shall return the last block for an offset after the end, or null when the model has no blocks.
   * @purity pure
   */
  blockIdAt(offset: number): number | null {
    return this._blockIdAt(offset);
  }

  /**
   * Spec: INV-46 (2).
   * Summary: The method shall return the block that stands now for block id of the model before: itself, or the one with offset in its text, or, when that text is gone, the next one, or the last.
   * @param offset - where the text of the block, or a part of it, is in this body
   * @purity pure
   */
  blockIdAfterChange(id: number | null, offset: number): number | null {
    if (this.findIndexById(id as number) >= 0) return id;
    let start = this._leading.length;
    for (const b of this._blocks) {
      if (offset <= start + MarkdownBlockModel.toEditableText(b.raw).length) return b.id;
      start += b.raw.length + b.separatorAfter.length;
    }
    return this._blocks.at(-1)?.id ?? null;
  }

  /** @purity pure */
  startOffsetOf(blockId: number): number {
    const index = this.findIndexById(blockId);
    return index < 0 ? -1 : this._offsetOf(index);
  }

  // Section: internals

  /**
   * Summary: The method shall return the body with block index's raw replaced by an editor text (its trailing newlines kept; an empty text removes the block and its separator), start, the block's offset, and whether the body changes.
   * @purity pure
   */
  _bodyReplacing(index: number, newRaw: string): { body: string; start: number; isChanged: boolean } {
    const block = this._blocks[index];
    const start = this._offsetOf(index);
    const text = MarkdownBlockModel.toEditableText(newRaw);
    const oldBody = this.toBody();
    const isGone = text === "";
    const raw = isGone ? "" : text + trailingRun(block.raw, "\n");
    const end = start + block.raw.length + (isGone ? block.separatorAfter.length : 0);
    const body = oldBody.slice(0, start) + raw + oldBody.slice(end);
    return { body, start, isChanged: body !== oldBody };
  }

  /**
   * Spec: INV-51.
   * Summary: The method shall return the model of planTableReplace() without lexing the whole body when the table starts after a blank line (or at the start) and its new text lexed alone is one table block and nothing else, else null.
   * Why: In that case the whole body would split the same way: a table's text decides neither where the block before it ends nor where it ends (the line after it does, and that line does not change), and it holds no reference definition, so the blocks, the definitions and the ids stay and only the table's raw changes.
   * @purity pure
   * @param index - a table block
   * @param newRaw - its editor text
   */
  _localTableModel(index: number, newRaw: string, lexer: BlockLexer): MarkdownBlockModel | null {
    const block = this._blocks[index];
    const text = MarkdownBlockModel.toEditableText(newRaw);
    if (block.type !== "table" || text === "") return null;
    const before = index === 0 ? this._leading : this._blocks[index - 1].raw + this._blocks[index - 1].separatorAfter;
    if (index > 0 && !/\n[ \t]*\n$/.test(before)) return null;
    const raw = text + trailingRun(block.raw, "\n");
    let split;
    try {
      split = splitBody(raw, lexer);
    } catch {
      return null;
    }
    const only = split.blocks[0];
    const isStillOneTable = split.leading === "" && split.blocks.length === 1 && only.type === "table" && only.raw === raw;
    if (!isStillOneTable) return null;
    if (Object.keys(split.links).length > 0) return null;
    const blocks = this._blocks.map((b, i) => (i === index ? { ...b, raw } : b));
    return new MarkdownBlockModel(this._leading, blocks, this._nextBlockId, this.links, this.isWholeDocument);
  }

  /**
   * Summary: The method shall return the new blocks numbered with the old ids when the only difference is block index (a table) against one new table block, else null.
   * @purity pure
   * @param blocks - the new blocks
   */
  _keptTableBlocks(index: number, blocks: RawBlock[]): MarkdownBlock[] | null {
    const old = this._blocks;
    // Why: One block became one block, so every block keeps its index.
    if (blocks.length !== old.length || blocks[index].type !== "table") return null;
    if (blocks.some((b, i) => (b.raw === old[i].raw) === (i === index))) return null;
    return blocks.map((b, i) => ({ id: old[i].id, ...b }));
  }

  /**
   * @purity pure
   * @param index - the number of blocks stands for the end of the body
   * @returns the body offset where block index starts, so the block and its separator are [_offsetOf(index), _endOf(index))
   */
  _offsetOf(index: number): number {
    return this._leading.length + sizeBefore(this._blocks, index, ({ raw, separatorAfter }) => raw.length + separatorAfter.length);
  }

  /**
   * @purity pure
   * @returns the body offset after block index and its separator, where the next block starts
   */
  _endOf(index: number): number {
    const { raw, separatorAfter } = this._blocks[index];
    return this._offsetOf(index) + raw.length + separatorAfter.length;
  }

  /** @purity pure */
  _blockIdAt(offset: number): number | null {
    if (this._blocks.length === 0) return null;
    let pos = this._leading.length;
    for (const b of this._blocks) {
      const end = pos + b.raw.length + b.separatorAfter.length;
      if (offset < end) return b.id;
      pos = end;
    }
    return this._blocks[this._blocks.length - 1].id;
  }

  /** @purity pure */
  _relex(bodyText: string, lexer: BlockLexer, maxCells: number): MarkdownBlockModel {
    const { leading, blocks, links, isWholeDocument } = splitBody(bodyText, lexer);
    const matches = BlockDiff.diffBlocks(this._blocks, blocks, maxCells);
    const keep = new Map(matches.map((m) => [m.newIndex, this._blocks[m.oldIndex].id]));
    let next = this._nextBlockId;
    const numbered = blocks.map((b, i) => ({ id: keep.has(i) ? (keep.get(i) as number) : next++, ...b }));
    return new MarkdownBlockModel(ownString(leading), this._sharedBlocks(numbered), next, keptOrFreshLinks(this.links, links), isWholeDocument);
  }

  /**
   * Spec: INV-48.
   * Why: A block equal to this model's block of the same id is that very (frozen) block, and the raw of any other block is its own string (ownString), so the new body is not kept by it.
   * @purity pure
   */
  _sharedBlocks(numbered: ReadonlyArray<Readonly<MarkdownBlock>>): Readonly<MarkdownBlock>[] {
    const old = new Map(this._blocks.map((b) => [b.id, b]));
    /** @purity pure */
    return numbered.map((b) => {
      const same = old.get(b.id);
      const isUnchanged = same && same.raw === b.raw && same.type === b.type && same.separatorAfter === b.separatorAfter;
      if (isUnchanged) return same;
      return { ...b, raw: ownString(b.raw), separatorAfter: ownString(b.separatorAfter) };
    });
  }
}

/**
 * Spec: INV-41.
 * Summary: The function shall return "link" for a reference definition, "html" for HTML that shows nothing (only whitespace or comments after sanitizing), and null otherwise.
 * @purity pure
 */
export function hiddenKind(block: { type: string }, html: string): "link" | "html" | null {
  if (block.type === "def") return "link";
  if (block.type === "html" && html.replace(/<!--[\s\S]*?-->/g, "").trim() === "") return "html";
  return null;
}

/**
 * Spec: INV-120 (2).
 * Summary: The function shall return true when both models have the same number of blocks and the text of at most one differs (the block an editor committed right before the redraw).
 * @purity pure
 */
export function isSameDocument(before: MarkdownBlockModel | null, after: MarkdownBlockModel): boolean {
  const old = before?.getBlocks() ?? [];
  const blocks = after.getBlocks();
  if (!before || old.length !== blocks.length) return false;
  /** @purity pure */
  const nextChange = (start: number) => firstIndexIn(start, blocks.length, (index) => blocks[index].raw !== old[index].raw);
  return nextChange(nextChange(0) + 1) >= blocks.length;
}

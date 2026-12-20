import BlockDiff from "./BlockDiff.js";
import MarkdownTextOps from "./MarkdownTextOps.js";
import { trailingRun, trimTrailingRun } from "../textTransforms.js";

/**
 * @typedef {{type: string, raw: string, separatorAfter: string}} RawBlock
 * A block before it gets an id.
 */

/**
 * @typedef {{id: number, type: string, raw: string, separatorAfter: string}} MarkdownBlock
 * One block of a model: its id, the marked token type, the raw text and the
 * blank lines that follow it.
 */

/**
 * @typedef {import("marked").Links} BlockLinks
 * Reference link definitions (marked tokens.links).
 */

/**
 * @typedef {(src: string) => import("marked").TokensList} BlockLexer
 * marked.lexer: the top-level tokens of a text, with links.
 */

/**
 * @typedef {{model: MarkdownBlockModel, isChanged: boolean, anchorBlockId: number|null}} BlockChange
 * The result of a change of a model.
 */

/**
 * @typedef {BlockChange & {keptId: boolean}} TableReplacePlan
 */

/**
 * Summary: insertedBlockId shall be the first inserted block and lastInsertedBlockId the last one (the same block when raw holds one block).
 * @typedef {BlockChange & {insertedBlockId: number|null, lastInsertedBlockId: number|null}} BlockInsertChange
 */

// Spec: INV-41.
const VOID_ELEMENTS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);
const TAG_RE = /<(\/?)([A-Za-z][A-Za-z0-9-]*)\b[^>]*?(\/?)>/g;
const COMMENT_RE = /<!--[\s\S]*?(?:-->|$)/g;

/**
 * @purity pure
 * @param {string} raw
 * @returns {number}
 */
function tagBalance(raw) {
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
 * Summary: The function shall merge an html token whose tags are not closed with the following tokens until they are, and turn space tokens into the separator after the previous block (or the leading text).
 * @purity pure
 * @param {import("marked").Token[]} tokens - marked.lexer() output
 * @returns {{leading: string, blocks: RawBlock[]}}
 */
function tokensToBlocks(tokens) {
  let leading = "";
  /** @type {RawBlock[]} */
  const blocks = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "space") {
      if (blocks.length === 0) leading += t.raw;
      else blocks[blocks.length - 1].separatorAfter += t.raw;
      continue;
    }
    let raw = t.raw;
    if (t.type === "html") {
      const first = i;
      let depth = tagBalance(t.raw);
      while (depth > 0 && i + 1 < tokens.length) {
        i++;
        raw += tokens[i].raw;
        if (tokens[i].type === "html") depth += tagBalance(tokens[i].raw);
      }
      // Why: When an html block is never closed, the blank lines merged in at its end belong to the separator.
      if (i > first && tokens[i].type === "space") {
        const sep = tokens[i].raw;
        blocks.push({ type: t.type, raw: raw.slice(0, raw.length - sep.length), separatorAfter: sep });
        continue;
      }
    }
    blocks.push({ type: t.type, raw, separatorAfter: "" });
  }
  return { leading, blocks };
}

/**
 * Summary: The function shall return the longest form of a token raw that the body has at pos (the raw itself, or the raw without trailing newlines that are not in the body), or null if none.
 * @purity pure
 * @param {string} body
 * @param {number} pos
 * @param {string} raw
 * @returns {string|null}
 */
function rawAt(body, pos, raw) {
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
 * @param {string} body
 * @param {number} pos
 * @param {BlockLexer} lexer
 * @returns {import("marked").Token|null}
 */
function gapToken(body, pos, lexer) {
  const blank = body.slice(pos, pos + GAP_WINDOW_MAX).indexOf("\n\n");
  if (blank < 0 && pos + GAP_WINDOW_MAX < body.length) return null;
  const end = blank < 0 ? body.length : pos + blank + 2;
  const first = lexer(body.slice(pos, end))[0];
  if (!first || (first.type !== "def" && first.type !== "space")) return null;
  const raw = rawAt(body, pos, first.raw);
  return raw === null ? null : { ...first, raw };
}

/**
 * Summary: The function shall line up the tokens of one lexing (part, lexed from start) with the body, filling each gap that marked left with gap tokens and going on with the tokens of part after it, and stop where a gap cannot be filled that way.
 * @purity pure
 * @param {string} body
 * @param {number} start
 * @param {import("marked").TokensList} part
 * @param {BlockLexer} lexer
 * @returns {{tokens: import("marked").Token[], pos: number}}
 */
function alignPart(body, start, part, lexer) {
  /** @type {import("marked").Token[]} */
  const tokens = [];
  let pos = start;
  for (const token of part) {
    let raw = rawAt(body, pos, token.raw);
    while (raw === null) {
      const filler = gapToken(body, pos, lexer);
      if (!filler) return { tokens, pos };
      tokens.push(filler);
      pos += filler.raw.length;
      raw = rawAt(body, pos, token.raw);
    }
    tokens.push(raw === token.raw ? token : { ...token, raw });
    pos += raw.length;
  }
  while (pos < body.length) {
    const filler = gapToken(body, pos, lexer);
    if (!filler) break;
    tokens.push(filler);
    pos += filler.raw.length;
  }
  return { tokens, pos };
}

/**
 * Spec: INV-41.
 * Summary: The function shall return tokens whose raws join back to the body, or null when no such tokens were found.
 * Why: marked skips a reference definition whose label is already defined (case-insensitive) and adds the newline after it to a neighbouring token, so the raws no longer cover the body.
 * Why: Each such gap is lexed on its own from a short window and becomes a token of its own (one per skipped definition, as marked gives one token per definition), so the body is lexed about once (R5 Algorithms and Data Structures); only where a gap cannot be filled that way is the rest of the body lexed again.
 * Why: The first definition of a label wins in links, as in one parse of the whole body.
 * @purity pure
 * @param {string} body
 * @param {BlockLexer} lexer
 * @returns {{tokens: import("marked").Token[], links: BlockLinks}|null}
 */
function lexAligned(body, lexer) {
  /** @type {import("marked").Token[]} */
  let tokens = [];
  /** @type {BlockLinks} */
  const links = {};
  let pos = 0;
  while (pos < body.length) {
    const part = lexer(body.slice(pos));
    for (const [label, link] of Object.entries(part.links || {})) {
      if (!(label in links)) links[label] = link;
    }
    const aligned = alignPart(body, pos, part, lexer);
    if (aligned.pos === pos) return null;
    tokens = tokens.concat(aligned.tokens);
    pos = aligned.pos;
  }
  return { tokens, links };
}

/**
 * Spec: INV-41.
 * Why: If the blocks cannot reproduce the body (or the lexer throws), the whole body becomes one block, so the body is never rewritten.
 * @purity pure
 * @param {string} body
 * @param {BlockLexer} lexer
 * @returns {{leading: string, blocks: RawBlock[], links: BlockLinks, isWholeDocument: boolean}}
 */
function splitBody(body, lexer) {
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

/**
 * @purity pure
 * @param {BlockLinks} links
 * @returns {BlockLinks}
 */
function freezeLinks(links) {
  if (links && Object.isFrozen(links)) return links; // Why: A model's own (frozen) copy needs no new copy.
  /** @type {BlockLinks} */
  const copy = {};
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
 * @param {BlockLinks} kept - a model's frozen links
 * @param {BlockLinks} fresh - marked tokens.links
 * @returns {BlockLinks}
 */
function sameLinks(kept, fresh) {
  const keys = Object.keys(fresh || {});
  if (keys.length !== Object.keys(kept).length) return fresh;
  for (const key of keys) {
    const a = kept[key];
    const b = fresh[key];
    if (!a || a.href !== b.href || a.title !== b.title) return fresh;
  }
  return kept;
}

// Why: A model is frozen, so its body is joined once, on the first toBody(), and kept here.
const BODIES = new WeakMap();

// Why: Below this length an engine copies a substring anyway (V8: 13), so a shorter string needs no own copy.
const SHORT_STRING = 16;

/**
 * Spec: INV-48.
 * Why: A raw cut from a new 1 MB body may be a view on that body, and the undo record keeps 30 models, so each would keep its own body alive without a string of its own.
 * @purity pure
 * @template T
 * @param {T} s
 * @returns {T}
 */
function ownString(s) {
  return typeof s !== "string" || s.length < SHORT_STRING ? s : JSON.parse(JSON.stringify(s));
}

/**
 * Spec: 5.14.2, INV-41, INV-48.
 */
export default class MarkdownBlockModel {
  /**
   * @purity pure
   * @param {string} leading - blank lines before the first block
   * @param {ReadonlyArray<Readonly<MarkdownBlock>>} blocks
   * @param {number} nextBlockId
   * @param {BlockLinks} links - reference link definitions (marked tokens.links)
   * @param {boolean} [isWholeDocument] - the body could not be split (one block)
   */
  constructor(leading, blocks, nextBlockId, links, isWholeDocument = false) {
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
   * @param {string} bodyText - LF body
   * @param {BlockLexer} lexer - marked.lexer
   * @param {number} [firstBlockId=1]
   * @returns {MarkdownBlockModel}
   */
  static fromBody(bodyText, lexer, firstBlockId = 1) {
    const { leading, blocks, links, isWholeDocument } = splitBody(bodyText, lexer);
    let id = firstBlockId;
    const numbered = blocks.map((b) => ({ id: id++, ...b }));
    return new MarkdownBlockModel(leading, numbered, id, links, isWholeDocument);
  }

  /**
   * Why: The editor shows the raw without its trailing newlines, so replaceBlock() puts the original ones back.
   * @purity pure
   * @param {string} raw
   * @returns {string}
   */
  static toEditableText(raw) {
    return trimTrailingRun(raw, "\n");
  }

  /**
   * Spec: INV-48.
   * Summary: The method shall return the same model as a new value whose body text is not joined yet, for the undo record, with the blocks shared.
   * @purity pure
   * @returns {MarkdownBlockModel}
   */
  withoutJoinedBody() {
    return new MarkdownBlockModel(this._leading, this._blocks, this._nextBlockId, this.links, this.isWholeDocument);
  }

  /**
   * @purity pure
   * @returns {ReadonlyArray<Readonly<MarkdownBlock>>}
   */
  getBlocks() {
    return this._blocks;
  }

  /**
   * @purity pure
   * @returns {number} the id the next new block will get
   */
  getNextBlockId() {
    return this._nextBlockId;
  }

  /**
   * Spec: INV-48.
   * Why: Undo keeps the app-wide counter, so the next id of an older model is raised to at least n and an id given later never repeats one given elsewhere.
   * @purity pure
   * @param {number} n
   * @returns {MarkdownBlockModel}
   */
  withNextBlockId(n) {
    if (n <= this._nextBlockId) return this;
    return new MarkdownBlockModel(this._leading, this._blocks, n, this.links, this.isWholeDocument);
  }

  /**
   * @purity pure
   * @param {number} blockId
   * @returns {number} index of the block, or -1
   */
  findIndexById(blockId) {
    return this._blocks.findIndex((b) => b.id === blockId);
  }

  /**
   * Spec: INV-51.
   * Why: A model does not change, so the body text is joined once; the unsaved check and the commits ask for it many times.
   * @purity pure
   * @returns {string}
   */
  toBody() {
    let body = BODIES.get(this);
    if (body === undefined) {
      body = this._leading + this._blocks.map((b) => b.raw + b.separatorAfter).join("");
      BODIES.set(this, body);
    }
    return body;
  }

  /**
   * Spec: INV-46.
   * @purity pure
   * @param {string} bodyText
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @returns {BlockChange}
   */
  withBody(bodyText, lexer, maxCells) {
    const model = this._relex(bodyText, lexer, maxCells);
    const first = model._blocks[0];
    return { model, isChanged: bodyText !== this.toBody(), anchorBlockId: first ? first.id : null };
  }

  /**
   * Summary: The method shall replace one block with the new text from its editor, keep the trailing newlines of the old raw, remove the block and its separator for an empty text, and return isChanged false (and this model) when the body would not change.
   * @purity pure
   * @param {number} blockId
   * @param {string} newRaw - editor text
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @returns {BlockChange}
   */
  replaceBlock(blockId, newRaw, lexer, maxCells) {
    const index = this.findIndexById(blockId);
    if (index < 0) return { model: this, isChanged: false, anchorBlockId: null };
    const { body, start } = this._bodyReplacing(index, newRaw);
    if (body === this.toBody()) return { model: this, isChanged: false, anchorBlockId: blockId };
    const model = this._relex(body, lexer, maxCells);
    return { model, isChanged: true, anchorBlockId: model._blockIdAt(start) };
  }

  /**
   * Spec: INV-42, INV-62, 11-c.
   * Summary: The method shall behave as replaceBlock() for a table block edited by cell or by a table operation, with keptId true when the new table block keeps the table's id.
   * Why: The guard of 11-c (canKeepTableId) reads the plan first and the commit then applies the same plan, so nothing is applied here.
   * @purity pure
   * @param {number} blockId
   * @param {string} newRaw - the table's new text
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @returns {TableReplacePlan}
   */
  planTableReplace(blockId, newRaw, lexer, maxCells) {
    const index = this.findIndexById(blockId);
    if (index < 0) return { model: this, isChanged: false, anchorBlockId: null, keptId: false };
    const { body, start } = this._bodyReplacing(index, newRaw);
    if (body === this.toBody()) return { model: this, isChanged: false, anchorBlockId: blockId, keptId: true };
    const local = this._localTableModel(index, newRaw, lexer);
    if (local) return { model: local, isChanged: true, anchorBlockId: blockId, keptId: true };
    const split = splitBody(body, lexer);
    const kept = this._keptTableBlocks(index, split.blocks);
    if (!kept) {
      const model = this._relex(body, lexer, maxCells);
      return { model, isChanged: true, anchorBlockId: model._blockIdAt(start), keptId: false };
    }
    const model = new MarkdownBlockModel(
      ownString(split.leading),
      this._sharedBlocks(kept),
      this._nextBlockId,
      sameLinks(this.links, split.links),
      split.isWholeDocument,
    );
    return { model, isChanged: true, anchorBlockId: blockId, keptId: true };
  }

  /**
   * Spec: INV-52.
   * Summary: When blockId is null or unknown, the method shall insert at the end of the body.
   * @purity pure
   * @param {number|null} blockId
   * @param {string} raw
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @returns {BlockInsertChange}
   */
  insertAfter(blockId, raw, lexer, maxCells) {
    const index = blockId === null ? -1 : this.findIndexById(blockId);
    const offset = index < 0 ? this.toBody().length : this._offsetOf(index + 1);
    return this.insertAt(offset, raw, lexer, maxCells);
  }

  /**
   * Spec: INV-52, INV-71 (6).
   * Summary: The method shall insert a block at a body offset (a line end; inside a block it cuts that block in two), taking removeBefore characters right before the offset in the same change, with the block at anchorOffset (the inserted block by default) as the anchor.
   * Why: removeBefore takes line end spaces that no longer break a line in the same change (INV-71 (6)).
   * @purity pure
   * @param {number} offset
   * @param {string} raw
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @param {{anchorOffset?: number, removeBefore?: number}} [options]
   * @returns {BlockInsertChange}
   */
  insertAt(offset, raw, lexer, maxCells, { anchorOffset = undefined, removeBefore = 0 } = {}) {
    const body = this.toBody();
    const at = offset - removeBefore;
    const edit = MarkdownTextOps.insertBlockText(body.slice(0, at) + body.slice(offset), at, raw);
    const model = this._relex(edit.text, lexer, maxCells);
    const insertedBlockId = model._blockIdAt(edit.selEnd - raw.length);
    const lastInsertedBlockId = raw === "" ? insertedBlockId : model._blockIdAt(edit.selEnd - 1);
    const anchorBlockId = anchorOffset === undefined ? insertedBlockId : model._blockIdAt(anchorOffset);
    return { model, isChanged: true, anchorBlockId, insertedBlockId, lastInsertedBlockId };
  }

  /**
   * Spec: INV-74.
   * Summary: The method shall remove the blocks from firstId to lastId (both kept in the range) with their separators as one change, anchored at the block that now starts where the first removed block started, and return isChanged false and this model for unknown ids or lastId before firstId.
   * Why: The body is lexed again as for replaceBlock() with an empty text, so neighbours may join (two lists).
   * @purity pure
   * @param {number} firstId
   * @param {number} lastId
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @returns {BlockChange}
   */
  removeRange(firstId, lastId, lexer, maxCells) {
    const first = this.findIndexById(firstId);
    const last = this.findIndexById(lastId);
    if (first < 0 || last < first) return { model: this, isChanged: false, anchorBlockId: null };
    const start = this._offsetOf(first);
    const body = this.toBody();
    const model = this._relex(body.slice(0, start) + body.slice(this._offsetOf(last + 1)), lexer, maxCells);
    return { model, isChanged: true, anchorBlockId: model._blockIdAt(start) };
  }

  /**
   * Spec: INV-74.
   * Summary: The method shall return the body from the start of the first block to the end of the last block's raw, with the blank lines between as they are and without the trailing newlines of the last (as its editor shows it), or null for unknown ids or lastId before firstId.
   * @purity pure
   * @param {number} firstId
   * @param {number} lastId
   * @returns {string|null}
   */
  rangeSource(firstId, lastId) {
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
   * @param {number|null} afterBlockId
   * @returns {number}
   */
  gapOffset(afterBlockId) {
    if (afterBlockId === null) return this._offsetOf(0);
    const index = this.findIndexById(afterBlockId);
    return index < 0 ? this.toBody().length : this._offsetOf(index + 1);
  }

  /**
   * Summary: The method shall return the last block for an offset after the end, or null when the model has no blocks.
   * @purity pure
   * @param {number} offset
   * @returns {number|null}
   */
  blockIdAt(offset) {
    return this._blockIdAt(offset);
  }

  /**
   * @purity pure
   * @param {number} blockId
   * @returns {number}
   */
  startOffsetOf(blockId) {
    const index = this.findIndexById(blockId);
    return index < 0 ? -1 : this._offsetOf(index);
  }

  // Section: internals (pure)

  /**
   * Summary: The method shall return the body with block index's raw replaced by an editor text (its trailing newlines kept; an empty text removes the block and its separator) and start, the block's offset.
   * @purity pure
   * @param {number} index
   * @param {string} newRaw
   * @returns {{body: string, start: number}}
   */
  _bodyReplacing(index, newRaw) {
    const block = this._blocks[index];
    const start = this._offsetOf(index);
    const text = MarkdownBlockModel.toEditableText(newRaw);
    const oldBody = this.toBody();
    if (text === "") {
      return { body: oldBody.slice(0, start) + oldBody.slice(start + block.raw.length + block.separatorAfter.length), start };
    }
    const trailing = trailingRun(block.raw, "\n");
    return { body: oldBody.slice(0, start) + text + trailing + oldBody.slice(start + block.raw.length), start };
  }

  /**
   * Spec: INV-51.
   * Summary: The method shall return the model of planTableReplace() without lexing the whole body when the table starts after a blank line (or at the start) and its new text lexed alone is one table block and nothing else, else null.
   * Why: In that case the whole body would split the same way: a table's text decides neither where the block before it ends nor where it ends (the line after it does, and that line does not change), and it holds no reference definition, so the blocks, the definitions and the ids stay and only the table's raw changes.
   * @purity pure
   * @param {number} index - a table block
   * @param {string} newRaw - its editor text
   * @param {BlockLexer} lexer
   * @returns {MarkdownBlockModel|null}
   */
  _localTableModel(index, newRaw, lexer) {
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
    if (split.leading !== "" || split.blocks.length !== 1 || only.type !== "table" || only.raw !== raw) return null;
    if (Object.keys(split.links).length > 0) return null;
    const blocks = this._blocks.map((b, i) => (i === index ? { ...b, raw } : b));
    return new MarkdownBlockModel(this._leading, blocks, this._nextBlockId, this.links, this.isWholeDocument);
  }

  /**
   * Summary: The method shall return the new blocks numbered with the old ids when the only difference is block index (a table) against one new table block, else null.
   * @purity pure
   * @param {number} index
   * @param {RawBlock[]} blocks - the new blocks
   * @returns {MarkdownBlock[]|null}
   */
  _keptTableBlocks(index, blocks) {
    const old = this._blocks;
    let head = 0;
    while (head < Math.min(old.length, blocks.length) && old[head].raw === blocks[head].raw) head++;
    let tail = 0;
    while (tail < Math.min(old.length, blocks.length) - head && old[old.length - 1 - tail].raw === blocks[blocks.length - 1 - tail].raw) tail++;
    if (head !== index || old.length - head - tail !== 1 || blocks.length - head - tail !== 1) return null;
    if (blocks[head].type !== "table") return null;
    /** @purity pure */
    return blocks.map((b, i) => {
      if (i < head) return { id: old[i].id, ...b };
      if (i === head) return { id: old[index].id, ...b };
      return { id: old[i - blocks.length + old.length].id, ...b };
    });
  }

  /**
   * @purity pure
   * @param {number} i
   * @returns {number}
   */
  _offsetOf(i) {
    let pos = this._leading.length;
    for (let k = 0; k < i && k < this._blocks.length; k++) {
      pos += this._blocks[k].raw.length + this._blocks[k].separatorAfter.length;
    }
    return pos;
  }

  /**
   * @purity pure
   * @param {number} offset
   * @returns {number|null}
   */
  _blockIdAt(offset) {
    if (this._blocks.length === 0) return null;
    let pos = this._leading.length;
    for (const b of this._blocks) {
      const end = pos + b.raw.length + b.separatorAfter.length;
      if (offset < end) return b.id;
      pos = end;
    }
    return this._blocks[this._blocks.length - 1].id;
  }

  /**
   * @purity pure
   * @param {string} bodyText
   * @param {BlockLexer} lexer
   * @param {number} maxCells
   * @returns {MarkdownBlockModel}
   */
  _relex(bodyText, lexer, maxCells) {
    const { leading, blocks, links, isWholeDocument } = splitBody(bodyText, lexer);
    const matches = BlockDiff.diffBlocks(this._blocks, blocks, maxCells);
    const keep = new Map(matches.map((m) => [m.newIndex, this._blocks[m.oldIndex].id]));
    let next = this._nextBlockId;
    const numbered = blocks.map((b, i) => ({ id: keep.has(i) ? /** @type {number} */ (keep.get(i)) : next++, ...b }));
    return new MarkdownBlockModel(ownString(leading), this._sharedBlocks(numbered), next, sameLinks(this.links, links), isWholeDocument);
  }

  /**
   * Spec: INV-48.
   * Why: A block equal to this model's block of the same id is that very (frozen) block, and the raw of any other block is its own string (ownString), so the new body is not kept by it.
   * @purity pure
   * @param {ReadonlyArray<Readonly<MarkdownBlock>>} numbered
   * @returns {Readonly<MarkdownBlock>[]}
   */
  _sharedBlocks(numbered) {
    const old = new Map(this._blocks.map((b) => [b.id, b]));
    /** @purity pure */
    return numbered.map((b) => {
      const same = old.get(b.id);
      if (same && same.raw === b.raw && same.type === b.type && same.separatorAfter === b.separatorAfter) return same;
      return { ...b, raw: ownString(b.raw), separatorAfter: ownString(b.separatorAfter) };
    });
  }
}

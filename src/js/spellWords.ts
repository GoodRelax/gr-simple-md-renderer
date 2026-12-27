import type { DocumentToken } from "./documentTokens.ts";
import { endOfRun, walkWhile } from "./ranges.ts";

// Summary: The module shall find the words of a Markdown text that the spelling checker looks at, and where they are.
// Spec: INV-113 (2), 5.22.1.
// Why: A marked token has no offset, so the prose and the skipped tokens of a block are looked for
// in the block's source in their order, and every word's offset points at the source text itself.

/** Spec: INV-113 (2). */
const SKIPPED_TYPES = new Set([
  "code", "codespan", "html", "blockKatex", "inlineKatex", "image", "def", "hr", "space", "br", "escape", "checkbox",
]);

/**
 * Spec: INV-114 (3).
 * Summary: In the set, null shall stand for an editor with no type (a gap, an empty document).
 */
const CHECKED_BLOCK_TYPES = new Set([null, "paragraph", "heading", "list", "blockquote", "table"]);

/** Spec: INV-113 (2). */
const CHUNK = /[!-~\u2019]+/g;

/** Spec: INV-113 (2). */
const SKIPPED_CHUNK = /[0-9_/\\@]|:\/\/|[A-Za-z]\.[A-Za-z]/;

/**
 * Spec: INV-113 (2).
 * Why: One plain run, which wordsOfRun() splits into words, not a nested quantifier, so there is no backtracking (AT-STA-18, AT-STA-19).
 */
const LETTER_RUN = /[A-Za-z'\u2019]+/g;

/** @purity pure */
function isApostrophe(c: string | undefined): boolean {
  return c === "'" || c === "\u2019";
}

/**
 * Summary: The function shall return the words of a run of letters and apostrophes: letters, with an apostrophe only between two letters.
 * @purity pure
 * @returns each word and its index in the run
 */
function wordsOfRun(run: string): Array<{ word: string; index: number }> {
  /** @purity pure */
  const isLetter = (index: number) => index >= 0 && index < run.length && !isApostrophe(run[index]);
  /** @purity pure */
  const isInWord = (_character: string, index: number) => isLetter(index) || (isLetter(index - 1) && isLetter(index + 1));
  const words: Array<{ word: string; index: number }> = [];
  /** @purity non-pure */
  walkWhile(0, run.length, (at) => {
    const end = endOfRun(run, at, isInWord);
    if (end === at) return at + 1;
    words.push({ word: run.slice(at, end), index: at });
    return end;
  });
  return words;
}

/**
 * Summary: The function shall tell whether a character is part of a Latin letter outside ASCII: U+00C0 to U+024F (not the signs U+00D7 and U+00F7), a combining mark U+0300 to U+036F, or U+1E00 to U+1EFF.
 * Why: a chunk against one is a piece of a word such as "M\u00fcller"; checked alone, "ller" would be a suspect word.
 * @purity pure
 */
function isLatinBeyondAscii(c: string | undefined): boolean {
  if (c === undefined) return false;
  const code = c.charCodeAt(0);
  if (code >= 0xc0 && code <= 0x24f) return code !== 0xd7 && code !== 0xf7;
  return (code >= 0x300 && code <= 0x36f) || (code >= 0x1e00 && code <= 0x1eff);
}

/** Why: An HTML entity (&nbsp;, &#8217;) is markup, not a word, so it is blanked out first. */
const ENTITY = /&#?[A-Za-z0-9]+;/g;

/**
 * Why: an entity of a space or of punctuation (quotes but the right single one, dashes, the ellipsis) parts words as
 * that character does; any other entity (&uuml;, &rsquo;, &#8217;) joins what touches it.
 */
const PARTING_ENTITY =
  /^&(?:nbsp|ensp|emsp|thinsp|quot|ldquo|rdquo|lsquo|ndash|mdash|hellip|#0*(?:32|34|160|8194|8195|8201|8211|8212|8216|8220|8221|8230)|#x0*(?:20|22|a0|2002|2003|2009|2013|2014|2018|201c|201d|2026));$/i;

/**
 * Spec: INV-113 (2).
 * @purity pure
 */
export function isCheckedWord(word: string): boolean {
  if (word.replace(/['\u2019]/g, "").length <= 3) return false;
  if (word === word.toUpperCase()) return false;
  return !/[A-Z]/.test(word.slice(1));
}

/**
 * Summary: The function shall return the checked words of a chunk, with their places in it.
 * @purity pure
 */
function checkedWordsOf(chunk: string): { word: string; index: number }[] {
  const words: { word: string; index: number }[] = [];
  for (const run of chunk.matchAll(LETTER_RUN)) {
    for (const { word, index } of wordsOfRun(run[0])) {
      if (isCheckedWord(word)) words.push({ word, index: run.index + index });
    }
  }
  return words;
}

/**
 * Summary: The function shall add the checked words of a piece of prose text to out, at their places in the whole text.
 * @purity pure
 * @param offset - where text starts
 */
function wordsOfProse(text: string, offset: number, out: Array<{ word: string; start: number; length: number }>) {
  // Spec: INV-113 (2).
  // Why: A chunk that touches a joining entity (M&uuml;ller) is a piece of a word, as one against a letter, so it is skipped.
  const joins = new Set();
  /** @purity semi-pure-mutable */
  const blanked = text.replace(ENTITY, (entity, at) => {
    if (!PARTING_ENTITY.test(entity)) joins.add(at).add(at + entity.length);
    return " ".repeat(entity.length);
  });
  for (const chunk of blanked.matchAll(CHUNK)) {
    if (SKIPPED_CHUNK.test(chunk[0])) continue;
    const end = chunk.index + chunk[0].length;
    if (joins.has(chunk.index) || joins.has(end)) continue;
    if (isLatinBeyondAscii(blanked[chunk.index - 1]) || isLatinBeyondAscii(blanked[end])) continue;
    for (const { word, index } of checkedWordsOf(chunk[0])) {
      out.push({ word, start: offset + chunk.index + index, length: word.length });
    }
  }
}

/**
 * Summary: The function shall add the prose and skipped pieces of a token to out, in the order of the source.
 * @purity pure
 * @param token - a marked token
 */
function piecesOf(token: DocumentToken, out: Array<{ prose: boolean; raw: string }>) {
  if (SKIPPED_TYPES.has(token.type)) {
    out.push({ prose: false, raw: token.raw ?? "" });
    return;
  }
  if (token.type === "link") {
    const raw = token.raw ?? "";
    // Why: An autolink (<https://...>) or a bare URL is all destination, so it is no prose.
    const isOnlyDestination = raw.startsWith("<") || raw === token.href || raw === token.text;
    if (isOnlyDestination) {
      out.push({ prose: false, raw });
      return;
    }
    for (const child of token.tokens ?? []) piecesOf(child, out);
    const close = raw.lastIndexOf("]");
    if (close >= 0 && close < raw.length - 1) out.push({ prose: false, raw: raw.slice(close + 1) });
    return;
  }
  if (token.type === "list") {
    for (const item of token.items ?? []) piecesOf(item, out);
    return;
  }
  if (token.type === "table") {
    const cells = [...(token.header ?? []), ...(token.rows ?? []).flat()];
    for (const cell of cells) for (const child of cell.tokens ?? []) piecesOf(child, out);
    return;
  }
  if (Array.isArray(token.tokens) && token.tokens.length > 0) {
    for (const child of token.tokens) piecesOf(child, out);
    return;
  }
  // Why: a leaf of an unknown kind is skipped, so new token kinds never bring code into the check.
  out.push({ prose: token.type === "text", raw: token.raw ?? "" });
}

/**
 * Summary: The constant shall hold how many characters past the cursor a piece is looked for first, besides twice its own length.
 * Why: The gap before a piece holds only what the lexer took off (markers, prefixes, a table's delimiter row), which is short next to this.
 */
const NEAR = 1024;

/**
 * Summary: The function shall return where a text is next in the source from a cursor, and as what text, first near the cursor, then anywhere.
 * Why: a piece is almost always right after the cursor; the near look keeps a long block from being read again and
 * again. A table cell's text has "\|" made "|" by the lexer: near the cursor it is looked for as written too.
 * @purity pure
 * @param isNearOnly - true: not found when it is not near
 * @returns where, and the text as the source has it; null: not found
 */
function findNear(source: string, text: string, from: number, isNearOnly = false): { at: number; text: string } | null {
  const span = source.slice(from, from + 2 * text.length + NEAR);
  const near = span.indexOf(text);
  if (near >= 0) return { at: from + near, text };
  if (text.includes("|")) {
    const escaped = text.replaceAll("|", "\\|");
    const nearEscaped = span.indexOf(escaped);
    if (nearEscaped >= 0) return { at: from + nearEscaped, text: escaped };
  }
  if (isNearOnly) return null;
  const at = source.indexOf(text, from);
  return at >= 0 ? { at, text } : null;
}

/**
 * Spec: INV-113 (2).
 * Summary: The function shall find a piece again in the source from the cursor, and one that is not there as one string (a container took prefixes off its lines) line by line, with a line not found left out.
 * Why: a piece of several lines is looked for whole only near the cursor: in a list item or a quote its lines lost
 * their prefixes, and a whole look to the end of the block for each item made the time grow with the square.
 * @purity pure
 */
function locate(source: string, raw: string, cursor: number): { parts: Array<{ at: number; text: string }>; cursor: number } {
  if (raw === "") return { parts: [], cursor };
  const whole = findNear(source, raw, cursor, raw.includes("\n"));
  if (whole) return { parts: [whole], cursor: whole.at + whole.text.length };
  const parts = [];
  let next = cursor;
  for (const line of raw.split("\n")) {
    const text = line.trim();
    if (text === "") continue;
    const found = findNear(source, text, next);
    if (!found) continue;
    parts.push(found);
    next = found.at + found.text.length;
  }
  return { parts, cursor: next };
}

/**
 * Summary: The function shall add the words of one top-level block to out, at their offsets in the whole text.
 * @purity pure
 * @param token - a top-level marked token
 * @param source - the block's own text
 * @param offset - where the block starts in the whole text
 */
function wordsOfBlock(
  token: DocumentToken,
  source: string,
  offset: number,
  out: Array<{ word: string; start: number; length: number }>,
) {
  const pieces: Array<{ prose: boolean; raw: string }> = [];
  piecesOf(token, pieces);
  let cursor = 0;
  for (const piece of pieces) {
    const found = locate(source, piece.raw, cursor);
    cursor = found.cursor;
    if (!piece.prose) continue;
    for (const part of found.parts) wordsOfProse(part.text, offset + part.at, out);
  }
}

/**
 * Summary: The function shall return the words to check in a Markdown text, in order, with their places.
 * @purity pure
 * @param text - the body (LF line ends) or a block editor's text
 * @param lex - the core's marked lexer with the math tokenizer (block and inline tokens)
 */
export function spellWordsOf(
  text: string,
  lex: (text: string) => DocumentToken[],
): Array<{ word: string; start: number; length: number }> {
  const out: Array<{ word: string; start: number; length: number }> = [];
  let cursor = 0;
  for (const token of lex(text)) {
    const raw = token.raw ?? "";
    // Why: top-level raws follow one another; indexOf only guards against a lexer that drops a character.
    const at = text.startsWith(raw, cursor) ? cursor : text.indexOf(raw, cursor);
    if (at < 0 || raw === "") continue;
    cursor = at + raw.length;
    if (SKIPPED_TYPES.has(token.type)) continue;
    wordsOfBlock(token, raw, at, out);
  }
  return out;
}

/**
 * Spec: INV-114 (3).
 * @purity pure
 */
export function isSpellCheckedType(blockType: string | null): boolean {
  return CHECKED_BLOCK_TYPES.has(blockType);
}

/**
 * Spec: INV-114 (1)(4).
 * Summary: The function shall return the places of the words of a block editor's text that are not known, or null for a text over maxChars, which is not looked at.
 * @purity pure
 */
export function suspectWordsIn(text: string, lex: (text: string) => DocumentToken[], isKnown: (word: string) => boolean, maxChars: number): { start: number; length: number }[] | null {
  if (text.length > maxChars) return null;
  return spellWordsOf(text, lex)
    .filter(({ word }) => !isKnown(word))
    .map(({ start, length }) => ({ start, length }));
}

/**
 * Summary: The function shall tell whether a character continues a word: an ASCII letter or an apostrophe (U+0027, U+2019).
 * @purity pure
 */
export function isWordChar(c?: string): boolean {
  return c !== undefined && /[A-Za-z'\u2019]/.test(c);
}

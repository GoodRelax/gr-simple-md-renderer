// Summary: the words of a Markdown text that the spelling checker looks at, and where they are.
// Spec: INV-113 (2), 5.22.1. The text is split into tokens by the core's marked
// (with the math tokenizer); only the text of prose tokens is read. The top-level
// tokens' raw texts follow one another, so each block's offset is exact. Inside
// a block, the prose and the skipped tokens are found again in the block's
// source in their order (line by line where a container took prefixes off), so
// every word's offset points at the source text itself. Pure module: no import,
// no global state.

/** Spec: INV-113 (2). Tokens whose text is never read (and whose children are not either). */
const SKIPPED_TYPES = new Set([
  "code", "codespan", "html", "blockKatex", "inlineKatex", "image", "def", "hr", "space", "br", "escape", "checkbox",
]);

/** Spec: INV-113 (2). A run of ASCII printable characters (and the typographic apostrophe): the "chunk". */
const CHUNK = /[!-~\u2019]+/g;

/** Spec: INV-113 (2). A chunk with one of these is an identifier, a path, an address or a URL. */
const SKIPPED_CHUNK = /[0-9_/\\@]|:\/\/|[A-Za-z]\.[A-Za-z]/;

/**
 * Spec: INV-113 (2). A run of ASCII letters and apostrophes; wordsOfRun() takes the words out of it.
 * Why: One plain run, not a nested quantifier, so there is no backtracking (AT-STA-18, AT-STA-19).
 */
const LETTER_RUN = /[A-Za-z'\u2019]+/g;

/**
 * Summary: whether a character is an apostrophe (U+0027 or U+2019).
 * @purity pure
 * @param {string|undefined} c
 * @returns {boolean}
 */
function isApostrophe(c) {
  return c === "'" || c === "\u2019";
}

/**
 * Summary: the words of a run of letters and apostrophes: letters, with an apostrophe only between two letters.
 * @purity pure
 * @param {string} run
 * @returns {Array<{word: string, index: number}>} each word and its index in the run
 */
function wordsOfRun(run) {
  const words = [];
  let start = -1;
  for (let i = 0; i <= run.length; i++) {
    const isInWord = i < run.length && (!isApostrophe(run[i]) || (i > 0 && i + 1 < run.length && !isApostrophe(run[i - 1]) && !isApostrophe(run[i + 1])));
    if (isInWord && start < 0) start = i;
    else if (!isInWord && start >= 0) {
      words.push({ word: run.slice(start, i), index: start });
      start = -1;
    }
  }
  return words;
}

/**
 * Summary: whether a character is part of a Latin letter outside ASCII: U+00C0 to U+024F (not the signs U+00D7 and
 * U+00F7), a combining mark U+0300 to U+036F, or U+1E00 to U+1EFF.
 * Why: a chunk against one is a piece of a word such as "M\u00fcller"; checked alone, "ller" would be a suspect word.
 * @purity pure
 * @param {string|undefined} c
 * @returns {boolean}
 */
function isLatinBeyondAscii(c) {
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
 * Summary: whether a word is one the checker looks at (not 3 letters or fewer, all capitals, or capitals inside).
 * @purity pure
 * @param {string} word
 * @returns {boolean}
 */
export function isCheckedWord(word) {
  if (word.replace(/['\u2019]/g, "").length <= 3) return false;
  if (word === word.toUpperCase()) return false;
  return !/[A-Z]/.test(word.slice(1));
}

/**
 * Summary: the checked words of a piece of prose text, at their offsets in it.
 * @purity pure
 * @param {string} text
 * @param {number} offset - where text starts
 * @param {Array<{word: string, start: number, length: number}>} out
 */
function wordsOfProse(text, offset, out) {
  // Spec: INV-113 (2). A chunk that touches a joining entity (M&uuml;ller) is a piece of a word, as one against a letter.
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
    for (const run of chunk[0].matchAll(LETTER_RUN)) {
      for (const { word, index } of wordsOfRun(run[0])) {
        if (!isCheckedWord(word)) continue;
        out.push({ word, start: offset + chunk.index + run.index + index, length: word.length });
      }
    }
  }
}

/**
 * Summary: the prose and skipped pieces of a token, in the order of the source.
 * @purity pure
 * @param {import("marked").Tokens.Generic} token - a marked token
 * @param {Array<{prose: boolean, raw: string}>} out
 */
function piecesOf(token, out) {
  if (SKIPPED_TYPES.has(token.type)) {
    out.push({ prose: false, raw: token.raw ?? "" });
    return;
  }
  if (token.type === "link") {
    const raw = token.raw ?? "";
    // Why: An autolink (<https://...>) or a bare URL is all destination, so it is no prose.
    if (raw.startsWith("<") || raw === token.href || raw === token.text) {
      out.push({ prose: false, raw });
      return;
    }
    for (const child of token.tokens ?? []) piecesOf(/** @type {import("marked").Tokens.Generic} */ (child), out);
    const close = raw.lastIndexOf("]");
    if (close >= 0 && close < raw.length - 1) out.push({ prose: false, raw: raw.slice(close + 1) });
    return;
  }
  if (token.type === "list") {
    for (const item of token.items ?? []) piecesOf(item, out);
    return;
  }
  if (token.type === "table") {
    for (const cell of token.header ?? []) for (const child of cell.tokens ?? []) piecesOf(child, out);
    for (const row of token.rows ?? []) for (const cell of row) for (const child of cell.tokens ?? []) piecesOf(child, out);
    return;
  }
  if (Array.isArray(token.tokens) && token.tokens.length > 0) {
    for (const child of token.tokens) piecesOf(/** @type {import("marked").Tokens.Generic} */ (child), out);
    return;
  }
  // Why: a leaf of an unknown kind is skipped, so new token kinds never bring code into the check.
  out.push({ prose: token.type === "text", raw: token.raw ?? "" });
}

/**
 * Spec: INV-113 (2). How far past a cursor a piece is looked for first: the gap before a piece holds only what the
 * lexer took off (markers, prefixes, a table's delimiter row), short next to this.
 */
const NEAR = 1024;

/**
 * Summary: where a text is next in the source from a cursor, and as what text: first near the cursor, then anywhere.
 * Why: a piece is almost always right after the cursor; the near look keeps a long block from being read again and
 * again. A table cell's text has "\|" made "|" by the lexer: near the cursor it is looked for as written too.
 * @purity pure
 * @param {string} source
 * @param {string} text
 * @param {number} from
 * @param {boolean} [isNearOnly] - true: not found when it is not near
 * @returns {{at: number, text: string}|null} where, and the text as the source has it; null: not found
 */
function findNear(source, text, from, isNearOnly = false) {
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
 * Summary: find a piece again in the source from a cursor, as a list of located parts.
 * Spec: INV-113 (2). A piece that is not in the source as one string (a container
 * took prefixes off its lines) is found line by line; a line not found is left out.
 * Why: a piece of several lines is looked for whole only near the cursor: in a list item or a quote its lines lost
 * their prefixes, and a whole look to the end of the block for each item made the time grow with the square.
 * @purity pure
 * @param {string} source
 * @param {string} raw
 * @param {number} cursor
 * @returns {{parts: Array<{at: number, text: string}>, cursor: number}}
 */
function locate(source, raw, cursor) {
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
 * Summary: the words of one top-level block, at their offsets in the whole text.
 * @purity pure
 * @param {import("marked").Tokens.Generic} token - a top-level marked token
 * @param {string} source - the block's own text
 * @param {number} offset - where the block starts in the whole text
 * @param {Array<{word: string, start: number, length: number}>} out
 */
function wordsOfBlock(token, source, offset, out) {
  /** @type {Array<{prose: boolean, raw: string}>} */
  const pieces = [];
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
 * Summary: the words to check in a Markdown text, in order, with their places.
 * @purity pure
 * @param {string} text - the body (LF line ends) or a block editor's text
 * @param {(text: string) => import("marked").Token[]} lex - the core's marked lexer with the math tokenizer (block and inline tokens)
 * @returns {Array<{word: string, start: number, length: number}>}
 */
export function spellWordsOf(text, lex) {
  /** @type {Array<{word: string, start: number, length: number}>} */
  const out = [];
  let cursor = 0;
  for (const token of lex(text)) {
    const raw = token.raw ?? "";
    // Why: top-level raws follow one another; indexOf only guards against a lexer that drops a character.
    const at = text.startsWith(raw, cursor) ? cursor : text.indexOf(raw, cursor);
    if (at < 0 || raw === "") continue;
    cursor = at + raw.length;
    if (SKIPPED_TYPES.has(token.type)) continue;
    wordsOfBlock(/** @type {import("marked").Tokens.Generic} */ (token), raw, at, out);
  }
  return out;
}

import { charCodesOf, firstInOrder, forEachCodePoint, indexRange, sameEndLength, sameStartLength, swappedBytesOf } from "./ranges.ts";

// Why: Shift_JIS, EUC-JP and Windows-1252 are written through a reverse table built from the
// browser's own TextDecoder, so no table is bundled (NE-24).

/** Summary: The constant shall hold the encodings a file can be read and saved in, as WHATWG labels. */
export const TEXT_ENCODINGS = ["utf-8", "shift_jis", "euc-jp", "windows-1252", "utf-16le", "utf-16be"];

const BOMS = {
  "utf-8": [0xef, 0xbb, 0xbf],
  "utf-16le": [0xff, 0xfe],
  "utf-16be": [0xfe, 0xff],
};

/** @purity pure */
export function detectBom(bytes: Uint8Array): "utf-8" | "utf-16le" | "utf-16be" | null {
  const startsWithBomOf = (encoding: keyof typeof BOMS) => BOMS[encoding].every((byte, index) => bytes[index] === byte);
  if (startsWithBomOf("utf-8")) return "utf-8";
  if (startsWithBomOf("utf-16le")) return "utf-16le";
  if (startsWithBomOf("utf-16be")) return "utf-16be";
  return null;
}

/**
 * Spec: INV-18.
 * Why: One rule serves every encoding (owner ruling AQ11), so the NUL bytes of
 * UTF-16 text do not count; only a NUL character does.
 * @purity pure
 */
export function hasNul(text: string): boolean {
  return text.includes("\u0000");
}

/**
 * Summary: The function shall decode strictly and return null when the bytes are not valid in the encoding.
 * Why: TextDecoder strips a BOM of its own encoding, so the decoded text starts without it.
 * @purity pure
 */
export function decodeStrict(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** Summary: The type shall be the text of bytes read in an encoding, with isLossy true when the encoding could not read all of them. */
export type ReadText = { text: string; isLossy: boolean };

/** Summary: The constant shall be what a decoder that is not strict puts in the place of bytes that it cannot read. */
export const UNREADABLE = "\uFFFD";

const CONTROL_FROM_BYTE = /[\u0080-\u009f]/;

/** Summary: The constant shall hold the encodings that are written through a reverse table. */
const TABLE_ENCODINGS = ["shift_jis", "euc-jp", "windows-1252"] as const;
type TableEncoding = (typeof TABLE_ENCODINGS)[number];
/** @purity pure */
const hasTable = (encoding: string): encoding is TableEncoding => (TABLE_ENCODINGS as readonly string[]).includes(encoding);

/** @purity pure */
const isJapanese = (encoding: string) => encoding === "shift_jis" || encoding === "euc-jp";

/**
 * Spec: INV-89 (11).
 * Summary: The function shall return the first place in the text where the encoding only passed a byte on as a control character (U+0080 to U+009F), or -1.
 * Why: No text in Shift_JIS or EUC-JP holds such a character, so the byte belongs to another encoding (0x80 is the euro sign of Windows-1252), but a decoder of Shift_JIS reads it with no error. The UTF encodings and Windows-1252 write these characters back as they were.
 * @purity pure
 */
function passedByteIndex(text: string, encoding: string): number {
  return isJapanese(encoding) ? text.search(CONTROL_FROM_BYTE) : -1;
}

/**
 * Spec: INV-89 (11).
 * Summary: The function shall read bytes in an encoding, and tell whether it could read all of them.
 * @purity pure
 * @param encoding - one of TEXT_ENCODINGS
 */
export function readAs(bytes: Uint8Array, encoding: string): ReadText {
  const strict = decodeStrict(bytes, encoding);
  const text = strict ?? decodeAs(bytes, encoding);
  return { text, isLossy: strict === null || passedByteIndex(text, encoding) >= 0 };
}

/**
 * Spec: INV-89 (2).
 * Summary: The function shall return the text before the first bytes that the encoding cannot read, or all of it when there are none.
 * Why: A file can hold U+FFFD itself, so the character does not tell where the bytes are.
 * @purity pure
 */
export function textBeforeUnreadable(bytes: Uint8Array, encoding: string): string {
  /** @purity pure */
  const readableTo = (length: number): string | null => {
    try {
      return new TextDecoder(encoding, { fatal: true }).decode(bytes.subarray(0, length), { stream: true });
    } catch {
      return null;
    }
  };
  const firstWrongLength = firstInOrder(0, bytes.length + 1, (length) => readableTo(length) === null);
  const text = readableTo(firstWrongLength - 1) ?? "";
  const passed = passedByteIndex(text, encoding);
  return passed < 0 ? text : text.slice(0, passed);
}

/**
 * Why: Kana and kanji of EUC-JP read as Shift_JIS turn into runs of half-width
 * katakana (U+FF61..U+FF9F), while real text rarely holds many.
 * @purity pure
 */
function halfWidthKanaCount(text: string): number {
  const runs = text.match(/[\uff61-\uff9f]+/g) ?? [];
  return runs.reduce((count, run) => count + run.length, 0);
}

/** @purity pure */
function unreadableCount(text: string, encoding: string): number {
  const passed = isJapanese(encoding) ? (text.match(/[\u0080-\u009f]/g) ?? []).length : 0;
  return passed + text.split(UNREADABLE).length - 1;
}

/**
 * Spec: INV-89 (1).
 * Summary: The function shall return the pattern of what shows that a text surely is Japanese: kana, common kanji (JIS level 1; two or more in a row for Shift_JIS), and three or more half-width katakana in a row.
 * Why: In Shift_JIS the accented small letters of Western text make rare kanji (JIS level 2), and a quotation mark with the byte after it makes one common kanji. In EUC-JP small letters never make a common kanji. Capitals with accents make half-width katakana, seldom three in a row.
 * Why: Rows 16 to 47 of EUC-JP are the kanji of level 1, so no list of them is bundled (NE-24).
 * @purity pure
 */
function japaneseSigns(encoding: string): RegExp {
  const rows = bytePairs(indexRange(0xb0, 0xd0), indexRange(0xa1, 0xff)).flat();
  const commonKanji = decodeAs(Uint8Array.from(rows), "euc-jp").replace(/[^\u4e00-\u9fff]/g, "");
  const shortestRun = encoding === "euc-jp" ? 1 : 2;
  return new RegExp(`[\\u3041-\\u30ff]|[${commonKanji}]{${shortestRun},}|[\\uff61-\\uff9f]{3,}`, "g");
}

// Why: A small kana or an "i" and the kana after it repeat these first bytes of kana three times.
const KANA_LEADS: Readonly<Record<string, readonly number[]>> = { shift_jis: [0x83], "euc-jp": [0xa4, 0xa5] };

/**
 * Spec: INV-89 (1).
 * Summary: The function shall put a space in the place of each byte that is not ASCII and stands between two of the same, but leave the first bytes of kana of the encoding.
 * Why: A row of dashes or dots in a Western text reads in Shift_JIS as one common kanji or one half-width katakana many times, and in EUC-JP also as one common kanji.
 * @purity pure
 */
function withoutRows(bytes: Uint8Array, encoding: string): Uint8Array {
  const kanaLeads = KANA_LEADS[encoding];
  /** @purity pure */
  const isLeft = (byte: number) => byte < 0x80 || kanaLeads.includes(byte);
  /** @purity pure */
  const isInRow = (byte: number, at: number) => bytes[at - 1] === byte && bytes[at + 1] === byte;
  return bytes.map((byte, at) => (!isLeft(byte) && isInRow(byte, at) ? 0x20 : byte));
}

/**
 * Summary: The function shall count the characters that show that a text surely is in the encoding: any that is not ASCII for UTF-8, and those of japaneseSigns for Shift_JIS and EUC-JP.
 * Why: Western bytes hardly ever make a sequence of UTF-8.
 * @purity pure
 */
function signCount(text: string, encoding: string): number {
  const signs = isJapanese(encoding) ? japaneseSigns(encoding) : /[^\u0000-\u007f\ufffd]/g;
  return (text.match(signs) ?? []).reduce((count, run) => count + run.length, 0);
}

/**
 * Spec: INV-89 (1).
 * Summary: The function shall guess the encoding of bytes that no encoding of the guess can read whole: Windows-1252 when no reading in UTF-8, Shift_JIS or EUC-JP shows as many signs of its encoding as places it cannot read, else the reading of those three that leaves the fewest such places (ties: the fewest half-width katakana, then this order).
 * Why: Windows-1252 reads any bytes, so it is named only when the others fail, and one broken byte in a Japanese or a UTF-8 text must not make it read as Western.
 * Why: Bytes that no character of Windows-1252 has are common in Japanese text.
 * @purity pure
 */
function guessForBroken(bytes: Uint8Array): { text: string; encoding: string } {
  /** @purity pure */
  const read = ["utf-8", "shift_jis", "euc-jp"].map((encoding) => {
    const text = decodeAs(bytes, encoding);
    const signs = signCount(isJapanese(encoding) ? decodeAs(withoutRows(bytes, encoding), encoding) : text, encoding);
    return { text, encoding, lost: unreadableCount(text, encoding), signs, kana: halfWidthKanaCount(text) };
  });
  const western = decodeAs(bytes, "windows-1252");
  if (!CONTROL_FROM_BYTE.test(western) && read.every(({ signs, lost }) => signs < lost)) return { text: western, encoding: "windows-1252" };
  const [{ text, encoding }] = read.sort((a, b) => a.lost - b.lost || a.kana - b.kana); // Why: The sort keeps the order of those that are even.
  return { text, encoding };
}

/**
 * Summary: For bytes with no BOM that are not valid UTF-8, the function shall guess (NE-15) strict Shift_JIS or strict EUC-JP, the one with fewer half-width katakana when both decode (ties: Shift_JIS), and guessForBroken when neither does.
 * Why: One broken byte in a UTF-8 text must not make it read as another encoding.
 * Summary: The function shall set valid to true only for UTF-8 (with or without BOM) that decoded without error.
 * @purity pure
 */
export function decodeFileBytes(bytes: Uint8Array): { text: string; encoding: string; hasBom: boolean; valid: boolean } {
  const bom = detectBom(bytes);
  if (bom) {
    const strict = decodeStrict(bytes, bom);
    const text = strict ?? decodeAs(bytes, bom);
    return { text, encoding: bom, hasBom: true, valid: bom === "utf-8" && strict !== null };
  }
  const utf8 = decodeStrict(bytes, "utf-8");
  if (utf8 !== null) return { text: utf8, encoding: "utf-8", hasBom: false, valid: true };

  /** @purity pure */
  const wholeIn = (encoding: string): string | null => {
    const { text, isLossy } = readAs(bytes, encoding);
    return isLossy ? null : text;
  };
  const sjis = wholeIn("shift_jis");
  const euc = wholeIn("euc-jp");
  const isShiftJisLikelier = sjis !== null && (euc === null || halfWidthKanaCount(sjis) <= halfWidthKanaCount(euc));
  if (isShiftJisLikelier) {
    return { text: sjis, encoding: "shift_jis", hasBom: false, valid: false };
  }
  if (euc !== null) return { text: euc, encoding: "euc-jp", hasBom: false, valid: false };
  return { ...guessForBroken(bytes), hasBom: false, valid: false };
}

/**
 * @purity pure
 * @param encoding - one of TEXT_ENCODINGS
 */
export function decodeAs(bytes: Uint8Array, encoding: string): string {
  return new TextDecoder(encoding).decode(bytes);
}

// Section: Reverse tables (Shift_JIS, EUC-JP, Windows-1252)

const NOT_ENCODABLE = -1;

// Summary: Each list shall be filled once per encoding on the first save in it, holding at the index of a code point its bytes (one byte as its value, two bytes as (lead << 8) | trail) or NOT_ENCODABLE.
// Why: A save looks up every character, and 1,000,000 places in a list take about 1 ms, where as many keys in a Map take about 6 ms (measured 2026-12-23).
const byteLists: Map<string, Int32Array> = new Map();

/**
 * Summary: The function shall return the one code point a byte sequence decodes to, or -1 for an error, U+FFFD or more than one code point.
 * @purity pure
 * @param decoder - a non-strict decoder, not streaming
 * @param seq - one or two bytes
 */
function decodeOne(decoder: TextDecoder, seq: number[]): number {
  const s = decoder.decode(Uint8Array.from(seq));
  const cp = s.codePointAt(0);
  const isOneCharacter = cp !== undefined && cp !== 0xfffd && String.fromCodePoint(cp).length === s.length;
  if (!isOneCharacter) return -1;
  return cp;
}

/**
 * Summary: The function shall return each lead byte with each trail byte, in ascending order.
 * @purity pure
 */
function bytePairs(leads: number[], trails: number[]): number[][] {
  return leads.flatMap((lead) => trails.map((trail) => [lead, trail]));
}

/**
 * Summary: The function shall build the reverse table by decoding every byte sequence in ascending order and keeping the first one per code point, plus, for the Japanese ones, the WHATWG encoder's own rules (U+00A5 -> 0x5C, U+203E -> 0x7E, U+2212 as U+FF0D).
 * Why: Shift_JIS skips the leads 0xED-0xEF (NEC-selected IBM extensions, pointers
 * 8272-8835), because the WHATWG encoder does not write them.
 * Why: EUC-JP has no 3-byte 0x8F sequences (JIS X 0212), because the WHATWG encoder does not write them either.
 * @purity pure
 */
export function buildReverseTable(encoding: TableEncoding): Map<number, number> {
  const decoder = new TextDecoder(encoding);
  if (encoding === "windows-1252") return new Map(indexRange(0x00, 0x100).map((byte) => [decodeOne(decoder, [byte]), byte]));
  const ascii = indexRange(0x00, 0x80).map((byte) => [byte]);
  const halfWidthKana = indexRange(0xa1, 0xe0);
  const seqs =
    encoding === "shift_jis"
      ? [
          ...ascii,
          [0x80],
          ...halfWidthKana.map((byte) => [byte]),
          ...bytePairs([...indexRange(0x81, 0xa0), ...indexRange(0xe0, 0xed), ...indexRange(0xf0, 0xfd)], [...indexRange(0x40, 0x7f), ...indexRange(0x80, 0xfd)]),
        ]
      : [...ascii, ...bytePairs([0x8e], halfWidthKana), ...bytePairs(indexRange(0xa1, 0xff), indexRange(0xa1, 0xff))];
  const table: Map<number, number> = new Map();
  for (const seq of seqs) {
    const cp = decodeOne(decoder, seq);
    if (cp >= 0 && !table.has(cp)) table.set(cp, seq.length === 1 ? seq[0] : (seq[0] << 8) | seq[1]);
  }
  table.set(0xa5, 0x5c);
  table.set(0x203e, 0x7e);
  if (table.has(0xff0d)) table.set(0x2212, table.get(0xff0d) as number);
  return table;
}

/**
 * Why: The list is built on the first call and kept in the module, so its entries (about 7,000 for a Japanese one) are not built again.
 * @purity non-pure
 */
function bytesByCodePoint(encoding: TableEncoding): Int32Array {
  const known = byteLists.get(encoding);
  if (known) return known;
  const list = new Int32Array(0x10000).fill(NOT_ENCODABLE);
  for (const [codePoint, bytes] of buildReverseTable(encoding)) list[codePoint] = bytes;
  byteLists.set(encoding, list);
  return list;
}

/**
 * Why: A CRLF ends its line at the LF, so a CR counts only when no LF follows.
 * @purity pure
 */
function isLineEndAt(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  return c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10);
}

/**
 * Summary: The function shall list the lines (1-based, split on CRLF, LF or CR) that hold a code point the encoding lacks, and the bytes are then not used.
 * @purity pure
 */
function encodeWithList(text: string, list: Int32Array): { bytes: Uint8Array; unencodableLines: number[] } {
  const out = new Uint8Array(text.length * 2);
  const unencodableLines: number[] = [];
  let n = 0;
  let line = 1;
  /** @purity non-pure */
  forEachCodePoint(text, (codePoint, index) => {
    if (codePoint <= 0xffff && isLineEndAt(text, index)) line++;
    const code = codePoint < list.length ? list[codePoint] : NOT_ENCODABLE;
    if (code === NOT_ENCODABLE) {
      if (unencodableLines.at(-1) !== line) unencodableLines.push(line);
      return;
    }
    if (code > 0xff) out[n++] = code >> 8;
    out[n++] = code & 0xff;
  });
  return { bytes: out.slice(0, n), unencodableLines };
}

/**
 * Why: UTF-8 cannot write a lone surrogate; TextEncoder would put U+FFFD in its place.
 * @purity pure
 */
export function loneSurrogateLines(text: string): number[] {
  // Why: Most texts have none, and this pattern without the u flag is the fastest way to know.
  if (!/[\ud800-\udbff](?![\udc00-\udfff])|(?:[^\ud800-\udbff]|^)[\udc00-\udfff]/.test(text)) return [];
  const lines: number[] = [];
  let line = 1;
  // Why: With the u flag a surrogate pair is one character, so only a lone surrogate matches.
  for (const found of text.match(/\r\n?|\n|[\ud800-\udfff]/gu) ?? []) {
    if (/[\r\n]/.test(found)) line++;
    else if (lines[lines.length - 1] !== line) lines.push(line);
  }
  return lines;
}

/** @purity pure */
function encodeUtf16(text: string, littleEndian: boolean, hasBom: boolean): Uint8Array {
  const mark = hasBom ? (littleEndian ? BOMS["utf-16le"] : BOMS["utf-16be"]) : [];
  const codes = charCodesOf(text);
  // Why: Every machine that a supported browser runs on keeps the low byte first, so only the other order needs a swap.
  const ordered = littleEndian ? codes : swappedBytesOf(codes);
  const out = new Uint8Array(mark.length + ordered.byteLength);
  out.set(mark);
  out.set(new Uint8Array(ordered.buffer), mark.length);
  return out;
}

/**
 * Summary: text shall be final (line endings applied), and hasBom counts for utf-8 and utf-16* only.
 * Summary: When a line holds a character the encoding cannot write, the function shall return empty bytes (the caller does not save) and list those lines in unencodableLines, 1-based, as in the LF text.
 * Why: The reverse table of an encoding is built once and kept in the module; the result depends on the arguments only.
 * @purity semi-pure-immutable
 * @param encoding - one of TEXT_ENCODINGS
 */
export function encodeText(text: string, encoding: string, hasBom: boolean): { bytes: Uint8Array; unencodableLines: number[] } {
  if (hasTable(encoding)) {
    const result = encodeWithList(text, bytesByCodePoint(encoding));
    return result.unencodableLines.length > 0 ? { bytes: new Uint8Array(0), unencodableLines: result.unencodableLines } : result;
  }
  const lone = loneSurrogateLines(text);
  if (lone.length > 0) return { bytes: new Uint8Array(0), unencodableLines: lone };
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    return { bytes: encodeUtf16(text, encoding === "utf-16le", hasBom), unencodableLines: [] };
  }
  const body = new TextEncoder().encode(text);
  if (!hasBom) return { bytes: body, unencodableLines: [] };
  const out = new Uint8Array(body.length + 3);
  out.set(BOMS["utf-8"]);
  out.set(body, 3);
  return { bytes: out, unencodableLines: [] };
}

// Section: Line endings

/**
 * Summary: The function shall count a CRLF once, as crlf.
 * @purity pure
 */
export function countLineEndings(text: string): { crlf: number; lf: number; cr: number } {
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const cr = (text.match(/\r/g) ?? []).length - crlf;
  return { crlf, lf, cr };
}

/** @purity pure */
export function hasMixedLineEndings(counts: { crlf: number; lf: number; cr: number }): boolean {
  return (counts.crlf > 0 ? 1 : 0) + (counts.lf > 0 ? 1 : 0) + (counts.cr > 0 ? 1 : 0) > 1;
}

/**
 * @purity pure
 * @returns each "\r\n", "\n" or "\r"
 */
export function lineEndingsOf(text: string): string[] {
  return text.match(/\r\n?|\n/g) ?? [];
}

/**
 * Spec: INV-44, INV-89.
 * Summary: The function shall return the most common ending, preferring "\n", then "\r\n", then "\r" on a tie, and "\n" when there are none.
 * Why: Every rule that picks one ending for a document (detectLineEnding, singleLineEnding, applyLineEndings) goes through this one.
 * @purity pure
 * @param counts - countLineEndings
 */
export function majorityLineEnding(counts: { crlf: number; lf: number; cr: number }): "\r\n" | "\n" | "\r" {
  if (counts.lf >= counts.crlf && counts.lf >= counts.cr) return "\n";
  return counts.crlf >= counts.cr ? "\r\n" : "\r";
}

/**
 * Summary: In mode "keep", the function shall give lines equal to the original from the start and from the end (not overlapping) the ending they had, and every other line break the majority ending of original.endings.
 * Summary: In any other mode, the function shall turn every LF into that ending, and end the text with a line ending only if lfText ends with "\n".
 * @purity pure
 * @param original - for "keep"
 */
export function applyLineEndings(
  lfText: string,
  mode: "\r\n" | "\n" | "\r" | "keep",
  original: { lines: string[]; endings: string[] },
): string {
  if (mode !== "keep") return mode === "\n" ? lfText : lfText.split("\n").join(mode);
  const lines = lfText.split("\n");
  const old = original.lines;
  const counts = { crlf: 0, lf: 0, cr: 0 };
  for (const ending of original.endings) counts[ending === "\n" ? "lf" : ending === "\r" ? "cr" : "crlf"]++;
  const fallback = majorityLineEnding(counts);
  const shift = old.length - lines.length; // Why: The suffix lines are the same from the end, so there old index = new index + shift.
  const prefixEnd = sameStartLength(lines, old);
  const suffixStart = lines.length - sameEndLength(lines, old, Math.min(lines.length, old.length) - prefixEnd);

  const parts: string[] = [];
  /** @purity non-pure */
  lines.forEach((line, i) => {
    parts.push(line);
    if (i < prefixEnd) parts.push(original.endings[i] ?? fallback);
    else if (i >= suffixStart) parts.push(original.endings[i + shift] ?? fallback);
    else parts.push(fallback);
  });
  parts.pop(); // Why: No line ending follows the last line.
  return parts.join("");
}

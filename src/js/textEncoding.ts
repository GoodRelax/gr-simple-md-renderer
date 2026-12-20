// Why: Shift_JIS and EUC-JP are written through a reverse table built from the
// browser's own TextDecoder, so no table is bundled (NE-24; reading NE-6, line endings NE-16, NE-25).

/** Summary: The encodings a file can be read and saved in, as WHATWG labels. */
export const TEXT_ENCODINGS = ["utf-8", "shift_jis", "euc-jp", "utf-16le", "utf-16be"];

const BOMS = {
  "utf-8": [0xef, 0xbb, 0xbf],
  "utf-16le": [0xff, 0xfe],
  "utf-16be": [0xfe, 0xff],
};

/** @purity pure */
export function detectBom(bytes: Uint8Array): "utf-8" | "utf-16le" | "utf-16be" | null {
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return "utf-8";
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return "utf-16le";
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return "utf-16be";
  return null;
}

/**
 * Spec: INV-18.
 * Why: One rule serves every encoding (owner ruling AQ11), so the NUL bytes of
 * UTF-16 text do not count; only a NUL character does.
 * @purity pure
 */
export function containsNul(text: string): boolean {
  return text.includes("\u0000");
}

/**
 * Summary: The function shall decode strictly and return null when the bytes are not valid in the encoding.
 * Why: TextDecoder strips a BOM of its own encoding, so the decoded text starts without it.
 * @purity pure
 */
function decodeStrict(bytes: Uint8Array, encoding: string): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Why: Kana and kanji of EUC-JP read as Shift_JIS turn into runs of half-width
 * katakana (U+FF61..U+FF9F), while real text rarely holds many.
 * @purity pure
 */
function halfWidthKanaCount(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 0xff61 && c <= 0xff9f) n++;
  }
  return n;
}

/**
 * Why: NE-15: without a BOM and valid UTF-8, the guess tries strict Shift_JIS and strict EUC-JP;
 * when both decode, the one with fewer half-width katakana wins (ties: Shift_JIS), and
 * when neither decodes, Shift_JIS decoded non-strictly (replacement chars) is used.
 * Summary: The function shall set valid to true only for UTF-8 (with or without BOM) that decoded without error.
 * @purity pure
 */
export function decodeFileBytes(bytes: Uint8Array): { text: string; encoding: string; bom: boolean; valid: boolean } {
  const bom = detectBom(bytes);
  if (bom) {
    const strict = decodeStrict(bytes, bom);
    const text = strict ?? decodeAs(bytes, bom);
    return { text, encoding: bom, bom: true, valid: bom === "utf-8" && strict !== null };
  }
  const utf8 = decodeStrict(bytes, "utf-8");
  if (utf8 !== null) return { text: utf8, encoding: "utf-8", bom: false, valid: true };

  const sjis = decodeStrict(bytes, "shift_jis");
  const euc = decodeStrict(bytes, "euc-jp");
  if (sjis !== null && (euc === null || halfWidthKanaCount(sjis) <= halfWidthKanaCount(euc))) {
    return { text: sjis, encoding: "shift_jis", bom: false, valid: false };
  }
  if (euc !== null) return { text: euc, encoding: "euc-jp", bom: false, valid: false };
  return { text: decodeAs(bytes, "shift_jis"), encoding: "shift_jis", bom: false, valid: false };
}

/**
 * @purity pure
 * @param encoding - one of TEXT_ENCODINGS
 */
export function decodeAs(bytes: Uint8Array, encoding: string): string {
  return new TextDecoder(encoding).decode(bytes);
}

// Section: Reverse tables (Shift_JIS, EUC-JP)

// Summary: Each table is filled once per encoding on the first save in it, mapping a code point to its bytes (one byte as its value, two bytes as (lead << 8) | trail).
const reverseTables: Map<string, Map<number, number>> = new Map();

/**
 * Summary: The function shall return the one code point a byte sequence decodes to, or -1 for an error, U+FFFD or more than one code point.
 * @purity pure
 * @param decoder - a non-strict decoder, not streaming
 * @param seq - one or two bytes
 */
function decodeOne(decoder: TextDecoder, seq: number[]): number {
  const s = decoder.decode(Uint8Array.from(seq));
  const cp = s.codePointAt(0);
  if (cp === undefined || cp === 0xfffd || String.fromCodePoint(cp).length !== s.length) return -1;
  return cp;
}

/**
 * Summary: The function shall build the reverse table by decoding every byte sequence in ascending order and keeping the first one per code point, plus the WHATWG encoder's own rules (U+00A5 -> 0x5C, U+203E -> 0x7E, U+2212 as U+FF0D).
 * Why: Shift_JIS skips the leads 0xED-0xEF (NEC-selected IBM extensions, pointers
 * 8272-8835), because the WHATWG encoder does not write them.
 * Why: EUC-JP has no 3-byte 0x8F sequences (JIS X 0212), because the WHATWG encoder does not write them either.
 * @purity pure
 */
export function buildReverseTable(encoding: "shift_jis" | "euc-jp"): Map<number, number> {
  const decoder = new TextDecoder(encoding);
  const seqs = [];
  for (let b = 0; b <= 0x7f; b++) seqs.push([b]);
  if (encoding === "shift_jis") {
    seqs.push([0x80]);
    for (let b = 0xa1; b <= 0xdf; b++) seqs.push([b]);
    for (let lead = 0x81; lead <= 0xfc; lead++) {
      if (lead >= 0xa0 && lead <= 0xdf) continue;
      if (lead >= 0xed && lead <= 0xef) continue;
      for (let trail = 0x40; trail <= 0xfc; trail++) if (trail !== 0x7f) seqs.push([lead, trail]);
    }
  } else {
    for (let b = 0xa1; b <= 0xdf; b++) seqs.push([0x8e, b]);
    for (let lead = 0xa1; lead <= 0xfe; lead++) {
      for (let trail = 0xa1; trail <= 0xfe; trail++) seqs.push([lead, trail]);
    }
  }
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
 * Why: The table is built on the first call and kept in the module, so its entries (about 7,000 each) are not built again.
 * @purity non-pure
 */
function reverseTableFor(encoding: "shift_jis" | "euc-jp"): Map<number, number> {
  let table = reverseTables.get(encoding);
  if (!table) {
    table = buildReverseTable(encoding);
    reverseTables.set(encoding, table);
  }
  return table;
}

/**
 * Why: A CRLF ends its line at the LF, so a CR counts only when no LF follows.
 * @purity pure
 */
function endsLineAt(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  return c === 10 || (c === 13 && text.charCodeAt(i + 1) !== 10);
}

/**
 * Summary: The function shall list the lines (1-based, split on CRLF, LF or CR) that hold a code point the table lacks, and the bytes are then not used.
 * @purity pure
 */
function encodeWithTable(text: string, table: Map<number, number>): { bytes: Uint8Array; unencodableLines: number[] } {
  const out = new Uint8Array(text.length * 2);
  const unencodableLines: number[] = [];
  let n = 0;
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const cp = text.codePointAt(i) as number;
    if (cp > 0xffff) i++;
    else if (endsLineAt(text, i)) line++;
    const code = table.get(cp);
    if (code === undefined) {
      if (unencodableLines[unencodableLines.length - 1] !== line) unencodableLines.push(line);
      continue;
    }
    if (code > 0xff) out[n++] = code >> 8;
    out[n++] = code & 0xff;
  }
  return { bytes: out.slice(0, n), unencodableLines };
}

/**
 * Why: UTF-8 cannot write a lone surrogate; TextEncoder would put U+FFFD in its place.
 * @purity pure
 */
function loneSurrogateLines(text: string): number[] {
  const lines: number[] = [];
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (endsLineAt(text, i)) {
      line++;
      continue;
    }
    if (c < 0xd800 || c > 0xdfff) continue;
    const next = text.charCodeAt(i + 1);
    if (c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
      i++;
      continue;
    }
    if (lines[lines.length - 1] !== line) lines.push(line);
  }
  return lines;
}

/** @purity pure */
function encodeUtf16(text: string, littleEndian: boolean, bom: boolean): Uint8Array {
  const head = bom ? 2 : 0;
  const out = new Uint8Array(head + text.length * 2);
  if (bom) out.set(littleEndian ? BOMS["utf-16le"] : BOMS["utf-16be"]);
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const at = head + i * 2;
    out[at + (littleEndian ? 0 : 1)] = c & 0xff;
    out[at + (littleEndian ? 1 : 0)] = c >> 8;
  }
  return out;
}

/**
 * Summary: The function shall encode final text (line endings applied), add the BOM for utf-8 and utf-16* only, and return no bytes plus the 1-based unencodableLines when a line holds a character the encoding cannot write; the line numbers are those of the LF text the endings were applied to, and the caller does not save when bytes is empty.
 * Why: The reverse table of Shift_JIS / EUC-JP is built once and kept in the module; the result depends on the arguments only.
 * @purity semi-pure-immutable
 * @param encoding - one of TEXT_ENCODINGS
 */
export function encodeText(text: string, encoding: string, bom: boolean): { bytes: Uint8Array; unencodableLines: number[] } {
  if (encoding === "shift_jis" || encoding === "euc-jp") {
    const result = encodeWithTable(text, reverseTableFor(encoding));
    return result.unencodableLines.length > 0 ? { bytes: new Uint8Array(0), unencodableLines: result.unencodableLines } : result;
  }
  const lone = loneSurrogateLines(text);
  if (lone.length > 0) return { bytes: new Uint8Array(0), unencodableLines: lone };
  if (encoding === "utf-16le" || encoding === "utf-16be") {
    return { bytes: encodeUtf16(text, encoding === "utf-16le", bom), unencodableLines: [] };
  }
  const body = new TextEncoder().encode(text);
  if (!bom) return { bytes: body, unencodableLines: [] };
  const out = new Uint8Array(body.length + 3);
  out.set(BOMS["utf-8"]);
  out.set(body, 3);
  return { bytes: out, unencodableLines: [] };
}

// Section: Line endings

/**
 * Summary: A CRLF counts once, as crlf.
 * @purity pure
 */
export function countLineEndings(text: string): { crlf: number; lf: number; cr: number } {
  const counts = { crlf: 0, lf: 0, cr: 0 };
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        counts.crlf++;
        i++;
      } else counts.cr++;
    } else if (c === 10) counts.lf++;
  }
  return counts;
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
  const endings = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        endings.push("\r\n");
        i++;
      } else endings.push("\r");
    } else if (c === 10) endings.push("\n");
  }
  return endings;
}

/**
 * Summary: The function shall return the most common ending, preferring "\n", then "\r\n", then "\r" on a tie, and "\n" when there are none.
 * @purity pure
 */
function majorityEnding(endings: string[]): string {
  const order = ["\n", "\r\n", "\r"];
  const counts = [0, 0, 0];
  for (const e of endings) counts[order.indexOf(e)]++;
  let best = 0;
  for (let k = 1; k < order.length; k++) if (counts[k] > counts[best]) best = k;
  return order[best];
}

/**
 * Summary: In mode "keep", the function shall give lines equal to the original from the start and from the end (not overlapping) the ending they had, and every other line break the majority ending of original.endings.
 * Why: Any other mode turns every LF into that ending, and the text ends with a line ending only if lfText ends with "\n".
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
  const fallback = majorityEnding(original.endings);
  const limit = Math.min(lines.length, old.length);
  let prefix = 0;
  while (prefix < limit && lines[prefix] === old[prefix]) prefix++;
  let suffix = 0;
  while (suffix < limit - prefix && lines[lines.length - 1 - suffix] === old[old.length - 1 - suffix]) suffix++;

  const parts = [];
  const shift = old.length - lines.length; // Why: The suffix lines are the same from the end, so there old index = new index + shift.
  for (let i = 0; i < lines.length; i++) {
    parts.push(lines[i]);
    if (i === lines.length - 1) break;
    let ending = fallback;
    if (i < prefix && i < original.endings.length) ending = original.endings[i];
    else if (i >= lines.length - suffix && i + shift < original.endings.length) ending = original.endings[i + shift];
    parts.push(ending);
  }
  return parts.join("");
}

// Spec: INV-89.
// Summary: The module shall write a text in an encoding, with a table that it builds once.

import type { TableEncoding } from "./textEncoding.ts";
import { NOT_ENCODABLE, buildReverseTable, hasTable, encodeWithList, loneSurrogateLines, encodeUtf16, BOMS } from "./textEncoding.ts";

// Summary: Each list shall be filled once per encoding on the first save in it, holding at the index of a code point its bytes (one byte as its value, two bytes as (lead << 8) | trail) or NOT_ENCODABLE.
// Why: A save looks up every character, and 1,000,000 places in a list take about 1 ms, where as many keys in a Map take about 6 ms (measured 2026-12-23).
const byteLists: Map<string, Int32Array> = new Map();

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

// Section: non-pure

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

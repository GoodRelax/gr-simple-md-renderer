import { countLineEndings, decodeAs, decodeFileBytes, decodeStrict, hasMixedLineEndings, majorityLineEnding, readAs } from "./textEncoding.ts";
import { areSameBytes } from "./ranges.ts";
import type { ReadText } from "./textEncoding.ts";
import type CodeDocument from "./classes/CodeDocument.ts";

type ReadingOfDocument = Pick<CodeDocument, "encoding" | "lineEndingMode" | "diskBytes">;

/** Summary: The map shall give, for each encoding without a BOM, the one that many of its bytes can be read in too. */
const LOOK_ALIKE: Readonly<Record<string, string | undefined>> = { shift_jis: "euc-jp", "euc-jp": "shift_jis" };

/**
 * Summary: The function shall tell whether the bytes can be a text in the look-alike of an encoding, and the bytes before could not.
 * Why: Half-width katakana in EUC-JP are kanji in Shift_JIS, so the guess of a short file tells nothing.
 * @purity pure
 */
function isNowInLookAlike(bytes: Uint8Array, text: string, { encoding, diskBytes }: ReadingOfDocument): boolean {
  const other = LOOK_ALIKE[encoding];
  if (!other) return false;
  const inOther = decodeStrict(bytes, other);
  const isOtherText = inOther !== null && inOther !== text;
  return isOtherText && (diskBytes === null || decodeStrict(diskBytes, other) === null);
}

/**
 * Summary: The function shall return the text when the bytes still are a file in the encoding of the document, else null.
 * Why: Bytes of another encoding can decode without an error (UTF-8 and EUC-JP kana as Shift_JIS), so a drop must read the same text too, and changed bytes are asked about again when the user chose against the guess.
 * Why: Nearly any bytes of an even length can be read as UTF-16, so only a BOM tells that changed bytes are UTF-16.
 * Why: Bytes that did not change are read as before, also when the encoding cannot read all of them, because the user was asked about them already.
 * @purity pure
 */
function textInSameEncoding(bytes: Uint8Array, reading: ReadingOfDocument): string | null {
  const { encoding, diskBytes } = reading;
  if (diskBytes !== null && areSameBytes(bytes, diskBytes)) return decodeAs(bytes, encoding);
  const text = decodeStrict(bytes, encoding);
  if (text === null) return null;
  const guess = decodeFileBytes(bytes);
  const isOtherByBom = guess.hasBom ? guess.encoding !== encoding : encoding.startsWith("utf-16");
  const isSure = guess.text === text && !isOtherByBom;
  return isSure && !isNowInLookAlike(bytes, text, reading) ? text : null;
}

/**
 * Summary: The function shall return the line ending mode for the text read again, or null when the user has to choose one.
 * Why: Who chose one ending for a mixed file was asked already, so a file that is still mixed is not asked about again.
 * @purity pure
 */
function lineEndingModeAfter(text: string, { encoding, lineEndingMode, diskBytes }: ReadingOfDocument): CodeDocument["lineEndingMode"] | null {
  const counts = countLineEndings(text);
  if (hasMixedLineEndings(counts)) {
    const wasMixed = lineEndingMode === "keep" || (diskBytes !== null && hasMixedLineEndings(countLineEndings(decodeAs(diskBytes, encoding))));
    return wasMixed ? lineEndingMode : null;
  }
  const isWithoutBreaks = counts.crlf + counts.lf + counts.cr === 0;
  return isWithoutBreaks && lineEndingMode !== "keep" ? lineEndingMode : majorityLineEnding(counts);
}

/**
 * Spec: INV-89 (6).
 * Summary: The function shall read a code file again as its document was read, with the line endings that the file has now, or return null when the file must be opened as a new one.
 * Why: Another app can write the file in another encoding or with other line endings, and the next save would then break it without a word.
 * @purity pure
 */
export function decodeAsBefore(bytes: Uint8Array, reading: ReadingOfDocument): (Pick<CodeDocument, "lineEndingMode"> & ReadText) | null {
  const text = textInSameEncoding(bytes, reading);
  const lineEndingMode = text === null ? null : lineEndingModeAfter(text, reading);
  return text === null || lineEndingMode === null ? null : { ...readAs(bytes, reading.encoding), lineEndingMode };
}

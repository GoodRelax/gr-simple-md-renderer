import { countLineEndings, decodeAs, decodeFileBytes, decodeStrict, hasMixedLineEndings, majorityLineEnding } from "./textEncoding.ts";
import type CodeDocument from "./classes/CodeDocument.ts";

type ReadingOfDocument = Pick<CodeDocument, "encoding" | "lineEndingMode" | "diskBytes">;

/**
 * Summary: The function shall return the text when the bytes still are a file in the encoding of the document, else null.
 * Why: Bytes of another encoding can decode without an error (UTF-8 kana as Shift_JIS), so what a drop would guess is asked too; the user may have chosen against the guess, and then the guess is the same as for the bytes before.
 * @purity pure
 */
function textInSameEncoding(bytes: Uint8Array, { encoding, diskBytes }: ReadingOfDocument): string | null {
  const text = decodeStrict(bytes, encoding);
  if (text === null) return null;
  const guess = decodeFileBytes(bytes);
  if (guess.text === text) return text;
  const isGuessAsBefore = !guess.valid && diskBytes !== null && decodeFileBytes(diskBytes).encoding === guess.encoding;
  return isGuessAsBefore ? text : null;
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
export function decodeAsBefore(bytes: Uint8Array, reading: ReadingOfDocument): Pick<CodeDocument, "text" | "lineEndingMode"> | null {
  const text = textInSameEncoding(bytes, reading);
  const lineEndingMode = text === null ? null : lineEndingModeAfter(text, reading);
  return text === null || lineEndingMode === null ? null : { text, lineEndingMode };
}

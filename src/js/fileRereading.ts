import { countLineEndings, decodeAs, decodeFileBytes, hasMixedLineEndings, majorityLineEnding, readAs } from "./textEncoding.ts";
import { areSameBytes } from "./ranges.ts";
import type { ReadText } from "./textEncoding.ts";
import type CodeDocument from "./classes/CodeDocument.ts";
import { encodeText } from "./textWriting.ts";

// Spec: INV-89 (6), INV-89 (10).
// Summary: The module shall hold what decides how a file is read again (Reload), for the Markdown and the code documents alike.

/** Summary: The type shall be how the file of a document was read before: in which encoding, and which bytes (null: not known). */
export type ReadBefore = { encoding: string; bytes: Uint8Array | null };

type ReadCodeBefore = Pick<CodeDocument, "encoding" | "lineEndingMode" | "diskBytes">;

/** Summary: The map shall give, for each encoding that a guess can name, the others whose short texts it reads as other characters. */
const LOOK_ALIKES: Readonly<Record<string, readonly string[] | undefined>> = {
  shift_jis: ["euc-jp", "utf-16le", "utf-16be"],
  "euc-jp": ["shift_jis", "utf-16le", "utf-16be"],
};

/**
 * Summary: The function shall tell whether the bytes are a Japanese text in the other encoding, and another text than in this one.
 * Why: UTF-16 reads nearly any bytes, but only as rare characters that Shift_JIS does not hold, so such a text is none that a user wrote.
 * @purity semi-pure-immutable
 */
function isTextInOther(bytes: Uint8Array, encoding: string, other: string): boolean {
  const { text, isLossy } = readAs(bytes, other);
  if (isLossy || text === decodeAs(bytes, encoding)) return false;
  return encodeText(text, "shift_jis", false).unencodableLines.length === 0;
}

/**
 * Summary: The function shall tell whether the bytes are a text in a look-alike of the encoding, and those before were none.
 * Why: Half-width katakana in EUC-JP are kanji in Shift_JIS, so the guess of a short file tells nothing. A text that both read alike (ASCII) tells nothing either, so it does not count for the bytes before.
 * @purity semi-pure-immutable
 */
function isNowInLookAlike(bytes: Uint8Array, { encoding, bytes: bytesBefore }: ReadBefore): boolean {
  /** @purity semi-pure-immutable */
  return (LOOK_ALIKES[encoding] ?? []).some((other) => {
    const wasTextInOther = bytesBefore !== null && isTextInOther(bytesBefore, encoding, other);
    return !wasTextInOther && isTextInOther(bytes, encoding, other);
  });
}

/**
 * Spec: INV-89 (6), INV-89 (10).
 * Summary: The function shall read the bytes in the encoding of before when they surely still are in it, else return null, and the user is asked.
 * Why: That an encoding can read the bytes proves little: Shift_JIS reads the kana of UTF-8 and EUC-JP as other characters, so the guess must read the same text too, and changed bytes are asked about again when the user chose against the guess.
 * Why: Nearly any bytes of an even length can be read as UTF-16, so only a BOM tells that changed bytes are UTF-16, and a file that became empty is UTF-8 from now on.
 * Why: Bytes that did not change are read as before, also when the encoding cannot read all of them, because the user was asked about them already.
 * @purity semi-pure-immutable
 */
export function readAsBefore(bytes: Uint8Array, before: ReadBefore): (ReadText & { encoding: string }) | null {
  const { encoding } = before;
  const read = { ...readAs(bytes, encoding), encoding };
  if (before.bytes !== null && areSameBytes(bytes, before.bytes)) return read;
  if (read.isLossy) return null;
  const guess = decodeFileBytes(bytes);
  const isUtf16WithoutBom = encoding.startsWith("utf-16") && !guess.hasBom;
  const isInDoubt = isUtf16WithoutBom || isNowInLookAlike(bytes, before);
  return guess.text === read.text && !isInDoubt ? read : null;
}

/**
 * Summary: The function shall return the line ending mode for the text read again, or null when the user has to choose one.
 * Why: Who chose one ending for a mixed file was asked already, so a file that is still mixed is not asked about again.
 * @purity pure
 */
function lineEndingModeAfter(text: string, { encoding, lineEndingMode, diskBytes }: ReadCodeBefore): CodeDocument["lineEndingMode"] | null {
  const counts = countLineEndings(text);
  if (hasMixedLineEndings(counts)) {
    const wasMixed = diskBytes !== null && hasMixedLineEndings(countLineEndings(decodeAs(diskBytes, encoding)));
    return wasMixed ? lineEndingMode : null;
  }
  const isWithoutBreaks = counts.crlf + counts.lf + counts.cr === 0;
  return isWithoutBreaks && lineEndingMode !== "keep" ? lineEndingMode : majorityLineEnding(counts);
}

/**
 * Spec: INV-89 (6).
 * Summary: The function shall read a code file again as its document was read, with the line endings that the file has now, or return null when the file must be opened as a new one.
 * Why: Another app can write the file in another encoding or with other line endings, and the next save would then break it without a word.
 * @purity semi-pure-immutable
 */
export function readCodeAsBefore(bytes: Uint8Array, before: ReadCodeBefore): (ReadText & Pick<CodeDocument, "lineEndingMode">) | null {
  const read = readAsBefore(bytes, { encoding: before.encoding, bytes: before.diskBytes });
  const lineEndingMode = read && lineEndingModeAfter(read.text, before);
  return read && lineEndingMode ? { ...read, lineEndingMode } : null;
}

import { countLineEndings, decodeFileBytes, detectBom, hasMixedLineEndings, readAs } from "./textEncoding.ts";
import { checkTextToOpen } from "./fileOpenChecks.ts";
import { singleLineEnding } from "./classes/CodeDocument.ts";
import type CodeFileDialog from "./classes/CodeFileDialog.ts";
import type { LoadedMarkdown } from "./classes/DocumentSession.ts";
import type { ReadText } from "./textEncoding.ts";

/** Summary: The type shall be the dialog that asks how to read a file. */
export type FileDialog = Pick<CodeFileDialog, "askOpen" | "closeOpen">;

type ReadCode = ReadText & { encoding: string; lineEndingMode: "\r\n" | "\n" | "\r" | "keep" };

/**
 * Summary: The type shall be what a reading gives: at once when nothing is to ask, else after the answer, and null when the user closed the dialog.
 * Why: A caller that waits only for an answer keeps the read of a file and the checks after it one synchronous step, so no save can end between them (INV-54).
 */
type Reading<Read> = Read | Promise<Read | null>;

/** @purity non-pure */
async function askEncoding(dialog: FileDialog, question: Parameters<FileDialog["askOpen"]>[0]): Promise<ReadCode | null> {
  const choice = await dialog.askOpen(question);
  if (!choice) return null;
  const read = readAs(question.bytes, choice.encoding);
  checkTextToOpen(read.text);
  return { ...choice, ...read };
}

/**
 * Spec: INV-89, INV-18 (5).
 * Summary: The function shall read the text of a code file from its bytes, and ask in the dialog when they are not valid UTF-8 or their line endings are mixed.
 * @purity non-pure
 * @throws {FileRefusal} the text holds U+0000, before the dialog or in the encoding chosen there
 */
export function readCodeText(dialog: FileDialog, fileName: string, bytes: Uint8Array): Reading<ReadCode> {
  const decoded = decodeFileBytes(bytes);
  checkTextToOpen(decoded.text);
  const counts = countLineEndings(decoded.text);
  const mixed = hasMixedLineEndings(counts);
  if (decoded.valid && !mixed) return { text: decoded.text, isLossy: false, encoding: decoded.encoding, lineEndingMode: singleLineEnding(counts) };
  return askEncoding(dialog, { fileName, bytes, decoded, counts, mixed });
}

/**
 * Spec: INV-89 (10).
 * Summary: The function shall return whether a file that is not valid UTF-8 is surely still in the encoding it was opened in, once that encoding can read all of it: the BOM, or the guess for a file without one, names the same encoding.
 * Why: That an encoding can read the bytes proves little: it reads nearly any bytes of an even length as UTF-16, and much text in EUC-JP as Shift_JIS, as other characters.
 * @purity pure
 * @param decoded - decodeFileBytes
 */
export function isSureEncoding(decoded: { encoding: string }, openedIn: string): boolean {
  return decoded.encoding === openedIn;
}

/**
 * Spec: INV-44, INV-89 (10), INV-111.
 * Summary: The function shall read a Markdown file from its bytes, the same for a drop, the launcher and a Reload.
 * Summary: When the document was opened in another encoding before, the function shall read its file in that encoding again, and ask only when the file is no longer in it (INV-89 (10-j)).
 * Why: The bytes stay the baseline of the check before a save, whatever encoding they are read in, and only a UTF-8 file keeps its BOM, because a Markdown file is written in UTF-8 (NE-30).
 * @purity non-pure
 * @param openedIn - what the document was read in before; not given: it is opened now
 * @throws {FileRefusal} as readCodeText
 */
export function readMarkdown(dialog: FileDialog, fileName: string, bytes: Uint8Array, lastModified: number | null, openedIn = "utf-8"): Reading<LoadedMarkdown> {
  /** @purity pure */
  const loadedOf = ({ text, isLossy, encoding }: ReadText & { encoding: string }): LoadedMarkdown =>
    ({ text, isLossy, encoding, hasBom: encoding === "utf-8" && detectBom(bytes) === "utf-8", bytes, lastModified });
  const decoded = decodeFileBytes(bytes);
  if (!decoded.valid && isSureEncoding(decoded, openedIn)) {
    const read = readAs(bytes, openedIn);
    if (!read.isLossy) return loadedOf({ text: checkTextToOpen(read.text), isLossy: false, encoding: openedIn });
  }
  checkTextToOpen(decoded.text);
  if (decoded.valid) return loadedOf({ ...decoded, isLossy: false });
  const asked = askEncoding(dialog, { fileName, bytes, decoded, asksLineEnding: false }); // Why: The line endings of a Markdown file are the more frequent ones (INV-44).
  return asked.then((read) => read && loadedOf(read));
}

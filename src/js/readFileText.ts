// Spec: INV-44, INV-89.
// Summary: The module shall read the text of a file from its bytes, and ask how to read it when the bytes do not tell.
import { countLineEndings, decodeFileBytes, detectBom, hasMixedLineEndings, readAs } from "./textEncoding.ts";
import { checkTextToOpen } from "./fileOpenChecks.ts";
import { readAsBefore } from "./fileRereading.ts";
import { singleLineEnding } from "./classes/CodeDocument.ts";
import type { LoadedMarkdown } from "./classes/DocumentSession.ts";
import type { ReadBefore } from "./fileRereading.ts";
import type { ReadText } from "./textEncoding.ts";

/** Summary: The type shall be what the user is asked about a file: how its bytes were read, and whether the line endings are to choose too (true when left out). */
export type EncodingQuestion = {
  fileName: string;
  bytes: Uint8Array;
  decoded: { text: string; encoding: string; hasBom: boolean; valid: boolean };
  asksLineEnding?: boolean;
};
type EncodingAnswer = { encoding: string; lineEndingMode: "\r\n" | "\n" | "\r" | "keep" };

/** Summary: The type shall be the dialog that asks how to read a file (CodeFileDialog). */
export type FileDialog = {
  /** Summary: The method shall give the answer, or null when the user closed the dialog. */
  askOpen(question: EncodingQuestion): Promise<EncodingAnswer | null>;
  /** Summary: The method shall close the open question of a file that no longer comes. */
  closeOpen(): void;
};

type ReadCode = ReadText & EncodingAnswer;

/**
 * Summary: The type shall be what a reading gives: at once when nothing is to ask, else after the answer, and null when the user closed the dialog.
 * Why: A caller that waits only for an answer keeps the read of a file and the checks after it one synchronous step, so no save can end between them (INV-54).
 */
type Reading<Read> = Read | Promise<Read | null>;

/** @purity non-pure */
async function askEncoding(dialog: FileDialog, question: EncodingQuestion): Promise<ReadCode | null> {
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
  return askEncoding(dialog, { fileName, bytes, decoded });
}

/**
 * Spec: INV-44, INV-89 (10), INV-111.
 * Summary: The function shall read a Markdown file from its bytes, the same for a drop, the launcher and a Reload.
 * Summary: When the file is not valid UTF-8 and was read before, the function shall read it in the same encoding again, and ask only when the file is no longer in it (readAsBefore).
 * Why: The bytes stay the baseline of the check before a save, whatever encoding they are read in, and only a UTF-8 file keeps its BOM, because a Markdown file is written in UTF-8 (NE-30).
 * @purity non-pure
 * @param before - how a Reload read the file before; null: it is opened now
 * @throws {FileRefusal} as readCodeText
 */
export function readMarkdown(dialog: FileDialog, fileName: string, bytes: Uint8Array, lastModified: number | null, before: ReadBefore | null = null): Reading<LoadedMarkdown> {
  /** @purity pure */
  const loadedOf = ({ text, isLossy, encoding }: ReadText & { encoding: string }): LoadedMarkdown =>
    ({ text, isLossy, encoding, hasBom: encoding === "utf-8" && detectBom(bytes) === "utf-8", bytes, lastModified });
  const decoded = decodeFileBytes(bytes);
  checkTextToOpen(decoded.text);
  if (decoded.valid) return loadedOf({ ...decoded, isLossy: false });
  const again = before && readAsBefore(bytes, before);
  if (again) return loadedOf(again);
  const asked = askEncoding(dialog, { fileName, bytes, decoded, asksLineEnding: false }); // Why: The line endings of a Markdown file are the more frequent ones (INV-44).
  return asked.then((read) => read && loadedOf(read));
}

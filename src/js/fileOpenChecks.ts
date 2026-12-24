// Spec: INV-11, INV-18.
// Why: The owner ruled (AQ1, AQ9, AQ11) that the size and file type by name are checked before a file is read, and U+0000 in its decoded text after.
// Why: A drop and a Reload share the checks of the size and of U+0000, so the checks sit here, and a refusal is thrown as a FileRefusal for the caller to show its alert.

import { CONFIG, FILE_TYPE_BY_MATCH } from "./config.ts";
import { hasNul } from "./textEncoding.ts";
import FileRefusal from "./classes/FileRefusal.ts";

/**
 * Spec: INV-11, INV-18, 5.4.
 * Summary: The function shall return "tooLarge" over the size limit, else "markdown" or "code" by the file type of the lower-case extension and then of the whole name, and "notAllowed" for a file of no listed type.
 * Why: The content is not checked here, because U+0000 is checked after decoding (AQ11).
 * @purity semi-pure-immutable
 */
export function classifyDroppedFile(fileName: string, fileSize: number): "tooLarge" | "markdown" | "code" | "notAllowed" {
  if (fileSize > CONFIG.fileDrop.maxBytes) return "tooLarge";
  const ext = fileName.includes(".")
    ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase()
    : "";
  const type = FILE_TYPE_BY_MATCH.get(ext) ?? FILE_TYPE_BY_MATCH.get(fileName);
  return type ? type.open : "notAllowed";
}

/**
 * Spec: INV-18, INV-90 (6)(8).
 * Summary: The function shall tell whether a file of this name opens as Markdown.
 * Why: A save asks the same table as the opening, so a file never gets an encoding that its opening does not expect.
 * @purity semi-pure-immutable
 */
export function isMarkdownFileName(fileName: string): boolean {
  return classifyDroppedFile(fileName, 0) === "markdown";
}

/**
 * Spec: INV-11, INV-18 (1)-(4).
 * @purity semi-pure-immutable
 * @returns how it opens
 * @throws {FileRefusal} too large, or of no listed type
 */
export function checkFileToOpen(file: { name: string; size: number }): "markdown" | "code" {
  const kind = classifyDroppedFile(file.name, file.size);
  if (kind === "tooLarge" || kind === "notAllowed") throw new FileRefusal(kind);
  return kind;
}

/**
 * Spec: INV-18 (8).
 * Summary: The function shall check only the size of a file that a Reload reads again.
 * Why: The document is open already, and the name that the user saved it under can be of no listed type.
 * @purity pure
 * @throws {FileRefusal} too large
 */
export function checkFileToReload(file: { size: number }) {
  if (file.size > CONFIG.fileDrop.maxBytes) throw new FileRefusal("tooLarge");
}

/**
 * Spec: INV-18 (5).
 * Why: Owner ruling AQ11 refuses a text that holds U+0000.
 * @purity pure
 * @returns the text
 * @throws {FileRefusal} the text holds U+0000
 */
export function checkTextToOpen(text: string): string {
  if (hasNul(text)) throw new FileRefusal("binaryFile");
  return text;
}

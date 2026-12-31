// Spec: SC-27.
// Summary: The module shall read the extension, the file type and the language of a file name, and tell which extensions the save dialog takes.
import { FILE_TYPE_BY_MATCH } from "./config.ts";

/** @purity pure */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

// Why: The save dialog accepts only such an extension as a file type (NE-8); others are offered as "all files" only.
export const PICKER_EXTENSION = /^\.[A-Za-z0-9+]{1,15}$/;

/**
 * Spec: INV-18, INV-102, 5.3, 5.4.
 * Summary: The function shall return the row of the file type table for the lower-case extension, or for the whole name for Dockerfile and the like, and null for a name of no listed type.
 * Why: The opening and the colors read a name in this one place, so the two never take one file for two types.
 * @purity semi-pure-immutable
 */
export function fileTypeOfName(fileName: string) {
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : "";
  return FILE_TYPE_BY_MATCH.get(ext) ?? FILE_TYPE_BY_MATCH.get(fileName) ?? null;
}

/**
 * Summary: The function shall return the highlight.js language of a file of this name, and null for a file type of no colors and for no listed type.
 * @purity semi-pure-immutable
 */
export function languageOfFileName(fileName: string): string | null {
  return fileTypeOfName(fileName)?.hljs ?? null;
}

/**
 * Summary: The function shall return the language that a file of this name is colored in, "plaintext" for a name of no language.
 * @purity semi-pure-immutable
 */
export function languageOrPlaintext(fileName: string): string {
  return languageOfFileName(fileName) ?? "plaintext";
}

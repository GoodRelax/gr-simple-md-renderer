// Spec: SC-27.
// Summary: The module shall read the extension and the language of a file name, and tell which extensions the save dialog takes.
import { EXT_TO_HLJS } from "./config.ts";

/** @purity pure */
export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

// Why: The save dialog accepts only such an extension as a file type (NE-8); others are offered as "all files" only.
export const PICKER_EXTENSION = /^\.[A-Za-z0-9+]{1,15}$/;

/**
 * Summary: The function shall take the language from the extension, or from the whole name for Dockerfile and the like.
 * @purity semi-pure-immutable
 */
export function languageOfFileName(fileName: string): string | null {
  const ext = fileName.includes(".") ? fileName.slice(fileName.lastIndexOf(".")).toLowerCase() : "";
  return EXT_TO_HLJS.get(ext) ?? EXT_TO_HLJS.get(fileName) ?? null;
}

/**
 * Summary: The function shall return the language that a file of this name is colored in, "plaintext" for a name of no language.
 * @purity semi-pure-immutable
 */
export function languageOrPlaintext(fileName: string): string {
  return languageOfFileName(fileName) ?? "plaintext";
}

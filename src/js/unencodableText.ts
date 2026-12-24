import { CONFIG } from "./config.ts";

/**
 * Spec: INV-90 (3).
 * Summary: The function shall return the line numbers for a message, at most CONFIG.codeEdit.maxListedLines of them, and ", ..." for more.
 * @purity semi-pure-immutable
 * @param lines - 1-based
 */
export function listedLines(lines: readonly number[]): string {
  const max = CONFIG.codeEdit.maxListedLines;
  return lines.slice(0, max).join(", ") + (lines.length > max ? ", ..." : "");
}

/**
 * Spec: INV-90 (3), INV-44 (8).
 * Summary: The function shall return the text that tells which lines an encoding cannot write, the same for a Markdown file and a code file.
 * @purity semi-pure-immutable
 * @param encoding - one of TEXT_ENCODINGS
 */
export function unencodableMessage(encoding: string, lines: readonly number[]): string {
  const { encodingNames, unencodable } = CONFIG.messages.codeEdit;
  return unencodable((encodingNames as Record<string, string>)[encoding] ?? encoding, listedLines(lines));
}

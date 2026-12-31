// Spec: SC-27.
// Summary: The module shall make the lines, the line numbers and the blocks of the code editor as text.

import { countBefore, indexRange } from "./ranges.ts";

// Spec: INV-86 (a).
// Why: A block holds lines of the layer, so an edit writes again only its blocks.
export const BLOCK_CLASS = "code-edit-block";

/** @purity pure */
export function lineOfOffset(text: string, offset: number): number {
  return countBefore(text, "\n", offset);
}

/** @purity pure */
export function textBeforeInLine(text: string, offset: number): string {
  return text.slice(offset === 0 ? 0 : text.lastIndexOf("\n", offset - 1) + 1, offset);
}

/** @purity pure */
export function blockInnerHtml(lines: string[]): string {
  return `${lines.join("\n")}\n`;
}

/**
 * @purity pure
 * @param lines - the lines' HTML
 * @param counts - blockCounts
 */
export function blocksHtml(lines: string[], counts: number[]): string {
  let html = "";
  let at = 0;
  for (const count of counts) {
    html += `<span class="${BLOCK_CLASS}">${blockInnerHtml(lines.slice(at, at + count))}</span>`;
    at += count;
  }
  return html;
}

/** @purity pure */
export function gutterText(count: number): string {
  return Array.from({ length: count }, (_, i) => i + 1).join("\n");
}

/**
 * @purity pure
 * @param line - 0-based
 * @returns where the line's number starts in gutterText
 */
export function lineNumberCharIndex(line: number): number {
  // Summary: The list shall hold, for each digit place, how many of the numbers before the line's own have a digit there.
  const digits = indexRange(0, String(line).length).map((place) => line - 10 ** place + 1);
  return digits.reduce((sum, count) => sum + count, line); // Why: a line feed stands before each number but the first.
}

import { UNREADABLE, readAs, textBeforeUnreadable } from "./textEncoding.ts";
import { normalizeLineEndings } from "./textTransforms.ts";
import { displayWidth } from "./textWidth.ts";

// Spec: INV-89 (2).

const SHOWN_COLUMNS = 60; // Why: The box of the sample shows about this many columns of a line.
const COLUMNS_BEFORE = 30;
const TAB = " ".repeat(8);

/** @purity pure */
const columnsOf = (text: string) => displayWidth(text.replaceAll("\t", TAB));

/**
 * Summary: The function shall return the start of the last characters of a line that take at most COLUMNS_BEFORE columns.
 * @purity pure
 */
function startOfContext(line: string): number {
  let start = line.length;
  let columns = 0;
  for (const character of Array.from(line).reverse()) {
    columns += columnsOf(character);
    if (columns > COLUMNS_BEFORE) break;
    start -= character.length;
  }
  return start;
}

/**
 * Spec: INV-89 (2).
 * Summary: The function shall return the first lines of the bytes read in the encoding, and after them, with its number, the first line that holds a character outside ASCII and the first line that holds bytes the encoding cannot read, each unless the lines before it show the place.
 * Why: A wrong encoding changes only what is outside ASCII, so in a long English text the first lines look right, and the user would see nothing of the harm further down.
 * @purity pure
 * @param maxLines - how many first lines
 */
export function sampleOfText(bytes: Uint8Array, encoding: string, maxLines: number): string {
  const read = readAs(bytes, encoding);
  const text = normalizeLineEndings(read.text);
  const unreadableAt = read.isLossy ? normalizeLineEndings(textBeforeUnreadable(bytes, encoding)).length : -1;
  const lines = text.split("\n", maxLines);
  const shownFrom = lines.map((_line, index) => lines.slice(0, index).reduce((start, line) => start + line.length + 1, 0));
  for (const at of [text.search(/[^\u0000-\u007f]/), unreadableAt]) {
    if (at < 0) continue;
    const lineStart = text.lastIndexOf("\n", at - 1) + 1;
    /** @purity pure */
    const isShown = shownFrom.some((start) => {
      const isInLine = start >= lineStart && start <= at;
      return isInLine && columnsOf(text.slice(start, at)) < SHOWN_COLUMNS;
    });
    if (isShown) continue;
    const from = lineStart + startOfContext(text.slice(lineStart, at));
    const number = text.slice(0, lineStart).split("\n").length;
    lines.push(`${number}: ${from > lineStart ? "..." : ""}${text.slice(from).split("\n", 1)[0]}`);
    shownFrom.push(from);
  }
  const sample = lines.join("\n");
  return read.isLossy ? sample.replace(/[\u0080-\u009f]/g, UNREADABLE) : sample; // Why: A control character draws nothing, and the user must see the place.
}

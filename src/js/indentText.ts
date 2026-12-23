// Summary: The module shall give the indent unit of a file, Tab / Shift+Tab over the selected lines, and the indent that Enter carries to the new line (NE-5).

const INDENT_SIZES = [2, 4, 8];

/** @purity pure */
function isIndentChar(c: string): boolean {
  return c === " " || c === "\t";
}

/** @purity pure */
function blankRunLength(text: string, offset: number): number {
  let i = offset;
  while (i < text.length && isIndentChar(text[i])) i++;
  return i - offset;
}

/**
 * Summary: The function shall return "\t" when more indented lines start with a tab than with a space, otherwise the most common positive increase of leading spaces between non-blank lines among 2, 4 and 8 (a tie: the smaller), or fallback when no indented line gives one.
 * @purity pure
 * @param text - LF text
 */
export function inferIndentUnit(text: string, fallback = "    "): string {
  const lines = text.split("\n");
  let tabLines = 0;
  let spaceLines = 0;
  const increases = new Map(INDENT_SIZES.map((n) => [n, 0]));
  let previous = -1; // Summary: The variable shall hold the leading spaces of the previous non-blank space-indented (or flat) line.
  for (const line of lines) {
    const run = blankRunLength(line, 0);
    if (run === line.length) continue;
    if (line[0] === "\t") {
      tabLines++;
      previous = -1;
      continue;
    }
    if (run > 0) spaceLines++;
    const spaces = line[run - 1] === "\t" ? -1 : run; // Summary: The function shall leave out a mix of spaces then a tab.
    const isOneStepDeeper = previous >= 0 && spaces > previous && increases.has(spaces - previous);
    if (isOneStepDeeper) {
      increases.set(
        spaces - previous,
        (increases.get(spaces - previous) as number) + 1,
      );
    }
    previous = spaces;
  }
  if (tabLines > spaceLines) return "\t";
  let best = 0;
  for (const n of INDENT_SIZES) if ((increases.get(n) as number) > (best ? (increases.get(best) as number) : 0)) best = n;
  return best ? " ".repeat(best) : fallback;
}

/** @purity pure */
function lineStartOf(text: string, offset: number): number {
  return offset > 0 ? text.lastIndexOf("\n", offset - 1) + 1 : 0;
}

/**
 * Summary: The function shall return the offset that the last touched line holds, where a selection that ends at the start of a line does not touch that line and a caret touches its own line.
 * @purity pure
 */
function lastTouchedOffset(text: string, start: number, end: number): number {
  const isEndAtLineStart = end > start && end > 0 && text[end - 1] === "\n";
  return isEndAtLineStart ? end - 1 : end;
}

/**
 * Summary: The function shall return the start offsets of the touched lines from the line of start through the line of end.
 * @purity pure
 */
function touchedLineStarts(text: string, start: number, end: number): number[] {
  const last = lastTouchedOffset(text, start, end);
  const starts = [lineStartOf(text, start)];
  let i = text.indexOf("\n", starts[0]);
  while (i >= 0 && i < last) {
    starts.push(i + 1);
    i = text.indexOf("\n", i + 1);
  }
  return starts;
}

/**
 * Summary: The function shall apply each edit (remove `remove` chars at `at`, put `insert` there) and map the selection through them, where a position in a removed part goes to its start, a position at an insert moves with the text after it, and start goes to firstLine when the selection spans lines.
 * @purity pure
 * @param edits - in text order
 * @param firstLine - the first line's start when the selection spans lines, else null
 */
function applyLineEdits(
  text: string,
  edits: { at: number; remove: number; insert: string }[],
  start: number,
  end: number,
  firstLine: number | null,
): { text: string; start: number; end: number } {
  const parts = [];
  let from = 0;
  for (const e of edits) {
    parts.push(text.slice(from, e.at), e.insert);
    from = e.at + e.remove;
  }
  parts.push(text.slice(from));
  /** @purity pure */
  const map = (pos: number): number => {
    let delta = 0;
    for (const e of edits) {
      if (pos < e.at) break;
      if (pos < e.at + e.remove) return e.at + delta;
      delta += e.insert.length - e.remove;
    }
    return pos + delta;
  };
  return {
    text: parts.join(""),
    start: firstLine === null ? map(start) : firstLine,
    end: map(end),
  };
}

/**
 * Summary: The function shall indent the lines touched by [start, end) by one unit (Tab, NE-5), leaving empty lines empty when the range spans lines, and keep the selection over the same lines.
 * @purity pure
 * @param text - LF text
 * @param unit - e.g. "\t" or "    "
 */
export function indentLines(
  text: string,
  start: number,
  end: number,
  unit: string,
): { text: string; start: number; end: number } {
  const starts = touchedLineStarts(text, start, end);
  const spansLines = starts.length > 1;
  const isEmptyLine = (at: number) => at >= text.length || text[at] === "\n";
  const edits = starts
    .filter((at) => !spansLines || !isEmptyLine(at))
    .map((at) => ({ at, remove: 0, insert: unit }));
  return applyLineEdits(text, edits, start, end, spansLines ? starts[0] : null);
}

/**
 * Summary: The function shall outdent the lines touched by [start, end) (Shift+Tab, NE-5), each losing one unit, or else one leading tab, or else up to unit.length leading spaces.
 * @purity pure
 * @param text - LF text
 */
export function outdentLines(
  text: string,
  start: number,
  end: number,
  unit: string,
): { text: string; start: number; end: number } {
  const starts = touchedLineStarts(text, start, end);
  const edits = [];
  for (const at of starts) {
    let remove = 0;
    if (unit.length > 0 && text.startsWith(unit, at)) remove = unit.length;
    else if (text[at] === "\t") remove = 1;
    else while (remove < unit.length && text[at + remove] === " ") remove++;
    if (remove > 0) edits.push({ at, remove, insert: "" });
  }
  return applyLineEdits(text, edits, start, end, starts.length > 1 ? starts[0] : null);
}

/**
 * Summary: The function shall cut out the lines from the one holding start to the one holding end, indent or outdent them as indentLines / outdentLines do, and return the part that changed, or null when nothing changes.
 * Why: Review N1 wants the change of the touched lines only, with no work on the whole text.
 * @purity pure
 * @param text - LF text
 * @returns
 *   the part from at (removed) becomes inserted; start / end: the selection after
 */
export function indentChange(
  text: string,
  start: number,
  end: number,
  unit: string,
  outdent: boolean,
): { at: number; removed: string; inserted: string; start: number; end: number } | null {
  const from = lineStartOf(text, start);
  const last = lastTouchedOffset(text, start, end);
  const lineEnd = text.indexOf("\n", last);
  const to = lineEnd < 0 ? text.length : lineEnd;
  const removed = text.slice(from, to);
  const lines = (outdent ? outdentLines : indentLines)(removed, start - from, end - from, unit);
  if (lines.text === removed) return null;
  return { at: from, removed, inserted: lines.text, start: from + lines.start, end: from + lines.end };
}

/**
 * Summary: The function shall return the leading white space of the line, up to offset, which Enter carries to the new line (NE-5).
 * @purity pure
 * @param text - LF text
 */
export function leadingIndentAt(text: string, offset: number): string {
  const lineStart = lineStartOf(text, offset);
  const run = blankRunLength(text, lineStart);
  return text.slice(lineStart, Math.min(lineStart + run, Math.max(offset, lineStart)));
}

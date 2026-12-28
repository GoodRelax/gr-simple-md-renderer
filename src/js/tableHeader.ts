// Spec: INV-52 (72), INV-65 (16).

// Spec: INV-118 (6).
export const DELIMITER_CELL = /^:?-+:?$/;

type SplitRow = { segments: string[]; start: number; end: number };

/** Spec: INV-52 (72). @purity pure */
export function hasTableHeader(lines: string[], splitRow: (line: string) => SplitRow): boolean {
  if (lines.length < 2) return false;
  const [header, delimiter] = lines;
  if (header.trim() === "") return false;
  // Why: A bare dash line can underline a Setext heading.
  const hasTableDelimiter = /[|:]/.test(delimiter) && !/[^ \t|:-]/.test(delimiter);
  if (!hasTableDelimiter) return false;
  const labels = splitRow(header);
  const alignments = splitRow(delimiter);
  return labels.end - labels.start === alignments.end - alignments.start
    && alignments.segments.slice(alignments.start, alignments.end).every((cell) => DELIMITER_CELL.test(cell.trim()));
}

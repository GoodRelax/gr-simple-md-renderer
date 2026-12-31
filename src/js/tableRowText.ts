// Spec: INV-52 (72), INV-65 (16).
// Summary: The module shall write edited table rows with their outer separators.

/** Spec: INV-52 (72). @purity pure */
export function joinTableRow(
  row: { segments: string[]; start: number; end: number },
  cells: string[],
  isEmptyLastCellKept = false,
): string {
  const head = row.start === 1 ? [row.segments[0]] : [];
  const tail = row.segments.slice(row.end);
  const needsClosingPipe = isEmptyLastCellKept && tail.length === 0 && cells.at(-1)?.trim() === "";
  if (needsClosingPipe) tail.push("");
  return [...head, ...cells, ...tail].join("|");
}

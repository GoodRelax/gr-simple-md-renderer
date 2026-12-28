// Spec: INV-47, INV-62, INV-65.
// Summary: The module shall check displayed table content and read sanitized table markup.

export { isCurrentTablePreview } from "./tablePreviewKey.ts";

/**
 * Spec: INV-47, INV-65.
 * Why: Sanitized table markup is read in an inert template before it is put on screen.
 * @purity non-pure
 */
export function readPreviewTable(html: string): HTMLTableElement | null {
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.querySelector("table");
}

/** Spec: INV-62 (1). @purity semi-pure-mutable */
export function tableHasDimensions(table: HTMLTableElement, rows: number, columns: number): boolean {
  if (table.rows.length !== rows) return false;
  for (const row of table.rows) if (row.cells.length !== columns) return false;
  return true;
}

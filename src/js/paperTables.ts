import { CONFIG } from "./config.ts";
import { holdAttribute } from "./heldAttribute.ts";

// Spec: FS-14.
// Summary: The class shall let the cells of a table break inside a word on paper (print.css).
export const PAPER_TABLE_CLASS = "grsmd-paper-table";
export const PAPER_COLUMN_PROPERTY = "--grsmd-paper-column";
export const PAPER_LEVEL_PROPERTY = "--grsmd-paper-level";

// Why: A browser lays text out a little wider on paper than on the screen (Firefox: under 1 px in a word of 160 px), and the last letter would go into a line of its own.
const PRINT_TEXT_SLACK = 1.02;

/**
 * Summary: The function shall return the row with the most cells, where the widths of all columns can be read and set.
 * @purity semi-pure-mutable
 */
function fullestRow(table: HTMLTableElement): HTMLTableCellElement[] {
  return [...table.rows].reduce<HTMLTableCellElement[]>((most, { cells }) => (cells.length > most.length ? [...cells] : most), []);
}

/**
 * Why: The paper has margins and no padding (print.css), so the padding of the screen does not count.
 * @purity semi-pure-mutable
 */
function contentWidth(element: HTMLElement): number {
  return parseFloat(getComputedStyle(element).width);
}

/**
 * Summary: The function shall return, as a CSS length, the widest that a column may be for all columns to fit into the room: each narrower column gets its own width, and the others share the rest.
 * Why: The width of the paper is known only when the browser lays it out. With the k narrowest columns whole, the others get (room - their widths) / (their number), and the right k gives the largest of these.
 * @param widths - the width that each column needs for its longest word
 * @purity pure
 */
export function widestColumn(widths: number[], room: string): string {
  const sorted = [...widths].sort((a, b) => a - b);
  let whole = 0;
  /** @purity non-pure */
  const shares = sorted.map((width, k) => {
    const share = `(${room} - ${whole}px) / ${sorted.length - k}`;
    whole += width;
    return share;
  });
  return `max(${shares.join(", ")})`;
}

/**
 * Spec: FS-14.
 * Summary: The function shall let each table break inside its words where the paper is too narrow for them, the longest words first, and return the step that takes this back.
 * Why: Only the browser knows the paper and its margins, so the widths are given as shares of the paper.
 * @param preview - the element that fills the width of the paper
 * @purity non-pure
 */
export function fitTablesToPaper(preview: HTMLElement): () => void {
  const tables = [...preview.querySelectorAll("table")].filter((table) => table.offsetWidth > CONFIG.print.narrowestTextPx);
  const widthsBack = tables.map((table) => holdAttribute(table, "style"));
  for (const table of tables) table.style.setProperty("width", "1px", "important"); // Why: A table is never narrower than its longest words.
  const textWidth = contentWidth(preview);
  /** @purity semi-pure-mutable */
  const measured = tables.map((table) => ({
    table,
    taken: Math.ceil(textWidth - contentWidth(table.parentElement as HTMLElement)) + 1,
    columns: fullestRow(table).map((cell) => ({ cell, width: Math.ceil(cell.getBoundingClientRect().width * PRINT_TEXT_SLACK) })),
  }));
  for (const back of widthsBack) back();

  const back: Array<() => void> = [];
  for (const { table, taken, columns } of measured) {
    back.push(holdAttribute(table, "class"), holdAttribute(table, "style"));
    table.classList.add(PAPER_TABLE_CLASS);
    table.style.setProperty(PAPER_LEVEL_PROPERTY, widestColumn(columns.map(({ width }) => width), `(100vw - ${taken}px)`));
    for (const { cell, width } of columns) {
      back.push(holdAttribute(cell, "style"));
      cell.style.setProperty(PAPER_COLUMN_PROPERTY, `min(${width}px, var(${PAPER_LEVEL_PROPERTY}))`);
    }
  }
  /** @purity non-pure */
  return () => {
    for (const step of back) step();
  };
}

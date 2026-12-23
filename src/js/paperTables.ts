import { CONFIG } from "./config.ts";

// Spec: FS-14.
// Summary: The class shall let the cells of a table break inside a word on paper (print.css).
export const PAPER_TABLE_CLASS = "grsmd-paper-table";
export const PAPER_COLUMN_PROPERTY = "--grsmd-paper-column";

// Why: A browser lays text out a little wider on paper than on the screen (Firefox: under 1 px in a word of 160 px), and the last letter would go into a line of its own.
const PRINT_TEXT_SLACK = 1.02;

/**
 * Summary: The function shall return the step that gives the attribute of the element its value of now again.
 * @purity semi-pure-mutable
 */
function holdAttribute(element: Element, name: string): () => void {
  const value = element.getAttribute(name);
  /** @purity non-pure */
  return () => {
    element.setAttribute(name, value ?? ""); // Why: WebKit keeps an empty style attribute when one that a script wrote is only removed.
    if (value === null) element.removeAttribute(name);
  };
}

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
 * Spec: FS-14.
 * Summary: The function shall let each table break inside its words where the paper is too narrow for them, and return the step that takes this back.
 * Why: Only the browser knows the paper and its margins, so each column asks for its longest word or for its share of the paper, whichever is smaller.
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
    width: table.offsetWidth,
    taken: textWidth - contentWidth(table.parentElement as HTMLElement),
    cells: fullestRow(table).map((cell) => ({ cell, width: cell.getBoundingClientRect().width })),
  }));
  for (const back of widthsBack) back();

  const back: Array<() => void> = [];
  for (const { table, width, taken, cells } of measured) {
    back.push(holdAttribute(table, "class"));
    table.classList.add(PAPER_TABLE_CLASS);
    for (const { cell, width: longestWord } of cells) {
      back.push(holdAttribute(cell, "style"));
      const share = (longestWord / width).toFixed(4);
      cell.style.setProperty(PAPER_COLUMN_PROPERTY, `min(${Math.ceil(longestWord * PRINT_TEXT_SLACK)}px, (100vw - ${Math.ceil(taken) + 1}px) * ${share})`);
    }
  }
  /** @purity non-pure */
  return () => {
    for (const step of back) step();
  };
}

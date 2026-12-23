import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import PaperLayout from "../js/classes/PaperLayout.ts";
import { PAPER_COLUMN_PROPERTY, PAPER_TABLE_CLASS } from "../js/paperTables.ts";

// Spec: FS-14, AT-PPR-01.
// Why: jsdom has no layout, so the widths of the tables are given here; what a browser makes of them on paper is e2e/print.e2e.js.

const COLUMN_PX = 150;

let preview: HTMLElement;
let win: EventTarget;

/** Summary: The function shall return the HTML of a table with a header row and one more row. */
const table = (columns: number, attributes = "") =>
  `<table${attributes}><thead><tr>${"<th>h</th>".repeat(columns)}</tr></thead><tbody><tr>${"<td>c</td>".repeat(columns)}</tr></tbody></table>`;

/** Summary: The function shall return the widths that the columns ask for on paper. */
const columnWidths = () => [...preview.querySelectorAll<HTMLElement>("*")].map((el) => el.style.getPropertyValue(PAPER_COLUMN_PROPERTY)).filter(Boolean);

beforeEach(() => {
  document.body.innerHTML = '<div id="preview" style="width: 1000px"></div>';
  preview = document.getElementById("preview") as HTMLElement;
  win = new EventTarget();
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return ((this as HTMLTableElement).rows?.[0]?.cells.length ?? 0) * COLUMN_PX;
  });
  vi.spyOn(HTMLTableCellElement.prototype, "getBoundingClientRect").mockReturnValue({ width: COLUMN_PX } as DOMRect);
  new PaperLayout(win as unknown as Window, preview);
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("tables on paper (FS-14)", () => {
  it("AT-PPR-01 should give each column its longest word, or its share of a paper that is narrower", () => {
    preview.innerHTML = table(8);
    win.dispatchEvent(new Event("beforeprint"));
    expect(preview.querySelector("table")?.classList.contains(PAPER_TABLE_CLASS)).toBe(true);
    expect(columnWidths()).toEqual(Array(8).fill("min(153px, (100vw - 1px) * 0.1250)"));
  });

  it("AT-PPR-06 should count the room that a list takes beside the table", () => {
    preview.innerHTML = `<ul><li style="width: 960px">${table(8)}</li></ul>`;
    win.dispatchEvent(new Event("beforeprint"));
    expect(columnWidths()[0]).toContain("100vw - 41px");
  });

  it("AT-PPR-02 should leave a table alone that every paper is wide enough for", () => {
    preview.innerHTML = table(2);
    const before = preview.innerHTML;
    win.dispatchEvent(new Event("beforeprint"));
    expect(preview.innerHTML).toBe(before);
  });

  it("AT-PPR-03 should leave no trace in the document after the print, also after two starts (INV-62)", () => {
    preview.innerHTML = table(8) + table(5, ' class="mine" style="color: red"');
    const before = preview.innerHTML;
    win.dispatchEvent(new Event("beforeprint"));
    win.dispatchEvent(new Event("beforeprint"));
    expect(preview.innerHTML).not.toBe(before);
    win.dispatchEvent(new Event("afterprint"));
    expect(preview.innerHTML).toBe(before);
  });
});

describe("print.css (FS-14)", () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/print.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("AT-PPR-04 should name the class and the property that paperTables.ts gives the tables", () => {
    expect(css).toContain(`.${PAPER_TABLE_CLASS} `);
    expect(css).toContain(`min-width: var(${PAPER_COLUMN_PROPERTY}, 0)`);
  });

  it("AT-PPR-05 should leave the size and the margins of the paper to the user (PB-8), and the screen as it is", () => {
    const page = css.slice(css.indexOf("@page"), css.indexOf("@media"));
    expect(page).toMatch(/@bottom-center\s*\{\s*content:\s*counter\(page\)/);
    expect(page).not.toMatch(/\b(?:size|margin)\s*:/);
    expect(css.replace(page, "")).toMatch(/^\s*@media print\s*\{[\s\S]*\}\s*$/);
    expect(css.match(/@media/g)).toHaveLength(1);
  });
});

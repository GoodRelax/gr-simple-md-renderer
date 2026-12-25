import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import PaperLayout from "../js/classes/PaperLayout.ts";
import { thinGanttDates } from "../js/ganttDates.ts";
import { showEditorsOnPaper } from "../js/paperEditors.ts";
import { fitTablesToPaper, PAPER_COLUMN_PROPERTY, PAPER_LEVEL_PROPERTY, PAPER_TABLE_CLASS } from "../js/paperTables.ts";
import { widestColumn } from "../js/paperWidths.ts";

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

const level = () => preview.querySelector("table")?.style.getPropertyValue(PAPER_LEVEL_PROPERTY);

beforeEach(() => {
  document.body.innerHTML = '<div id="preview" style="width: 1000px"></div>';
  preview = document.getElementById("preview") as HTMLElement;
  win = new EventTarget();
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return ((this as HTMLTableElement).rows?.[0]?.cells.length ?? 0) * COLUMN_PX;
  });
  vi.spyOn(HTMLTableCellElement.prototype, "getBoundingClientRect").mockReturnValue({ width: COLUMN_PX } as DOMRect);
  new PaperLayout(win as unknown as Window, { tables: () => fitTablesToPaper(preview), editors: () => showEditorsOnPaper(preview) });
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("tables on paper (FS-14)", () => {
  /** Summary: The function shall return the number that the length is on a paper with so many px for the text. */
  const onPaper = (length: string, room: number) => new Function("max", `return ${length.replaceAll("ROOM", String(room)).replaceAll("px", "")}`)(Math.max) as number;

  it.each([
    [[100, 100, 100], 240, [80, 80, 80]],
    [[60, 40, 500, 300], 400, [60, 40, 150, 150]],
    [[60, 40, 500, 130], 400, [60, 40, 170, 130]],
    [[60, 40, 500, 300], 900, [60, 40, 500, 300]],
  ])("AT-PPR-09 should keep the words of the short columns whole, and share the rest of the paper among the long ones, for %j on %i px", (widths, room, expected) => {
    const widest = onPaper(widestColumn(widths, "ROOM"), room);
    expect(widths.map((width) => Math.min(width, widest))).toEqual(expected);
  });

  it("AT-PPR-01 should give each column its longest word, or the widest that all columns have room for", () => {
    preview.innerHTML = table(8);
    win.dispatchEvent(new Event("beforeprint"));
    expect(preview.querySelector("table")?.classList.contains(PAPER_TABLE_CLASS)).toBe(true);
    expect(columnWidths()).toEqual(Array(8).fill(`min(153px, var(${PAPER_LEVEL_PROPERTY}))`));
    expect(level()).toBe(widestColumn(Array(8).fill(153), "(100vw - 1px)"));
  });

  it("AT-PPR-06 should count the room that a list takes beside the table", () => {
    preview.innerHTML = `<ul><li style="width: 960px">${table(8)}</li></ul>`;
    win.dispatchEvent(new Event("beforeprint"));
    expect(level()).toContain("(100vw - 41px)");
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

  it.each(["pointerdown", "keydown"])("AT-PPR-07 (INV-116 (4-c)) should leave no trace at the next %s when the browser does not tell the end of the print", (type) => {
    preview.innerHTML = table(8);
    const before = preview.innerHTML;
    win.dispatchEvent(new Event("beforeprint"));
    win.dispatchEvent(new Event(type));
    expect(preview.innerHTML).toBe(before);
  });
});

describe("the dates of a Gantt chart that is narrow (5.28.2 (11))", () => {
  /** Summary: The function shall return an axis with ten dates so many px apart, and what is left of its lines and dates. */
  function thinned(distance: number, text: (i: number) => string) {
    preview.innerHTML = `<svg><g class="grid">${Array.from({ length: 10 }, (_, i) => `<g class="tick"><line/><text x="${i * distance}" font-size="10">${text(i)}</text></g>`).join("")}</g></svg>`;
    thinGanttDates(preview.querySelector("svg") as Element);
    const dates = [...preview.querySelectorAll("text")].map((date) => Number(date.getAttribute("x")) / distance);
    return { dates, lines: preview.querySelectorAll("line").length };
  }

  it.each([
    [80, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
    [39, [0, 2, 4, 6, 8]],
    [20, [0, 3, 6, 9]],
  ])("AT-PPR-10 should keep, of dates %i px apart, the ones that do not cover each other, and every line", (distance, left) => {
    expect(thinned(distance, (i) => `2026-01-1${i}`)).toEqual({ dates: left, lines: 10 });
  });

  it("AT-PPR-14 should keep a date that stands alone, and thin the axis at the bottom and the one at the top each for itself", () => {
    const axis = (y: number, places: number[]) => places.map((x) => `<g class="tick"><text x="${x}" y="${y}" font-size="10">2026-01-10</text></g>`).join("");
    const keptOf = (ticks: string) => {
      preview.innerHTML = `<svg><g class="grid">${ticks}</g></svg>`;
      thinGanttDates(preview.querySelector("svg") as Element);
      return [...preview.querySelectorAll("text")].map((date) => `${date.getAttribute("x")} ${date.getAttribute("y")}`);
    };
    expect(keptOf(axis(87, [100]))).toEqual(["100 87"]);
    expect(keptOf(axis(87, [0, 39, 78]) + axis(47, [0, 39, 78]))).toEqual(["0 87", "78 87", "0 47", "78 47"]);
    expect(keptOf(axis(87, [0, 80, 88, 160]))).toEqual(["0 87", "80 87", "160 87"]);
  });

  it("AT-PPR-11 should count a Japanese letter as wide as two digits, and leave a chart without an axis as it is", () => {
    expect(thinned(40, (i) => `${i}\u67088\u65e5`).dates).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(thinned(40, (i) => `2026\u5e741\u6708${i}\u65e5`).dates).toEqual([0, 2, 4, 6, 8]);
    preview.innerHTML = "<svg><text>none</text></svg>";
    thinGanttDates(preview.querySelector("svg") as Element);
    expect(preview.textContent).toBe("none");
  });
});

describe("the preparations for the paper (FS-14)", () => {
  it("AT-PPR-12 should leave no trace of two prints that start before one of them ends", () => {
    preview.innerHTML = `${table(8)}<div class="md-block"><textarea class="md-block-editor"></textarea></div>`;
    const before = preview.innerHTML;
    win.dispatchEvent(new Event("beforeprint"));
    win.dispatchEvent(new Event("beforeprint"));
    expect(preview.querySelectorAll(".grsmd-paper-text")).toHaveLength(1);
    win.dispatchEvent(new Event("afterprint"));
    expect(preview.innerHTML).toBe(before);
  });

  it("AT-PPR-13 should prepare, and take back, the other parts when one throws, and tell the console the error's name only (CON-03)", () => {
    const told = vi.spyOn(console, "error").mockImplementation(() => {});
    const fail = () => {
      throw new TypeError("text of the document");
    };
    const [prepared, back] = [vi.fn(), vi.fn()];
    const own = new EventTarget();
    const keep = () => {
      prepared();
      return back;
    };
    new PaperLayout(own as unknown as Window, { first: fail, second: keep, third: () => fail, fourth: keep });
    own.dispatchEvent(new Event("beforeprint"));
    own.dispatchEvent(new Event("afterprint"));
    expect([prepared.mock.calls.length, back.mock.calls.length]).toEqual([2, 2]);
    expect(told.mock.calls).toEqual(["first", "third"].map((part) => [`Making ${part} ready for the paper, or taking that back, failed:`, "TypeError"]));
    told.mockRestore();
  });
});

describe("an open block editor on paper (FS-14)", () => {
  it("AT-PPR-08 should put its whole text beside it for the paper only, and take it away after the print", () => {
    preview.innerHTML = '<div class="md-block"><textarea class="md-block-editor"></textarea></div>';
    const editor = preview.querySelector("textarea") as HTMLTextAreaElement;
    editor.value = "typed\n<b>last</b>";
    const before = preview.innerHTML;
    win.dispatchEvent(new Event("beforeprint"));
    const text = editor.nextElementSibling as HTMLElement;
    expect([text.className, text.textContent, text.hidden]).toEqual(["grsmd-paper-text", "typed\n<b>last</b>", true]);
    win.dispatchEvent(new Event("afterprint"));
    expect(preview.innerHTML).toBe(before);
  });
});

describe("print.css (FS-14)", () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../css/print.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

  it("AT-PPR-04 should name the class and the property that paperTables.ts gives the tables", () => {
    expect(css).toContain(`.${PAPER_TABLE_CLASS} `);
    expect(css).toContain(`min-width: var(${PAPER_COLUMN_PROPERTY}, 0)`);
    expect(css).toMatch(/\.md-block-editor:has\(\+ \.grsmd-paper-text\)\s*\{[^}]*height:\s*0 !important/);
  });

  it("AT-PPR-05 should leave the size and the margins of the paper to the user (PB-8), and the screen as it is", () => {
    const page = css.slice(css.indexOf("@page"), css.indexOf("@media"));
    expect(page).toMatch(/@bottom-center\s*\{\s*content:\s*counter\(page\)/);
    expect(page).not.toMatch(/\b(?:size|margin)\s*:/);
    expect(css.replace(page, "")).toMatch(/^\s*@media print\s*\{[\s\S]*\}\s*$/);
    expect(css.match(/@media/g)).toHaveLength(1);
  });
});

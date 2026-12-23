import MarkdownTextOps from "./MarkdownTextOps.ts";
import { indexRange } from "../ranges.ts";
import { displayWidth } from "../textWidth.ts";
import { trailingRun, trimTrailingRun } from "../textTransforms.ts";

const DELIMITER_CELL = /^:?-+:?$/;
// Why: Only spaces and tabs are blank: a cell's ideographic space or no-break space is content.
const OUTER_BLANKS = /^[ \t]+|[ \t]+$/g;

export type TableData = { aligns: string[]; rows: string[][]; extras: string[][] };

/**
 * Spec: 5.14.13, INV-61, INV-65.
 * Summary: In the table value, row 0 of rows shall be the header, every row has exactly aligns.length cells (cell text as written, without the spaces and tabs around it), and extras holds per row the cells after the header's count, as written.
 * Why: Cells are split at pipes without a backslash in front, as marked does
 * (a pipe inside a code span is a separator too; MarkdownTextOps.splitTableRow).
 */
export default class MarkdownTable {
  /**
   * Summary: The method shall return null when the text is not a GFM table (a header row and a delimiter row with the same number of cells).
   * @purity pure
   */
  static parse(raw: string): TableData | null {
    const lines = trimTrailingRun(raw, "\n").split("\n");
    if (lines.length < 2) return null;
    const header = MarkdownTable._cells(lines[0]);
    const delimiter = MarkdownTable._cells(lines[1]);
    if (header.length === 0 || header.length !== delimiter.length) return null;
    if (!delimiter.every((c) => DELIMITER_CELL.test(c))) return null;
    const columns = header.length;
    const aligns = delimiter.map((c) => MarkdownTable._alignOf(c));
    const rows: string[][] = [];
    const extras: string[][] = [];
    for (const line of [lines[0], ...lines.slice(2)]) {
      const cells = MarkdownTable._cells(line);
      const row = cells.slice(0, columns);
      while (row.length < columns) row.push("");
      rows.push(row);
      extras.push(cells.slice(columns));
    }
    return { aligns, rows, extras };
  }

  /**
   * Spec: INV-61.
   * @purity pure
   */
  static format(table: TableData): string {
    const widths = table.aligns.map((_, c) => Math.max(3, ...table.rows.map((row) => displayWidth(row[c]))));
    /** @purity pure */
    const line = (cells: string[], extra: string[]): string =>
      `| ${cells.map((cell, c) => cell + " ".repeat(widths[c] - displayWidth(cell))).join(" | ")} |` +
      extra.map((cell) => ` ${cell} |`).join("");
    const delimiter = `| ${table.aligns.map((align, c) => MarkdownTable._delimiterCell(align, widths[c])).join(" | ")} |`;
    const out = [line(table.rows[0], table.extras[0] ?? []), delimiter];
    for (const r of indexRange(1, table.rows.length)) out.push(line(table.rows[r], table.extras[r] ?? []));
    return out.join("\n");
  }

  /**
   * Spec: INV-61.
   * Why: The edited text of a table block may have become several blocks, so only the tables are formatted.
   * Summary: The method shall return the text unchanged when its tokens do not add up to it.
   * @purity pure
   * @param lexer - block lexer
   */
  static formatTablesIn(text: string, lexer: (src: string) => { type: string; raw: string }[]): string {
    const tokens = lexer(text);
    if (tokens.map((t) => t.raw).join("") !== text) return text;
    return tokens.map((token) => MarkdownTable._formatToken(token)).join("");
  }

  /**
   * Spec: INV-65.
   * Summary: When r is the header, the method shall make the empty row the first body row.
   * @purity pure
   */
  static insertRow(table: TableData, r: number): TableData {
    const at = Math.min(Math.max(r, 0), table.rows.length - 1) + 1;
    const rows = table.rows.map((row) => [...row]);
    const extras = table.extras.map((e) => [...e]);
    rows.splice(at, 0, table.aligns.map(() => ""));
    extras.splice(at, 0, []);
    return { aligns: [...table.aligns], rows, extras };
  }

  /**
   * Why: The header row cannot be removed (ruling D2), so the result is null.
   * @purity pure
   */
  static deleteRow(table: TableData, r: number): TableData | null {
    if (r <= 0 || r >= table.rows.length) return null;
    return {
      aligns: [...table.aligns],
      rows: table.rows.filter((_, i) => i !== r).map((row) => [...row]),
      extras: table.extras.filter((_, i) => i !== r).map((e) => [...e]),
    };
  }

  /**
   * Spec: INV-65.
   * Summary: The method shall give the new column the default alignment.
   * @purity pure
   */
  static insertColumn(table: TableData, c: number): TableData {
    const at = Math.min(Math.max(c, 0), table.aligns.length - 1) + 1;
    const aligns = [...table.aligns];
    aligns.splice(at, 0, "none");
    /** @purity pure */
    const rows = table.rows.map((row) => {
      const copy = [...row];
      copy.splice(at, 0, "");
      return copy;
    });
    return { aligns, rows, extras: table.extras.map((e) => [...e]) };
  }

  /**
   * Why: The only column cannot be removed (ruling D2), so the result is null.
   * @purity pure
   */
  static deleteColumn(table: TableData, c: number): TableData | null {
    const isOnlyColumn = table.aligns.length <= 1;
    const isInTable = c >= 0 && c < table.aligns.length;
    if (isOnlyColumn || !isInTable) return null;
    return {
      aligns: table.aligns.filter((_, i) => i !== c),
      rows: table.rows.map((row) => row.filter((_, i) => i !== c)),
      extras: table.extras.map((e) => [...e]),
    };
  }

  /**
   * Spec: INV-65.
   * @purity pure
   */
  static setAlignment(table: TableData, c: number, align: string): TableData {
    const aligns = table.aligns.map((a, i) => (i === c ? align : a));
    return { aligns, rows: table.rows.map((row) => [...row]), extras: table.extras.map((e) => [...e]) };
  }

  /**
   * Why: Marked trims a cell the same way, and an ideographic space or a
   * no-break space is content and stays.
   * @purity pure
   */
  static trimCell(text: string): string {
    return text.replace(OUTER_BLANKS, "");
  }

  // Section: helpers (pure)

  /**
   * Summary: The method shall keep trailing newlines.
   * @purity pure
   */
  static _formatToken(token: { type: string; raw: string }): string {
    if (token.type !== "table") return token.raw;
    const table = MarkdownTable.parse(token.raw);
    if (!table) return token.raw;
    return MarkdownTable.format(table) + trailingRun(token.raw, "\n");
  }

  /** @purity pure */
  static _cells(line: string): string[] {
    const row = MarkdownTextOps.splitTableRow(line);
    return row.segments.slice(row.start, row.end).map((cell) => MarkdownTable.trimCell(cell));
  }

  /**
   * @purity pure
   * @param cell - a delimiter cell
   */
  static _alignOf(cell: string): string {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (left) return "left";
    if (right) return "right";
    return "none";
  }

  /**
   * @purity pure
   * @param width - at least 3
   */
  static _delimiterCell(align: string, width: number): string {
    if (align === "left") return `:${"-".repeat(width - 1)}`;
    if (align === "right") return `${"-".repeat(width - 1)}:`;
    if (align === "center") return `:${"-".repeat(width - 2)}:`;
    return "-".repeat(width);
  }
}

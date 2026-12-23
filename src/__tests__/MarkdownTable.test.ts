import { describe, it, expect } from "vitest";
import { marked, Marked } from "marked";
import markedKatex from "marked-katex-extension";
import MarkdownTable from "../js/classes/MarkdownTable.ts";
import { displayWidth } from "../js/textWidth.ts";
import type { TableData } from "../js/classes/MarkdownTable.ts";
import type { Tokens } from "marked";

// Spec: INV-61, 5.14.13, INV-65.

const lexer = (src: string) => marked.lexer(src, { gfm: true });

/** Summary: The function shall return the display columns of the pipes that separate cells, per line. */
function pipeColumns(text: string) {
  return text.split("\n").map((line) => {
    const cols = [];
    let w = 0;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "\\") {
        w += displayWidth(line.slice(i, i + 2));
        i++;
        continue;
      }
      if (line[i] === "|") cols.push(w);
      w += displayWidth(String.fromCodePoint(line.codePointAt(i) as number));
      if ((line.codePointAt(i) as number) > 0xffff) i++;
    }
    return cols;
  });
}

const fmt = (raw: string) => MarkdownTable.format(MarkdownTable.parse(raw) as TableData);

describe("AT-MT parse", () => {
  it("should read the alignments, the header and the body, the cells keeping their text, trimmed of spaces and tabs only", () => {
    const t = MarkdownTable.parse("| A | :B | C: | :D: |\n|---|:---|---:|:-:|\n| a1 |\u3000b1\u3000| c1 | d1 |") as TableData;
    expect(t.aligns).toEqual(["none", "left", "right", "center"]);
    expect(t.rows).toEqual([
      ["A", ":B", "C:", ":D:"],
      ["a1", "\u3000b1\u3000", "c1", "d1"],
    ]);
    expect(t.extras).toEqual([[], []]);
  });

  it("should read tables without outer pipes, with escaped pipes and pipes inside code spans", () => {
    const t = MarkdownTable.parse("A | B\n--- | ---\nx \\| y | `a\\|b`") as TableData;
    expect(t.rows).toEqual([
      ["A", "B"],
      ["x \\| y", "`a\\|b`"],
    ]);
  });

  it("should pad a short row with empty cells and keep the extra cells of a long row", () => {
    const t = MarkdownTable.parse("| A | B | C |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 | 4 | 5 |") as TableData;
    expect(t.rows).toEqual([
      ["A", "B", "C"],
      ["1", "", ""],
      ["1", "2", "3"],
    ]);
    expect(t.extras).toEqual([[], [], ["4", "5"]]);
  });

  it.each([
    ["one line", "| A | B |"],
    ["no delimiter row", "| A | B |\n| a | b |"],
    ["header and delimiter counts differ", "| A | B |\n|---|---|---|\n| a | b |"],
    ["a broken delimiter cell", "| A | B |\n|---|-x-|"],
    ["a paragraph", "just text\nmore text"],
    ["empty", ""],
  ])("should give null for %s, which is not a table", (_name, raw) => {
    expect(MarkdownTable.parse(raw)).toBeNull();
  });
});

describe("AT-MT format (INV-61)", () => {
  it("should write outer pipes and one space around cells, pad columns to the widest cell and keep the colons of the delimiter", () => {
    expect(fmt("|A|:B|C:|:D:|\n|-|:-|-:|:-:|\n|long cell|b|c|d|")).toBe(
      [
        "| A         | :B  | C:  | :D: |",
        "| --------- | :-- | --: | :-: |",
        "| long cell | b   | c   | d   |",
      ].join("\n"),
    );
  });

  it("should make a column at least 3 wide (the delimiter needs 3)", () => {
    expect(fmt("|a|b|\n|-|-|\n|1|2|")).toBe(["| a   | b   |", "| --- | --- |", "| 1   | 2   |"].join("\n"));
  });

  it("should line up the pipes of full-width text by display width", () => {
    const out = fmt("| \u540d\u524d | Age |\n|---|---|\n| \u5c71\u7530\u592a\u90ce | 30 |\n| Bob | \u4e8c\u5341 |");
    const cols = pipeColumns(out);
    for (const c of cols) expect(c).toEqual(cols[0]);
    expect(out.split("\n")[2]).toBe("| \u5c71\u7530\u592a\u90ce | 30   |");
  });

  it.each([
    ["combining marks", "e\u0301 and \u304b\u3099"],
    ["an Ambiguous character", "\u25cb\u2460\u03b1"],
    ["a surrogate pair", "\ud840\udc0b\ud840\udc0b"],
    ["a ZWJ and a zero-width space", "a\u200db\u200bc"],
  ])("should line up the pipes by display width with %s", (_name, text) => {
    const out = fmt(`| A | B |\n|---|---|\n| ${text} | x |\n| y | ${text}${text} |`);
    const cols = pipeColumns(out);
    for (const c of cols) expect(c).toEqual(cols[0]);
  });

  it("should give outer pipes to tables without them, pad a short row and keep extra cells at the end as they were", () => {
    expect(fmt("A | B\n--- | ---\n1\n1 | 2 | x | y")).toBe(
      ["| A   | B   |", "| --- | --- |", "| 1   |     |", "| 1   | 2   | x | y |"].join("\n"),
    );
  });

  it("should keep escaped pipes and code-span pipes and count them as written", () => {
    const out = fmt("| A | B |\n|---|---|\n| x \\| y | `a\\|b` |");
    expect(out).toBe(["| A      | B      |", "| ------ | ------ |", "| x \\| y | `a\\|b` |"].join("\n"));
    const cols = pipeColumns(out);
    for (const c of cols) expect(c).toEqual(cols[0]);
  });

  it("should change nothing on formatting a formatted table, the result still being the same table for marked", () => {
    const raw = "|A|B|\n|:-|-:|\n|\u6f22|x|";
    const once = fmt(raw);
    expect(fmt(once)).toBe(once);
    const before = lexer(raw)[0] as Tokens.Table;
    const after = lexer(once)[0] as Tokens.Table;
    expect(after.type).toBe("table");
    expect(after.align).toEqual(before.align);
    expect(after.header.map((h) => h.text)).toEqual(before.header.map((h) => h.text));
    expect(after.rows.map((r) => r.map((c) => c.text))).toEqual(before.rows.map((r) => r.map((c) => c.text)));
  });
});

describe("AT-MT formatTablesIn (INV-61: the table blocks of an edited text)", () => {
  it("should format every table block and leave the rest of the text as it is", () => {
    const text = "|a|b|\n|-|-|\n|1|2|\n\nA *paragraph*  \nline\n\n|x|\n|-|";
    expect(MarkdownTable.formatTablesIn(text, lexer)).toBe(
      "| a   | b   |\n| --- | --- |\n| 1   | 2   |\n\nA *paragraph*  \nline\n\n| x   |\n| --- |",
    );
  });

  it("should return unchanged a text without a table, or that does not lex back to itself", () => {
    expect(MarkdownTable.formatTablesIn("just text", lexer)).toBe("just text");
    expect(MarkdownTable.formatTablesIn("|a|b|\n|-|-|", () => [{ type: "table", raw: "|a|" }])).toBe("|a|b|\n|-|-|");
  });
});

describe("AT-MT formatting never changes what marked renders (the app's marked: GFM + KaTeX)", () => {
  const app = new Marked();
  app.use(markedKatex({ throwOnError: false }));
  const appLexer = (src: string) => app.lexer(src);
  it.each([
    ["an unescaped pipe in a code span", "| A | B |\n|---|---|\n| `a|b` | c |"],
    ["an escaped pipe in a code span", "| A | B |\n|---|---|\n| `a\\|b` | c |"],
    ["an escaped backslash before a pipe", "| A | B |\n|---|---|\n| x\\\\|y | z |"],
    ["an escaped backslash and an escaped pipe", "| A | B |\n|---|---|\n| x\\\\\\|y | z |"],
    ["a cell ending in a backslash", "| A | B |\n|---|---|\n| x\\ | y |"],
    ["a pipe in a link", "| A | B |\n|---|---|\n| [x|y](u) | z |"],
    ["a pipe in inline HTML", '| A | B |\n|---|---|\n| <span title="x|y">t</span> | z |'],
    ["a pipe in math", "| A | B |\n|---|---|\n| $x|y$ | z |"],
    ["no outer pipes", "A | B\n--- | ---\n1 | 2"],
    ["3-space indentation", "   | A | B |\n   |---|---|\n   | 1 | 2 |"],
    ["a header-only table", "| A | B |\n|:-|-:|"],
    ["trailing whitespace lines", "| A | B |\n|---|---|\n| 1 | 2 |\n   \n\t\n"],
    ["a paragraph followed by a table", "para\n\n| A | B |\n|---|---|\n| 1 | 2 |"],
    ["a table in a blockquote (left as it is)", "> | A | B |\n> |---|---|\n> | 1 | 2 |"],
    ["a table in a list (left as it is)", "- | A | B |\n  |---|---|\n  | 1 | 2 |"],
    ["short rows and empty extra cells", "| A | B | C |\n|---|---|---|\n| 1 |\n| 1 | 2 | 3 |  |  |"],
    ["full-width text and spaces", "| \u540d | \u3000\u5024\u3000 |\n|---|---|\n| \u00a0x | \u5c71\u7530 |"],
  ])("should keep what marked renders for %s", (_name, src) => {
    const once = MarkdownTable.formatTablesIn(src, appLexer);
    expect(app.parse(once)).toBe(app.parse(src));
    expect(MarkdownTable.formatTablesIn(once, appLexer)).toBe(once);
  });
});

describe("AT-MT row and column operations (INV-65, D2)", () => {
  const base = () => MarkdownTable.parse("| A | B |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |") as TableData;

  it("should insert a row under the row, under the header as the first body row", () => {
    expect(MarkdownTable.insertRow(base(), 2).rows).toEqual([["A", "B"], ["1", "2"], ["3", "4"], ["", ""]]);
    expect(MarkdownTable.insertRow(base(), 0).rows).toEqual([["A", "B"], ["", ""], ["1", "2"], ["3", "4"]]);
  });

  it("should delete a body row and give null for the header row, which cannot be deleted (D2)", () => {
    expect((MarkdownTable.deleteRow(base(), 1) as TableData).rows).toEqual([["A", "B"], ["3", "4"]]);
    expect(MarkdownTable.deleteRow(base(), 0)).toBeNull();
  });

  it("should insert a column right of the column with empty cells and default alignment", () => {
    const t = MarkdownTable.insertColumn(base(), 0);
    expect(t.aligns).toEqual(["left", "none", "right"]);
    expect(t.rows).toEqual([["A", "", "B"], ["1", "", "2"], ["3", "", "4"]]);
  });

  it("should delete the column and give null for the last column, which cannot be deleted (D2)", () => {
    const t = MarkdownTable.deleteColumn(base(), 0) as TableData;
    expect(t.aligns).toEqual(["right"]);
    expect(t.rows).toEqual([["B"], ["2"], ["4"]]);
    expect(MarkdownTable.deleteColumn(t, 0)).toBeNull();
  });

  it("should set the alignment left / center / right / none", () => {
    for (const a of ["left", "center", "right", "none"]) expect(MarkdownTable.setAlignment(base(), 1, a).aligns).toEqual(["left", a]);
    expect(MarkdownTable.format(MarkdownTable.setAlignment(base(), 0, "center")).split("\n")[1]).toBe("| :-: | --: |");
  });

  it("should not change the input of the operations (pure)", () => {
    const t = base() as TableData;
    const snapshot = JSON.stringify(t);
    MarkdownTable.insertRow(t, 1);
    MarkdownTable.deleteRow(t, 1);
    MarkdownTable.insertColumn(t, 1);
    MarkdownTable.deleteColumn(t, 1);
    MarkdownTable.setAlignment(t, 1, "center");
    expect(JSON.stringify(t)).toBe(snapshot);
  });
});

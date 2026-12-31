import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  SOURCE,
  CODE_OUTPUT,
  SPEC_OUTPUT,
  BEGIN_MARKER,
  END_MARKER,
  MIN_ROWS,
  problemsOf,
  rowsOf,
  codeModuleOf,
  specTableOf,
  specWithTable,
  withEolOf,
  checkOutputs,
} from "../../tools/fileTypes.mjs";
import { FILE_TYPES } from "../js/fileTypes.ts";
import { CONFIG } from "../js/config.ts";
import { fileTypeOfName, languageOfFileName } from "../js/fileNames.ts";
import { classifyDroppedFile } from "../js/fileOpenChecks.ts";
import { hasNul } from "../js/textEncoding.ts";

// Spec: INV-18, INV-102.
// Why: One source, spec/data/file-types.json, is what tools/fileTypes.mjs makes the spec 5.4 table and src/js/fileTypes.ts from, and these tests read the generated module with no separate fixture (owner rulings AQ1, AQ5, AQ9, AQ12).

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const sourceRows = () => rowsOf(readFileSync(resolve(root, SOURCE), "utf8"));
const row = (id: string, match: string, open = "code", hljs: string | null = null) => ({ id, match, open, hljs });
/** Summary: The function shall give MIN_ROWS good rows and then the given ones. */
const enough = (...extra: ReturnType<typeof row>[]) => [...Array.from({ length: MIN_ROWS }, (_, i) => row(`FT-${i + 1}`, `.e${i}`)), ...extra];

describe("AT-GEN INV-102: the generator of the file types (tools/fileTypes.mjs)", () => {
  it("AT-GEN-01 INV-102 should pass the generator's own checks with the source: 95 rows, .md and .markdown first and the only Markdown rows", () => {
    const rows = sourceRows();
    expect(problemsOf(rows)).toEqual([]);
    expect(rows).toHaveLength(95);
    expect(rows.length).toBeGreaterThanOrEqual(MIN_ROWS);
    expect(rows.slice(0, 2).map((r) => [r.id, r.match, r.open])).toEqual([["FT-1", ".md", "markdown"], ["FT-2", ".markdown", "markdown"]]);
    expect(rows.filter((r) => r.open === "markdown")).toHaveLength(2);
  });

  it("AT-GEN-02 INV-102 should find by the checks a duplicate id or match, a missing or unknown field, an unknown open, an extension that can never match and too few rows", () => {
    expect(problemsOf(enough())).toEqual([]);
    expect(problemsOf(enough(row("FT-1", ".zz")))).toEqual(["row 91: duplicate id FT-1"]);
    expect(problemsOf(enough(row("FT-91", ".e0")))).toEqual(["row 91: duplicate match .e0"]);
    expect(problemsOf(enough({ id: "FT-91", match: ".zz", open: "code" } as ReturnType<typeof row>))).toEqual(['row 91: missing field "hljs"']);
    expect(problemsOf(enough({ ...row("FT-91", ".zz"), color: "red" } as ReturnType<typeof row>))).toEqual(['row 91: unknown field "color"']);
    expect(problemsOf(enough(row("FT-91", ".zz", "binary")))).toEqual(['row 91: unknown open "binary"']);
    expect(problemsOf(enough(row("FT-91", ".R", "code", "r")))).toEqual(['row 91: bad match ".R"']); // Why: The extension is lower-cased before the lookup.
    expect(problemsOf(enough(row("FT-91", "a.b")))).toEqual(['row 91: bad match "a.b"']);
    expect(problemsOf(enough(row("X-91", ".zz")))).toEqual(['row 91: bad id "X-91"']);
    expect(problemsOf(enough(row("FT-91", ".zz", "code", "Java Script")))).toEqual(['row 91: bad hljs "Java Script"']);
    expect(problemsOf(enough().slice(1))).toEqual([`${MIN_ROWS - 1} rows: at least ${MIN_ROWS} expected`]);
    expect(problemsOf({})).toEqual(["the source is not an array"]);
    expect(() => rowsOf(JSON.stringify(enough(row("FT-1", ".zz"))))).toThrow(/duplicate id FT-1/);
  });

  it(`AT-GEN-03 INV-102 should hold in ${CODE_OUTPUT} what the generator makes from the source, byte for byte (node tools/fileTypes.mjs --check)`, () => {
    expect(checkOutputs(root).filter((f) => f.path === CODE_OUTPUT)).toEqual([]);
    expect(FILE_TYPES).toEqual(sourceRows());
    const text = readFileSync(resolve(root, CODE_OUTPUT), "utf8");
    expect(text.replace(/\r\n/g, "\n").startsWith("// Generated. Do not edit.\n")).toBe(true);
  });

  it(`AT-GEN-04 INV-102 should hold in the table of ${SPEC_OUTPUT} 5.4 what the generator makes from the source, byte for byte`, () => {
    expect(checkOutputs(root).filter((f) => f.path === SPEC_OUTPUT)).toEqual([]);
  });

  it("AT-GEN-05 INV-102 should change only the lines between the markers of the spec table, keep the line endings and refuse markers missing or twice", () => {
    const rows = enough(row("FT-91", "LICENSE"));
    const table = specTableOf(rows);
    expect(table.split("\n").slice(2, 4)).toEqual(["| ID | \u7a2e\u985e | \u4e00\u81f4 | \u958b\u304d\u65b9 | highlight.js |", "| --- | --- | --- | --- | --- |"]);
    expect(table.split("\n")).toHaveLength(5 + rows.length);
    expect(table.split("\n").at(-2)).toBe("| FT-91 | \u540d\u524d | `LICENSE` | \u30b3\u30fc\u30c9\u30d3\u30e5\u30fc | \u8272\u306a\u3057 |");
    expect(table.split("\n").at(-1)).toBe("");
    const spec = ["# A", BEGIN_MARKER, "old", END_MARKER, "after", ""].join("\r\n");
    const out = specWithTable(spec, "t1\nt2");
    expect(out).toBe(["# A", BEGIN_MARKER, "t1", "t2", END_MARKER, "after", ""].join("\r\n"));
    expect(specWithTable(out, "t1\nt2")).toBe(out);
    expect(() => specWithTable("# A\n", table)).toThrow(/markers/);
    expect(() => specWithTable([BEGIN_MARKER, END_MARKER, BEGIN_MARKER, END_MARKER].join("\n"), table)).toThrow(/markers/);
    expect(() => specWithTable([END_MARKER, BEGIN_MARKER].join("\n"), table)).toThrow(/markers/);
  });

  it("AT-GEN-06 INV-102 should make the module text with one frozen row per entry, and compare a CRLF checkout with CRLF", () => {
    const text = codeModuleOf([row("FT-1", ".md", "markdown", "markdown"), row("FT-2", "LICENSE")]);
    expect(text).toContain('  { id: "FT-1", match: ".md", open: "markdown", hljs: "markdown" },\n');
    expect(text).toContain('  { id: "FT-2", match: "LICENSE", open: "code", hljs: null },\n');
    expect(/^[\x00-\x7f]*$/.test(text)).toBe(true);
    expect(withEolOf("a\nb\n", null)).toBe("a\nb\n");
    expect(withEolOf("a\nb\n", "x\r\ny")).toBe("a\r\nb\r\n");
    expect(Object.isFrozen(FILE_TYPES) && FILE_TYPES.every((t) => Object.isFrozen(t))).toBe(true);
  });
});

describe("AT-FT INV-18: what a dropped file opens in, by its file type (classifyDroppedFile)", () => {
  it("AT-FT-01 INV-18 should open every listed file type as its row says, by extension (any case) or by whole name", () => {
    for (const t of FILE_TYPES) {
      const names = t.match.startsWith(".") ? [`a${t.match}`, `A${t.match.toUpperCase()}`] : [t.match];
      for (const name of names) expect(classifyDroppedFile(name, 10), name).toBe(t.open);
    }
    expect(classifyDroppedFile("notes.markdown", 10)).toBe("markdown");
    expect(classifyDroppedFile("LICENSE", 10)).toBe("code");
    expect(classifyDroppedFile(".gitignore", 10)).toBe("code");
    expect(classifyDroppedFile("analysis.R", 10)).toBe("code");
  });

  it("AT-FT-02 INV-18 should give notAllowed for a file of no listed type, with no black list and no look at its bytes (D29)", () => {
    for (const name of ["image.png", "app.exe", "doc.pdf", "data.xyz", "archive.zip", "photo.psd", "README", "license", "Makefile.bak", "noext."]) {
      expect(classifyDroppedFile(name, 10), name).toBe("notAllowed");
    }
  });

  it("AT-FT-03 INV-11 should give tooLarge for over 5 MB before the file type", () => {
    expect(classifyDroppedFile("big.md", CONFIG.fileDrop.maxBytes + 1)).toBe("tooLarge");
    expect(classifyDroppedFile("big.png", CONFIG.fileDrop.maxBytes + 1)).toBe("tooLarge");
    expect(classifyDroppedFile("edge.md", CONFIG.fileDrop.maxBytes)).toBe("markdown");
  });

  it("AT-FT-24 INV-18 should give the opening and the language of a name from one and the same row of the table (fileTypeOfName, 5.3)", () => {
    for (const t of FILE_TYPES) {
      const names = t.match.startsWith(".") ? [t.match, `a${t.match}`, `a.b${t.match.toUpperCase()}`, `Dockerfile${t.match}`] : [t.match];
      for (const name of names) expect([fileTypeOfName(name), classifyDroppedFile(name, 10), languageOfFileName(name)], name).toEqual([t, t.open, t.hljs]);
    }
    for (const name of ["", ".", "py", "a.py.xyz", "dockerfile", "x.Dockerfile", "constructor"]) {
      expect([fileTypeOfName(name), classifyDroppedFile(name, 10), languageOfFileName(name)], name).toEqual([null, "notAllowed", null]);
    }
  });

  it("AT-FT-05 INV-18 should find with hasNul U+0000 anywhere in the decoded text, also past 8 KB (AQ11)", () => {
    expect(hasNul("abc")).toBe(false);
    expect(hasNul("")).toBe(false);
    expect(hasNul("a\u0000b")).toBe(true);
    expect(hasNul("x".repeat(9000) + "\u0000")).toBe(true);
    expect(hasNul("\u2400 \\0 0")).toBe(false); // Why: The NUL symbol and a written \0 are text.
  });
});

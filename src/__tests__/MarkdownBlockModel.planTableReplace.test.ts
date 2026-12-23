import { describe, it, expect, vi } from "vitest";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { makeLexer } from "./helpers/samples.ts";
import type { MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

// Spec: INV-42, INV-62.
// Why: A cell commit or a table operation keeps the table's block id when, after the matching prefix and suffix are left out, one old table block stands against one new table block.

const lexer = makeLexer();
const MAX = 250000;
const DOC = "# H\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAfter.\n";
const model = () => MarkdownBlockModel.fromBody(DOC, lexer, 1);
const tableOf = (m: MarkdownBlockModel) => m.getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>;

describe("MarkdownBlockModel.planTableReplace (pure)", () => {
  it("AT-PTR-01 should keep the id when one table replaces one table, and keep the other ids", () => {
    const m = model();
    const table = tableOf(m) as Readonly<MarkdownBlock>;
    const plan = m.planTableReplace(table.id, "| a | b |\n| --- | --- |\n| 1x | 2 |", lexer, MAX);
    expect(plan.isChanged).toBe(true);
    expect(plan.isIdKept).toBe(true);
    expect(plan.anchorBlockId).toBe(table.id);
    expect(plan.model.getBlocks().map((b) => b.id)).toEqual(m.getBlocks().map((b) => b.id));
    expect(tableOf(plan.model).raw).toBe("| a | b |\n| --- | --- |\n| 1x | 2 |");
    expect(plan.model.toBody()).toBe(DOC.replace("| 1 | 2 |", "| 1x | 2 |"));
  });

  it("AT-PTR-02 should not change the model itself (R7 Immutability of Pure-Side Classes)", () => {
    const m = model();
    const before = m.toBody();
    m.planTableReplace(tableOf(m).id, "| x |\n| --- |", lexer, MAX);
    expect(m.toBody()).toBe(before);
    expect(Object.isFrozen(m)).toBe(true);
  });

  it("AT-PTR-03 should not keep the id of a table that became a paragraph and a table", () => {
    const m = model();
    const table = tableOf(m) as Readonly<MarkdownBlock>;
    const plan = m.planTableReplace(table.id, "Intro\n\n| a | b |\n| --- | --- |\n| 9 | 2 |", lexer, MAX);
    expect(plan.isChanged).toBe(true);
    expect(plan.isIdKept).toBe(false);
    expect(plan.model.getBlocks().some((b) => b.id === table.id)).toBe(false);
  });

  it("AT-PTR-04 should not keep the id of a table that is no table any more", () => {
    const m = model();
    const plan = m.planTableReplace(tableOf(m).id, "just text", lexer, MAX);
    expect(plan.isIdKept).toBe(false);
    expect(plan.model.getBlocks().map((b) => b.type)).toEqual(["heading", "paragraph", "paragraph"]);
  });

  it("AT-PTR-05 should give isChanged false, the same model and the kept id for an unchanged text", () => {
    const m = model();
    const table = tableOf(m) as Readonly<MarkdownBlock>;
    const plan = m.planTableReplace(table.id, MarkdownBlockModel.toEditableText(table.raw), lexer, MAX);
    expect(plan.isChanged).toBe(false);
    expect(plan.isIdKept).toBe(true);
    expect(plan.model).toBe(m);
  });

  it("AT-PTR-06 should change nothing and keep no id for an unknown id", () => {
    const m = model();
    const plan = m.planTableReplace(999, "| x |\n| --- |", lexer, MAX);
    expect(plan).toMatchObject({ isChanged: false, isIdKept: false, model: m });
  });

  it("AT-PTR-07 should keep the id of the kept table and not let the next id go back", () => {
    const m = model();
    const plan = m.planTableReplace(tableOf(m).id, "| a |\n| --- |\n| z |", lexer, MAX);
    expect(plan.isIdKept).toBe(true);
    expect(plan.model.getNextBlockId()).toBeGreaterThanOrEqual(m.getNextBlockId());
  });
});

describe("MarkdownBlockModel.planTableReplace without lexing the whole body (INV-51)", () => {
  const strip = (m: MarkdownBlockModel) => m.getBlocks().map((b) => [b.type, b.raw, b.separatorAfter]);
  const cases = [
    ["a table in the middle", "# H\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\nAfter.\n"],
    ["a table first, with leading blank lines", "\n\n| a |\n| --- |\n| 1 |\n\n- x\n"],
    ["a table last, at the end of the body", "Intro.\n\n| a |\n| --- |\n| 1 |"],
    ["a table before a heading with no blank line", "Intro.\n\n| a |\n| --- |\n| 1 |\n# H\n"],
    ["reference links around", "[r]: https://r.example/\n\n| [a][r] |\n| --- |\n| 1 |\n\nAfter [r].\n"],
  ];
  it.each(cases)("should give the same blocks, definitions and other ids as a whole-body lexing for %s", (_name, body) => {
    const m = MarkdownBlockModel.fromBody(body, lexer, 1);
    const table = tableOf(m) as Readonly<MarkdownBlock>;
    const next = MarkdownBlockModel.toEditableText(table.raw).replace(/1/, "9 | x");
    const fast = m.planTableReplace(table.id, next, lexer, MAX);
    const full = m.replaceBlock(table.id, next, lexer, MAX);
    expect(fast.isIdKept).toBe(true);
    expect(fast.model.toBody()).toBe(full.model.toBody());
    expect(strip(fast.model)).toEqual(strip(full.model));
    expect(fast.model.links).toEqual(full.model.links);
    expect(fast.model.getBlocks().filter((b) => b.id !== table.id).map((b) => b.id)).toEqual(
      full.model.getBlocks().filter((b) => b.type !== "table").map((b) => b.id),
    );
  });

  it("should lex a paragraph right above the table (no blank line) with the whole body", () => {
    const m = MarkdownBlockModel.fromBody("Intro\n| a |\n| --- |\n| 1 |\n", lexer, 1);
    const table = tableOf(m) as Readonly<MarkdownBlock>;
    expect(table).toBeTruthy(); // Why: In GFM a table interrupts a paragraph.
    const lex = vi.fn(lexer);
    m.planTableReplace(table.id, "| a |\n| --- |\n| 2 |", lex, MAX);
    expect(lex.mock.calls.some(([src]) => src.startsWith("Intro"))).toBe(true);
  });

  it("should lex a new text that is not one table alone with the whole body", () => {
    const m = model();
    const lex = vi.fn(lexer);
    const plan = m.planTableReplace(tableOf(m).id, "| a |\n| --- |\n| 1 |\n\npara", lex, MAX);
    expect(plan.isIdKept).toBe(false);
    expect(lex.mock.calls.some(([src]) => src.startsWith("# H"))).toBe(true);
  });
});

import { describe, it, expect, vi } from "vitest";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { loadFixtureLf, makeLexer } from "./helpers/samples.ts";
import type { BlockChange, MarkdownBlock } from "../js/classes/MarkdownBlockModel.ts";

const lexer = makeLexer();
const MAX = 250000;
const model = (body: string, first = 1) => MarkdownBlockModel.fromBody(body, lexer, first);
const raws = (m: MarkdownBlockModel) => m.getBlocks().map((b) => b.raw);
const types = (m: MarkdownBlockModel) => m.getBlocks().map((b) => b.type);
const ids = (m: MarkdownBlockModel) => m.getBlocks().map((b) => b.id);
const idOf = (m: MarkdownBlockModel, pred: (block: MarkdownBlock) => boolean) => (m.getBlocks().find(pred) as Readonly<MarkdownBlock>).id;

describe("MarkdownBlockModel (Entity, pure; real marked lexer)", () => {
  it("AT-BM-01 should build blocks without space tokens, with ids from firstBlockId, and round-trip (INV-41)", () => {
    const body = "# H\n\nPara\n\n```js\nx\n```\n";
    const m = model(body, 1);
    expect(types(m)).toEqual(["heading", "paragraph", "code"]);
    expect(ids(m)).toEqual([1, 2, 3]);
    expect(m.toBody()).toBe(body);
  });

  it("AT-BM-02 should put a space token into the separatorAfter of the previous block", () => {
    const m = model("A\n\n\nB");
    expect(m.getBlocks()[0]).toMatchObject({ raw: "A", separatorAfter: "\n\n\n" });
    expect(m.getBlocks()[1]).toMatchObject({ raw: "B", separatorAfter: "" });
  });

  it("AT-BM-03 should keep leading blank lines out of the blocks but in the round trip", () => {
    const body = loadFixtureLf("edge-leading-blank.md");
    const m = model(body);
    expect(types(m)).toEqual(["heading", "paragraph"]);
    expect(m.toBody()).toBe(body);
    const blank = model(loadFixtureLf("edge-blank-only.md"));
    expect(blank.getBlocks()).toEqual([]);
    expect(blank.toBody()).toBe("\n\n");
  });

  it("AT-BM-04 should make one block of a three-item list", () => {
    const m = model("- a\n- b\n- c\n");
    expect(types(m)).toEqual(["list"]);
  });

  it("AT-BM-05 should make one html block of <details> ... </details> with blank lines inside", () => {
    const body = loadFixtureLf("html-details.md");
    const m = model(body);
    expect(types(m)).toEqual(["paragraph", "html", "paragraph"]);
    expect(raws(m)[1]).toBe("<details>\n<summary>S</summary>\n\nBody **b**\n\n</details>");
    expect(m.toBody()).toBe(body);
  });

  it("AT-BM-06 should make one block of <div align=center> ... </div>", () => {
    const m = model(loadFixtureLf("html-div-center.md"));
    expect(types(m)).toEqual(["html", "paragraph"]);
    expect(raws(m)[0].startsWith('<div align="center">')).toBe(true);
    expect(raws(m)[0].endsWith("</div>")).toBe(true);
  });

  it("AT-BM-07 should not merge HTML that closes inside one token", () => {
    const m = model("<div>x</div>\n\nPara\n");
    expect(types(m)).toEqual(["html", "paragraph"]);
  });

  it("AT-BM-08 should run the block to the end when a closing tag stands inside a paragraph and so does not close it (accepted)", () => {
    const body = loadFixtureLf("html-unclosed.md");
    const m = model(body);
    expect(m.getBlocks()).toHaveLength(1);
    expect(m.toBody()).toBe(body);
  });

  it("AT-BM-09 should run an omitted end tag (<p>) to the end of the document", () => {
    const m = model(loadFixtureLf("html-p-omitted.md"));
    expect(m.getBlocks()).toHaveLength(1);
  });

  it("AT-BM-10 should not open a nesting level for void elements", () => {
    const m = model(loadFixtureLf("html-void.md"));
    expect(types(m)).toEqual(["html", "paragraph", "html", "paragraph", "html", "paragraph"]);
  });

  it("AT-BM-11 should make blocks of a comment-only html token and of a def, and hold the definition in links", () => {
    const hidden = model(loadFixtureLf("html-hidden.md"));
    expect(types(hidden)).toEqual(["html", "paragraph", "html", "paragraph"]);
    const refs = model(loadFixtureLf("ref-links.md"));
    expect(types(refs)).toEqual(["paragraph", "paragraph", "paragraph", "def"]);
    expect(refs.links.d.href).toBe("https://example.com/x");
  });

  it("AT-BM-12 should drop trailing newlines in the blockKatex editor text and count an unchanged commit as no change", () => {
    const body = "$$\nx^2\n$$\n\nAfter\n";
    const m = model(body);
    const katex = m.getBlocks()[0];
    expect(katex.type).toBe("blockKatex");
    const editable = MarkdownBlockModel.toEditableText(katex.raw);
    expect(editable).toBe("$$\nx^2\n$$");
    const change = m.replaceBlock(katex.id, editable, lexer, MAX);
    expect(change.isChanged).toBe(false);
    expect(change.model.toBody()).toBe(body);
  });

  it.each([
    ["with final newline", "# H\n\nLast\n"],
    ["without final newline", "# H\n\nLast"],
  ])("AT-BM-13 should round-trip the last paragraph through the editor text (%s)", (_n, body) => {
    const m = model(body);
    const last = m.getBlocks()[1];
    const change = m.replaceBlock(last.id, MarkdownBlockModel.toEditableText(last.raw), lexer, MAX);
    expect(change.isChanged).toBe(false);
    expect(change.model.toBody()).toBe(body);
  });

  it("AT-BM-14 should have no blocks for an empty body", () => {
    const m = model("");
    expect(m.getBlocks()).toEqual([]);
    expect(m.toBody()).toBe("");
  });

  it("AT-BM-15 should not count a replace with the same text as a change, and keep blocks and ids", () => {
    const m = model("A\n\nB\n\nC\n");
    const change = m.replaceBlock(2, "B", lexer, MAX);
    expect(change.isChanged).toBe(false);
    expect(ids(change.model)).toEqual(ids(m));
  });

  it("AT-BM-16 should keep the other ids and give the changed block a new, larger id when one word changes", () => {
    const m = model("A\n\nB word\n\nC\n");
    const change = m.replaceBlock(2, "B other", lexer, MAX);
    expect(change.isChanged).toBe(true);
    const out = change.model;
    expect(raws(out)).toEqual(["A", "B other", "C\n"]);
    expect(ids(out)[0]).toBe(1);
    expect(ids(out)[2]).toBe(3);
    expect(ids(out)[1]).toBeGreaterThan(3);
    expect(change.anchorBlockId).toBe(ids(out)[1]);
  });

  it("AT-BM-17 should split the block when a heading is appended, with the anchor on the first part and the id of C kept", () => {
    const m = model("A\n\nB\n\nC\n");
    const change = m.replaceBlock(2, "B\n\n## New heading", lexer, MAX);
    const out = change.model;
    expect(types(out)).toEqual(["paragraph", "paragraph", "heading", "paragraph"]);
    expect(change.anchorBlockId).toBe(ids(out)[1]);
    expect(idOf(out, (b: MarkdownBlock) => b.raw.startsWith("C"))).toBe(3);
  });

  it("AT-BM-18 should remove an emptied block, with the anchor on the next block, or on the previous one at the end", () => {
    const m = model("A\n\nB\n\nC\n");
    const mid = m.replaceBlock(2, "", lexer, MAX);
    expect(raws(mid.model)).toEqual(["A", "C\n"]);
    expect(mid.anchorBlockId).toBe(3);
    const last = m.replaceBlock(3, "", lexer, MAX);
    expect(raws(last.model).map((r: string) => r.trim())).toEqual(["A", "B"]);
    expect(last.anchorBlockId).toBe(2);
  });

  it("AT-BM-19 should leave no blocks and no anchor when the only block is emptied (INV-49)", () => {
    const m = model("Only\n");
    const change = m.replaceBlock(1, "", lexer, MAX);
    expect(change.isChanged).toBe(true);
    expect(change.model.getBlocks()).toEqual([]);
    expect(change.anchorBlockId).toBe(null);
  });

  it("AT-BM-20 should let an unclosed <details> swallow the following blocks, whose ids disappear", () => {
    const m = model("A\n\nB\n\nC\n\nD\n");
    const change = m.replaceBlock(2, "<details>", lexer, MAX);
    const out = change.model;
    expect(types(out)).toEqual(["paragraph", "html"]);
    expect(ids(out)).not.toContain(3);
    expect(ids(out)).not.toContain(4);
    expect(change.anchorBlockId).toBe(ids(out)[1]);
  });

  it.each([
    ["after a middle block", "A\n\nB\n", 1, "A\n\nT\n\nB\n"],
    ["after the last block: the last newline stays (L1)", "A\n\nB\n", 2, "A\n\nB\n\nT\n"],
    ["at the end when blockId is null", "A\n\nB", null, "A\n\nB\n\nT"],
    ["no blank line yet", "# A\nB\n", 1, "# A\n\nT\n\nB\n"],
  ])("AT-BM-21 should add blank lines in insertAfter only where needed (%s)", (_n, body, id, expected) => {
    const m = model(body);
    const change = m.insertAfter(id, "T", lexer, MAX);
    expect(change.model.toBody()).toBe(expected);
    expect(change.model.toBody()).not.toContain("\n\n\n");
    expect(change.isChanged).toBe(true);
    const inserted = change.model.getBlocks().find((b) => b.raw.trim() === "T") as Readonly<MarkdownBlock>;
    expect(change.anchorBlockId).toBe(inserted.id);
  });

  it("AT-BM-22 should keep in withBody the ids of blocks whose text did not change", () => {
    const m = model("A\n\nB\n\nC\n");
    const change = m.withBody("A\n\nX\n\nB\n\nC\n", lexer, MAX);
    const out = change.model;
    expect(raws(out)).toEqual(["A", "X", "B", "C\n"]);
    expect(ids(out)[0]).toBe(1);
    expect(ids(out)[2]).toBe(2);
    expect(ids(out)[3]).toBe(3);
  });

  it("AT-BM-23 should never change the original model by an operation (R7 Immutability of Pure-Side Classes)", () => {
    const m = model("A\n\nB\n\nC\n");
    const before = JSON.stringify(m.getBlocks());
    m.replaceBlock(2, "Z", lexer, MAX);
    m.insertAfter(1, "T", lexer, MAX);
    m.withBody("Q\n", lexer, MAX);
    expect(JSON.stringify(m.getBlocks())).toBe(before);
    expect(m.toBody()).toBe("A\n\nB\n\nC\n");
    expect(Object.isFrozen(m)).toBe(true);
    expect(Object.isFrozen(m.getBlocks()[0])).toBe(true);
  });

  it("AT-BM-24 should start ids at firstBlockId and make new ids always larger than any earlier id", () => {
    const m = model("A\n\nB\n", 100);
    expect(ids(m)).toEqual([100, 101]);
    expect(m.getNextBlockId()).toBe(102);
    const c1 = m.replaceBlock(100, "A2", lexer, MAX).model;
    const c2 = c1.insertAfter(101, "T", lexer, MAX).model;
    const c3 = c2.withBody("N1\n\nN2\n", lexer, MAX).model;
    let maxEver = Math.max(...ids(m));
    let prev = new Set(ids(m));
    for (const step of [c1, c2, c3]) {
      for (const id of ids(step)) if (!prev.has(id)) expect(id).toBeGreaterThan(maxEver);
      maxEver = Math.max(maxEver, ...ids(step));
      prev = new Set(ids(step));
      expect(step.getNextBlockId()).toBeGreaterThan(maxEver);
    }
  });

  it("AT-BM-25 should return -1 from findIndexById for an unknown id", () => {
    const m = model("A\n\nB\n");
    expect(m.findIndexById(2)).toBe(1);
    expect(m.findIndexById(999)).toBe(-1);
  });

  it("AT-BM-26 should change the links of the new model when the URL of a def changes", () => {
    const m = model(loadFixtureLf("ref-links.md"));
    const def = m.getBlocks().find((b) => b.type === "def") as Readonly<MarkdownBlock>;
    const out = m.replaceBlock(def.id, "[d]: https://example.com/y", lexer, MAX).model;
    expect(out.links.d.href).toBe("https://example.com/y");
    expect(m.links.d.href).toBe("https://example.com/x");
  });

  const BODY = "# A\n\n| a |\n| --- |\n| b |\n\npara\n\n- x\n";
  it.each<[string, (m: MarkdownBlockModel) => unknown]>([
    ["withBody", (m) => m.withBody(`${BODY}more\n`, lexer, MAX)],
    ["replaceBlock", (m) => m.replaceBlock(3, "other", lexer, MAX)],
    ["replaceBlock with the same text", (m) => m.replaceBlock(3, "para", lexer, MAX)],
    ["planTableReplace", (m) => m.planTableReplace(2, "| a |\n| --- |\n| c |", lexer, MAX)],
    ["planTableReplace that ends the table", (m) => m.planTableReplace(2, "no table", lexer, MAX)],
    ["insertAfter", (m) => m.insertAfter(null, "new", lexer, MAX)],
    ["insertAt", (m) => m.insertAt(5, "new", lexer, MAX)],
    ["removeRange", (m) => m.removeRange(1, 3, lexer, MAX)],
    ["rangeSource", (m) => m.rangeSource(1, 3)],
    ["gapOffset", (m) => m.gapOffset(99)],
    ["startsWithBom", (m) => m.startsWithBom()],
  ])("AT-BM-27 should join the body at most once, and hand a changed body over, for %s (review P-5, INV-51)", (_name, run) => {
    const toBody = vi.spyOn(MarkdownBlockModel.prototype, "toBody");
    try {
      const result = run(model(BODY)) as Partial<BlockChange> | null;
      expect(toBody.mock.calls.length).toBeLessThanOrEqual(1);
      // Why: The body that a change hands over must be the body of its model.
      if (result?.isChanged) expect(result.body).toBe(result.model?.toBody());
    } finally {
      toBody.mockRestore();
    }
  });

  it("AT-BM-43 should take the end of the body in gapOffset and insertAfter for an unknown block", () => {
    expect(model(BODY).gapOffset(99)).toBe(BODY.length);
    expect(model("").gapOffset(99)).toBe(0);
    expect(model(BODY).insertAfter(99, "new", lexer, MAX).model.toBody().startsWith(BODY)).toBe(true);
  });
});

describe("MarkdownBlockModel.insertAt (INV-52, request 1)", () => {
  const T = "| a |\n|---|\n| b |";

  it.each([
    ["inside a paragraph: the paragraph is cut in two", "Line one\nLine two\n\nZ", 9, "Line one\n\n" + T + "\n\nLine two\n\nZ"],
    ["inside a list: two lists", "- a\n- b", 4, "- a\n\n" + T + "\n\n- b"],
    ["at a block start", "A\n\nB", 3, "A\n\n" + T + "\n\nB"],
    ["at the end of a block's text", "A\n\nB", 1, "A\n\n" + T + "\n\nB"],
    ["into an empty body", "", 0, T],
  ])("AT-BM-28 should put the block at an offset in insertAt, with blank lines only where needed (%s)", (_n, body, offset, expected) => {
    const m = model(body);
    const change = m.insertAt(offset, T, lexer, MAX);
    expect(change.model.toBody()).toBe(expected);
    expect(change.isChanged).toBe(true);
    const table = change.model.getBlocks().find((b) => b.type === "table") as Readonly<MarkdownBlock>;
    expect(change.insertedBlockId).toBe(table.id);
    expect(change.lastInsertedBlockId).toBe(table.id); // Why: One block gives the same id twice (AT-BM-37).
    expect(change.anchorBlockId).toBe(table.id);
  });

  const MORE = "N1\n\n$$\nx\n$$\n\nN2\n\n$$\ny\n$$";

  it.each([
    ["inside a paragraph", "Line one\nLine two\n\nZ", 9, `Line one\n\n${MORE}\n\nLine two\n\nZ`],
    ["into an empty body", "", 0, MORE],
    ["at the end of a body that ends with a newline", "A\n", 2, `A\n\n${MORE}\n`],
  ])("AT-BM-37a should give the first block as insertedBlockId and the last as lastInsertedBlockId when insertAt puts more blocks (%s)", (_n, body, offset, expected) => {
    const change = model(body).insertAt(offset, MORE, lexer, MAX);
    expect(change.model.toBody()).toBe(expected);
    const blocks = change.model.getBlocks();
    const first = blocks.find((b) => b.raw === "N1") as Readonly<MarkdownBlock>;
    const last = blocks.filter((b) => b.type === "blockKatex").pop() as Readonly<MarkdownBlock>;
    expect(last.raw.startsWith("$$\ny")).toBe(true);
    expect(change.insertedBlockId).toBe(first.id);
    expect(change.lastInsertedBlockId).toBe(last.id);
    expect(change.anchorBlockId).toBe(first.id);
  });

  it("AT-BM-37b should give the last block too when insertAfter puts more blocks, and the same id twice for one block", () => {
    const m = model("A\n\nB");
    const more = m.insertAfter(m.getBlocks()[0].id, "N\n\nM", lexer, MAX);
    expect(more.model.toBody()).toBe("A\n\nN\n\nM\n\nB");
    const [, n, mm] = more.model.getBlocks();
    expect([more.insertedBlockId, more.lastInsertedBlockId]).toEqual([n.id, mm.id]);
    const one = m.insertAfter(m.getBlocks()[0].id, "N", lexer, MAX);
    expect(one.lastInsertedBlockId).toBe(one.insertedBlockId);
  });

  it("AT-BM-29 should anchor insertAt on the block at anchorOffset in the new model", () => {
    const m = model("Line one\nLine two\n\nZ");
    const change = m.insertAt(9, T, lexer, MAX, { anchorOffset: 0 });
    expect(change.anchorBlockId).toBe(change.model.getBlocks()[0].id);
    expect(change.model.getBlocks()[0].raw).toBe("Line one");
  });

  it("AT-BM-30 should give the body offset of a block in startOffsetOf, and -1 when unknown", () => {
    const m = model("\nA\n\nB\n");
    expect(m.startOffsetOf(ids(m)[0])).toBe(1);
    expect(m.startOffsetOf(ids(m)[1])).toBe(4);
    expect(m.startOffsetOf(999)).toBe(-1);
  });

  it("AT-BM-31 should give in insertAfter the same body as insertAt after the block", () => {
    const m = model("A\n\nB\n");
    expect(m.insertAfter(1, "T", lexer, MAX).model.toBody()).toBe(m.insertAt(3, "T", lexer, MAX).model.toBody());
  });
});

describe("MarkdownBlockModel.insertAt removeBefore (review L4)", () => {
  it("AT-BM-32 should take characters away right before the offset in the same change with removeBefore", () => {
    const m = model("x  \ny\n");
    const change = m.insertAt(3, "T", lexer, MAX, { removeBefore: 2 });
    expect(change.model.toBody()).toBe("x\n\nT\n\ny\n");
    expect((change.model.getBlocks().find((b) => b.raw.startsWith("T")) as Readonly<MarkdownBlock>).id).toBe(change.insertedBlockId);
  });
});

describe("AT-BM-33 gapOffset (INV-73)", () => {
  it("should give as gapOffset the start of the first block, the start of the block after one, and the end of the body", () => {
    const m = model("\n\n# T\n\nA\n\nB\n");
    const [t, a, b] = m.getBlocks();
    const body = m.toBody();
    expect(m.gapOffset(null)).toBe(body.indexOf("# T"));
    expect(m.gapOffset(t.id)).toBe(body.indexOf("A"));
    expect(m.gapOffset(a.id)).toBe(body.indexOf("B"));
    expect(m.gapOffset(b.id)).toBe(body.length);
    expect(m.gapOffset(9999)).toBe(body.length);
  });
});

describe("AT-BM-34 the undo record shares the blocks (INV-48, 30 units on 1 MB)", () => {
  it("should keep the very block objects that did not change in a commit, and make the changed one new and equal to its text", () => {
    const m1 = model("# T\n\nA long paragraph that is longer than sixteen characters.\n\nB\n");
    const [t, a, b] = m1.getBlocks();
    const m2 = m1.replaceBlock(a.id, "A changed paragraph that is longer than sixteen characters.", lexer, 250000).model;
    const [t2, a2, b2] = m2.getBlocks();
    expect(t2).toBe(t);
    expect(b2).toBe(b);
    expect(a2).not.toBe(a);
    expect(a2.raw.trimEnd()).toBe("A changed paragraph that is longer than sixteen characters.");
    expect(Object.isFrozen(a2)).toBe(true);
    expect(m2.toBody()).toBe("# T\n\nA changed paragraph that is longer than sixteen characters.\n\nB\n");
  });

  it.each([[1], [40]])("should give with withNextBlockId(%i) a new value with the same blocks and links and the higher counter", (n) => {
    const m1 = model("[x]: https://example.com\n\nSee [x].\n", 5);
    const copy = m1.withNextBlockId(n);
    expect(copy).not.toBe(m1);
    expect(copy.getBlocks()).toEqual(m1.getBlocks());
    copy.getBlocks().forEach((b, i) => expect(b).toBe(m1.getBlocks()[i]));
    expect(copy.links).toBe(m1.links);
    expect(copy.getNextBlockId()).toBe(Math.max(n, m1.getNextBlockId()));
    expect(copy.toBody()).toBe(m1.toBody());
  });

  it("should look in startsWithBom at the first character of the body only", () => {
    expect(["\ufeffA\n", "\n\n\ufeffA\n", "A\ufeff\n", ""].map((body) => model(body).startsWithBom())).toEqual([true, false, false, false]);
  });
});

// Why: /\n+$/ read a long run of newlines inside a block (a code block of blank lines) again from every start in it, quadratic in the run, so the trailing newlines are counted from the end of the block; it runs always, as AT-WRAP-20: a few ms now, against a 1,000 ms budget.
const LONG_RUN_BUDGET_MS = 1000;

describe("AT-BM lines without an indent after a list item or a quote (spec 5.13.4)", () => {
  const TABLE = "| a | b |\n| - | - |\n| 1 | 2 |\n";

  it.each([
    ["a list item", "- item\n", "list"],
    ["a numbered list item", "1. item\n", "list"],
    ["a quote", "> item\n", "blockquote"],
  ])("AT-BM-44 (INV-41) should read a table on the line right after %s as its text, and after an empty line as a table", (_name, before, type) => {
    const joined = model(before + TABLE);
    expect(types(joined)).toEqual([type]);
    expect(joined.toBody()).toBe(before + TABLE);
    expect(types(model(`${before}\n${TABLE}`))).toEqual([type, "table"]);
  });

  it("AT-BM-45 (INV-41) should end a list item and its code block at a code line without the indent of the item", () => {
    const body = "- item\n  ```\n  one\ntwo\n  ```\n\n# Head\n";
    const m = model(body);
    expect(types(m)).toEqual(["list", "paragraph", "code"]);
    expect(m.toBody()).toBe(body);
    expect(types(model(body.replace("two", "  two")))).toEqual(["list", "heading"]);
  });
});

describe("AT-BM a <details> opened behind the text of a paragraph (INV-41 (5-a))", () => {
  it.each([
    ["a paragraph", "Text <details><summary>S</summary>\n\nBody\n\n- item\n\n</details>\n\nAfter\n"],
    ["a paragraph, closed inside another one", "Text <details>\n\nBody\n\nend </details> of it\n\nAfter\n"],
    ["a paragraph, closed on the line before a <div>", "Text <details>\n\nBody\n\n</details>\n<div>\n\nInner\n\n</div>\n\nAfter\n"],
    ["a paragraph, closed in capital letters", "Text <DETAILS open>\n\nBody\n\n</Details>\n\nAfter\n"],
    ["a paragraph inside another <details>", "Text <details>\n\nOne <details>\n\nTwo\n\n</details>\n\nThree\n\n</details>\n\nAfter\n"],
    ["a paragraph, with one more opened where the first one closes", "Text <details>\n\nOne\n\n</details> x <details>\n\nTwo\n\n</details>\n\nAfter\n"],
    ["a paragraph, with a tag inside that is never closed", "Text <details>\n\n<p>One\n\n</details>\n\nAfter\n"],
    ["a paragraph, behind a backtick that opens no code", "A ` b <details>\n\nBody\n\n</details>\n\nAfter\n"],
  ])("AT-BM-46 should make one html block of the text up to the closing tag, for %s", (_name, text) => {
    const body = `Before\n\n${text}`;
    const m = model(body);
    expect(types(m)).toEqual(["paragraph", "html", "paragraph"]);
    expect(raws(m).at(-1)?.trim()).toBe("After");
    expect(m.toBody()).toBe(body);
  });

  it.each([
    ["never closes", "Text <details>\n\nBody\n\nAfter\n", "paragraph"],
    ["closes in the same paragraph", "Text <details>a</details>\n\nBody\n\n</details>\n", "html"],
    ["is code", "Text `<details>`\n\nBody\n\n</details>\n", "html"],
    ["is code between two backticks", "Text ``a ` <details>``\n\nBody\n\n</details>\n", "html"],
    ["is code that ends with a backslash", "Text `<details>\\`\n\nBody\n\n</details>\n", "html"],
    ["is escaped", "Text \\<details>\n\nBody\n\n</details>\n", "html"],
    ["is in a comment", "Text <!-- <details> -->\n\nBody\n\n</details>\n", "html"],
    ["closes only in code", "Text <details>\n\nBody\n\nend `</details>`\n", "paragraph"],
    ["is in a heading, whose end closes it", "# Text <details><summary>S</summary>\n\nBody\n\n</details>\n", "html"],
  ])("AT-BM-47 should leave the blocks apart when the tag %s", (_name, body, last) => {
    const m = model(body);
    expect(types(m)).toEqual([body.startsWith("#") ? "heading" : "paragraph", "paragraph", last]);
    expect(m.toBody()).toBe(body);
  });

  it.each([
    ["closes in a paragraph", "<details>\n<summary>S</summary>\n\nBody\n\nend </details> of it\n\nAfter\n"],
    ["holds a paragraph that opens another one", "<details>\n\nOne <details>\n\nTwo\n\n</details>\n\nThree\n\n</details>\n\nAfter\n"],
    ["holds a <div>, and closes in a paragraph", "<details><div>\n\nOne\n\n</div>\n\nend </details>\n\nAfter\n"],
  ])("AT-BM-50 should end the block of a line that begins with <details> where it closes, when it %s", (_name, body) => {
    const m = model(body);
    expect(types(m)).toEqual(["html", "paragraph"]);
    expect(raws(m).at(-1)?.trim()).toBe("After");
    expect(m.toBody()).toBe(body);
  });

  it("AT-BM-48 should join and split the blocks when the closing tag comes and goes, with the id of the block behind them kept", () => {
    const m = model("Text <details>\n\nBody\n\nend\n\nAfter\n");
    const closed = m.replaceBlock(3, "</details>", lexer, MAX).model;
    expect(types(closed)).toEqual(["html", "paragraph"]);
    expect(ids(closed)[1]).toBe(4);
    const joined = closed.getBlocks()[0];
    const open = closed.replaceBlock(joined.id, joined.raw.replace("</details>", "end"), lexer, MAX).model;
    expect(types(open)).toEqual(["paragraph", "paragraph", "paragraph", "paragraph"]);
    expect(ids(open)[3]).toBe(4);
  });

  it("AT-BM-49 should read 40,000 paragraphs with an open tag, and one with 1,500 runs of backticks of different lengths, within 1,000 ms", () => {
    const paragraphs = Array.from({ length: 40000 }, (_, i) => ({ type: "paragraph", raw: `a <details> ${"`".repeat(1 + (i % 9))} <!-- <details ` }));
    const runs = Array.from({ length: 1500 }, (_, i) => "`".repeat(i + 1)).join(" ");
    const all = [...paragraphs, { type: "paragraph", raw: `<details> ${runs}` }];
    const body = all.map((t) => t.raw).join("");
    const t0 = performance.now();
    const m = MarkdownBlockModel.fromBody(body, () => Object.assign([...all], { links: {} }));
    const ms = performance.now() - t0;
    expect(m.getBlocks()).toHaveLength(all.length);
    expect(ms).toBeLessThan(LONG_RUN_BUDGET_MS);
  });
});

describe("AT-BM a long run of newlines inside a block (linear trailing-newline search)", () => {
  it("AT-BM-35 should lose in toEditableText only the trailing newlines of a code block of 300,000 blank lines, within 1,000 ms", () => {
    const inner = "```\n" + "\n".repeat(300000) + "x\n```";
    const t0 = performance.now();
    const text = MarkdownBlockModel.toEditableText(inner + "\n\n");
    const ms = performance.now() - t0;
    expect(text).toBe(inner);
    expect(ms).toBeLessThan(LONG_RUN_BUDGET_MS);
  });
});

describe("AT-BM a long HTML block of \"<\" without \">\" (linear tag count)", () => {
  it("AT-BM-36 should make one block in fromBody of an unclosed <div with 150,000 \"<b\" and no \">\" after them, within 1,000 ms", () => {
    const body = "<div\n" + "a<b ".repeat(150000);
    const t0 = performance.now();
    const m = model(body);
    const ms = performance.now() - t0;
    expect(types(m)).toEqual(["html"]);
    expect(m.toBody()).toBe(body);
    expect(ms).toBeLessThan(LONG_RUN_BUDGET_MS);
  });
});

import { describe, it, expect, vi } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import DevelopStrip from "./helpers/developStrip.ts";
import type { Token, TokensList } from "marked";
import type { TextEdit } from "../js/classes/MarkdownTextOps.ts";

// Spec: INV-71.
// Why: null means the browser's newline.

const app = new Marked();
app.use(mathExtension());

function lexBlocks(src: string) {
  const lexer = new app.Lexer(app.defaults);
  lexer.blockTokens(src, lexer.tokens);
  return lexer.tokens;
}
const lexFull = (src: string) => app.lexer(src);
const walkTokens = (tokens: Token[] | TokensList, fn: (token: Token) => void) => app.walkTokens(tokens, fn);
const S = "  "; // Why: The spec shows these two spaces as two spaces.

const lexInline = (src: string) => new app.Lexer(app.defaults).inlineTokens(src);
const breakAt = (text: string, at: number, end = at) => MarkdownTextOps.insertHardBreak(text, at, end, { lexBlocks, lexInline }) as TextEdit;
const strip = (raw: string) => MarkdownTextOps.stripMeaninglessHardBreaks(raw, lexFull, walkTokens);

describe("AT-HB insertHardBreak (INV-71 (1)-(5))", () => {
  it("AT-HB-01 should put two spaces and a newline at the caret in a paragraph", () => {
    expect(breakAt("abc", 3)).toEqual({ text: `abc${S}\n`, selStart: 6, selEnd: 6 });
    expect(breakAt("abcdef", 3)).toEqual({ text: `abc${S}\ndef`, selStart: 6, selEnd: 6 });
  });

  it("AT-HB-02 should not add the item mark in a list item (ruling UIR-47)", () => {
    expect(breakAt("- a", 3).text).toBe(`- a${S}\n`);
  });

  it("AT-HB-03 should add the quote marks of the line after the newline in a quote", () => {
    expect(breakAt("> abc", 5)).toEqual({ text: `> abc${S}\n> `, selStart: 10, selEnd: 10 });
    expect(breakAt("> > abc", 7).text).toBe(`> > abc${S}\n> > `);
  });

  it("AT-HB-04 should replace a selection", () => {
    expect(breakAt("abXYcd", 2, 4)).toEqual({ text: `ab${S}\ncd`, selStart: 5, selEnd: 5 });
  });

  it("AT-HB-05 should make only a newline on an empty line and remove the line break mark of the line before (a paragraph break)", () => {
    expect(breakAt(`abc${S}\n`, 6)).toEqual({ text: "abc\n\n", selStart: 5, selEnd: 5 });
    expect(breakAt(`abc${S}\ndef`, 6)).toEqual({ text: "abc\n\ndef", selStart: 5, selEnd: 5 });
  });

  it("AT-HB-06 should add the quote marks on an empty quote line and remove the mark of the line before", () => {
    expect(breakAt(`> abc${S}\n> `, 10)).toEqual({ text: "> abc\n> \n> ", selStart: 11, selEnd: 11 });
  });

  it.each([
    ["a fenced code block in a list item", "- a\n\n  ```\n  x\n  ```", "  x"],
    ["an indented code block in a list item", "- a\n\n      code", "code"],
    ["an HTML block in a quote", "> <div>\n> x\n> </div>", "x"],
    ["a math block in a quote", "> $$\n> x\n> $$", "> x"],
    ["a heading", "# H", "H"],
  ])("AT-HB-07 should give a normal newline (null) for %s", (_name, text, part) => {
    expect(breakAt(text, text.indexOf(part) + part.length)).toBe(null);
  });

  it("AT-HB-08 should give a normal newline (null) for an empty editor", () => {
    expect(breakAt("", 0)).toBe(null);
  });
});

describe("AT-HB stripMeaninglessHardBreaks (INV-71 (6))", () => {
  it.each([
    ["a list item before another item", `- a${S}\n- b`, "- a\n- b"],
    ["before a blank line", `abc${S}\n\ndef`, "abc\n\ndef"],
    ["the last line", `abc${S}`, "abc"],
    ["before a heading", `abc${S}\n# H`, "abc\n# H"],
    ["a closed code span on the line", `x \`c\` d${S}\n- e`, "x `c` d\n- e"],
    ["after a code span (a text token of spaces)", `x \`c\`${S}\n- d`, "x `c`\n- d"],
    ["after inline HTML", `x <b>y</b>${S}\n- z`, "x <b>y</b>\n- z"],
    ["after bold", `**a**${S}\n- b`, "**a**\n- b"],
    ["after a link", `see [a](u)${S}\n- b`, "see [a](u)\n- b"],
    ["the last item of a list", `- a\n- b${S}`, "- a\n- b"],
    ["a one-item list", `- b${S}`, "- b"],
    ["the last item of an ordered list", `1. a\n2. b${S}`, "1. a\n2. b"],
  ])("AT-HB-09 should remove the spaces of %s", (_name, raw, expected) => {
    expect(strip(raw)).toBe(expected);
  });

  it.each([
    ["the next line is a paragraph line (2. does not start a list here)", `abc${S}\n2. x`],
    ["a paragraph", `abc${S}\ndef`],
    ["a quote", `> a${S}\n> b`],
    ["a list item that goes on", `- a${S}\n${S}b`],
    ["a code span over the lines", `x \`a${S}\nb\` y`],
    ["a code span over the lines in a list", `- \`a${S}\nb\``],
    ["an HTML attribute over the lines", `x <span title="a${S}\nb">y</span> z`],
    ["an HTML attribute over the lines in a quote", `> x <abbr title="a${S}\nb">y</abbr>`],
    ["a link title over the lines", `[a](u "t${S}\nx")`],
    ["an image title over the lines", `![a](u "t${S}\nx")`],
    ["a fenced code block", `\`\`\`\nc${S}\n\`\`\``],
    ["an indented code block", `    code${S}\n    more`],
  ])("AT-HB-10 should keep the spaces of %s", (_name, raw) => {
    expect(strip(raw)).toBe(raw);
  });

  it("AT-HB-11 should decide each candidate on its own, so that the meaningful ones stay", () => {
    expect(strip(`a${S}\nb${S}\n\nc${S}`)).toBe(`a${S}\nb\n\nc`);
  });

  it("AT-HB-12 should return a text without candidates as it is", () => {
    expect(strip("plain\ntext")).toBe("plain\ntext");
  });
});

describe("AT-HB hardBreakLines (INV-70: the line ends that get a mark)", () => {
  it("AT-HB-13 should mark paragraph lines that end with two or more spaces, not those in code", () => {
    const text = `a${S}\nb\n\n\`\`\`\nc${S}\n\`\`\`\n- d${S}\n> e${S}`;
    expect(MarkdownTextOps.hardBreakLines(text, lexBlocks)).toEqual([true, false, false, false, false, false, true, true]);
  });
});

// Why: The cost on large blocks is always checked by the number of full lexings, which does not depend on the machine (one for the block as it was and one for the rewrite, and STRIP_MAX_LEXES = 8 in all, the first one included, where the halving search hits the cap).
// Why: The time against INV-51's 300 ms is checked only with GRSMD_PERF=1 (as AT-PERF-02..09), since a loaded machine (e2e at the same time) made it fail with nothing wrong.
const PERF = process.env.GRSMD_PERF === "1";
const STRIP_MAX_LEXES = 8;
const BUDGET_MS = 300;
const timed = (fn: (() => string) | (() => boolean[]) | (() => boolean)) => {
  const t0 = performance.now();
  const out = fn();
  return { out, ms: performance.now() - t0 };
};
/** Summary: The function shall strip and count the full lexings. */
const counted = (raw: string) => {
  let lexes = 0;
  const lex = (src: string) => {
    lexes++;
    return lexFull(src);
  };
  const { out, ms } = timed(() => MarkdownTextOps.stripMeaninglessHardBreaks(raw, lex, walkTokens));
  return { out, ms, lexes };
};
const inBudget = (ms: number) => {
  if (PERF) expect(ms).toBeLessThan(BUDGET_MS);
};

describe("AT-HB the cost on large blocks: the lexings (INV-51; 300 ms on commit with GRSMD_PERF=1)", () => {
  const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");

  it("AT-HB-14 should clean a list of 1,000 items, each line ending with two spaces", () => {
    const raw = lines(1000, (i: number) => `- item ${i} with some text${S}`);
    const { out, ms, lexes } = counted(raw);
    expect(out).toBe(raw.replace(/ +$/gm, ""));
    expect(lexes).toBe(2);
    inBudget(ms);
  });

  it("AT-HB-15 should clean a paragraph of 1,000 lines, each ending with two spaces (the last one goes)", () => {
    const raw = lines(1000, (i: number) => `line ${i} with some text${S}`);
    const { out, ms, lexes } = counted(raw);
    expect(out).toBe(raw.replace(/ +$/, ""));
    expect(lexes).toBe(2);
    inBudget(ms);
  });

  it("AT-HB-16 should keep the line breaks and remove the paragraph ends of 500 short paragraphs of two lines", () => {
    const raw = lines(500, (i: number) => `a${i}${S}\nb${i}${S}\n`);
    const { out, ms, lexes } = counted(raw);
    expect(out).toBe(lines(500, (i: number) => `a${i}${S}\nb${i}\n`));
    expect(lexes).toBe(2);
    inBudget(ms);
  });

  it("AT-HB-17 should lex one block each for hardBreakLines and canFormatRange on a 1,000-line paragraph", () => {
    const text = lines(1000, (i: number) => `line ${i} with some text${S}`);
    let lexes = 0;
    const lex = (src: string) => {
      lexes++;
      return lexBlocks(src);
    };
    const marks = timed(() => MarkdownTextOps.hardBreakLines(text, lex));
    expect((marks.out as boolean[]).every(Boolean)).toBe(true);
    expect(lexes).toBe(1);
    inBudget(marks.ms);
    lexes = 0;
    const can = timed(() => MarkdownTextOps.canFormatRange(text, 5, 9, lex));
    expect(can.out).toBe(true);
    expect(lexes).toBe(1);
    inBudget(can.ms);
  });
});

describe("AT-HB the clean-up never tries code, HTML or math lines", () => {
  const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");

  it("AT-HB-18 should keep 1,000 code lines with end spaces in a list item and lex twice (300 ms with GRSMD_PERF=1)", () => {
    const raw = `- item${S}\n\n  \`\`\`js\n${lines(1000, (i: number) => `  const x${i} = ${i};${S}`)}\n  \`\`\`\n- last${S}`;
    const { out, ms, lexes } = counted(raw);
    expect(out).toBe(raw.replace(/^- item {2}$/m, "- item").replace(/^- last {2}$/m, "- last"));
    expect(lexes).toBe(2);
    inBudget(ms);
  });

  it("AT-HB-19 should keep 1,000 indented code lines in a quote and lex twice (300 ms with GRSMD_PERF=1)", () => {
    const raw = `> q${S}\n>\n${lines(1000, (i: number) => `>     code ${i}${S}`)}`;
    const { out, ms, lexes } = counted(raw);
    expect(out).toBe(raw.replace(/^> q {2}$/m, "> q"));
    expect(lexes).toBe(2);
    inBudget(ms);
  });

  it("AT-HB-20 should keep a backslash before the end spaces (a space break never becomes a backslash break)", () => {
    const raw = `abc\\${S}\ndef \`x${S}\ny\``;
    expect(strip(raw)).toBe(raw);
  });
});

describe("AT-HB no line break mark inside inline syntax (INV-71 (1), owner ruling 2026-10-22)", () => {
  it.each([
    ["AT-HB-21 a code span", "x `ab` y", "`a"],
    ["AT-HB-22 an inline HTML tag", 'x <span title="ab">y</span>', 'title="a'],
    ["AT-HB-23 inline math", "x $ab$ y", "$a"],
    ["AT-HB-24 a link destination", "x [l](http://a.b) y", "http://a"],
  ])("should give a normal newline (null) for %s", (_name, text, before) => {
    expect(breakAt(text, text.indexOf(before) + before.length)).toBe(null);
  });

  it("AT-HB-25 should put the mark in right before and after the syntax", () => {
    expect(breakAt("x `ab` y", 2).text).toBe(`x ${S}\n\`ab\` y`);
    expect(breakAt("x `ab` y", 6).text).toBe(`x \`ab\`${S}\n y`);
    expect(breakAt("**bold** z", 2)).toBe(null);
    expect(breakAt("**bold** z", 6)).toBe(null);
    expect(breakAt("**bold** z", 4).text).toBe(`**bo${S}\nld** z`);
    expect(breakAt("**bold** z", 8).text).toBe(`**bold**${S}\n z`);
  });
});

describe("AT-HB the worst case of the clean-up (INV-51)", () => {
  const lines = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
  it.each([
    ["AT-HB-26 code spans over the lines of a list", lines(500, (i: number) => `- \`a${i}${S}\n  b${i}\``)],
    ["AT-HB-27 HTML attributes over the lines of a paragraph", lines(500, (i: number) => `<span title="a${i}${S}\nb${i}">x</span>`)],
    ["AT-HB-28 code spans over the lines, every other item", lines(500, (i) => (i % 2 ? `- \`a${i}${S}\n  b${i}\`` : `- c${i}${S}`))],
  ])("should lex 8 times, the cap, and not change what is shown, for %s (300 ms with GRSMD_PERF=1)", (_name, raw) => {
    const { out, ms, lexes } = counted(raw);
    expect(lexes).toBe(STRIP_MAX_LEXES);
    inBudget(ms);
    // Why: Spaces before a closing tag are not shown.
    const shown = (md: string) => (app.parse(md) as string).replace(/ +</g, "<");
    expect(shown(out as string)).toBe(shown(raw));
  });
});

describe("AT-HB the places of ruling R5 (INV-71 (1) (iv)-(xi)): a normal newline", () => {
  it.each([
    ["AT-HB-29 inside an entity reference", "x &amp; y", "x &am"],
    ["AT-HB-30 inside an escape", "x \\* y", "x \\"],
    ["AT-HB-31 inside an autolink", "see <http://a.b> now", "<http"],
    ["AT-HB-32 inside a bare URL", "see https://a.b/c now", "https://a"],
    ["AT-HB-33 right inside the emphasis markers (after the opener)", "x **bold** y", "x **"],
    ["AT-HB-34 right inside the emphasis markers (before the closer)", "x *it* y", "x *it"],
    ["AT-HB-35 inside an image", "x ![ab](u.png) y", "![a"],
    ["AT-HB-36 right inside the brackets of a link text (after [)", "x [ab](u) y", "x ["],
    ["AT-HB-37 right inside the brackets of a link text (before ])", "x [ab](u) y", "x [ab"],
    ["AT-HB-38 inside a line break token", `ab${S}\ncd`, "ab "],
  ])("should give a normal newline for %s", (_name, text, before) => {
    expect(breakAt(text, text.indexOf(before) + before.length)).toBe(null);
  });

  it("AT-HB-39 should put the mark inside the text of a link or of emphasis", () => {
    expect(breakAt("x [ab](u) y", 4).text).toBe(`x [a${S}\nb](u) y`);
    expect(breakAt("x *it* y", 4).text).toBe(`x *i${S}\nt* y`);
  });
});

describe("AT-HB strikethrough markers and reference labels (INV-71 (1) (vii)(viii))", () => {
  const links = { ref: { href: "u", title: null }, t: { href: "v", title: null } };
  const withLinks = (text: string, at: number) =>
    MarkdownTextOps.insertHardBreak(text, at, at, {
      lexBlocks,
      lexInline: (src) => {
        const lexer = new app.Lexer(app.defaults);
        Object.assign(lexer.tokens.links, links);
        return lexer.inlineTokens(src);
      },
    }) as TextEdit;

  it.each([
    ["AT-HB-40 right after the opening ~~", "x ~~del~~ y", "x ~~"],
    ["AT-HB-41 right before the closing ~~", "x ~~del~~ y", "x ~~del"],
  ])("should give a normal newline for %s", (_name, text, before) => {
    expect(breakAt(text, text.indexOf(before) + before.length)).toBe(null);
  });

  it.each([
    ["AT-HB-42 inside the label of a full reference", "x [t][ref] y", "x [t][r"],
    ["AT-HB-43 inside the brackets of a collapsed reference", "x [t][] y", "x [t]["],
    ["AT-HB-44 between the text and the destination", "x [t](u) y", "x [t]"],
    ["AT-HB-45 between the text and the label", "x [t][ref] y", "x [t]"],
  ])("should give a normal newline with the document's definitions for %s", (_name, text, before) => {
    expect(withLinks(text, text.indexOf(before) + before.length)).toBe(null);
  });

  it("AT-HB-46 should put the mark right after a reference link", () => {
    expect(withLinks("x [t][ref] y", 10).text).toBe(`x [t][ref]${S}\n y`);
  });
});

describe("AT-HB inside the emphasis markers (INV-71 (1) (viii))", () => {
  it.each([
    ["AT-HB-47 between the two stars of an opener", "x **bold** y", "x *"],
    ["AT-HB-48 between the two stars of a closer", "x **bold** y", "x **bold*"],
    ["AT-HB-49 between the two tildes of an opener", "x ~~del~~ y", "x ~"],
    ["AT-HB-50 between the two tildes of a closer", "x ~~del~~ y", "x ~~del~"],
  ])("should give a normal newline for %s", (_name, text, before) => {
    expect(breakAt(text, text.indexOf(before) + before.length)).toBe(null);
  });
});

describe("AT-HB inside one character (INV-71 (1) (xi))", () => {
  it("AT-HB-51 should give a normal newline between the two code units of a surrogate pair (a textarea never puts the caret there)", () => {
    const text = "x \ud83d\ude00 y";
    expect(breakAt(text, 3)).toBe(null);
    expect(breakAt(text, 4).text).toBe(`x \ud83d\ude00${S}\n y`);
  });
});

describe("AT-HB the start of a line and the selection's end (INV-71 (1))", () => {
  it.each([
    ["AT-HB-52 a code span over the lines", `x \`a${S}\nb\` y`],
    ["AT-HB-53 an HTML attribute over the lines", `<span title="a${S}\nb">x</span>`],
  ])("should give a normal newline on Enter at the start of the second line, keeping the spaces, for %s", (_name, text) => {
    expect(breakAt(text, text.indexOf("\n") + 1)).toBe(null);
  });

  it("AT-HB-54 should still break the paragraph at the start of a plain paragraph line", () => {
    expect(breakAt(`abc${S}\ndef`, 6).text).toBe("abc\n\ndef");
  });

  it.each([
    ["AT-HB-55 another item of a list", "- aaa\n- x `code` y", "- a", "co"],
    ["AT-HB-56 another paragraph of a quote", "> aaa\n>\n> x `code` y", "> a", "co"],
    ["AT-HB-57 another item, without syntax", "- aaa\n- bbb", "- a", "- b"],
  ])("should give a normal newline for a selection that ends in %s", (_name, text, start, end) => {
    expect(breakAt(text, text.indexOf(start) + start.length, text.lastIndexOf(end) + end.length)).toBe(null);
  });

  it("AT-HB-58 should give a normal newline in or right after the list marks", () => {
    expect(breakAt("- abc", 1)).toBe(null);
    expect(breakAt("- abc", 2)).toBe(null);
    expect(breakAt("- abc", 3).text).toBe(`- a${S}\nbc`);
  });

  it("AT-HB-59 should replace a selection over lines of the same paragraph", () => {
    expect(breakAt("ab\ncd", 1, 4).text).toBe(`a${S}\nd`);
  });
});

describe("AT-HB the leaf table kept per text by the caller (review P-4, INV-51)", () => {
  it("AT-HB-60 should not work the per-line table out again with a reader of kept tables (the button states ask every frame)", () => {
    const text = Array.from({ length: 50 }, (_, i) => `- item ${i} with words`).join("\n");
    const tokens = lexBlocks(text);
    const table = MarkdownTextOps.leafTable(text, tokens);
    const leafTableOf = vi.fn(() => table);
    const map = vi.spyOn(MarkdownTextOps, "_fillLeafLines");
    try {
      const at = text.indexOf("item 20");
      expect(MarkdownTextOps.canFormatRange(text, at, at + 4, lexBlocks, leafTableOf)).toBe(true);
      expect((MarkdownTextOps.insertHardBreak(text, at + 2, at + 2, { lexBlocks, lexInline, leafTableOf }) as TextEdit).text).toContain(`it${S}\nem 20`);
      expect(MarkdownTextOps.hardBreakLines(`a  \n${text}`, lexBlocks, leafTableOf)).toHaveLength(51);
      expect(leafTableOf).toHaveBeenCalledTimes(3);
      expect(map).not.toHaveBeenCalled();
      // Why: Without a reader, each call works the table out, with the same answer.
      expect(MarkdownTextOps.canFormatRange(text, at, at + 4, lexBlocks)).toBe(true);
      expect(map).toHaveBeenCalled();
      // Why: The tokens of another text do not add up to this one, so there is no table.
      expect(MarkdownTextOps.leafTable(`${text}x`, tokens)).toBe(null);
    } finally {
      map.mockRestore();
    }
  });

  it("AT-HB-61 should not lex in hardBreakLines a text without a line end of two spaces", () => {
    const lex = vi.fn(lexBlocks);
    expect(MarkdownTextOps.hardBreakLines("a\nb \nc", lex)).toEqual([false, false, false]);
    expect(lex).not.toHaveBeenCalled();
    expect(MarkdownTextOps.hardBreakLines(`a${S}\nb`, lex)).toEqual([true, false]);
    expect(lex).toHaveBeenCalledTimes(1);
  });
});

// Why: The line break spaces of a line are found from the first of their run, in time linear in the line (review of the render hang), because / {2,}$/ and / +$/ read a long run of spaces again from every start in it when the run was not at the end.
// Why: This check runs always (as AT-WRAP-20 and AT-FR-65), as it now takes a few ms, so the budget leaves a wide margin.
const LONG_RUN_BUDGET_MS = 1000;

describe("AT-HB a long run of spaces inside a line (linear line-end-space search)", () => {
  const run = " ".repeat(100000);

  it("AT-HB-62 should take 100,000 spaces inside a line as no line break in hardBreakLines, within 1,000 ms", () => {
    const { out, ms } = timed(() => MarkdownTextOps.hardBreakLines(`a${run}x\nb`, lexBlocks));
    expect(out).toEqual([false, false]);
    expect(ms).toBeLessThan(LONG_RUN_BUDGET_MS);
  });

  it("AT-HB-63 should remove in stripMeaninglessHardBreaks the end spaces of a line with 100,000 spaces inside, within 1,000 ms", () => {
    const raw = `a${run}x${S}`;
    const { out, ms } = timed(() => strip(raw));
    expect(out).toBe(`a${run}x`);
    expect(ms).toBeLessThan(LONG_RUN_BUDGET_MS);
  });
});

describe("AT-HB lineBreakSpaceCount (one rule for the line break mark, INV-71 and INV-70)", () => {
  it("AT-HB-64 should give the number of end spaces when two or more, else 0, with a tab or NBSP ending the run", () => {
    expect(MarkdownTextOps.lineBreakSpaceCount(`a${S}`)).toBe(2);
    expect(MarkdownTextOps.lineBreakSpaceCount("a    ")).toBe(4);
    expect(MarkdownTextOps.lineBreakSpaceCount("a ")).toBe(0);
    expect(MarkdownTextOps.lineBreakSpaceCount("a")).toBe(0);
    expect(MarkdownTextOps.lineBreakSpaceCount(`a${S}\t`)).toBe(0);
    expect(MarkdownTextOps.lineBreakSpaceCount("a\t  ")).toBe(2);
    expect(MarkdownTextOps.lineBreakSpaceCount(S)).toBe(2);
  });
});

// Spec: INV-71 (1).
describe("AT-HB-65 a paragraph with a line of only $$, or of only $ at its start (a math block being typed): a normal newline", () => {
  it.each([
    ["$$ alone", "$$", 2],
    ["$ alone", "$", 1],
    ["the line after $$", "$$\nx", 4],
    ["$$ with spaces around", " $$ \nx", 6],
    ["$$ in a list item", "- $$\n  x", 8],
    ["$$ in a quote", "> $$\n> x", 8],
    ["the empty line after the math lines", "$$\nx\n", 5],
    ["$$ right under a line of text", "abc\n$$", 6],
    ["the line after such a $$", "abc\n$$\nx", 8],
    ["$$ right under the text of a list item", "- abc\n  $$\n  x", 14],
    ["$$ right under the text of a quote", "> abc\n> $$\n> x", 14],
    ["the empty line after the lines of such a $$", "abc\n$$\nx\n", 9],
  ])("should give a normal newline for %s", (_name, text, at) => {
    expect(breakAt(text, at)).toBeNull();
  });

  it("should still give the mark to other paragraphs with $: inline math, a price, a line before the $$, $ on a later line", () => {
    expect(breakAt("$$x$$ y", 7)).toEqual({ text: `$$x$$ y${S}\n`, selStart: 10, selEnd: 10 });
    expect(breakAt("$5", 2)).toEqual({ text: `$5${S}\n`, selStart: 5, selEnd: 5 });
    expect(breakAt("abc\n$$", 3)).toEqual({ text: `abc${S}\n\n$$`, selStart: 6, selEnd: 6 });
    expect(breakAt("abc\n$", 5)).toEqual({ text: `abc\n$${S}\n`, selStart: 8, selEnd: 8 });
  });

  it("should lex as a math block the math lines typed with normal newlines", () => {
    expect(lexBlocks("$$\nx\n$$").map((t) => t.type)).toEqual(["blockKatex"]);
    expect(lexBlocks("abc\n$$\nx\n$$").map((t) => t.type)).toEqual(["paragraph", "blockKatex"]);
  });
});

// Spec: INV-71 (6), INV-51.
describe("AT-HB-66 the clean-up with the block lexer: a text of many blocks is decided block by block (review G10)", () => {
  const lines = (n: number, line: (index: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
  const stripByBlock = (raw: string) => MarkdownTextOps.stripMeaninglessHardBreaks(raw, lexFull, walkTokens, lexBlocks);

  it("should treat each kind of block as on its own: code spans, headings, lists, quotes, code, blank lines and the last line", () => {
    const raw = `\`a${S}\nb\`\n\n# h${S}\n${S}\n- x${S}\n- y${S}\n\n> q${S}\n> r${S}\n\n\`\`\`\nc${S}\n\`\`\`\n\nlast${S}`;
    const expected = `\`a${S}\nb\`\n\n# h\n\n- x\n- y\n\n> q${S}\n> r\n\n\`\`\`\nc${S}\n\`\`\`\n\nlast`;
    expect(stripByBlock(raw)).toBe(expected);
    expect(strip(raw)).toBe(expected);
  });

  // Spec: INV-71 (6).
  it.each([
    ["an opening $$ before other blocks (the review's example)", `$$${S}\n\nSee the list:\n\n- a\n- b\n\n\`\`\`js\nconst x = 1;\n\`\`\`\n\n$$\n\nEnd.`],
    ["a closing $$ after other blocks", `$$\n\nSee the list:\n\n- a\n\n$$${S}\n\nEnd.`],
    ["$ alone and $$ after list and quote marks", `$${S}\n\nx\n\n- $$${S}\n\n> $$${S}\n\ny`],
    ["one block of $$ with three spaces (an open paragraph of a document, review L1)", `$$${S} `],
  ])("should keep the spaces of a line of only $ or $$ for %s (N1)", (_name, raw) => {
    expect(stripByBlock(raw)).toBe(raw);
    expect(strip(raw)).toBe(raw);
    expect(lexBlocks(stripByBlock(raw)).map((t) => t.type)).toEqual(lexBlocks(raw).map((t) => t.type));
  });

  it("should let the whole text decide when the joined blocks lex otherwise (N1)", () => {
    const raw = `a${S}\n\n# h${S}\n\nb${S}\nc`;
    let joinedSeen = false;
    // Why: no real text changes its blocks after the $ lines are kept, so the block lexer reports a change for the joined text
    const lexChanged = (src: string) => {
      if (src === raw || !src.includes("\n\n")) return lexBlocks(src);
      joinedSeen = true;
      return [...lexBlocks(src), { type: "paragraph", raw: "" }];
    };
    let wholeLexes = 0;
    const out = MarkdownTextOps.stripMeaninglessHardBreaks(raw, (src) => ((wholeLexes += src === raw ? 1 : 0), lexFull(src)), walkTokens, lexChanged);
    expect(joinedSeen).toBe(true);
    expect(wholeLexes).toBe(1);
    expect(out).toBe(strip(raw));
    expect(out).toBe(`a\n\n# h\n\nb${S}\nc`);
  });

  it("should let the whole text decide when the joined blocks keep their number but change a type (N4)", () => {
    const raw = `a${S}\n\n# h${S}\n\nb${S}\nc`;
    let joinedSeen = false;
    // Why: as above, the block lexer reports the change: the same number of blocks, the first paragraph now a math block
    const lexRetyped = (src: string) => {
      const blocks = lexBlocks(src);
      if (src === raw || !src.includes("\n\n")) return blocks;
      joinedSeen = true;
      return [{ ...blocks[0], type: "blockKatex" }, ...blocks.slice(1)];
    };
    let wholeLexes = 0;
    const out = MarkdownTextOps.stripMeaninglessHardBreaks(raw, (src) => ((wholeLexes += src === raw ? 1 : 0), lexFull(src)), walkTokens, lexRetyped);
    expect(joinedSeen).toBe(true);
    expect(wholeLexes).toBe(1);
    expect(out).toBe(strip(raw));
  });

  // Spec: INV-71 (6).
  it.each([
    ["a paragraph", `a\n$$${S}\nb${S}`, `a\n$$${S}\nb`],
    ["a list item", `- a\n  $$${S}\n  b${S}`, `- a\n  $$${S}\n  b`],
    ["a quote", `> a\n> $$${S}\n> b${S}`, `> a\n> $$${S}\n> b`],
  ])("should still count a kept $$ line inside %s as its line break, and remove the other end spaces that make none, as before (N3)", (_name, raw, expected) => {
    const { out, lexes } = counted(raw);
    expect(out).toBe(expected);
    expect(lexes).toBeLessThanOrEqual(3);
    expect(stripByBlock(raw)).toBe(expected);
  });

  // Spec: INV-71 (6), INV-51.
  it("should not try again a line break that stays with a kept $$ line (two lexings) (N3)", () => {
    const { out, lexes } = counted(`x${S}\n$$${S}\ny${S}`);
    expect(out).toBe(`x${S}\n$$${S}\ny`);
    expect(lexes).toBe(2);
  });

  // Spec: INV-71 (1), INV-71 (6).
  it.each([
    ["a quote in a list", "- > $$"],
    ["a list in a list", "1. - $$"],
  ])("should give a normal newline on Enter and keep the spaces in the clean-up for $$ after nested marks (%s) (N5)", (_name, line) => {
    expect(breakAt(line, line.length)).toBeNull();
    expect(strip(`${line}${S}`)).toBe(`${line}${S}`);
    expect(strip(`x\n\n${line}${S}`)).toBe(`x\n\n${line}${S}`);
  });

  it("should give the same text with the block lexer as without it for one block", () => {
    const raw = `a${S}\nb${S}`;
    expect(stripByBlock(raw)).toBe(`a${S}\nb`);
    expect(strip(raw)).toBe(`a${S}\nb`);
  });

  it("should lex one block at a time, under 3 times the text in all, for 400 blocks where a group cannot go at once (the whole text was lexed over 5 times)", () => {
    const raw = lines(400, (i) => (i % 2 ? `c${i}${S}\n` : `\`a${i}${S}\nb${i}\`\n`));
    let chars = 0;
    let longest = 0;
    const lex = (src: string) => {
      chars += src.length;
      longest = Math.max(longest, src.length);
      return lexFull(src);
    };
    const out = MarkdownTextOps.stripMeaninglessHardBreaks(raw, lex, walkTokens, lexBlocks);
    expect(out).toBe(lines(400, (i) => (i % 2 ? `c${i}\n` : `\`a${i}${S}\nb${i}\`\n`)));
    expect(chars).toBeLessThan(3 * raw.length);
    expect(longest).toBeLessThan(20);
    let wholeChars = 0;
    MarkdownTextOps.stripMeaninglessHardBreaks(raw, (src) => ((wholeChars += src.length), lexFull(src)), walkTokens);
    expect(wholeChars).toBeGreaterThan(5 * raw.length);
  });
});

// Spec: INV-71 (6).
describe("AT-HB-67 the clean-up gives develop's text letter by letter, but for the $ / $$ lines kept by the ruling (review N6, N7)", () => {
  const stripByBlock = (raw: string) => MarkdownTextOps.stripMeaninglessHardBreaks(raw, lexFull, walkTokens, lexBlocks);
  // Why: an expectation of its own for the kept lines, not this branch's _isMathFenceLine
  const isFence = (line: string) => /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])))*[ \t]*\${1,2}[ \t]*$/.test(line);
  const kept = (line: string) => isFence(line) && MarkdownTextOps.lineBreakSpaceCount(line) > 0;
  // Why: develop's output, but each line of only $ or $$ that had end spaces stays as it was (the ruling of review N1); capped: develop used all its 8 lexings
  const developOf = (raw: string) => {
    let lexes = 0;
    const before = raw.split("\n");
    const text = DevelopStrip.stripMeaninglessHardBreaks(raw, (src) => ((lexes += 1), lexFull(src)), walkTokens)
      .split("\n")
      .map((line, n) => (kept(before[n]) ? before[n] : line))
      .join("\n");
    return { text, capped: lexes >= STRIP_MAX_LEXES };
  };
  const expected = (raw: string) => developOf(raw).text;
  // Why: develop tries the $ / $$ lines too, and when they fail it may reach its 8 lexings before other lines are decided; then this branch decides more lines, so each line is develop's or the original without its end spaces, and the breaks and tokens stay
  /** @returns whether develop reached its cap */
  const checkAgainstDevelop = (raw: string, outs: string[]) => {
    const develop = developOf(raw);
    const before = raw.split("\n");
    const wantLines = develop.text.split("\n");
    const shape = (md: string) => DevelopStrip._tokenShape(lexFull(md), walkTokens);
    for (const out of outs) {
      if (!develop.capped) {
        expect(out, JSON.stringify(raw)).toBe(develop.text);
        continue;
      }
      out.split("\n").forEach((line, n) => {
        const allowed = kept(before[n]) ? [before[n]] : [wantLines[n], before[n].replace(/ +$/, "")];
        expect(allowed, JSON.stringify(raw)).toContain(line);
      });
      expect(shape(out), JSON.stringify(raw)).toEqual(shape(raw));
    }
    return develop.capped;
  };

  it.each([
    ["$$ at a list's end", `- $$${S}\n\nx${S}`],
    ["indented code in a list item, at its end", `- a\n\n      code${S}\n\nx${S}`],
    ["an unclosed fence in a list item", `- a\n  \`\`\`\n  c${S}\n\nx${S}`],
    ["an HTML block in a list item", `- a\n\n  <div>${S}\n\nx${S}`],
    ["indented code in an ordered list item", `1. a\n\n       code${S}\n\nz${S}`],
    ["$ lines in a list item", `- $\n  x${S}\n  $${S}\n\ny${S}`],
    ["the gap paste of the review", `- step\n\n      line one${S}\n\nAfter.`],
    ["a duplicate link definition and a $$ line in a paragraph", `[r]: http://x\n\n[r]: http://x\n\na\n$$${S}\nb${S}`],
    ["a line of only spaces after a math block (a line of its own, not the block's end)", `$$\nx\n$$\n${S}\n\npara${S}`],
    ["a line of only spaces after a fenced code block", `\`\`\`\nc\n\`\`\`\n${S}\n\npara${S}`],
    ["a $$ line in a setext heading", `$$${S} \nend\n$$\nalpha${S} \n===\n\`\`\`js${S} \nconst x = 1;\n\`\`\``],
  ])("should give develop's text for the review's forms: %s", (_name, raw) => {
    expect(stripByBlock(raw)).toBe(expected(raw));
    expect(strip(raw)).toBe(expected(raw));
  });

  it("should give the same text as develop both ways for 600 random documents (seed 20261113), and its lines, its breaks and its tokens where develop reached its cap", () => {
    let seed = 20261113;
    // Why: mulberry32, a small seeded generator, so a failure comes back the same
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];
    const words = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => pick(["alpha", "beta", "*em*", "`code`", "$x$", "[r]", "end."])).join(" ");
    const blocks = [
      () => Array.from({ length: 1 + Math.floor(random() * 3) }, words).join("\n"),
      () => `- ${words()}\n- ${words()}\n  - ${words()}`,
      () => `1. ${words()}\n2. ${words()}`,
      () => `> ${words()}\n> ${words()}`,
      () => "```js\nconst x = 1;\n```",
      () => "```\nopen fence",
      () => "    indented code",
      () => "<div>\nhtml line\n</div>",
      () => `# ${words()}`,
      () => `${words()}\n===`,
      () => "| a | b |\n| --- | --- |\n| x | y |",
      () => pick(["$$", "$", "- $$", "> $$", "1. - $$"]),
      () => `$$\n${words()}\n$$`,
      () => "[r]: http://x",
      () => `- ${words()}\n\n      code in item`,
      () => `\`a\n${words()}\``,
    ];
    const ends = ["", "", S, `${S} `];
    let cappedCount = 0;
    for (let doc = 0; doc < 600; doc++) {
      const parts = Array.from({ length: 2 + Math.floor(random() * 5) }, () => pick(blocks)());
      const raw = parts
        .join(random() < 0.8 ? "\n\n" : "\n")
        .split("\n")
        .map((line) => `${line}${pick(ends)}`)
        .join("\n");
      if (checkAgainstDevelop(raw, [stripByBlock(raw), strip(raw)])) cappedCount++;
    }
    expect(cappedCount).toBeLessThan(60); // Why: The looser check is for a few documents (24 here), not for most.
  });
});

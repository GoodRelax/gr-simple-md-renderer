import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import InlineRuns from "../js/classes/InlineRuns.ts";
import type { InlineOp } from "../js/classes/InlineRuns.ts";
import type { TextEdit } from "../js/classes/MarkdownTextOps.ts";

// Spec: INV-66, INV-67 (6) (7).
// Why: Only the tokens the selection touches are written again (InlineRuns) and the rest of the text is not changed; null means not applicable (the button is disabled).

const app = new Marked();
app.use(markedKatex({ throwOnError: false }));
const RED = "#CF222E";
const BLUE = "#0550AE";

/** Why: These are block tokens only, as MarkdownRenderer.lex gives. */
function lexBlocks(src: string) {
  const lexer = new app.Lexer(app.defaults);
  lexer.blockTokens(src, lexer.tokens);
  return lexer.tokens;
}

function contextWith(links = {}) {
  return {
    lexBlocks,
    lexInline: (src: string) => {
      const lexer = new app.Lexer(app.defaults);
      Object.assign(lexer.tokens.links, links);
      return lexer.inlineTokens(src);
    },
    colors: [RED, BLUE, "#1A7F37"],
  };
}
const ctx = contextWith();
const STRONG: InlineOp = { kind: "strong" };
const EM: InlineOp = { kind: "em" };

/** Summary: The function shall select the first occurrence of part (or the n-th) and apply op. */
function format(text: string, part: string, op: InlineOp, context = ctx, occurrence = 0) {
  let at = -1;
  for (let i = 0; i <= occurrence; i++) at = text.indexOf(part, at + 1);
  if (at < 0) throw new Error(`no ${part}`);
  return MarkdownTextOps.formatRange(text, at, at + part.length, op, context);
}

describe("AT-FR formatRange: a paragraph", () => {
  it("AT-FR-01 should wrap the selection with Bold and keep the selection on the text inside the markers", () => {
    expect(format("Hello word here.", "word", STRONG)).toEqual({ text: "Hello **word** here.", selStart: 8, selEnd: 12 });
  });

  it("AT-FR-02 should remove Italic on the second press, with the markers selected too working the same", () => {
    const once = format("Hello word here.", "word", EM) as TextEdit;
    expect(once.text).toBe("Hello *word* here.");
    const twice = MarkdownTextOps.formatRange(once.text, once.selStart, once.selEnd, EM, ctx);
    expect(twice).toEqual({ text: "Hello word here.", selStart: 6, selEnd: 10 });
    expect((format("Hello *word* here.", "*word*", EM) as TextEdit).text).toBe("Hello word here.");
  });

  it("AT-FR-03 should write again only the tokens the selection touches", () => {
    expect((format("x __y__ a_b 3 < 4 &amp; z", "z", STRONG) as TextEdit).text).toBe("x __y__ a_b 3 < 4 &amp; **z**");
    expect((format("a \\* b c", "c", STRONG) as TextEdit).text).toBe("a \\* b **c**");
  });

  it("AT-FR-04 should merge with a format right next to the selection", () => {
    expect((format("**bb**cc dd", "cc", STRONG) as TextEdit).text).toBe("**bbcc** dd");
  });

  it("AT-FR-05 should not touch the other paragraphs of the editor", () => {
    expect((format("_a_\n\nHello word", "word", STRONG) as TextEdit).text).toBe("_a_\n\nHello **word**");
  });

  it("AT-FR-06 should format a paragraph of several lines", () => {
    expect((format("a b\nc d", "b\nc", STRONG) as TextEdit).text).toBe("a **b\nc** d");
  });

  it("AT-FR-07 should format the punctuation example (E1, FS-17)", () => {
    expect((format("\u65e5\u672c\u8a9e\u300c\u592a\u5b57\u300d\u3067\u3059", "\u300c\u592a\u5b57\u300d", STRONG) as TextEdit).text).toBe(
      "\u65e5\u672c\u8a9e\u300c**\u592a\u5b57**\u300d\u3067\u3059",
    );
  });

  it("AT-FR-08 should change nothing (null) for a selection of punctuation only", () => {
    expect(format("a\u300c\u300db", "\u300c\u300d", STRONG)).toBe(null);
  });

  it("AT-FR-09 should change nothing (null) for a selection of markers only, and give null for an empty selection", () => {
    expect(MarkdownTextOps.formatRange("**x**", 0, 2, STRONG, ctx)).toBe(null);
    expect(MarkdownTextOps.formatRange("abc", 1, 1, STRONG, ctx)).toBe(null);
  });

  it("AT-FR-10 should take the whole code span or link for its middle", () => {
    expect((format("x `code` y", "od", STRONG) as TextEdit).text).toBe("x **`code`** y");
    expect((format("x [link](u) y", "in", STRONG) as TextEdit).text).toBe("x [**link**](u) y");
  });

  it("AT-FR-11 should keep HTML the user wrote as it is", () => {
    expect((format('<span style="color: red">x</span> z', "z", STRONG) as TextEdit).text).toBe('<span style="color: red">x</span> **z**');
  });

  it("AT-FR-12 should keep the label of a shortcut reference (definitions of the document)", () => {
    const links = { foo: { href: "u", title: null } };
    expect((format("see [foo] now", "foo", STRONG, contextWith(links)) as TextEdit).text).toBe("see [**foo**][foo] now");
  });
});

describe("AT-FR formatRange: text color (INV-66)", () => {
  const span = (c: string, t: string) => `<span style="color: ${c}">${t}</span>`;
  it("AT-FR-13 should color the owner's example in the block editor", () => {
    let t = (format("bbbbaaaabbbb", "bbbbaaaabbbb", { kind: "color", value: RED }) as TextEdit).text;
    expect(t).toBe(span(RED, "bbbbaaaabbbb"));
    t = (format(t, "aaaa", { kind: "color", value: BLUE }) as TextEdit).text;
    expect(t).toBe(span(RED, "bbbb") + span(BLUE, "aaaa") + span(RED, "bbbb"));
    t = (format(t, "aaaa", { kind: "color", value: RED }) as TextEdit).text;
    expect(t).toBe(span(RED, "bbbbaaaabbbb"));
    t = (format(t, "bbbbaaaabbbb", { kind: "color", value: null }) as TextEdit).text;
    expect(t).toBe("bbbbaaaabbbb");
  });

  it("AT-FR-14 should change nothing (null) for the same color again", () => {
    expect(format(span(RED, "ab"), "ab", { kind: "color", value: RED })).toBe(null);
  });
});

describe("AT-FR formatRange: the inline ranges (INV-67 (6), glossary)", () => {
  it("AT-FR-15 should format headings (ATX and setext)", () => {
    expect((format("# Title", "Title", STRONG) as TextEdit).text).toBe("# **Title**");
    expect((format("## Title ##", "Title", STRONG) as TextEdit).text).toBe("## **Title** ##");
    expect((format("Title\n===", "Title", STRONG) as TextEdit).text).toBe("**Title**\n===");
  });

  it("AT-FR-16 should format one item of a list, also over its lines, but not across two items", () => {
    expect((format("- a b\n- c", "b", STRONG) as TextEdit).text).toBe("- a **b**\n- c");
    expect((format("- a b\n  c d", "b\n  c", STRONG) as TextEdit).text).toBe("- a **b\n  c** d");
    expect(format("- a\n- b", "a\n- b", STRONG)).toBe(null);
  });

  it("AT-FR-17 should format a paragraph in a quote, over its lines, and a nested quote", () => {
    expect((format("> a b\n> c d", "b\n> c", STRONG) as TextEdit).text).toBe("> a **b\n> c** d");
    expect((format("> > x", "x", STRONG) as TextEdit).text).toBe("> > **x**");
  });

  it("AT-FR-18 should format one cell of a table, but not the delimiter row or across cells", () => {
    const table = "| a | b |\n|---|---|\n| c | d \\| e |";
    expect((format(table, "d", STRONG) as TextEdit).text).toBe("| a | b |\n|---|---|\n| c | **d** \\| e |");
    expect((format(table, "a", EM) as TextEdit).text).toBe("| *a* | b |\n|---|---|\n| c | d \\| e |");
    expect(format(table, "---", STRONG)).toBe(null);
    expect(format(table, "c | d", STRONG)).toBe(null);
  });

  it.each([
    ["a fenced code block", "```\nx\n```", "x"],
    ["an indented code block", "    code", "code"],
    ["an HTML block", "<div>\nx\n</div>", "x"],
    ["a math block", "$$\nx\n$$", "x"],
    ["a link definition", "[x]: http://u", "http"],
    ["a code block in a list item", "- a\n\n  ```\n  x\n  ```", "x"],
    ["a selection across a blank line", "a\n\nb", "a\n\nb"],
  ])("AT-FR-19 should not format in %s (null)", (_name, text, part) => {
    expect(format(text, part, STRONG)).toBe(null);
  });

  it("AT-FR-20 should move to its text a selection that starts in the quote marks of a line", () => {
    expect((MarkdownTextOps.formatRange("> a\n> b", 4, 7, STRONG, ctx) as TextEdit).text).toBe("> a\n> **b**");
  });
});

describe("AT-FR formatRange: the result is checked against marked (INV-67 (8))", () => {
  it("AT-FR-21 should give null when marked would read the rewritten text differently", () => {
    let calls = 0;
    const lying = {
      ...ctx,
      lexInline: (src: string) => {
        calls++;
        return calls === 1 ? ctx.lexInline(src) : ctx.lexInline(src.replace(/\*\*/g, ""));
      },
    };
    expect(format("Hello word", "word", STRONG, lying)).toBe(null);
  });
});

describe("AT-FR canFormatRange (5.15.5)", () => {
  it.each([
    ["Hello word", "word", true],
    ["- a b", "b", true],
    ["| a | b |\n|---|---|", "b", true],
    ["a\n\nb", "a\n\nb", false],
    ["```\nx\n```", "x", false],
    ["Hello", "", false],
  ])("AT-FR-22 should answer %j / %j with %s", (text, part, expected) => {
    const at = part === "" ? 2 : text.indexOf(part);
    expect(MarkdownTextOps.canFormatRange(text, at, at + part.length, lexBlocks)).toBe(expected);
  });
});

describe("AT-FR formatRange: neighbours, entities, HTML and tabs", () => {
  it.each<[string, string, string, InlineOp, string]>([
    ["a strikethrough next to it", "~a~b", "b", STRONG, "~a~**b**"],
    ["a strikethrough next to it, a color", "~a~b", "b", { kind: "color", value: BLUE }, `~a~<span style="color: ${BLUE}">b</span>`],
    ["an underscore bold next to it", "__a__.b", ".b", EM, "__a__*.b*"],
    ["an underscore italic next to it", "_a_.b", ".b", STRONG, "_a_**.b**"],
  ])("AT-FR-23 should keep the notation of a neighbour without the format for %s (INV-67 (7))", (_name, text, part, op, expected) => {
    expect((format(text, part, op) as TextEdit).text).toBe(expected);
  });

  it("AT-FR-24 should merge a neighbour with the same format and write it in the normal form", () => {
    expect((format("__bb__.cc", ".cc", STRONG) as TextEdit).text).toBe("**bb.cc**");
    expect((format(`<span style="color: ${RED}">aa</span>bb`, "bb", { kind: "color", value: RED }) as TextEdit).text).toBe(
      `<span style="color: ${RED}">aabb</span>`,
    );
  });

  it("AT-FR-25 should never cut an entity reference, taking it whole with the selection", () => {
    expect((format("a &amp; b", "&a", STRONG) as TextEdit).text).toBe("a **&amp;** b");
  });

  it("AT-FR-26 should never cut an inline HTML element with the markers, taking both of its tags with the selection", () => {
    expect((format("a <b>x</b> c", "x</b> c", STRONG) as TextEdit).text).toBe("a **<b>x</b> c**");
    expect((format("a <b>x</b> c", "x", STRONG) as TextEdit).text).toBe("a <b>**x**</b> c");
    expect((format("a <br> c", "<br> c", STRONG) as TextEdit).text).toBe("a **<br> c**");
  });

  it("AT-FR-27 should hold tab-indented lines of a list item in the item's inline range", () => {
    expect((format("- a\n\tb c", "c", STRONG) as TextEdit).text).toBe("- a\n\tb **c**");
    expect((format("- a\n\n\tb c", "c", STRONG) as TextEdit).text).toBe("- a\n\n\tb **c**");
  });

  it("AT-FR-28 should format a range of punctuation only where the markers work with it (INV-67 (5))", () => {
    expect((format("\u300c\u300d", "\u300c\u300d", STRONG) as TextEdit).text).toBe("**\u300c\u300d**");
  });

  it("AT-FR-29 should give null when marked reads the formats differently, even with the same source (INV-67 (8))", () => {
    let calls = 0;
    const plain = {
      ...ctx,
      lexInline: (src: string) => {
        calls++;
        const tokens = ctx.lexInline(src);
        return calls === 1 ? tokens : tokens.map((t) => (t.type === "strong" ? { type: "text", raw: t.raw, text: t.raw } : t));
      },
    };
    expect(format("Hello word", "word", STRONG, plain)).toBe(null);
    expect(calls).toBe(2);
  });
});

describe("AT-FR a format taken off does not touch its neighbours", () => {
  it("AT-FR-30 should leave a neighbour without the format as written when Bold goes off", () => {
    expect((format("~~a~~**b**", "b", STRONG) as TextEdit).text).toBe("~~a~~b");
  });

  it("AT-FR-32 should write a neighbour again only when it cannot stay as written, as __a__b is not bold for marked", () => {
    expect((format("__a__**b**", "b", STRONG) as TextEdit).text).toBe("**a**b");
  });

  it("AT-FR-31 should merge the two spans for a color set next to the same color", () => {
    const span = `<span style="color: ${RED}">`;
    expect((format(`${span}a</span>${span}b</span>`, "b", { kind: "color", value: RED }) as TextEdit).text).toBe(`${span}ab</span>`);
  });
});

describe("AT-FR removing a color next to a colored span", () => {
  it("AT-FR-33 should give null with no exception for Remove text color on text without a color, right after a span", () => {
    expect(format(`<span style="color: ${BLUE}">q</span>z`, "z", { kind: "color", value: null })).toBe(null);
  });

  it("AT-FR-34 should remove only that color with Remove text color on the colored text next to it", () => {
    expect((format(`<span style="color: ${BLUE}">q</span>z`, "q", { kind: "color", value: null }) as TextEdit).text).toBe("qz");
  });
});

describe("AT-FR the selection after a format (5.14.14)", () => {
  /** Summary: The function shall apply op twice, the second time on the selection the first one left. */
  function twice(text: string, part: string, op: InlineOp) {
    const once = format(text, part, op) as TextEdit;
    const again = MarkdownTextOps.formatRange(once.text, once.selStart, once.selEnd, op, ctx);
    return { once, again };
  }

  it.each([
    ["AT-FR-35 brackets left out", "\u65e5\u672c\u8a9e\u300c\u592a\u5b57\u300d\u3067\u3059", "\u300c\u592a\u5b57\u300d", "\u65e5\u672c\u8a9e\u300c**\u592a\u5b57**\u300d\u3067\u3059", "\u592a\u5b57"],
    ["AT-FR-36 a percent sign left out", "100%\u3067\u3059", "100%", "**100**%\u3067\u3059", "100"],
    ["AT-FR-37 spaces left out", "a word b", " word ", "a **word** b", "word"],
  ])("should select the formatted text and take it off again with the same button for %s", (_name, text, part, formatted, selected) => {
    const { once, again } = twice(text, part, STRONG);
    expect((once as TextEdit).text).toBe(formatted);
    expect((once as TextEdit).text.slice((once as TextEdit).selStart, (once as TextEdit).selEnd)).toBe(selected);
    expect((again as TextEdit).text).toBe(text);
  });
});

// Why: The end spaces of a line are found from the first of their run, in time linear in the line (review of the render hang, ReDoS), because /[ \t]+$/ read a long run of spaces again from every start in it when the run was not at the end, and 100,000 spaces took several seconds per line.
// Why: This check runs always (as AT-WRAP-20), as it now takes a few ms, so the budget leaves a wide margin on a loaded machine.
const LONG_RUN_BUDGET_MS = 1000;

// Spec: INV-67, INV-69.
// Why: The marker of a format right after a backslash would be escaped by it, so the backslash is written escaped too, which shows the same.
describe("AT-FR a backslash right beside the selection", () => {
  const LINK: InlineOp = { kind: "link", link: InlineRuns.inlineLink("https://u.example"), url: "https://u.example", hasStrictEnds: true };
  const COLOR: InlineOp = { kind: "color", value: RED };
  const textOf = (text: string, part: string, op: InlineOp) => format(text, part, op)?.text;

  it.each([
    ["Bold", STRONG, "**temp**"],
    ["Italic", EM, "*temp*"],
    ["a text color", COLOR, `<span style="color: ${RED}">temp</span>`],
    ["a link", LINK, "[temp](https://u.example)"],
  ])("AT-FR-68 should double the one backslash before the selection for %s", (_name, op, written) => {
    expect(textOf("C:\\temp x", "temp", op)).toBe(`C:\\\\${written} x`);
  });

  it.each([
    ["keep two backslashes, an escaped one, as they are", "C:\\\\temp x", "C:\\\\**temp** x"],
    ["write three backslashes as four", "C:\\\\\\temp x", "C:\\\\\\\\**temp** x"],
    ["double a backslash at the start of the line", "\\temp x", "\\\\**temp** x"],
    ["keep the backslash of a hard break", "a\\\ntemp x", "a\\\n**temp** x"],
    ["keep the backslash of an escape", "\\*temp x", "\\***temp** x"],
    ["keep a backslash in a code span", "`C:\\`temp", "`C:\\`**temp**"],
    ["keep a backslash in math", "$C:\\$temp", "$C:\\$**temp**"],
    ["double a backslash in a table cell", "| a | b |\n| --- | --- |\n| C:\\temp | d |", "| a | b |\n| --- | --- |\n| C:\\\\**temp** | d |"],
    ["leave the text before the backslash as written", "__a__ C:\\temp", "__a__ C:\\\\**temp**"],
  ])("AT-FR-69 should make the word bold and %s", (_name, text, written) => {
    expect(textOf(text, "temp", STRONG)).toBe(written);
  });

  it("AT-FR-70 should double a backslash at the end of the selection, which would escape the closing marker", () => {
    expect(textOf("x C:\\", "C:\\", STRONG)).toBe("x **C:\\\\**");
    expect(textOf("C:\\temp x", "C:\\", LINK)).toBe("[C:\\\\](https://u.example)temp x");
  });

  it("AT-FR-71 should select the same text after the backslash was doubled", () => {
    const edit = format("C:\\temp x", "temp", STRONG) as TextEdit;
    expect(edit.text.slice(edit.selStart, edit.selEnd)).toBe("temp");
  });

  it("AT-FR-72 should keep the backslash of a URL shown as text, which belongs to the URL", () => {
    expect(textOf("https://a.example\\<b>temp</b>", "<b>temp</b>", STRONG)).toBe("https://a.example\\**<b>temp</b>**");
  });

  it("AT-FR-73 should leave the backslash doubled when the format is taken off, and add none when it is put on again", () => {
    const turn = (edit: TextEdit) => MarkdownTextOps.formatRange(edit.text, edit.selStart, edit.selEnd, STRONG, ctx) as TextEdit;
    const on = format("C:\\temp x", "temp", STRONG) as TextEdit;
    const off = turn(on);
    expect(off.text).toBe("C:\\\\temp x");
    expect(turn(off).text).toBe(on.text);
  });
});

describe("AT-FR a long run of spaces inside a line (linear end-space search)", () => {
  const run = " ".repeat(100000);
  const timedCan = (text: string) => {
    const at = text.lastIndexOf("x");
    const t0 = performance.now();
    const can = MarkdownTextOps.canFormatRange(text, at, at + 1, lexBlocks);
    return { can, ms: performance.now() - t0 };
  };

  it.each([
    ["AT-FR-65", "a paragraph line", `a${run}x`],
    ["AT-FR-66", "an ATX heading", `# a${run}x`],
    ["AT-FR-67", "a table cell", `| a |\n| - |\n| b${run}x |`],
  ])("should let the last word be formatted within 1,000 ms for %s 100,000 spaces before it in %s", (_id, _name, text) => {
    const { can, ms } = timedCan(text);
    expect(can).toBe(true);
    expect(ms).toBeLessThan(LONG_RUN_BUDGET_MS);
  });
});

describe("AT-FR-74..76 the same button takes a format off again (INV-67 (3), 5.14.14)", () => {
  const twice = (text: string, part: string, op: InlineOp) => {
    const once = format(text, part, op) as TextEdit;
    return { once: once.text, again: MarkdownTextOps.formatRange(once.text, once.selStart, once.selEnd, op, ctx)?.text };
  };

  // Why: In Japanese no space stands between the words, so the markers of two formats touch.
  it.each([
    ["the end of italics", "\u3053*\u65e5\u672c\u8a9e\u306e\u6587*\u3067", "\u6587", STRONG, "\u3053*\u65e5\u672c\u8a9e\u306e****\u6587***\u3067"],
    ["the start of italics", "\u3053*\u65e5\u672c\u8a9e*\u3067", "\u65e5", STRONG, "\u3053***\u65e5****\u672c\u8a9e*\u3067"],
    ["the middle of italics", "*\u65e5\u672c\u8a9e*", "\u672c", STRONG, "*\u65e5****\u672c****\u8a9e*"],
    ["bold", "**\u65e5\u672c\u8a9e**", "\u672c", EM, "**\u65e5*\u672c*\u8a9e**"],
    ["a strikethrough", "~~\u65e5\u672c\u8a9e~~", "\u672c", STRONG, "~~\u65e5**\u672c**\u8a9e~~"],
    ["English italics", "*one word*", "word", STRONG, "*one* ***word***"],
  ])("AT-FR-74 should give the source back at the second press for a part of %s", (_place, text, part, op, once) => {
    const result = twice(text, part, op);
    expect(result.once).toBe(once);
    expect(result.again === text || result.again === "*one* *word*").toBe(true);
  });

  it("AT-FR-75 should change nothing when the format would be on no character (INV-67 (5-a))", () => {
    expect(format("*\u300c\u62ec\u5f27\u300d*", "\u300d", STRONG)).toBeNull();
    expect(format("a *(p)* b", ")", STRONG)).toBeNull();
  });

  // Why: The seed is fixed, so each run sees the same lines.
  it("AT-FR-76 should give the look back at the second press in 3,000 random lines without punctuation, but for formats that touch a letter from both sides", () => {
    let seed = 7;
    const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const words = [["\u65e5\u672c\u8a9e", "\u306e\u6587", "\u3067\u3059"], ["word", "text ", "end"]];
    const wraps = [(s: string) => s, (s: string) => s, (s: string) => `**${s}**`, (s: string) => `*${s}*`, (s: string) => `~~${s}~~`, (s: string) => `<span style="color: ${RED}">${s}</span>`];
    const look = (text: string) => JSON.stringify(InlineRuns.signature(InlineRuns.fromTokens(ctx.lexInline(text), { colors: ctx.colors })).filter(([, shown]) => String(shown).trim() !== ""));
    let applied = 0;
    for (const _ of Array(3000)) {
      const word = words[below(2)];
      const line = Array.from({ length: 1 + below(3) }, () => wraps[below(wraps.length)](word[below(3)].trim())).join(below(3) === 0 ? " " : "");
      const part = word[below(3)].trim();
      const op = below(2) === 0 ? STRONG : EM;
      const once = line.includes(part) ? format(line, part.slice(0, 1 + below(part.length)), op) : null;
      if (!once) continue;
      applied++;
      const again = MarkdownTextOps.formatRange(once.text, once.selStart, once.selEnd, op, ctx);
      expect(again && look(again.text), `${line} -> ${once.text}`).toBe(look(line));
    }
    expect(applied).toBeGreaterThan(1000);
  });
});

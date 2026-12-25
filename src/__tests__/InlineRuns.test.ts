import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import InlineRuns from "../js/classes/InlineRuns.ts";
import type { InlineEdit, InlineLink, InlineMarks, InlineOp, InlineRun } from "../js/classes/InlineRuns.ts";
import type { DocumentToken } from "../js/documentTokens.ts";
import type { Links } from "marked";

// Spec: INV-66, INV-67, INV-72, 5.14.14.

const app = new Marked();
app.use(markedKatex({ throwOnError: false }));
const RED = "#CF222E";
const BLUE = "#0550AE";
const COLORS = [RED, BLUE, "#1A7F37"];

/** Why: This is the app's inline lexer (same marked setup), with reference definitions. */
function lexInline(src: string, links = {}) {
  const lexer = new app.Lexer(app.defaults);
  Object.assign(lexer.tokens.links, links);
  return lexer.inlineTokens(src);
}

const runsOf = (src: string, links?: Links) => InlineRuns.fromTokens(lexInline(src, links), { colors: COLORS });
const roundTrip = (src: string, links?: Links) => InlineRuns.serialize(runsOf(src, links));
const visible = (runs: InlineRun[]) => runs.map((r) => r.text).join("");
const render = (src: string) => app.parseInline(src);

/** Why: The offsets are in the visible text, and the result is applied and serialized. */
function applied(src: string, start: number, end: number, op: InlineOp, links?: Links) {
  const result = InlineRuns.apply(runsOf(src, links), start, end, op);
  return result && InlineRuns.serialize(result.runs);
}

const NONE = Object.freeze({ color: null, link: null, del: false, strong: false, em: false });
/** Why: The cell editor makes runs with no source (unit E). */
const plain = (s: string, marks: InlineMarks = NONE): InlineRun[] => Array.from(s).map((ch) => ({ type: "text", text: ch, src: null, marks: { ...marks } }));

describe("AT-IR fromTokens and serialize keep the source", () => {
  it.each([
    "a **b** c",
    "~~**x**~~",
    `<span style="color: ${BLUE}">**AA**</span>bb`,
    '[**a**](u "t")',
    "`x` and ``a`b``",
    "a\\*b \\| c &amp; d",
    "x <b>t</b> y",
    "x ![i](p.png) y",
    "math $x^2$ here",
    "<http://x.y> and https://z.w and <a@b.c>",
    "abc  \ndef\\\nghi",
    "a\nb",
    "\u65e5\u672c\u8a9e\u300c**\u592a\u5b57**\u300d\u3067\u3059",
    "e\u0301 \ud83d\udc68\u200d\ud83d\udc69 \u00a0x\u200b",
  ])("AT-IR-01 should keep the source over a round trip: %j", (src) => {
    expect(roundTrip(src)).toBe(src);
  });

  it("AT-IR-02 should keep the full, collapsed and shortcut forms of reference links", () => {
    const links = { foo: { href: "u", title: null }, r: { href: "v", title: null } };
    expect(roundTrip("[a][r] [foo][] [foo]", links)).toBe("[a][r] [foo][] [foo]");
  });

  it("AT-IR-03 should write the normal form (OS-13): __x__ as **x**, _x_ as *x*, ~x~ as ~~x~~", () => {
    expect(roundTrip("__x__ _y_ ~z~")).toBe("**x** *y* ~~z~~");
  });

  it("AT-IR-04 should make one run per character, and keep the backslash of an escape as its source", () => {
    const runs = runsOf("a\\*b");
    expect(runs.map((r) => [r.type, r.text, r.src])).toEqual([
      ["text", "a", "a"],
      ["text", "*", "\\*"],
      ["text", "b", "b"],
    ]);
  });

  it("AT-IR-05 should give each run its source offsets", () => {
    const runs = runsOf("a **b** `c`");
    expect(runs.map((r) => [r.text, r.srcFrom, r.srcTo])).toEqual([
      ["a", 0, 1],
      [" ", 1, 2],
      ["b", 4, 5],
      [" ", 7, 8],
      ["c", 8, 11],
    ]);
  });

  it("AT-IR-06 should make a color span with a palette value the color of its runs, and keep other spans as written", () => {
    const runs = runsOf(`<span style="color: ${BLUE}">x</span> <span style="color: #123456">y</span>`);
    expect(runs[0]).toMatchObject({ type: "text", text: "x" });
    expect(runs[0].marks.color).toBe(BLUE);
    expect(runs.slice(1).map((r) => r.type)).toEqual(["text", "atom", "text", "atom"]);
    expect(runs[3].marks.color).toBe(null);
  });

  it("AT-IR-07 should keep a span inside a color span, and an unpaired closing tag", () => {
    const src = `<span style="color: ${RED}">a<span class="k">b</span></span></span>`;
    const runs = runsOf(src);
    expect(runs.filter((r) => r.type === "text").every((r) => r.marks.color === RED)).toBe(true);
    expect(InlineRuns.serialize(runs)).toBe(src);
  });
});

describe("AT-IR apply: Bold / Italic (INV-67 (2)(3)(4))", () => {
  it("AT-IR-08 should wrap the selection, and remove it on a second time", () => {
    const runs = runsOf("Hello word here.");
    const once = InlineRuns.apply(runs, 6, 10, { kind: "strong" }) as InlineEdit;
    expect(InlineRuns.serialize(once.runs)).toBe("Hello **word** here.");
    expect([once.start, once.end]).toEqual([6, 10]);
    const twice = InlineRuns.apply(once.runs, 6, 10, { kind: "strong" }) as InlineEdit;
    expect(InlineRuns.serialize(twice.runs)).toBe("Hello word here.");
  });

  it("AT-IR-09 should not change its input (pure)", () => {
    const runs = runsOf("Hello word");
    const before = JSON.stringify(runs);
    InlineRuns.apply(runs, 0, 5, { kind: "em" });
    expect(JSON.stringify(runs)).toBe(before);
  });

  it("AT-IR-10 should remove only where all selected characters have it, else add to the whole range", () => {
    expect(applied("**abc**", 1, 2, { kind: "strong" })).toBe("**a**b**c**");
    expect(applied("a**b**c", 0, 3, { kind: "strong" })).toBe("**abc**");
  });

  it("AT-IR-11 should put spaces at the ends outside the markers", () => {
    expect(applied("a word b", 1, 7, { kind: "strong" })).toBe("a **word** b");
    expect(applied("*a b*", 0, 3, { kind: "em" })).toBe("a b");
  });

  it("AT-IR-12 should merge neighbouring runs of the same format", () => {
    expect(applied("**bb**cc", 2, 4, { kind: "strong" })).toBe("**bbcc**");
  });

  it("AT-IR-13 should change nothing for a selection of spaces only", () => {
    expect(InlineRuns.apply(runsOf("a  b"), 1, 3, { kind: "strong" })).toBe(null);
  });

  it("AT-IR-14 should keep a line break inside the range", () => {
    expect(applied("a  \nb", 0, 2, { kind: "strong" })).toBe("**a  \nb**");
  });
});

describe("AT-IR apply: the range (INV-67 (6))", () => {
  it("AT-IR-15 should take the whole code span for a selection end inside a code span", () => {
    const runs = runsOf("x `code` y");
    const result = InlineRuns.apply(runs, 3, 4, { kind: "strong" }) as InlineEdit;
    expect(InlineRuns.serialize(result.runs)).toBe("x **`code`** y");
    expect([result.start, result.end]).toEqual([2, 6]);
  });

  it("AT-IR-16 should take the whole link for a selection end inside a link", () => {
    expect(applied("x [link](u) y", 3, 5, { kind: "strong" })).toBe("x [**link**](u) y");
  });
});

describe("AT-IR apply: punctuation at the ends (INV-67 (5), ruling E1)", () => {
  it("AT-IR-17 should drop the brackets that would stop the markers from working", () => {
    expect(applied("\u65e5\u672c\u8a9e\u300c\u592a\u5b57\u300d\u3067\u3059", 3, 7, { kind: "strong" })).toBe(
      "\u65e5\u672c\u8a9e\u300c**\u592a\u5b57**\u300d\u3067\u3059",
    );
  });

  it("AT-IR-18 should keep punctuation where the markers work with it", () => {
    expect(applied("100% \u3067\u3059", 0, 4, { kind: "strong" })).toBe("**100%** \u3067\u3059");
    expect(applied("say \u300c\u592a\u5b57\u300d.", 4, 8, { kind: "em" })).toBe("say *\u300c\u592a\u5b57\u300d*.");
  });

  it("AT-IR-19 should give a range of punctuation only no format", () => {
    expect(applied("a\u300c\u300db", 1, 3, { kind: "strong" })).toBeNull();
  });

  it("AT-IR-20 should use the characters around the runs (context) when the runs are a part of a text", () => {
    const runs = runsOf("\u300c\u592a\u5b57\u300d");
    const inWord = InlineRuns.apply(runs, 0, 4, { kind: "strong" }, { before: "\u8a9e", after: "\u3067" }) as InlineEdit;
    expect(InlineRuns.serialize(inWord.runs)).toBe("\u300c**\u592a\u5b57**\u300d");
    const alone = InlineRuns.apply(runs, 0, 4, { kind: "strong" }, { before: " ", after: " " }) as InlineEdit;
    expect(InlineRuns.serialize(alone.runs)).toBe("**\u300c\u592a\u5b57\u300d**");
  });
});

describe("AT-IR apply: text color (INV-66)", () => {
  it("AT-IR-21 should apply red, blue in the middle (3 spans), red again (1 span) and then no color (the owner's example)", () => {
    const span = (c: string, t: string) => `<span style="color: ${c}">${t}</span>`;
    let runs = runsOf("bbbbaaaabbbb");
    runs = (InlineRuns.apply(runs, 0, 12, { kind: "color", value: RED }) as InlineEdit).runs;
    expect(InlineRuns.serialize(runs)).toBe(span(RED, "bbbbaaaabbbb"));
    runs = (InlineRuns.apply(runs, 4, 8, { kind: "color", value: BLUE }) as InlineEdit).runs;
    expect(InlineRuns.serialize(runs)).toBe(span(RED, "bbbb") + span(BLUE, "aaaa") + span(RED, "bbbb"));
    runs = (InlineRuns.apply(runs, 4, 8, { kind: "color", value: RED }) as InlineEdit).runs;
    expect(InlineRuns.serialize(runs)).toBe(span(RED, "bbbbaaaabbbb"));
    runs = (InlineRuns.apply(runs, 0, 12, { kind: "color", value: null }) as InlineEdit).runs;
    expect(InlineRuns.serialize(runs)).toBe("bbbbaaaabbbb");
  });

  it("AT-IR-22 should keep the case a color read from the source was written in", () => {
    const src = '<span style="color: #0550ae">x</span>';
    expect(roundTrip(src)).toBe(src);
  });

  it.each(["#B84F00", "#0072B2", "#007A58"])("AT-IR-23a should take the former palette color %s as a verbatim piece, not a color (B3)", (old) => {
    const src = `<span style="color: ${old}">x</span>`;
    const runs = runsOf(src);
    expect(runs.some((r) => r.marks.color !== null)).toBe(false);
    expect(roundTrip(src)).toBe(src);
    // Why: The palette's color goes around the piece, and the old color stays as written.
    const colored = InlineRuns.serialize((InlineRuns.apply(runs, 0, runs.length, { kind: "color", value: RED }) as InlineEdit).runs);
    expect(colored).toContain(src);
  });
});

describe("AT-IR the normal form (INV-67 (1), (8)): every example of 5.14.14, rendered by marked", () => {
  const span = (t: string) => `<span style="color: ${BLUE}">${t}</span>`;
  it.each<[string, string, number, number, InlineOp, string, string]>([
    ["bold in bold-italic text", "**a b c**", 2, 3, { kind: "em" }, "**a *b* c**", "<strong>a <em>b</em> c</strong>"],
    ["bold and italic", "*x*", 0, 1, { kind: "strong" }, "***x***", "<em><strong>x</strong></em>"],
    ["bold in strikethrough", "~~x~~", 0, 1, { kind: "strong" }, "~~**x**~~", "<del><strong>x</strong></del>"],
    ["bold in a color", `${span("AA")}bb`, 0, 2, { kind: "strong" }, `${span("**AA**")}bb`, `${span("<strong>AA</strong>")}bb`],
    [
      "a color across the end of a bold",
      "**bbAA**cc",
      2,
      6,
      { kind: "color", value: BLUE },
      `**bb**${span("**AA**cc")}`,
      `<strong>bb</strong>${span("<strong>AA</strong>cc")}`,
    ],
    ["bold in a link", "[a](u)", 0, 1, { kind: "strong" }, "[**a**](u)", '<a href="u"><strong>a</strong></a>'],
    ["a link in a color", "[a](u)", 0, 1, { kind: "color", value: BLUE }, span("[a](u)"), span('<a href="u">a</a>')],
    [
      "punctuation (E1)",
      "\u65e5\u672c\u8a9e\u300c\u592a\u5b57\u300d\u3067\u3059",
      3,
      7,
      { kind: "strong" },
      "\u65e5\u672c\u8a9e\u300c**\u592a\u5b57**\u300d\u3067\u3059",
      "\u65e5\u672c\u8a9e\u300c<strong>\u592a\u5b57</strong>\u300d\u3067\u3059",
    ],
    ["bold code", "`x`", 0, 1, { kind: "strong" }, "**`x`**", "<strong><code>x</code></strong>"],
  ])("AT-IR-23b should write and render %s", (_name, src, start, end, op, markdown, html) => {
    const out = applied(src, start, end, op) as string;
    expect(out).toBe(markdown);
    expect(render(out)).toBe(html);
  });

  it("AT-IR-24 should let italic followed by bold meet its markers and still work", () => {
    const out = applied("*x*a", 1, 2, { kind: "strong" }) as string;
    expect(out).toBe("*x***a**");
    expect(render(out)).toBe("<em>x</em><strong>a</strong>");
  });
});

describe("AT-IR serialize without source (INV-72 (d), the cell editor)", () => {
  it("AT-IR-25 should escape the characters that would be syntax, and keep _ inside a word", () => {
    const text = "*x* _y_ snake_case [z] <w> ~ $ & \\ ` | done";
    const out = InlineRuns.serialize(plain(text));
    expect(out).toBe("\\*x\\* \\_y\\_ snake_case \\[z\\] \\<w> \\~ \\$ \\& \\\\ \\` \\| done");
    expect(visible(runsOf(out))).toBe(text);
    expect(lexInline(out).some((t) => t.type === "inlineKatex")).toBe(false);
  });

  it("AT-IR-26 should write code spans with a fence longer than the backticks inside, padded when needed", () => {
    const code = (text: string): InlineRun[] => [{ type: "code", text, src: null, marks: { ...NONE } }];
    expect(InlineRuns.serialize(code("x"))).toBe("`x`");
    expect(InlineRuns.serialize(code("a`b"))).toBe("``a`b``");
    expect(InlineRuns.serialize(code("`x"))).toBe("`` `x ``");
    expect(InlineRuns.serialize(code(" a "))).toBe("`  a  `");
  });

  it("AT-IR-27 should write | as \\| also inside code, and a line break as <br>, in a table cell", () => {
    const runs: InlineRun[] = [
      ...plain("a|b"),
      { type: "code", text: "c|d", src: null, marks: { ...NONE } },
      { type: "br", text: "", src: null, marks: { ...NONE } },
      ...plain("e"),
    ];
    expect(InlineRuns.serialize(runs, { isInTableCell: true })).toBe("a\\|b`c\\|d`<br>e");
  });
});

describe("AT-IR link notation (INV-72 (a))", () => {
  const links = { foo: { href: "u", title: null }, r: { href: "v", title: null } };

  /** Summary: The function shall replace the visible text of the first link with text and keep its marks. */
  function relabel(runs: InlineRun[], text: string): InlineRun[] {
    const first = runs.findIndex((r) => r.marks.link);
    let last = first;
    while (last + 1 < runs.length && runs[last + 1].marks.link === runs[first].marks.link) last++;
    const marks = runs[first].marks;
    const replaced = Array.from(text).map((ch): InlineRun => ({ type: "text", text: ch, src: null, marks: { ...marks } }));
    return [...runs.slice(0, first), ...replaced, ...runs.slice(last + 1)];
  }

  it.each([
    ["shortcut", "[foo]", "[bar][foo]"],
    ["collapsed", "[foo][]", "[bar][foo]"],
    ["full reference", "[foo][r]", "[bar][r]"],
    ["inline with a title", '[foo](u "t")', '[bar](u "t")'],
    ["autolink", "<http://x.y>", "[bar](http://x.y)"],
    ["bare URL", "https://z.w", "[bar](https://z.w)"],
  ])("AT-IR-28 should keep the form of %s (%s) for unchanged text, and write the changed text in its form", (_name, src, changed) => {
    expect(roundTrip(src, links)).toBe(src);
    expect(InlineRuns.serialize(relabel(runsOf(src, links), "bar"))).toBe(changed);
  });

  it("AT-IR-29 should keep the form of an autolink or bare URL whose new text is a URL (isLinkableUrl)", () => {
    const options = { isLinkableUrl: (t: string) => t.startsWith("http") };
    expect(InlineRuns.serialize(relabel(runsOf("<http://x.y>"), "http://n.z"), options)).toBe("<http://n.z>");
    expect(InlineRuns.serialize(relabel(runsOf("https://z.w"), "https://n.z"), options)).toBe("https://n.z");
  });

  it("AT-IR-30 should keep the label for a format inside a shortcut reference", () => {
    expect(applied("see [foo] now", 4, 7, { kind: "strong" }, links)).toBe("see [**foo**][foo] now");
  });

  it("AT-IR-31 should make a bold bare URL an inline link with the bold inside", () => {
    const out = applied("see https://z.w now", 4, 15, { kind: "strong" }) as string;
    expect(out).toBe("see [**https://z.w**](https://z.w) now");
    expect(render(out)).toBe('see <a href="https://z.w"><strong>https://z.w</strong></a> now');
  });
});

describe("AT-IR signature (used to check a rewrite against marked)", () => {
  it("AT-IR-32 should give equal signatures for the same format written differently, and different ones when a format differs", () => {
    expect(InlineRuns.signature(runsOf("__a__ b"))).toEqual(InlineRuns.signature(runsOf("**a** b")));
    expect(InlineRuns.signature(runsOf("**a** b"))).not.toEqual(InlineRuns.signature(runsOf("*a* b")));
    expect(InlineRuns.signature(runsOf("[a](u) [b](u)"))).not.toEqual(InlineRuns.signature(runsOf("[a b](u)")));
  });

  it("AT-IR-33 should map in unitRangeOfSource a source selection to the runs it touches (indices, end exclusive)", () => {
    const runs = runsOf("a **bc** d");
    expect(InlineRuns.unitRangeOfSource(runs, 2, 8)).toEqual({ from: 2, to: 4 });
    expect(InlineRuns.unitRangeOfSource(runs, 5, 6)).toEqual({ from: 3, to: 4 });
    expect(InlineRuns.unitRangeOfSource(runs, 2, 4)).toEqual(null);
  });

  it("AT-IR-34 should take run indices in applyUnits (the source editor's path)", () => {
    const runs = runsOf("a **bc** d");
    const result = InlineRuns.applyUnits(runs, 0, 1, { kind: "strong" }) as { runs: InlineRun[]; from: number; to: number };
    expect(InlineRuns.serialize(result.runs)).toBe("**a** **bc** d");
    expect([result.from, result.to]).toEqual([0, 1]);
  });
});

describe("AT-IR entities and HTML elements", () => {
  it("AT-IR-35 should make one run of an entity reference, written as it was", () => {
    const runs = runsOf("a &amp; &#x41; b");
    expect(runs.map((r) => r.text)).toEqual(["a", " ", "&amp;", " ", "&#x41;", " ", "b"]);
    expect(InlineRuns.serialize(runs)).toBe("a &amp; &#x41; b");
  });

  it("AT-IR-36 should take a link whole and both tags of an element in expandRange, with void elements alone", () => {
    const runs = runsOf("a <b>x</b> [li](u) <br> c");
    const at = (text: string) => runs.findIndex((r) => r.text === text);
    expect(InlineRuns.expandRange(runs, at("x"), at("</b>") + 2)).toEqual({ from: at("<b>"), to: at("</b>") + 2 });
    expect(InlineRuns.expandRange(runs, at("i"), at("i") + 1)).toEqual({ from: at("l"), to: at("i") + 1 });
    expect(InlineRuns.expandRange(runs, at("<br>"), at("<br>") + 1)).toEqual({ from: at("<br>"), to: at("<br>") + 1 });
  });

  it("AT-IR-37 should not let an unclosed tag inside an element stop the pairing", () => {
    const runs = runsOf("<i>a<b>b</i> c");
    const at = (text: string) => runs.findIndex((r) => r.text === text);
    expect(InlineRuns.expandRange(runs, at("</i>"), at("</i>") + 1)).toEqual({ from: at("<i>"), to: at("</i>") + 1 });
  });
});

describe("AT-IR fromNodes: a cell's DOM copy to runs (INV-63, unit E)", () => {
  const text = (t: string) => ({ kind: "text", text: t });

  it("should nest the allowed formats, and make one run of a code span and of a line break", () => {
    const runs = InlineRuns.fromNodes([
      { kind: "strong", children: [text("a"), { kind: "em", children: [text("b")] }] },
      { kind: "br" },
      { kind: "code", children: [text("x|y")] },
      { kind: "del", children: [text("d")] },
    ]);
    expect(runs.map((r) => r.type)).toEqual(["text", "text", "br", "code", "text"]);
    expect(InlineRuns.serialize(runs, { isInTableCell: true })).toBe("**a*b***<br>`x\\|y`~~d~~");
  });

  it("should give only the text of other elements, take a mark node as its text and not read attributes", () => {
    const runs = InlineRuns.fromNodes([
      { kind: "other", children: [{ kind: "strong", children: [text("in")] }] },
      { kind: "mark", children: [text("\u00a0")] },
      { kind: "span", style: "color: red", children: [text("s")] },
    ], [], { colors: COLORS });
    expect(runs.every((r) => !r.marks.strong && r.marks.color === null)).toBe(true);
    expect(InlineRuns.serialize(runs)).toBe("in\u00a0s");
  });

  const br = { kind: "br" };
  const code = (...children: Array<{ kind: string; text?: string }>) => ({ kind: "code", children });

  it.each([
    ["between two characters", [code(text("a"), br, text("b"))], "`a`<br>`b`"],
    ["at both ends", [code(br, text("a"), br), text("c")], "<br>`a`<br>c"],
    ["twice", [code(text("a"), br, br, text("b"))], "`a`<br><br>`b`"],
    ["as a newline of the text", [code(text("a\nb"))], "`a`<br>`b`"],
    ["in bold text", [{ kind: "strong", children: [code(text("a"), br, text("b"))] }], "**`a`<br>`b`**"],
  ])("AT-IR-65 should keep a line break in a code span %s, and write the code in two", (_name, tree, expected) => {
    expect(InlineRuns.serialize(InlineRuns.fromNodes(tree), { isInTableCell: true })).toBe(expected);
  });

  it.each(["code", "strong", "em", "del", "a"])("AT-IR-66 should make nothing of a %s element without characters", (kind) => {
    const link = { kind: "inline", href: "u", title: null, innerSrc: "l", dest: "(u)" } as InlineLink;
    for (const children of [[], [text("")]]) {
      expect(InlineRuns.fromNodes([{ kind, link: 0, children }], [link])).toEqual([]);
      expect(InlineRuns.serialize(InlineRuns.fromNodes([text("x"), { kind: "strong", children: [{ kind, link: 0, children }] }, text("y")], [link]))).toBe("xy");
    }
  });

  it("should take a span as a color only for a palette value written exactly, and a link only by its index", () => {
    const link = { kind: "inline", href: "u", title: null, innerSrc: "l", dest: "(u)" } as InlineLink;
    const runs = InlineRuns.fromNodes([
      { kind: "span", style: `color: ${BLUE}`, children: [text("c")] },
      { kind: "a", link: 0, children: [text("l")] },
      { kind: "a", link: null, children: [text("n")] },
    ], [link], { colors: COLORS });
    expect(InlineRuns.serialize(runs)).toBe(`<span style="color: ${BLUE}">c</span>[l](u)n`);
  });

  it("should list in linksOf the links of tokens in order, inside formats too", () => {
    const links = InlineRuns.linksOf(lexInline("**[a](x)** and [b][r] <https://c.example/>", { r: { href: "y", title: null } }));
    expect(links.map((l) => (l as InlineLink).kind)).toEqual(["inline", "reference", "autolink"]);
  });
});

describe("AT-IR links: put on and taken off (INV-69)", () => {
  const link = (dest: string) => InlineRuns.inlineLink(dest);
  const LINK = (dest: string, url = dest): InlineOp => ({ kind: "link", link: link(dest), url });
  const UNLINK: InlineOp = { kind: "unlink" };
  /** Why: The result is applied and serialized, and marked reads it as meant (INV-67 (8)). */
  function checked(src: string, start: number, end: number, op: InlineOp, links?: Links, options = {}) {
    const result = InlineRuns.apply(runsOf(src, links), start, end, op, options);
    if (!result) return null;
    const text = InlineRuns.serialize(result.runs, options);
    const back = InlineRuns.fromTokens(lexInline(text, links), { colors: COLORS });
    expect(JSON.stringify(InlineRuns.signature(back))).toBe(JSON.stringify(InlineRuns.signature(result.runs)));
    return text;
  }

  it("AT-IR-38 should make in inlineLink an inline link whose href is what marked reads from the destination", () => {
    expect(link("https://a.example/x")).toMatchObject({ kind: "inline", href: "https://a.example/x", title: null, dest: "(https://a.example/x)" });
    expect(link("<https://a.example/a%20b>")).toMatchObject({ href: "https://a.example/a%20b", dest: "(<https://a.example/a%20b>)" });
  });

  it("AT-IR-39 should make the selected text a link, keep other formats and put the link outside emphasis", () => {
    expect(checked("see this page", 4, 8, LINK("https://a.example/"))).toBe("see [this](https://a.example/) page");
    expect(checked("a **bold** b", 2, 6, LINK("https://a.example/"))).toBe("a [**bold**](https://a.example/) b");
    expect(checked(`<span style="color: ${RED}">red</span>`, 0, 3, LINK("u"))).toBe(`<span style="color: ${RED}">[red](u)</span>`);
    expect(checked("x <https://a.example/> y", 2, 5, LINK("<https://b.example/a%20b>", "https://b.example/a b"))).not.toBeNull();
  });

  it("AT-IR-40 should give the whole link the new URL in a link, and make a reference link an inline link (its definition stays)", () => {
    expect(checked("a [text](old) b", 3, 4, LINK("new"))).toBe("a [text](new) b");
    const links = { r: { href: "old", title: null } };
    expect(checked("a [text][r] b", 2, 6, LINK("new"), links)).toBe("a [text](new) b");
  });

  it("AT-IR-41 should make the text and URL of a bare URL or <URL> the new URL", () => {
    expect(checked("see https://old.example/ now", 6, 10, LINK("https://new.example/"))).toBe("see [https://new.example/](https://new.example/) now");
    expect(checked("see <https://old.example/> now", 4, 8, LINK("https://new.example/"))).toBe("see [https://new.example/](https://new.example/) now");
  });

  it("AT-IR-42 should write the pipes of the URL as \\| in a table cell (INV-69)", () => {
    const options = { isInTableCell: true };
    const result = InlineRuns.apply(plain("cell"), 0, 4, LINK("https://a.example/p|q"), options) as InlineEdit;
    expect(InlineRuns.serialize(result.runs, options)).toBe("[cell](https://a.example/p\\|q)");
    const bare = InlineRuns.apply(runsOf("https://old.example/"), 0, 3, LINK("https://a.example/p|q"), options) as InlineEdit;
    expect(InlineRuns.serialize(bare.runs, options)).toBe("[https://a.example/p\\|q](https://a.example/p\\|q)");
  });

  it("AT-IR-43 should not link an end inside a code span on hasStrictEnds (Ctrl+V), and link ends at its edges", () => {
    const runs = runsOf("a `code` b");
    expect(InlineRuns.apply(runs, 2, 4, { ...LINK("u"), hasStrictEnds: true })).toBeNull();
    expect(InlineRuns.apply(runs, 0, 4, { ...LINK("u"), hasStrictEnds: true })).toBeNull();
    expect(InlineRuns.serialize((InlineRuns.apply(runs, 2, 6, { ...LINK("u"), hasStrictEnds: true }) as InlineEdit).runs)).toBe("a [`code`](u) b");
    // Why: Without hasStrictEnds (the button) a code span is taken whole (INV-67 (6)).
    expect(InlineRuns.serialize((InlineRuns.apply(runs, 3, 4, LINK("u")) as InlineEdit).runs)).toBe("a [`code`](u) b");
  });

  it("AT-IR-44 should keep the text and the other formats when a link is taken off", () => {
    expect(checked("a [**text**](u) b", 3, 4, UNLINK)).toBe("a **text** b");
    expect(checked("a [x](u) and [y](v) b", 0, 5, UNLINK)).toBe("a x and [y](v) b");
    expect(checked("a [x](u) and [y](v) b", 0, 11, UNLINK)).toBe("a x and y b");
    expect(checked("plain", 1, 3, UNLINK)).toBeNull();
  });

  it("AT-IR-45 should not let a bare URL or <URL> taken off become a link again: \\: (www.: \\., an address: \\@)", () => {
    expect(checked("see https://a.example/x now", 6, 8, UNLINK)).toBe("see https\\://a.example/x now");
    expect(checked("see <https://a.example/x> now", 6, 8, UNLINK)).toBe("see https\\://a.example/x now");
    expect(checked("see www.a.example now", 5, 6, UNLINK)).toBe("see www\\.a.example now");
    expect(checked("see a@b.example now", 4, 5, UNLINK)).toBe("see a\\@b.example now");
    expect(checked("<mailto:a@b.example>", 2, 3, UNLINK)).toBe("mailto\\:a\\@b.example");
    // Why: A link whose text looks like a URL is not made an autolink either.
    expect(checked("[http://www.a.example](u)", 2, 3, UNLINK)).toBe("http\\://www\\.a.example");
    for (const src of ["see https\\://a.example/x now", "www\\.a.example", "a\\@b.example", "http\\://www\\.a.example"]) {
      expect(render(src), src).not.toContain("<a ");
    }
  });

  it("AT-IR-46 should take off the link the caret is on (no selection), its edges included", () => {
    expect(checked("a [text](u) b", 4, 4, UNLINK)).toBe("a text b");
    expect(checked("a [text](u) b", 2, 2, UNLINK)).toBe("a text b");
    expect(checked("a [text](u) b", 6, 6, UNLINK)).toBe("a text b");
    expect(checked("a [text](u) b", 1, 1, UNLINK)).toBeNull();
    expect(InlineRuns.hasLinkAt(runsOf("a [text](u) b"), 4, 4)).toBe(true);
    expect(InlineRuns.hasLinkAt(runsOf("a [text](u) b"), 6, 6)).toBe(true);
    expect(InlineRuns.hasLinkAt(runsOf("a [text](u) b"), 7, 7)).toBe(false);
    expect(InlineRuns.hasLinkAt(runsOf("a [text](u) b"), 0, 3)).toBe(true);
    expect(InlineRuns.hasLinkAt(runsOf("a [text](u) b"), 0, 2)).toBe(false);
  });

  it("AT-IR-47 should put the link in at the caret with its text selected in insertLinkAt with no selection (ruling V2)", () => {
    const result = InlineRuns.insertLinkAt(plain("ab"), 1, "Example *x*", link("https://a.example/")) as InlineEdit;
    expect(InlineRuns.serialize(result.runs)).toBe("a[Example \\*x\\*](https://a.example/)b");
    expect(visible(result.runs).slice(result.start, result.end)).toBe("Example *x*");
    const bold = InlineRuns.insertLinkAt(runsOf("**ab**"), 1, "L", link("u")) as InlineEdit;
    expect(InlineRuns.serialize(bold.runs)).toBe("**a**[**L**](u)**b**");
    const empty = InlineRuns.insertLinkAt([], 0, "https://a.example/", link("https://a.example/")) as InlineEdit;
    expect(InlineRuns.serialize(empty.runs)).toBe("[https://a.example/](https://a.example/)");
    expect([empty.start, empty.end]).toEqual([0, 18]);
  });

  it("AT-IR-48 should keep a URL text taken off a link in a cell as text when written again from the DOM (literalUrls)", () => {
    const runs = plain("see https://a.example/x and https://b.example/");
    expect(InlineRuns.serialize(runs, { literalUrls: ["https://a.example/x"] })).toBe("see https\\://a.example/x and https://b.example/");
    expect(InlineRuns.serialize(runs)).toBe("see https://a.example/x and https://b.example/");
    // Why: Inside a link the text is the link's own.
    const linked = (InlineRuns.apply(runs, 0, 3, LINK("u")) as InlineEdit).runs;
    expect(InlineRuns.serialize(linked, { literalUrls: ["see"] })).toBe("[see](u) https://a.example/x and https://b.example/");
  });

  it("AT-IR-49 should give the run index and whether a link can go in, and insert it or refuse, around a line break, a code span and a link, in runIndexAt / canInsertLinkAt / insertLinkAt (owner ruling F-R1)", () => {
    const br: InlineRun = { type: "br", text: "", src: null, marks: { ...NONE } };
    const runs = [...plain("ab"), br, ...plain("cd")];
    expect(InlineRuns.runIndexAt(runs, 2, 1)).toBe(2); // Why: This offset is before the break.
    expect(InlineRuns.runIndexAt(runs, 3, 1)).toBe(3); // Why: After the break is the second line's start.
    expect(InlineRuns.runIndexAt(runs, 2, 0)).toBe(2);
    expect(InlineRuns.runIndexAt(runsOf("a `code` b"), 4)).toBe(-1); // Why: This offset is inside a code span.
    const linkedRuns = (InlineRuns.apply(plain("abcd"), 1, 3, LINK("u")) as InlineEdit).runs;
    expect(InlineRuns.canInsertLinkAt(linkedRuns, 2)).toBe(false); // Why: This offset is inside the link.
    expect(InlineRuns.canInsertLinkAt(linkedRuns, 1)).toBe(true); // Why: These offsets are at its edges.
    expect(InlineRuns.canInsertLinkAt(linkedRuns, 3)).toBe(true);
    expect(InlineRuns.canInsertLinkAt(linkedRuns, -1)).toBe(false);
    expect(InlineRuns.insertLinkAt(linkedRuns, 2, "L", link("v"))).toBeNull();
    expect(InlineRuns.insertLinkAt(plain("ab"), 1, "", link("v"))).toBeNull();
    const after = InlineRuns.insertLinkAt(runs, 3, "L", link("v")) as InlineEdit;
    expect(InlineRuns.serialize(after.runs, { isInTableCell: true })).toBe("ab<br>[L](v)cd");
    expect(InlineRuns.serialize((InlineRuns.insertLinkAt(plain("Hi!"), 3, "L", link("v")) as InlineEdit).runs)).toBe("Hi\\![L](v)");
  });

  it("AT-IR-50 should read a link whose text has \\[ \\] or a code span with a backslash as a link", () => {
    const runs = runsOf("a [x \\[1\\]](u) b");
    expect(runs.some((r) => r.type === "atom")).toBe(false);
    expect(visible(runs)).toBe("a x [1] b");
    expect(InlineRuns.serialize(runs)).toBe("a [x \\[1\\]](u) b");
    const bracket = runs.find((r) => r.text === "[") as InlineRun;
    expect([bracket.srcFrom, bracket.srcTo, bracket.src]).toEqual([5, 7, "\\["]); // Why: The source of the bracket is \[.
    const code = runsOf("[`a\\[b`](u)");
    expect(code.some((r) => r.type === "atom")).toBe(false);
    expect(visible(code)).toBe("a\\[b");
    expect(InlineRuns.serialize(code)).toBe("[`a\\[b`](u)");
  });

  it("AT-IR-54 should keep the marks of a bold punctuation mark right after italics as text, as GFM does", () => {
    const runs = runsOf("*i***.** x");
    expect(visible(runs)).toBe("i**.** x");
    expect(InlineRuns.serialize(runs)).toBe("*i***.** x");
    expect(visible(runsOf("_i_**.** x"))).toBe("i. x");
  });

  it("AT-IR-51 should escape the dot of every www. when a link comes off (also after a letter)", () => {
    expect(checked("[xwww.a.example](u)", 1, 2, UNLINK)).toBe("xwww\\.a.example");
    expect(render("xwww\\.a.example")).not.toContain("<a ");
  });

  it("AT-IR-52 should escape a raw bracket put inside a new link", () => {
    expect(checked("a b]c d", 2, 5, LINK("u"))).toBe("a [b\\]c](u) d");
  });

  it("AT-IR-53 should write a \"!\" right before a link as \\! (no image) for runs without source (a cell written from its DOM)", () => {
    const runs = (InlineRuns.apply(plain("Hi!ab"), 3, 5, LINK("u")) as InlineEdit).runs;
    expect(InlineRuns.serialize(runs)).toBe("Hi\\![ab](u)");
    expect(render(InlineRuns.serialize(runs))).not.toContain("<img");
    expect(InlineRuns.serialize(plain("Hi!ab"))).toBe("Hi!ab");
  });
});

describe("AT-IR-55..64 writeReadable: what the user typed into a cell (INV-67 (10), INV-72 (a-8), (d-4)-(d-8))", () => {
  const read = (source: string) => runsOf(source.replace(/\\\|/g, "|"), { ref: { href: "https://r.example", title: null } } as Links);
  /** Why: The inline lexer sees no cell, so a source that ends its cell too early reads well there and takes the place of the next cell in the table. */
  const readInTable = (source: string): InlineRun[] => {
    const [table] = app.lexer(`| a | b |\n| --- | --- |\n| ${source} | END |\n\n[ref]: https://r.example\n`) as unknown as Array<{ rows: Array<Array<{ text: string; tokens: DocumentToken[] }>> }>;
    expect(table.rows.map((row) => row.map(({ text }) => text).slice(1)), source).toEqual([["END"]]);
    return InlineRuns.fromTokens(table.rows[0][0].tokens, { colors: COLORS });
  };
  const written = (runs: InlineRun[]) => InlineRuns.writeReadable(runs, { isInTableCell: true }, read);
  const STRONG: InlineMarks = { ...NONE, strong: true };
  const EM: InlineMarks = { ...NONE, em: true };
  const DEL: InlineMarks = { ...NONE, del: true };
  const BOTH: InlineMarks = { ...NONE, strong: true, em: true };

  it.each([
    ["closing punctuation at the end of bold", [plain("\u3053"), plain("\u592a\u5b57\u300d", STRONG), plain("\u3067")], "\u3053**\u592a\u5b57**\u300d\u3067"],
    ["a space at the end of bold", [plain("a "), plain("bold ", STRONG), plain(" b")], "a **bold**  b"],
    ["opening punctuation at the start of bold", [plain("\u3053"), plain("\u300c\u592a\u5b57", STRONG), plain("\u3067")], "\u3053\u300c**\u592a\u5b57**\u3067"],
    ["punctuation at the end of italics", [plain("\u659c\u4f53\u3002", EM), plain("\u3067")], "*\u659c\u4f53*\u3002\u3067"],
    ["a space at the end of a strikethrough", [plain("\u6d88 ", DEL), plain("\u3067")], "~~\u6d88~~ \u3067"],
    ["punctuation at the end of a strikethrough", [plain("\u6d88\u300d", DEL), plain("\u3067")], "~~\u6d88~~\u300d\u3067"],
    ["punctuation that keeps the marker working", [plain("a "), plain("bold,", STRONG), plain(" b")], "a **bold,** b"],
  ])("AT-IR-55 should keep the format on the text and put %s outside where the marker would not work", (_place, parts, expected) => {
    expect(written(parts.flat())).toBe(expected);
  });

  it("AT-IR-56 should write a URL that the user typed without backslashes, and keep it as text when what follows would go into the link", () => {
    expect(written(plain("https://a.example/?a=1&b=2 x*y"))).toBe("https://a.example/?a=1&b=2 x\\*y");
    expect(written(plain("https://a.example/?a=1&b=2", STRONG))).toBe("**https://a.example/?a=1&b=2**");
    expect(written(plain("https://a.example/?a=1|2"))).toBe("https://a.example/?a=1\\|2");
    expect(render(written(plain("www.a.example/~b<c")))).toBe("www.a.example/~b&lt;c");
    expect(written(plain("https://a.example/?a&amp;b"))).toBe("https://a.example/?a&amp;b");
    // Why: What is no URL for marked stays text, and the URL beside it stays a link.
    expect(written(plain("https://a.example/?a&b https://*x*"))).toBe("https://a.example/?a&b https\\://\\*x\\*");
  });

  // Why: The letters, the brackets and the marks of Markdown in every order, with formats that overlap by a part, are more than examples can hold; the seed is fixed, so each run sees the same cells.
  it("AT-IR-57 should let marked read every typed character of 3,000 random cells, and no format that the cell does not show", () => {
    const letters = [..."\u65e5\u672c\u8a9eab1 \u3001\u3002\u300c\u300d()!?*_~[]<>&$|\\`.:", "https://a.example/?a=1&b=2", "www.a.example/~b"];
    let seed = 1;
    const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const looks = [NONE, NONE, STRONG, EM, DEL, BOTH, { ...NONE, color: BLUE }];
    const shown = (runs: InlineRun[]) => runs.filter((run) => !InlineRuns.isBlank(run)).map(({ text, marks }) => ({ text, marks }));
    for (const _ of Array(3000)) {
      const runs = Array.from({ length: 1 + below(6) }, () => plain(letters[below(letters.length)] + letters[below(letters.length)], looks[below(looks.length)])).flat();
      const source = written(runs);
      const now = shown(readInTable(source));
      const cell = shown(runs);
      expect(now.map(({ text }) => text).join(""), source).toBe(cell.map(({ text }) => text).join(""));
      const gained = now.filter(({ marks }, k) => (["strong", "em", "del"] as const).some((kind) => marks[kind] && !cell[k].marks[kind]));
      expect(gained, source).toEqual([]);
    }
  });

  /** Why: A cell's DOM gives runs without a source, one for each character. */
  const opened = (source: string): InlineRun[] => read(source).map((run) => ({ ...run, src: null }));
  const URL_X = "https://a.example/x";
  /** Why: The app takes only a URL that marked reads whole. */
  const isLinkableUrl = (text: string) => /^https?:\S+$/.test(text) && [text, `<${text}>`].every((source) => lexInline(source).length === 1);
  const inCell = (runs: InlineRun[]) => InlineRuns.writeReadable(runs, { isInTableCell: true, isLinkableUrl }, read);

  it.each([
    ["a mark of Markdown behind it", [opened(URL_X), plain("* b")], `<${URL_X}>\\* b`],
    ["brackets behind it", [opened(URL_X), plain("[1]")], `<${URL_X}>\\[1\\]`],
    ["punctuation of Japanese behind it", [opened(URL_X), plain("\uff08A&B\uff09")], `<${URL_X}>\uff08A\\&B\uff09`],
    ["a letter behind it, which would go into the link unseen", [opened(URL_X), plain("\u8a9e")], `<${URL_X}>\u8a9e`],
    ["a tag's start behind it, where marked ends the URL", [opened(URL_X), plain("<b")], `<${URL_X}>\\<b`],
    ["a URL without a scheme, which <...> does not make a link", [opened("www.a.example/x"), plain("*")], "[www.a.example/x](http://www.a.example/x)\\*"],
    ["a URL without a scheme that <...> makes a mail address", [opened("www.a.example/~u!a@b.example"), plain("*")], "[www.a.example/\\~u!a@b.example](http://www.a.example/~u!a@b.example)\\*"],
    ["a letter before a mail address", [plain("b"), opened("a@b.example")], "b<a@b.example>"],
    ["an escaped pipe before it, and one in it", [plain("|"), opened("https://a.example/a\\|b"), plain("*")], "\\|<https://a.example/a\\|b>\\*"],
    ["two of them, one with nothing beside it", [opened(URL_X), plain("* "), opened(URL_X), plain(" c")], `<${URL_X}>\\* ${URL_X} c`],
    ["bold text behind the mark, which stays bold", [opened(URL_X), plain("* "), plain("b", STRONG)], `<${URL_X}>\\* **b**`],
    ["punctuation that leaves the italics before it", [plain("\u659c-", EM), opened("www.a.example/x")], "*\u659c*-[www.a.example/x](http://www.a.example/x)"],
    ["a space behind it", [opened(URL_X), plain(" *b")], `${URL_X} \\*b`],
    ["what marked reads as an entity elsewhere in it", [opened(`${URL_X}?a&amp;b`).flatMap((run) => Array.from(run.text).map((text) => ({ ...run, text }))), plain(" **")], `${URL_X}?a&amp;b \\*\\*`],
  ])("AT-IR-58 should keep the link of a URL that was there, with %s", (_name, parts, expected) => {
    expect(inCell(parts.flat())).toBe(expected);
    readInTable(expected);
  });

  it.each([
    ["a URL without a scheme that has marks of Markdown, with nothing beside it", [opened("www.a.example/~b?a&c"), plain(" *")], "www.a.example/~b?a&c \\*"],
    ["a URL that was there behind a typed one that marked cannot read as it is", [plain("https://b.example/c<b>"), opened("www.a.example/~u?a&b")], "https\\://b.example/c\\<b>[www.a.example/\\~u?a\\&b](http://www.a.example/~u?a&b)"],
    ["a URL that was there before a word with another typed one", [opened("https://a.example/?a&b"), plain('"q"$x$https://a.example/x<!-- x -->')], '<https://a.example/?a&b>"q"\\$x\\$https\\://a.example/x\\<!-- x -->'],
    ["a [text] before a link", [opened("[ref]"), opened("[t](u)")], "[ref][][t](u)"],
    ["a [text] before a round bracket that makes an address", [opened("[ref]"), plain("(x)")], "[ref][](x)"],
    ["two of them side by side, before a link", [opened("[ref]"), opened("[ref]"), opened("[t](u)")], "[ref][][ref][][t](u)"],
    ["a [text] before a URL that needs a form of its own", [opened("[ref]"), opened("www.a.example"), plain("*")], "[ref][][www.a.example](http://www.a.example)\\*"],
    ["a [text] with other text behind it", [opened("[ref]"), plain("x (y)")], "[ref]x (y)"],
  ])("AT-IR-58b should keep %s", (_name, parts, expected) => {
    expect(inCell(parts.flat())).toBe(expected);
    expect(visible(readInTable(expected))).toBe(visible(parts.flat()));
  });

  it("AT-IR-58c should show what the user typed into the text of a URL without a scheme", () => {
    const [first] = opened("www.a.example/x");
    const source = inCell(plain("www.a.example/&lt;x", { ...NONE, link: first.marks.link }));
    expect(visible(readInTable(source))).toBe("www.a.example/&lt;x");
    expect(render(source)).toBe('<a href="http://www.a.example/x">www.a.example/&amp;lt;x</a>');
  });

  it.each([
    ["one backslash", "a\\|b", "a\\\\\\|b"],
    ["three backslashes", "\\\\\\|", "\\\\\\\\\\\\\\|"],
    ["two backslashes, which a cell can hold", "a\\\\|b", "`a\\\\\\|b`"],
    ["a backslash elsewhere", "a\\b|c", "`a\\b\\|c`"],
  ])("AT-IR-64 should write code with %s before a pipe so that the cell does not end there", (_name, text, expected) => {
    const code: InlineRun = { type: "code", text, src: null, marks: { ...NONE } };
    expect(inCell([code])).toBe(expected);
    expect(visible(readInTable(expected))).toBe(text);
    const [half, rest] = [text.slice(0, text.indexOf("|")), text.slice(text.indexOf("|"))];
    expect(inCell([{ ...code, text: half }, { ...code, text: rest }])).toBe(expected);
  });

  it("AT-IR-59 should write code spans that came to stand side by side as one, and those of other formats as two", () => {
    expect(inCell([...opened("`a`"), ...opened("`b`"), ...plain("c")])).toBe("`ab`c");
    expect(inCell([...opened("**`a`**"), ...opened("`b`")])).toBe("**`a`**`b`");
    expect(applied("**`a`**`b`", 0, 1, { kind: "strong" })).toBe("`ab`");
  });

  it("AT-IR-60 should keep a strikethrough on the text between two marks of punctuation", () => {
    expect(written([plain("\u65e5"), plain("\uff08\u6728\uff09", DEL), plain("\u62c5")].flat())).toBe("\u65e5\uff08~~\u6728~~\uff09\u62c5");
  });

  it("AT-IR-60b should keep the format before bold punctuation that cannot be bold", () => {
    expect(written([plain("a", EM), plain("\u65e5"), plain("\u300d", { ...STRONG, del: true })].flat())).toBe("*a*\u65e5\u300d");
  });

  it.each([
    ["ends a link of a URL", "https://a.example/a\\", "https://a.example/a\\", true],
    ["stands in a URL", "https://a.example/a\\b&c", "https://a.example/a\\b&c", true],
    ["stands before a pipe in a URL, where it would end the cell", "https://a.example/a\\|b", "https\\://a.example/a\\\\\\|b", false],
  ])("AT-IR-61a should keep a backslash that %s", (_name, typed, expected, isLink) => {
    const source = inCell(plain(typed));
    expect(source).toBe(expected);
    const [table] = app.lexer(`| a | b |\n| --- | --- |\n| ${source} | END |\n`) as unknown as Array<{ rows: Array<Array<{ text: string; tokens: Array<{ type: string }> }>> }>;
    expect(table.rows[0][1].text).toBe("END");
    expect(table.rows[0][0].tokens[0].type === "link").toBe(isLink);
  });

  it("AT-IR-61b should write an edited URL with its address apart when a backslash before a pipe came into it", () => {
    const [first] = opened(URL_X);
    const edited = plain(`${URL_X}\\|b`, { ...NONE, link: first.marks.link });
    expect(inCell(edited)).toBe(`[${URL_X}\\\\\\|b](${URL_X})`);
  });

  it("AT-IR-62a should read a long cell only a few times, each part of it alone, and take the rest of the formats off at once when they overlap without a gap", () => {
    const overlap = [plain("\u306a\u4f1a\u8b70", STRONG), plain("\u306e", BOTH), plain("\u8cc7\u6599", EM)].flat();
    let length = 0;
    const count = (runs: InlineRun[]) => {
      length = 0;
      const source = InlineRuns.writeReadable(runs, { isInTableCell: true }, (text) => {
        length += text.length;
        return read(text);
      });
      expect(visible(read(source))).toBe(visible(runs));
      return { source, length };
    };
    const apart = Array.from({ length: 200 }, () => [plain("\u91cd\u8981"), overlap, plain("\u3067\u3059")].flat()).flat();
    const parted = count(apart);
    // Why: Read whole each time, the cell would take some thousand times its length.
    expect(parted.length).toBeLessThan(parted.source.length * 40);
    expect(parted.source.match(/\*\*/g)).toHaveLength(400);
    const gapless = Array.from({ length: 250 }, () => overlap).flat();
    const joined = count(gapless);
    expect(joined.length).toBeLessThan(1500000);
    expect(joined.source).toMatch(/^\*\*/);
  });

  // Why: The bold around the whole cell makes it one part, and each piece of italics that starts or ends beside punctuation needs some readings.
  it.each([
    ["a short cell", { cells: 10, repeats: 3, pieces: 15, share: 0.9 }],
    ["a long cell, over the limit of the readings", { cells: 2, repeats: 60, pieces: 120, share: 0.95 }],
  ])("AT-IR-62d should take only the formats off that stand in the way when bold covers the whole of %s", (_name, { cells, repeats, pieces, share }) => {
    const text = "\u4eca\u65e5\u306f\u300c\u91cd\u8981\u306a\u4f1a\u8b70\u300d\u304c\u3042\u308a\u307e\u3059\u3002\u4fa1\u683c\u306f1,200\u5186\uff08\u7a0e\u8fbc\uff09\u3067\u3059\u3002";
    let seed = 5;
    const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const totals = { kept: 0, had: 0 };
    for (const _ of Array(cells)) {
      const runs = plain(text.repeat(repeats), STRONG);
      for (const _italics of Array(pieces)) {
        const from = below(runs.length);
        for (const run of runs.slice(from, from + 1 + below(8))) run.marks.em = true;
      }
      const again = readInTable(inCell(runs));
      expect(visible(again)).toBe(visible(runs));
      const isLetter = ({ text: ch }: InlineRun) => /[\p{L}\p{N}]/u.test(ch);
      totals.had += runs.filter(isLetter).length;
      totals.kept += again.filter((run) => isLetter(run) && run.marks.strong).length;
    }
    expect(totals.kept / totals.had).toBeGreaterThan(share);
  });

  it("AT-IR-62b should keep the formats of a long cell where many URLs take in the bold text beside them", () => {
    const one = [plain("https://a.example/x"), plain("b", STRONG), plain(" "), plain("c", STRONG), plain(" ")].flat();
    const source = written(Array.from({ length: 30 }, () => one).flat());
    expect(source.match(/\*\*c\*\*/g)).toHaveLength(30);
    expect(render(source)).not.toContain("*");
  });

  it("AT-IR-62c should take every format off when marked still reads the runs otherwise without the formats from the wrong place on", () => {
    const runs = [plain("a", STRONG), plain(" x "), plain("y", DEL), plain(" z "), plain("b", EM)].flat();
    const readsNoMarker = (source: string) => (source.includes("*") ? runs.slice(0, -1) : read(source));
    expect(InlineRuns.serialize(InlineRuns._withoutFormatsFrom(runs, runs.length - 1, {}, readsNoMarker))).toBe("a x y z b");
    expect(InlineRuns.serialize(InlineRuns._withoutFormatsFrom(runs, runs.length - 1, {}, read))).toBe("**a** x y z b");
  });

  // Why: The cells of AT-IR-57 hold no link that was there before, and the link of such a URL must also keep its own text and address.
  it("AT-IR-63 should let marked read every character and every link of 2,000 random cells that the user edited", () => {
    const pieces = [URL_X, "https://a.example/?a=1&b=2", "www.a.example/~b", "a@b.example", "<https://a.example/a_b>", "[t](u)", "https://a.example/a\\b", "`a`", "**\u592a\u5b57**", "~~\u6d88~~", " ", "\u3067\u3059", "\u3002", "[ref]", "[t][ref]", "`a\\|b`", "www.a.example/~u"];
    const typed = [..."*_~`[]()<>&|\\$!\u3002\uff08\uff09\u8a9ea1 /:.@", "\uff08A&B\uff09", "[1]", "https://b.example/?a&b", "\\|"];
    let seed = 7;
    const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const groupsOf = (runs: InlineRun[]) => InlineRuns._groupsOf(runs, 0, runs.length, (a, b) => a.marks.link === b.marks.link).filter(({ from }) => runs[from].marks.link);
    const linksIn = (runs: InlineRun[]) => groupsOf(runs).map(({ from, to }) => `${visible(runs.slice(from, to))} ${runs[from].marks.link?.href}`);
    for (const _ of Array(2000)) {
      const cell = opened(Array.from({ length: 1 + below(4) }, () => pieces[below(pieces.length)]).join(""));
      for (const _edit of Array(1 + below(2))) {
        const at = below(cell.length + 1);
        const code = cell[at];
        if (code?.type === "code") {
          cell[at] = { ...code, text: `${code.text}${typed[below(typed.length)].trim()}|c` };
          continue;
        }
        const link = cell[at - 1]?.marks.link === cell[at]?.marks.link ? cell[at]?.marks.link : null;
        // Why: A URL whose own text is edited gets a new address, which is another rule (INV-72 (a)).
        if (!link) cell.splice(at, 0, ...plain(typed[below(typed.length)], { ...(cell[at - 1]?.marks ?? NONE), link: null }));
      }
      const source = inCell(cell);
      const again = readInTable(source);
      const trimmed = (runs: InlineRun[]) => visible(runs).trim();
      expect(trimmed(again), source).toBe(trimmed(cell));
      const now = linksIn(again);
      expect(linksIn(cell).filter((link) => !now.includes(link)), source).toEqual([]);
    }
  });
});

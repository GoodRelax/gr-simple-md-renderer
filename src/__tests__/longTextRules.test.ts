import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Lexer, Marked } from "marked";
import markedKatex from "marked-katex-extension";
import { CONFIG } from "../js/config.ts";
import { BLOCK_SETS, INLINE_SETS, useLongTextRules } from "../js/longTextRules.ts";
import { createNestingLimiter } from "../js/nestingLimit.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { listFixtures, loadFixtureLf, loadSampleLf } from "./helpers/samples.ts";
import type { EditStack } from "./helpers/editStack.ts";
import { takeRuns } from "../js/patternRuns.ts";

// Spec: INV-136, 5.13.2.

const ROOT = resolve(import.meta.dirname, "../..");
const LONG = 10 * 1024 * 1024; // Why: marked alone fails from about 8 million characters on (4 million in brackets), in Node and in Chromium.
const SLOW_MS = 30000; // Why: jsdom and a loaded PC take some seconds for texts of this length.

const { block, inline } = Lexer.rules;
const own = { block: { ...block.gfm }, inline: { ...inline.gfm } }; // Summary: The value shall hold marked's own patterns, taken before the first call of useLongTextRules.

/** Summary: The function shall run read with marked's own patterns, and put the product's back. */
function withOwnRules<T>(read: () => T): T {
  const product = { block: { ...block.gfm }, inline: { ...inline.gfm } };
  Object.assign(block.gfm, own.block);
  Object.assign(inline.gfm, own.inline);
  try {
    return read();
  } finally {
    Object.assign(block.gfm, product.block);
    Object.assign(inline.gfm, product.inline);
  }
}

function makeMarked() {
  const marked = new Marked();
  marked.use(markedKatex({ throwOnError: false }));
  marked.use(createNestingLimiter(CONFIG.nesting));
  return marked;
}

const base64 = (length: number) => "iVBORw0KGgoAAAANSUhEUg+/".repeat(Math.ceil(length / 24)).slice(0, length);
const picture = (length = LONG) => `![x](data:image/png;base64,${base64(length)})`;

const LONG_TEXTS: [string, string, string][] = [
  ["a picture", picture(), "<img "],
  ["a picture whose address is in angle brackets", `![x](<data:image/png;base64,${base64(LONG)}>)`, "<img "],
  ["a picture with a title", `![x](u "${base64(LONG)}")`, "<img "],
  ["a picture between words", `some *text* ${picture()} and more`, "<img "],
  ["a picture in a link", `[${picture()}](u)`, "<img "],
  ["a picture in emphasis", `*a ${picture()} b*`, "<img "],
  ["a picture in a heading", `# ${picture()}`, "<img "],
  ["a picture in a quote", `> ${picture()}`, "<img "],
  ["a picture in a list", `- ${picture()}`, "<img "],
  ["a picture in a table cell", `| a | b |\n| - | - |\n| ${picture()} | c |`, "<img "],
  ["a picture by reference", `![x][p]\n\n[p]: data:image/png;base64,${base64(LONG)}`, "<img "],
  ["a picture on the line after a definition", `[p]: u\n${picture()}`, "<img "],
  ["a picture by reference whose address is in angle brackets", `![x][p]\n\n[p]: <data:image/png;base64,${base64(LONG)}>`, "<img "],
  ["a picture by reference with a long title", `![x][p]\n\n[p]: u '${base64(LONG)}'`, "<img "],
  ["a picture after a dollar sign", `$5 ${picture()}`, "<img "],
  ["a picture as HTML between words", `a <img src="data:image/png;base64,${base64(LONG)}"> b`, "<img "],
  ["many pictures in one paragraph", `${picture(LONG / 20)} `.repeat(20), "<img "],
  ["a link", `[x](https://e.com/${base64(LONG)})`, "<a "],
  ["the text of a link", `[${base64(LONG)}](u)`, "<a "],
  ["the text of a reference link", `[${base64(LONG)}][p]\n\n[p]: u`, "<a "],
  ["text in brackets", `[${base64(LONG)}] b`, "<p>["],
  ["an address without a closing bracket", `[x](${base64(LONG)}`, "<p>[x]("],
  ["a code span", `\`${base64(LONG)}\``, "<code>"],
  ["one line without a space", base64(LONG), "<p>iVBOR"],
  ["one paragraph of many lines", "word word word\n".repeat(LONG / 15), "<p>word"],
];

let s: EditStack | null = null;
afterEach(() => {
  s?.teardown();
  s = null;
  vi.restoreAllMocks();
});

describe("AT-LTX a very long text (INV-136)", () => {
  it.each(LONG_TEXTS)("AT-LTX-01 should read and draw %s of 10 MB, and the paragraph after it too", (_name, text, start) => {
    useLongTextRules();
    const marked = makeMarked();
    const body = `# Head\n\n${text}\n\nafter *it*\n`;
    const tokens = marked.lexer(body);
    expect(tokens.map((t) => t.raw).join("") === body).toBe(true);
    const html = marked.parser(tokens);
    expect(html.length).toBeGreaterThan(LONG);
    expect(html.includes(start)).toBe(true);
    expect(html.slice(-24)).toBe("<p>after <em>it</em></p>\n".slice(-24));
  }, SLOW_MS);

  it("AT-LTX-02 should take such a picture too in the inline reading alone (a table cell, the runs of a block)", () => {
    useLongTextRules();
    const renderer = new MarkdownRenderer(document.createElement("div"), new MarkedParser(makeMarked()), null, new DompurifyDocumentSanitizer());
    const text = `a ${picture()} b`;
    const tokens = renderer.lexInline(text);
    expect(tokens.map((t) => t.type)).toEqual(["text", "image", "text"]);
    expect(tokens.map((t) => t.raw).join("") === text).toBe(true);
  }, SLOW_MS);

  it("AT-LTX-03 should draw a document with such a picture by blocks, and keep the text over an edit, its undo and an edit of the picture's own block", async () => {
    const failed = vi.spyOn(console, "error");
    const body = `# Head\n\n${picture()}\n\nafter\n`;
    s = await setupEdit(body);
    const model = () => s?.drawing.body.getModel() as MarkdownBlockModel;
    expect(model().isWholeDocument).toBe(false);
    expect(model().toBody() === body).toBe(true);
    expect(s.preview.querySelectorAll("img")).toHaveLength(1);
    await s.drawing.editing.commitBlock(s.block((b) => b.raw.startsWith("after")).block.id, "after *it*");
    await flush();
    expect(s.preview.querySelector(".md-block:last-child em")?.textContent).toBe("it");
    await s.drawing.editing.commitBlock(s.block((b) => b.raw.startsWith("![x]")).block.id, `${picture()} *more*`);
    await flush();
    expect(s.preview.querySelectorAll("img")).toHaveLength(1);
    expect(s.preview.querySelectorAll("em")).toHaveLength(2);
    expect(model().toBody() === `# Head\n\n${picture()} *more*\n\nafter *it*\n`).toBe(true);
    await s.drawing.editing.undoLastCommit();
    await s.drawing.editing.undoLastCommit();
    await flush();
    expect(model().toBody() === body).toBe(true);
    expect(s.preview.querySelectorAll("em")).toHaveLength(0);
    expect(failed).not.toHaveBeenCalled();
  }, SLOW_MS);

  it("AT-LTX-04 should give marked the patterns in MarkedParser.create before it reads any text", () => {
    const parser = readFileSync(resolve(ROOT, "src/js/classes/MarkedParser.ts"), "utf8");
    expect(parser.indexOf("useLongTextRules();")).toBeGreaterThan(0);
    expect(parser.indexOf("useLongTextRules();")).toBeLessThan(parser.indexOf("return new MarkedParser(marked);"));
    expect(readFileSync(resolve(ROOT, "src/js/main.ts"), "utf8")).toContain("MarkedParser.create(");
  });
});

describe("AT-LTX a usual document is as before (INV-136)", () => {
  const RULES = [
    ...Object.entries(BLOCK_SETS).map(([name, sets]) => ({ name, rule: own.block[name as keyof typeof BLOCK_SETS], sets })),
    ...Object.entries(INLINE_SETS).map(([name, sets]) => ({ name, rule: own.inline[name as keyof typeof INLINE_SETS], sets })),
  ];

  // Why: A marked update that writes a pattern in another way would leave it as it is without a word, so each set has to be found.
  it.each(RULES)("AT-LTX-05 should give marked's pattern $name a choice for each set, and change nothing on a second pass", ({ rule, sets }) => {
    for (const set of sets) expect([set, takeRuns(rule, [set]).source === rule.source]).toEqual([set, false]);
    const once = takeRuns(rule, sets);
    expect(once.flags).toBe(rule.flags);
    expect(takeRuns(once, sets).source).toBe(once.source);
  });

  const read = (text: string) => {
    const tokens = makeMarked().lexer(text);
    return JSON.stringify([tokens, tokens.links]);
  };
  const matches = (rule: RegExp, text: string) => JSON.stringify([...text.matchAll(new RegExp(rule.source, rule.flags.includes("g") ? rule.flags : `${rule.flags}g`))].map((m) => [m.index, ...m]));
  const DOCS: [string, string][] = [
    ...["sample-data.md", "sample-data-2.md"].map((n): [string, string] => [n, loadSampleLf(n)]),
    ...listFixtures().map((n): [string, string] => [n, loadFixtureLf(n)]),
    ...["README.md", "CHANGELOG.md", "spec/grsmd_launcher_spec_en.md", "spec/upstream_review_standards_ja.md"].map(
      (n): [string, string] => [n, readFileSync(resolve(ROOT, n), "utf8").replace(/\r\n?/g, "\n")],
    ),
  ];

  it.each(DOCS)("AT-LTX-06 should give for %s the same tokens and links as with marked's own patterns", (_name, text) => {
    useLongTextRules();
    expect(read(text) === withOwnRules(() => read(text))).toBe(true);
  });

  it("AT-LTX-07 should give the same matches of each pattern, and the same tokens and links, for 5,000 made texts of every mark", () => {
    useLongTextRules();
    const PARTS = ["a", "b c", " ", "\n", "\n", "\n\n", "\\", "\\\\", "\\]", "\\)", "[", "[", "]", "]", "(", "(", ")", ")", "](", "][", "]: ", "`", "``", "\"", "'", "<", ">", "!", "*", "_", "~", "\n===\n", "\n---\n", "|", "\n|-|\n", "\n| a | b |\n", "\n|-|-|\n", "<a b=\"c\">", "\r\n", "# ", "> ", "- ", "    ", "\u2028", "\u{1F600}", "$"];
    let seed = 20261223;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    const different: string[] = [];
    for (let i = 0; i < 5000; i++) {
      let text = "";
      for (let k = 1 + next(30); k > 0; k--) text += PARTS[next(PARTS.length)];
      for (const { name, rule, sets } of RULES) if (matches(rule, text) !== matches(takeRuns(rule, sets), text)) different.push(`${name}: ${text}`);
      if (read(text) !== withOwnRules(() => read(text))) different.push(text);
    }
    expect(different).toEqual([]);
  }, SLOW_MS);

  // Why: marked's pattern reflinkSearch takes at most 999 characters or escapes of a label, and that count has to stay one by one.
  it.each([[998], [999], [1000], [1001]])("AT-LTX-08 should give the same matches of each pattern, and the same tokens and links, for a reference label of %i characters or escapes", (length) => {
    useLongTextRules();
    for (const label of ["a".repeat(length), "\\]".repeat(length), `${"a".repeat(length - 1)}\\]`]) {
      const text = `*a [x][${label}] b* and *c [${label}] d* and *e ![${label}][] f*\n\n[${label}]: u "t"\n`;
      for (const { name, rule, sets } of RULES) expect([name, matches(rule, text) === matches(takeRuns(rule, sets), text)]).toEqual([name, true]);
      expect(read(text) === withOwnRules(() => read(text))).toBe(true);
    }
  });
});

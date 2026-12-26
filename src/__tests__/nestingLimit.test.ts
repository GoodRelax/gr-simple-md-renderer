import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../js/utils.ts", async () => {
  const actual = await vi.importActual("../js/utils.ts");
  return {
    ...actual,
    applyTheme: vi.fn(),
    showToast: vi.fn(),
    waitForDOMStability: vi.fn().mockResolvedValue(true),
  };
});
vi.mock("../js/classes/ModalController.ts", () => ({
  default: { setupModal: vi.fn(), show: vi.fn(), hide: vi.fn() },
}));

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Marked, Tokenizer } from "marked";
import markedKatex from "marked-katex-extension";
import { mathExtension } from "./helpers/math.ts";
import katex from "katex";
import { CONFIG } from "../js/config.ts";
import { createNestingLimiter } from "../js/nestingLimit.ts";
import { KATEX_OPTIONS, lazyMath } from "../js/lazyMath.ts";
import { spellWordsOf } from "../js/spellWords.ts";
import DompurifyDocumentSanitizer from "../js/classes/DompurifyDocumentSanitizer.ts";
import MarkdownRenderer from "../js/classes/MarkdownRenderer.ts";
import MarkedParser from "../js/classes/MarkedParser.ts";
import MarkdownBlockModel from "../js/classes/MarkdownBlockModel.ts";
import { setupEdit, flush } from "./helpers/editStack.ts";
import { setupApp, dropEvent, settle } from "./helpers/appStack.ts";
import { tap, pointer, keydown } from "./helpers/editDom.ts";
import { listFixtures, loadFixtureLf, loadSampleLf } from "./helpers/samples.ts";
import type { TokensList } from "marked";
import type { EditStack } from "./helpers/editStack.ts";
import type { TestApp } from "./helpers/appStack.ts";

// Spec: INV-122, INV-123, 5.13.1.

const MAX = CONFIG.nesting.maxLevels;
const MANY = 5000; // Why: marked alone fails from about 2,000 levels (Chromium) or 3,000 (Node) on; jsdom is slow with longer lines.
const SLOW_MS = 30000; // Why: jsdom sanitizes 200 nested levels slowly, and more so on a loaded machine.
const ROOT = resolve(import.meta.dirname, "../..");

/** Summary: The function shall return the marked of the product, or with null the one before the limit. */
function makeMarked(limits: typeof CONFIG.nesting | null = CONFIG.nesting) {
  const marked = new Marked();
  marked.use(mathExtension());
  if (limits) marked.use(createNestingLimiter(limits));
  return marked;
}

const count = (html: string, tag: string) => html.split(`<${tag}>`).length - 1;

/** Summary: The function shall return a quote in which each group of linesEach lines has one quote mark fewer than the group before. */
const fallingQuote = (levels: number, linesEach = 1, line = "a") =>
  Array.from({ length: levels * linesEach }, (_, i) => `${">".repeat(levels - Math.floor(i / linesEach))} ${line}${i}`).join("\n") + "\nend";

const DEEP: [string, string, string, number][] = [
  ["quote marks", "> ".repeat(50000), "blockquote", MAX],
  ["quote marks without spaces", ">".repeat(MANY), "blockquote", MAX],
  ["bullets", "- ".repeat(MANY), "ul", MAX],
  ["numbers", "1. ".repeat(MANY), "ol", MAX],
  ["quotes and bullets", "> - ".repeat(MANY / 2), "blockquote", MAX / 2],
];

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(window, "confirm").mockReturnValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AT-NST a line of very many marks (INV-122)", () => {
  let s: EditStack;
  afterEach(() => {
    s?.teardown();
    s = null as unknown as EditStack;
  });

  it.each(DEEP)("AT-NST-01 should draw a document with a line of very many %s, with the first levels nested, the rest as text and the other blocks as usual", async (_name, marks, tag, levels) => {
    const body = `# Head\n\n${marks}deep\n\nafter *it*\n`;
    s = await setupEdit(body);
    const model = s.drawing.body.getModel() as MarkdownBlockModel;
    expect(model.isWholeDocument).toBe(false);
    expect(model.toBody()).toBe(body);
    expect(s.preview.innerHTML).not.toContain("Reading this Markdown failed");
    expect(s.preview.querySelectorAll(tag)).toHaveLength(levels);
    expect(s.preview.textContent).toContain(`${marks.slice(-20)}deep`);
    expect(s.preview.querySelector("h1")?.textContent).toBe("Head");
    expect(s.preview.querySelector(".md-block:last-child em")?.textContent).toBe("it");
  }, SLOW_MS);

  it("AT-NST-02 should keep the limit exact: 200 marks nest 200 levels with no mark left, and the 201st mark is text", () => {
    const marked = makeMarked();
    for (const [levels, left] of [[MAX - 1, 0], [MAX, 0], [MAX + 1, 1]]) {
      const quote = marked.parse(`${"> ".repeat(levels)}x`) as string;
      expect([levels, count(quote, "blockquote"), quote.split("&gt;").length - 1]).toEqual([levels, levels - left, left]);
      const list = marked.parse(`${"- ".repeat(levels)}x`) as string;
      expect([levels, count(list, "ul"), list.includes("- x")]).toEqual([levels, levels - left, left > 0]);
      const em = marked.parse(`${"*a ".repeat(levels)}${"b*".repeat(levels)}`) as string;
      expect([levels, count(em, "em"), em.split("*").length - 1]).toEqual([levels, levels - left, left * 2]);
    }
  });

  it.each([
    ["em", "*a ".repeat(4000) + "b*".repeat(4000), "em", MAX],
    ["strong", "**a ".repeat(4000) + "b**".repeat(4000), "strong", MAX],
    ["del", "~~a ".repeat(4000) + "b~~".repeat(4000), "del", MAX],
    ["em in link text", "[*a ".repeat(4000) + "x" + "b*](u)".repeat(4000), "em", null],
    ["a run of stars", "*".repeat(8000) + "a" + "*".repeat(8000), "strong", null],
  ])("AT-NST-03 should draw a paragraph of very many nested spans (%s)", (_name, text, tag, levels) => {
    const renderer = new MarkdownRenderer(document.createElement("div"), new MarkedParser(makeMarked()), null, new DompurifyDocumentSanitizer());
    for (const result of [renderer.blockHtml(text), renderer.documentHtml(text)]) {
      expect(result.error).toBeNull();
      const shown = count(result.html, tag);
      if (levels === null) expect(shown).toBeLessThanOrEqual(MAX);
      else expect(shown).toBe(levels);
    }
    expect(renderer.inlineHtml(text)).not.toBe("");
    expect(console.error).not.toHaveBeenCalled(); // Why: inlineHtml logs a failure and shows the source.
    const raws = renderer.lexInline(text).map((t) => t.raw).join("");
    expect(raws).toBe(text);
  }, SLOW_MS);

  it.each(DEEP)("AT-NST-04 should draw that block again and keep the text on an edit that puts in a line of very many %s", async (_name, marks, tag, levels) => {
    s = await setupEdit("first\n\nsecond\n\nthird\n");
    const firstEl = s.block((b) => b.raw.startsWith("first")).el;
    const { block } = s.block((b) => b.raw.startsWith("second"));
    await s.drawing.editing.commitBlock(block.id, `${marks}deep`);
    await flush();
    const model = s.drawing.body.getModel() as MarkdownBlockModel;
    expect(model.toBody()).toBe(`first\n\n${marks}deep\n\nthird\n`);
    expect(model.isWholeDocument).toBe(false);
    expect(s.block((b) => b.raw.startsWith("first")).el).toBe(firstEl);
    expect(s.preview.querySelectorAll(tag)).toHaveLength(levels);
    expect(s.preview.textContent).toContain("third");
  }, SLOW_MS);

  it.each([
    ["quote", "> ".repeat(MANY)],
    ["list", "- ".repeat(MANY)],
  ])("AT-NST-05 should open the block editor, take a key and commit such a %s, changing only the typed text", async (_name, marks) => {
    const raw = `${marks}deep`;
    s = await setupEdit(`first\n\n${raw}\n\nlast\n`);
    tap(s.block((b) => b.raw === raw).el.firstElementChild as HTMLElement);
    const ta = s.editor();
    expect(ta.value).toBe(raw);
    ta.setSelectionRange(raw.length, raw.length);
    keydown(ta, "Enter");
    expect(ta.value.startsWith(raw)).toBe(true);
    ta.value = `${raw}er`;
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    pointer(document.body, "pointerdown");
    await flush();
    expect((s.drawing.body.getModel() as MarkdownBlockModel).toBody()).toBe(`first\n\n${raw}er\n\nlast\n`);
    expect(s.preview.textContent).toContain("last");
  }, SLOW_MS);

  it("AT-NST-06 should make Find, Index and the spelling words work in a document with such a line", async () => {
    Element.prototype.scrollIntoView = vi.fn();
    Range.prototype.getBoundingClientRect = () => ({ top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }) as DOMRect;
    Range.prototype.getClientRects = () => [{}] as unknown as DOMRectList;
    const app: TestApp = await setupApp({ withSearch: true, withIndex: true });
    const body = `# One\n\n${"> ".repeat(MANY)}needle\n\n## Two\n\nneedle\n`;
    document.dispatchEvent(dropEvent(new File([body], "deep.md", { lastModified: 1000 }), null));
    await settle();
    keydown(document.body, "i");
    expect([...app.indexPanel.querySelectorAll(".index-entry")].map((e) => e.textContent)).toEqual(["One", "Two"]);
    keydown(document.body, "f");
    app.searchEl.input.value = "needle";
    app.searchEl.input.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.waitFor(() => expect(app.searchEl.panel.textContent).toContain("2"));
    expect(app.preview.querySelectorAll("blockquote")).toHaveLength(MAX);
    const marked = makeMarked();
    expect(spellWordsOf(body, (text) => marked.lexer(text)).map((w) => w.word)).toEqual(["needle", "needle"]);
    app.teardown();
    delete (Element.prototype as Partial<Element>).scrollIntoView;
    delete (Range.prototype as Partial<Range>).getBoundingClientRect;
    delete (Range.prototype as Partial<Range>).getClientRects;
  }, SLOW_MS);

  it("AT-NST-07 should leave no level behind for the next document after a failure inside marked", () => {
    const marked = makeMarked();
    const boom = vi.spyOn(Tokenizer.prototype, "paragraph").mockImplementation(() => {
      throw new Error("boom");
    });
    for (let i = 0; i < MAX; i++) expect(() => marked.parse("> > x")).toThrow("boom");
    boom.mockRestore();
    expect(count(marked.parse("> > x") as string, "blockquote")).toBe(2);
  });

  it("AT-NST-08 should give in main.ts the limit to the marked that every path uses", () => {
    const main = readFileSync(resolve(ROOT, "src/js/main.ts"), "utf8");
    expect(main.match(/new MarkdownRenderer\(\s*elements\.preview,\s*MarkedParser\.create\(math, CONFIG\.nesting\),/)).not.toBeNull();
    const parser = readFileSync(resolve(ROOT, "src/js/classes/MarkedParser.ts"), "utf8");
    expect(parser).toContain("marked.use(createNestingLimiter(limits));");
    expect(parser.indexOf("marked.use(math.extension);")).toBeLessThan(parser.indexOf("marked.use(createNestingLimiter(limits));"));
    expect(CONFIG.nesting).toEqual({ maxLevels: 200, maxRereadChars: 10_000_000, maxRereadTimes: 16, maxShortRereadTimes: 500 });
  });
});

describe("AT-NST quotes whose depth falls line by line (INV-123)", () => {
  /** Summary: The function shall count the calls of marked's own quote code and throw after max calls. */
  function countQuotes(max: number) {
    const original = Tokenizer.prototype.blockquote;
    const calls = { count: 0 };
    vi.spyOn(Tokenizer.prototype, "blockquote").mockImplementation(function (this: Tokenizer, src: string) {
      if (++calls.count > max) throw new Error("too many readings");
      return original.call(this, src);
    });
    return calls;
  }

  it.each([[20], [40], [150]])("AT-NST-09 should read a quote of %i falling levels a bounded number of times and keep every line", (levels) => {
    countQuotes(300_000); // Why: marked alone reads 20 falling levels 1,048,575 times, and twice as often for each level more.
    const text = fallingQuote(levels);
    const marked = makeMarked();
    const tokens = marked.lexer(`${text}\n\nafter`);
    expect(tokens.map((t) => t.raw).join("")).toBe(`${text}\n\nafter`);
    const html = marked.parser(tokens);
    for (let i = 0; i < levels; i++) expect(html).toContain(`a${i}`);
  });

  it("AT-NST-10 should give marked's own tokens for a mail of eight falling levels with 200 lines each, which is under the bound", () => {
    const text = fallingQuote(8, 200, "The quick brown fox jumps over the lazy dog and runs away from here.");
    expect(JSON.stringify(makeMarked().lexer(text))).toBe(JSON.stringify(makeMarked(null).lexer(text)));
  });

  it("AT-NST-11 should start the count again at each outermost block, so that a block alone gives the tokens it has in the document", () => {
    const limits = { maxLevels: MAX, maxRereadChars: 2000, maxRereadTimes: 0, maxShortRereadTimes: Infinity };
    const marked = makeMarked(limits);
    const [a, b] = [fallingQuote(8), fallingQuote(6)];
    const plain = (tokens: TokensList) => JSON.stringify([...tokens].filter((t) => t.type === "blockquote"));
    const whole = marked.lexer(`${a}\n\n${b}\n\n${a}`).filter((t) => t.type === "blockquote");
    expect(JSON.stringify(whole[0])).toBe(JSON.stringify(whole[2]));
    expect(JSON.stringify([whole[0]])).toBe(plain(marked.lexer(a)));
    expect(JSON.stringify([whole[1]])).toBe(plain(marked.lexer(b)));
    expect(JSON.stringify([whole[0]])).not.toBe(plain(makeMarked(null).lexer(a))); // Why: This shows that the small bound was passed.
  });

  it("AT-NST-16 should read thirty short quotes of 30 falling levels in one document a bounded number of times in all and keep every line", () => {
    countQuotes(600_000); // Why: With the fixed sum alone, each of the thirty took about 200,000 readings.
    const text = Array.from({ length: 30 }, () => fallingQuote(30)).join("\n\n");
    const tokens = makeMarked().lexer(text);
    expect(tokens.map((t) => t.raw).join("")).toBe(text);
    expect(tokens.filter((t) => t.type === "blockquote")).toHaveLength(30);
  });

  it.each([[1], [20]])("AT-NST-17 should give marked's own tokens for a quote of eleven falling levels with %i lines each, which is under the bound", (linesEach) => {
    const text = fallingQuote(11, linesEach, "The quick brown fox jumps over the lazy dog and runs away from here.");
    expect(JSON.stringify(makeMarked().lexer(text))).toBe(JSON.stringify(makeMarked(null).lexer(text)));
  });
});

describe("AT-NST a formula of very many levels (INV-122 (5))", () => {
  const DEEP_TEX = "{".repeat(50000) + "x" + "}".repeat(50000);

  it.each([
    ["in a line of text", `before $${DEEP_TEX}$ behind`, "before", "behind"],
    ["as a block", `$$\n${DEEP_TEX}\n$$`, "", ""],
    ["in a list", `- one\n- before $${DEEP_TEX}$ behind`, "one", "behind"],
    ["in a table", `| a | b |\n| - | - |\n| one | $${DEEP_TEX}$ |`, "one", ""],
  ])("AT-NST-15 should show the source of a formula of 50,000 nested braces %s as a wrong formula does, and draw the text around it and the next paragraph", (_name, raw, first, last) => {
    const marked = new Marked();
    const math = lazyMath(markedKatex, KATEX_OPTIONS, katex);
    marked.use(math.extension);
    marked.use(createNestingLimiter(CONFIG.nesting));
    const preview = document.createElement("div");
    const renderer = new MarkdownRenderer(preview, new MarkedParser(marked), null, new DompurifyDocumentSanitizer(), undefined, math);
    const body = `${raw}\n\nafter *it* $y$\n`;
    const model = MarkdownBlockModel.fromBody(body, (text) => renderer.lex(text));
    renderer.renderBlocks(model);
    expect(model.isWholeDocument).toBe(false);
    expect(model.toBody()).toBe(body);
    expect(console.error).not.toHaveBeenCalled();
    expect(preview.querySelector(".katex-error")?.textContent).toBe(DEEP_TEX);
    expect(preview.textContent).toContain(first);
    expect(preview.textContent).toContain(last);
    expect(preview.querySelector(".md-block:last-child em")?.textContent).toBe("it");
    expect(preview.querySelector(".md-block:last-child .katex")).not.toBeNull();
  }, SLOW_MS);

  it("AT-NST-18 should give a formula on which KaTeX throws the tag, class, color and source of KaTeX's own wrong formula", () => {
    const draw = (library: { renderToString: (tex: string) => string }) => {
      const marked = new Marked();
      marked.use(lazyMath(markedKatex, KATEX_OPTIONS, library).extension);
      const box = document.createElement("div");
      box.innerHTML = marked.parse("$a<b}$") as string;
      return box.querySelector(".katex-error") as HTMLElement;
    };
    const own = draw(katex);
    const failed = draw({
      renderToString: () => {
        throw new RangeError("Maximum call stack size exceeded");
      },
    });
    const look = (el: HTMLElement) => [el.tagName, el.className, el.style.color, el.textContent];
    expect(look(failed)).toEqual(look(own));
    expect(failed.title).toBe(CONFIG.messages.math.tooDeep);
  });
});

describe("AT-NST a usual document is as before (INV-122, INV-123)", () => {
  const before = makeMarked(null);
  const after = makeMarked();
  const read = (marked: Marked, text: string) => {
    const tokens = marked.lexer(text);
    return JSON.stringify([tokens, tokens.links, marked.parse(text)]);
  };
  const DOCS: [string, string][] = [
    ...["sample-data.md", "sample-data-2.md"].map((n): [string, string] => [n, loadSampleLf(n)]),
    ...listFixtures().map((n): [string, string] => [n, loadFixtureLf(n)]),
    ...["README.md", "CHANGELOG.md", "TODO.md", "spec/grsmd_launcher_spec_en.md", "spec/upstream_review_standards_ja.md"].map(
      (n): [string, string] => [n, readFileSync(resolve(ROOT, n), "utf8").replace(/\r\n?/g, "\n")],
    ),
  ];

  it.each(DOCS)("AT-NST-12 should give the same tokens, links and HTML with and without the limit for %s, also as a quote and as a list item", (_name, text) => {
    const quoted = text.split("\n").map((line) => `> ${line}`).join("\n");
    const listed = `- ${text.split("\n").join("\n  ")}`;
    for (const doc of [text, quoted, listed]) expect(read(after, doc) === read(before, doc)).toBe(true);
  });

  it("AT-NST-14 should take with the quick rule line pattern the same lines as marked's own, and keep marked's shared rules as they are", () => {
    const own = before.Lexer.rules.block.gfm.hr;
    const source = own.source;
    const MARKS = ["-", "_", "*", " ", "\t", "\n", "a"];
    const same = (text: string) => expect([text, read(after, text) === read(before, text)]).toEqual([text, true]);
    for (let i = 0; i < MARKS.length ** 5; i += 3) {
      let text = "";
      for (let k = 0, n = i; k < 5; k++, n = Math.floor(n / MARKS.length)) text += MARKS[n % MARKS.length];
      same(text);
    }
    for (const text of ["   - - -", "    ---", "- - -\n\nx", "* * * *\t", "- - - x", "- - _", "***\nx", "x\n---", "- a\n- - -\n- b"]) same(text);
    expect(before.Lexer.rules.block.gfm.hr).toBe(own);
    expect(own.source).toBe(source);
  });

  it("AT-NST-19 (INV-122) should leave marked's shortcut for headings on, so that 100 KB of table-like lines after a list item are read in seconds", () => {
    const marked = makeMarked();
    const own = Tokenizer.prototype;
    const tokenizer = marked.defaults.tokenizer as Tokenizer<string, string>;
    // Why: marked's lexer skips the search only while these nine are the prototype's.
    for (const name of ["lheading", "space", "code", "hr", "list", "html", "def", "table", "text"] as const) {
      expect(tokenizer[name] === own[name], name).toBe(true);
    }
    const start = performance.now();
    marked.lexer(`- a\n${"a|b\n-|-\n".repeat(12500)}`);
    expect(performance.now() - start).toBeLessThan(4000); // Why: It takes about 0.2 s, and 6 to 10 s without the shortcut (Node, 2026-12-23).
  }, SLOW_MS);

  it("AT-NST-20 (INV-122) should not limit a marked that has no limit of its own, such as Mermaid's", () => {
    makeMarked();
    const levels = MAX + 50;
    expect(count(new Marked().parse("- ".repeat(levels) + "x") as string, "ul")).toBe(levels);
    expect(count(makeMarked().parse("- ".repeat(levels) + "x") as string, "ul")).toBe(MAX);
  });

  it("AT-NST-13 should give the same tokens, links and HTML for 5,000 made documents of every mark", () => {
    const PARTS = ["> ", ">", "- ", "* ", "1. ", "  ", "    ", "\t", "a", "b c", "*", "**", "_", "~~", "~", "`", "```", "[x](u)", "[", "](u)", "][r]", "![", "\n", "\n", "\n", "\n\n", "# h", "---", "===", "|a|b|\n|-|-|\n|c|d|", "<b>", "</b>", "<div>", "[r]: u", "$x$", "$$", "  \n", "\\", "[ ] "];
    let seed = 20261220;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >> 8) % n;
    };
    const different: string[] = [];
    for (let i = 0; i < 5000; i++) {
      let text = "";
      for (let k = 2 + next(30); k > 0; k--) text += PARTS[next(PARTS.length)];
      if (read(after, text) !== read(before, text)) different.push(text);
    }
    expect(different).toEqual([]);
  }, 30000); // Why: It lexes 10,000 documents, which passes 5 s when the other test files share the PC.
});

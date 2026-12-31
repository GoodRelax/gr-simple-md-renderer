import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import { mathExtension } from "./helpers/math.ts";
import { isCheckedWord, isSpellCheckedType, spellWordsOf, suspectWordsIn } from "../js/spellWords.ts";

// Summary: The function shall return the lexer as the core has it (marked with the math tokenizer).
const marked = new Marked();
marked.use(mathExtension());
const lex = (text: string) => marked.lexer(text);

/** Summary: The function shall return the words found, as text. */
const wordsIn = (text: string) => spellWordsOf(text, lex).map((w) => w.word);

describe("the words the spelling checker looks at (INV-113 (2))", () => {
  it("AT-SPW-01 should read paragraphs, headings, lists, quotes, table cells, emphasis and link text", () => {
    const text = [
      "# Heading words",
      "",
      "A paragraph with **strong** and _emphasis_ and ~~struck~~ text.",
      "",
      "- listed item",
      "  1. nested entry",
      "",
      "> quoted line",
      "",
      "| first | second |",
      "| --- | --- |",
      "| cellword | other |",
      "",
      "See [linked words](https://example.com/page) here.",
    ].join("\n");
    expect(wordsIn(text)).toEqual([
      "Heading", "words", "paragraph", "with", "strong", "emphasis", "struck", "text",
      "listed", "item", "nested", "entry", "quoted", "line", "first", "second", "cellword", "other",
      "linked", "words", "here",
    ]);
  });

  it("AT-SPW-02 should skip code, HTML, image text, link targets, URLs, math and escapes", () => {
    const text = [
      "```",
      "codeword fenced",
      "```",
      "",
      "    indented codeword",
      "",
      "<div>htmlword block</div>",
      "",
      "Inline `codespan words` and <span title=\"attrword\">spanned</span> <!-- commentword -->.",
      "",
      "![imagealt words](picture.png) [label](https://targetword.example/pathword \"titleword\")",
      "",
      "Bare https://example.com/urlword and <https://example.com/autoword> links.",
      "",
      "Math $\\alpah + betta$ inline and \\*escaped\\* star.",
      "",
      "$$",
      "\\gammma",
      "\\deltta",
      "$$",
      "",
      "[ref]: https://example.com/defword",
    ].join("\n");
    const words = wordsIn(text);
    for (const skipped of ["codeword", "fenced", "indented", "htmlword", "codespan", "attrword", "commentword", "imagealt", "targetword", "pathword", "titleword", "urlword", "autoword", "alpah", "betta", "gammma", "deltta", "defword"]) {
      expect(words, skipped).not.toContain(skipped);
    }
    expect(words).toEqual(expect.arrayContaining(["Inline", "spanned", "label", "Bare", "links", "Math", "inline", "escaped", "star"]));
  });

  it("AT-SPW-03 should skip chunks that look like identifiers, paths, addresses or URLs", () => {
    expect(wordsIn("my_langauge_key path/to/fiel back\\slash user@exampel.com versionn2 foo.jss www.exampel.com plain words")).toEqual(["plain", "words"]);
    expect(wordsIn("Use e.g. this, then stop.")).toEqual(["this", "then", "stop"]);
  });

  it("AT-SPW-04 should find English words pressed against Japanese text, with a digit there not hiding them, and skip a piece against an accented Latin letter", () => {
    expect(wordsIn("\u3053\u306elangauge\u306e\u30d5\u30a1\u30a4\u30eb\u306f2\u3064\u3067\u3059")).toEqual(["langauge"]);
    // Spec: INV-113.
    // Why: A chunk against a Latin letter outside ASCII is a piece of a word, so it is not checked.
    expect(wordsIn("M\u00fcller and Jos\u00e9 wrote na\u00efve langauge \u00d7 timess")).toEqual(["wrote", "langauge", "timess"]);
    // Spec: INV-113.
    // Why: Combining marks, U+1E00 to U+1EFF and joining entities count the same, and a space entity parts.
    expect(wordsIn("Nguye\u0302n Vie\u0323\u0302t Nguy\u1ec5n wrote")).toEqual(["wrote"]);
    expect(wordsIn("M&uuml;ller shouldn&#8217;t wrote&nbsp;langauge")).toEqual(["wrote", "langauge"]);
    // Spec: INV-113.
    // Why: Entities of quotes, dashes and the ellipsis part words, and the right single quote joins.
    expect(wordsIn("&quot;wrongg&quot; word&mdash;langauge &ldquo;Hellooo&#8221; thiss&hellip; isn&rsquo;tt")).toEqual(["wrongg", "word", "langauge", "Hellooo", "thiss"]);
  });

  it("AT-SPW-05 should keep apostrophes inside a word in it, and split at hyphens and outer quotes", () => {
    expect(wordsIn("don't they\u2019re well-known 'quoted' word")).toEqual(["don't", "they\u2019re", "well", "known", "quoted", "word"]);
    // Spec: INV-113.
    // Why: Two apostrophes in a row split, as an apostrophe at either end does.
    expect(wordsIn("abcd''efgh ''quote''s tail'")).toEqual(["abcd", "efgh", "quote", "tail"]);
  });

  it("AT-SPW-06 should skip words of 3 letters or fewer, all capitals, and capitals inside", () => {
    expect(isCheckedWord("teh")).toBe(false);
    expect(isCheckedWord("I'm")).toBe(false);
    expect(isCheckedWord("HTML")).toBe(false);
    expect(isCheckedWord("fooBar")).toBe(false);
    expect(isCheckedWord("iPhone")).toBe(false);
    expect(isCheckedWord("Receive")).toBe(true);
    expect(wordsIn("teh HTML fooBar iPhone Receive &nbsp; &#8217;")).toEqual(["Receive"]);
  });

  it("AT-SPW-07 should point each word's place at the same text in the source", () => {
    const text = "# Tilte\n\n> quoted wrongg line\n> secnd line\n\n- item misspeled\n  continuedd here\n\n| head | colm |\n| --- | --- |\n| cel1 | valuee |\n\nSame word `word` then word.\n";
    const words = spellWordsOf(text, lex);
    expect(words.length).toBeGreaterThan(10);
    for (const { word, start, length } of words) expect(text.slice(start, start + length)).toBe(word);
    // Why: the prose "word" after the code span is found after it, not inside it.
    const prose = words.filter((w) => w.word === "word");
    expect(prose).toHaveLength(2);
    expect(prose[0].start).toBeLessThan(text.indexOf("`word`"));
    expect(prose[1].start).toBeGreaterThan(text.indexOf("`word`") + 6);
  });

  it("AT-SPW-08a should grow the time in proportion to the text (a 1 MB document), with a time ratio under 30", () => {
    const part = "A paragraph of plain words with `code` and [links](https://example.com) here.\n\n";
    const small = part.repeat(1000);
    const large = part.repeat(13000);
    const time = (text: string) => {
      const start = performance.now();
      spellWordsOf(text, lex);
      return performance.now() - start;
    };
    time(small);
    const ratio = time(large) / Math.max(time(small), 1);
    expect(large.length).toBeGreaterThan(1_000_000);
    expect(ratio).toBeLessThan(30);
  });

  it("AT-SPW-08b should grow the time in proportion in a long list of two-line items and in a long quote of short paragraphs, with a time ratio under 30", () => {
    const time = (text: string) => {
      const start = performance.now();
      spellWordsOf(text, lex);
      return performance.now() - start;
    };
    for (const part of ["- first line of an item\n  second line of the item\n", "> first line of a paragraph\n> second line here\n>\n"]) {
      const small = part.repeat(1000);
      const large = part.repeat(10000);
      time(small);
      const ratio = time(large) / Math.max(time(small), 1);
      expect(ratio, part).toBeLessThan(30);
    }
    // Why: A table whose cells hold "\\|" (the lexer gives "|") takes linear time, and the words are found in their places.
    const table = (rows: number) => "| head a \\| b | langauge |\n| --- | --- |\n" + "| cell \\| wrongg | plain |\n".repeat(rows);
    time(table(1000));
    expect(time(table(10000)) / Math.max(time(table(1000)), 1)).toBeLessThan(30);
    const small = table(1);
    expect(spellWordsOf(small, lex).map((w) => small.slice(w.start, w.start + w.length))).toEqual(["head", "langauge", "cell", "wrongg", "plain"]);
    const list = "- first linne\n  second linne\n";
    expect(spellWordsOf(list, lex).map((w) => list.slice(w.start, w.start + w.length))).toEqual(["first", "linne", "second", "linne"]);
  });
});

describe("the words that a block editor marks (INV-114)", () => {
  it("AT-SPW-09 should check the types that hold prose, and an editor with no type", () => {
    const types = [null, "paragraph", "heading", "list", "blockquote", "table", "code", "html", "blockKatex"];
    expect(types.filter(isSpellCheckedType)).toEqual([null, "paragraph", "heading", "list", "blockquote", "table"]);
  });

  it("AT-SPW-10 should give the places of the unknown words, and look at no text over the limit", () => {
    const text = "Known wrongg known";
    const isKnown = (word: string) => word.toLowerCase() === "known";
    expect(suspectWordsIn(text, lex, isKnown, text.length)).toEqual([{ start: 6, length: 6 }]);
    expect(suspectWordsIn(text, lex, isKnown, text.length - 1)).toBeNull();
  });
});

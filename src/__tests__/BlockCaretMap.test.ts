import { describe, it, expect, vi, afterEach } from "vitest";
import BlockCaretMap from "../js/classes/BlockCaretMap.ts";
import * as M from "../js/caretMatching.ts";

// Spec: INV-84.
// Why: caretMatching.ts matches a place in a rendered block to the block's source and is pure, and BlockCaretMap reads the place from the DOM.

afterEach(() => vi.restoreAllMocks());

/** Summary: The function shall return the source offset for the caret right before the first `at` in rendered. */
function offsetBefore(source: string, rendered: string, type: string, at: string) {
  const before = rendered.slice(0, rendered.indexOf(at));
  const count = before.replace(/\s/g, "").length;
  const isAfterSpace = before.length === 0 || /\s$/.test(before);
  return M.sourceOffsetFor(source, rendered, type, count, isAfterSpace);
}

describe("AT-BCM-01 sourceOffsetFor: the caret lands at the same text in the source", () => {
  it.each([
    ["a paragraph", "Hello brave new world.", "Hello brave new world.", "paragraph", "new", "Hello brave ".length],
    ["after emphasis", "Some **bold** text here.", "Some bold text here.", "paragraph", "text", "Some **bold** ".length],
    ["inside emphasis", "Some **bold** text.", "Some bold text.", "paragraph", "ld", "Some **bo".length],
    ["after a link", "See [docs](https://example.com/a/b/c?x=1) and more.", "See docs and more.", "paragraph", "more", "See [docs](https://example.com/a/b/c?x=1) and ".length],
    ["after a link with a title", 'A [b](u "t") c.', "A b c.", "paragraph", "c.", 'A [b](u "t") '.length],
    ["a heading", "## Section two", "Section two", "heading", "two", "## Section ".length],
    ["a list", "- one\n- two words\n- three", "one\ntwo words\nthree", "list", "words", "- one\n- two ".length],
    ["an ordered list with numbers in it", "1. 10 apples\n2. 20 pears", "10 apples\n20 pears", "list", "20", "1. 10 apples\n2. ".length],
    ["a quote", "> quoted line\n> next one", "quoted line\nnext one", "blockquote", "next", "> quoted line\n> ".length],
    ["a code block", "```js\nconst js = 1;\nlet b = 2;\n```", "const js = 1;\nlet b = 2;\n", "code", "b =", "```js\nconst js = 1;\nlet ".length],
    ["an HTML tag", "a <span class=x>bc</span> d", "a bc d", "html", "d", "a <span class=x>bc</span> ".length],
  ])("should land at the same text in the source (%s)", (_name, source, rendered, type, at, expected) => {
    expect(offsetBefore(source, rendered, type, at)).toBe(expected);
  });

  it("should give the start of the text (after the prefix) for a caret before everything", () => {
    expect(M.sourceOffsetFor("## Title", "Title", "heading", 0, true)).toBe(3);
    expect(M.sourceOffsetFor("```\ncode\n```", "code\n", "code", 0, true)).toBe(4);
  });

  it("should give the end of the text for a caret after everything", () => {
    expect(M.sourceOffsetFor("Hello **you**", "Hello you", "paragraph", 8, false)).toBe("Hello **you".length);
  });

  it("should pass over a rendered character with no match (an entity)", () => {
    const matches = M.align("a &copy; b", "a \u00a9 b", "paragraph");
    expect(matches).toEqual([0, -1, 9]);
    expect(offsetBefore("a &copy; b", "a \u00a9 b", "paragraph", "b")).toBe(9);
  });
});

describe("AT-BCM-02 renderedPlaceFor: the inverse of sourceOffsetFor", () => {
  it.each([
    ["Hello brave new world.", "Hello brave new world.", "paragraph"],
    ["Some **bold** text here.", "Some bold text here.", "paragraph"],
    ["See [docs](https://example.com/a) and more.", "See docs and more.", "paragraph"],
    ["- one\n- two words", "one\ntwo words", "list"],
    ["```\nx = 1\ny = 2\n```", "x = 1\ny = 2\n", "code"],
  ])("should bring every caret in the rendered text back to the same place for %j", (source, rendered, type) => {
    for (let i = 0; i <= rendered.length; i++) {
      const before = rendered.slice(0, i);
      const count = before.replace(/\s/g, "").length;
      const isAfterSpace = before.length === 0 || /\s$/.test(before);
      const offset = M.sourceOffsetFor(source, rendered, type, count, isAfterSpace, i); // Why: A click gives the caret's index too.
      expect(M.renderedPlaceFor(source, rendered, type, offset), `caret at ${i}`).toEqual({ count, isAfterSpace });
    }
  });

  it("should count the text before an offset inside markup", () => {
    // Why: The offset is at "Some **|bold**", after "Some" and before "bold".
    expect(M.renderedPlaceFor("Some **bold**", "Some bold", "paragraph", 6)).toEqual({ count: 4, isAfterSpace: true });
    expect(M.renderedPlaceFor("Some **bold**", "Some bold", "paragraph", 4)).toEqual({ count: 4, isAfterSpace: false });
  });
});

describe("AT-BCM-03 anchorMovedToCaretLine falls back to the block's top", () => {
  const element = document.createElement("div");

  it("should give the anchor as it was when there is no line", () => {
    const anchor = { offsetTop: 40 };
    expect(BlockCaretMap.anchorMovedToCaretLine(anchor, element, { count: 0, isAfterSpace: true })).toBe(anchor);
    expect(BlockCaretMap.anchorMovedToCaretLine(null, element, null)).toBe(null);
  });

  it("should give the block's top for a caret past the block's source (a commit that split the block), and without a layout", () => {
    const line = { offset: 30, sourceOffset: 99 };
    expect(BlockCaretMap.placeOfLine(line, element, "short", "paragraph")).toBe(null);
    expect(BlockCaretMap.anchorMovedToCaretLine({ offsetTop: 40, line }, element, null)).toEqual({ offsetTop: 40 });
    element.textContent = "some text";
    const near = { offset: 30, sourceOffset: 4 };
    const place = BlockCaretMap.placeOfLine(near, element, "some text", "paragraph");
    expect(place).toEqual({ count: 4, isAfterSpace: false });
    expect(BlockCaretMap.anchorMovedToCaretLine({ offsetTop: 40, line: near }, element, place)).toEqual({ offsetTop: 40 });
  });

  it("should not write to what it is given (the caller keeps what was found)", () => {
    element.textContent = "some text";
    const line = Object.freeze({ offset: 30, sourceOffset: 4 });
    const anchor = Object.freeze({ offsetTop: 40, line });
    const place = BlockCaretMap.placeOfLine(line, element, "some text", "paragraph");
    expect(() => BlockCaretMap.anchorMovedToCaretLine(anchor, element, Object.freeze(place))).not.toThrow();
    expect(Object.keys(line)).toEqual(["offset", "sourceOffset"]);
  });
});

describe("AT-BCM-04 textOf leaves out what is not the block's own text", () => {
  it("should leave out KaTeX's MathML copy, a table's tab, buttons and drawings", () => {
    const el = document.createElement("div");
    el.innerHTML =
      '<p>a <span class="katex"><span class="katex-mathml">MATHML</span><span class="katex-html">x</span></span> b</p>' +
      '<div class="grsmd-table-tab">Markdown</div><button>Copy</button><svg><text>T</text></svg>';
    expect(BlockCaretMap.textOf(el)).toBe("a x b");
  });
});

describe("AT-BCM-05 the fast paths give the same answers", () => {
  it("should take for a space what /\\s/ takes, for every UTF-16 code", () => {
    const wrong = [];
    for (let code = 0; code <= 0xffff; code++) if (M.isSpace(code) !== /\s/.test(String.fromCharCode(code))) wrong.push(code.toString(16));
    expect(wrong).toEqual([]);
  });

  it("should keep the leading # and - of a code block's lines (no list or heading markers in code)", () => {
    const source = "```sh\n# install\n- step\nrun it\n```";
    const rendered = "# install\n- step\nrun it\n";
    expect(offsetBefore(source, rendered, "code", "install")).toBe(source.indexOf("install"));
    expect(offsetBefore(source, rendered, "code", "step")).toBe(source.indexOf("step"));
    expect(offsetBefore(source, rendered, "code", "- step")).toBe(source.indexOf("- step"));
  });

  it("should change nothing before the stop when it stops early (at the caret, or at a source offset)", () => {
    const source = "Some **bold** text and [a link](https://example.com/x) here, then more words.";
    const rendered = "Some bold text and a link here, then more words.";
    const all = M.align(source, rendered, "paragraph");
    expect(M.align(source, rendered, "paragraph", 10)).toEqual(all.slice(0, 10));
    const stop = source.indexOf("here");
    const upTo = M.align(source, rendered, "paragraph", Infinity, stop);
    expect(upTo).toEqual(all.slice(0, upTo.length));
    expect(upTo[upTo.length - 1]).toBe(stop);
  });
});

describe("AT-BCM-06 a code block shows its source as it is: the offset is found at once", () => {
  const source = "```js\nconst a = 1;\n  // two spaces\nlet b = 2;\n```";
  const rendered = "const a = 1;\n  // two spaces\nlet b = 2;\n";

  it("should find the offset by the caret's index, the same as by matching", () => {
    for (let index = 0; index <= rendered.length; index++) {
      const before = rendered.slice(0, index);
      const count = before.replace(/\s/g, "").length;
      const isAfterSpace = index === 0 || /\s$/.test(before);
      expect(M.sourceOffsetFor(source, rendered, "code", count, isAfterSpace, index), `index ${index}`).toBe(6 + index);
    }
  });

  it("should give the place of each source offset in the code", () => {
    expect(M.renderedPlaceFor(source, rendered, "code", 6)).toEqual({ count: 0, isAfterSpace: true });
    expect(M.renderedPlaceFor(source, rendered, "code", source.indexOf("// two"))).toEqual({ count: 9, isAfterSpace: true });
    expect(M.renderedPlaceFor(source, rendered, "code", source.indexOf(" = 2"))).toEqual({ count: 24, isAfterSpace: false });
    for (let index = 0; index <= rendered.length; index++) {
      const before = rendered.slice(0, index);
      const place = { count: before.replace(/\s/g, "").length, isAfterSpace: index === 0 || /\s$/.test(before) };
      expect(M.renderedPlaceFor(source, rendered, "code", 6 + index), `index ${index}`).toEqual(place);
    }
  });
});

describe("AT-BCM-07 a long wrapping text is not measured (INV-84, CONFIG.edit.caretLineMaxChars)", () => {
  it("should give null for more than maxChars before the caret (the block's top is kept), and a number for fewer", () => {
    const textarea = document.createElement("textarea");
    textarea.value = "word ".repeat(100);
    document.body.append(textarea);
    // Why: jsdom lays nothing out, so the text is taken as wrapping, and the copy would be measured.
    expect(BlockCaretMap.caretTextLineTopIn(textarea, 300, 200)).toBe(null);
    expect(typeof BlockCaretMap.caretTextLineTopIn(textarea, 100, 200)).toBe("number");
    textarea.remove();
  });
});

describe("AT-BCM-08 caretAt: the caret at a point, for blocks and table cells alike", () => {
  it("should ask caretPositionFromPoint first, then WebKit's caretRangeFromPoint, and else give null", () => {
    const node = document.createTextNode("abc");
    document.caretPositionFromPoint = vi.fn(() => ({ offsetNode: node, offset: 2 }) as unknown as CaretPosition);
    expect(BlockCaretMap.caretAt(5, 6)).toEqual({ node, offset: 2 });
    expect(document.caretPositionFromPoint).toHaveBeenCalledWith(5, 6);
    delete (document as Partial<Document>).caretPositionFromPoint;
    document.caretRangeFromPoint = vi.fn(() => ({ startContainer: node, startOffset: 1 }) as unknown as Range);
    expect(BlockCaretMap.caretAt(5, 6)).toEqual({ node, offset: 1 });
    document.caretRangeFromPoint = vi.fn(() => null);
    expect(BlockCaretMap.caretAt(5, 6)).toBe(null);
    delete (document as Partial<Document>).caretRangeFromPoint;
    expect(BlockCaretMap.caretAt(5, 6)).toBe(null);
  });
});

describe("AT-BCM-09 the editor measures the caret's line by the same character as the rendered block", () => {
  it("should take the character before the caret, else the next one, else the last one (whitespace left out)", () => {
    const v = "gamma listword\n\n  next";
    expect(BlockCaretMap._lineCharIn(v, 3)).toBe(2); // Why: Inside a word it is the one before.
    expect(BlockCaretMap._lineCharIn(v, 6)).toBe(6); // Why: A wrap may be at the space, so it is the next one.
    expect(BlockCaretMap._lineCharIn(v, 15)).toBe(18); // Why: On a blank line it is the next text, as in the rendered block.
    expect(BlockCaretMap._lineCharIn("end  ", 5)).toBe(2); // Why: With nothing after the caret it is the last one.
    expect(BlockCaretMap._lineCharIn(" \n", 1)).toBe(-1);
  });

  it("INV-40 should take a character of the caret's own line only, and none on a blank line", () => {
    const v = "gamma listword\n\n  next  \nend";
    expect(BlockCaretMap._ownLineCharIn(v, 3)).toBe(2);
    expect(BlockCaretMap._ownLineCharIn(v, 6)).toBe(6); // Why: A wrap may be at the space, so it is the next one.
    expect(BlockCaretMap._ownLineCharIn(v, 15)).toBe(-1); // Why: The caret is on the blank line, not on the one of "next".
    expect(BlockCaretMap._ownLineCharIn(v, 16)).toBe(18);
    expect(BlockCaretMap._ownLineCharIn(v, 24)).toBe(21); // Why: After the spaces at the end of its line.
    expect(BlockCaretMap._ownLineCharIn("a\n", 2)).toBe(-1);
  });
});

describe("AT-BCM-10 the match reads no more of the shown text than it needs (INV-84)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("should read the shown characters only up to the place and a few after it for a caret near the start of a long code block", () => {
    const shown = "word ".repeat(20_000);
    const source = `\`\`\`\n${shown}\`\`\``;
    const reads = vi.spyOn(String.prototype, "charCodeAt");
    const offset = M.sourceOffsetFor(source, shown, "code", 9, false);
    const matches = M.align(source, shown, "code", Infinity, 40);
    const readsOfShown = reads.mock.contexts.filter((text) => (text as unknown as string).length === shown.length).length;
    reads.mockRestore();
    expect(offset).toBe(4 + 11);
    expect(matches.at(-1)).toBe(40);
    // Why: 9 + 64 characters are matched in the first call and 30 in the second, with a space after every fourth one.
    expect(readsOfShown).toBeLessThan(150);
  });
});

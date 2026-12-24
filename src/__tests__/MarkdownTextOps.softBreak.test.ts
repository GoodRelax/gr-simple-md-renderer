import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";

// Spec: INV-118.
// Why: null means the browser's newline.

const app = new Marked();
app.use(markedKatex({ throwOnError: false }));

function lexBlocks(src: string) {
  const lexer = new app.Lexer(app.defaults);
  lexer.blockTokens(src, lexer.tokens);
  return lexer.tokens;
}
const lexers = { lexBlocks, lexInline: (src: string) => new app.Lexer(app.defaults).inlineTokens(src) };

/** Summary: The function shall break the line at the "|" of a text and return the text with a "|" at the caret. */
function broken(marked: string, insert = MarkdownTextOps.insertSoftBreak) {
  const at = marked.indexOf("|");
  const edit = insert(marked.replace("|", ""), at, at, lexers);
  return edit && `${edit.text.slice(0, edit.selStart)}|${edit.text.slice(edit.selEnd)}`;
}

describe("AT-HB-68 insertSoftBreak: a newline for the source only (INV-118 (1)-(4))", () => {
  it.each([
    ["in a line", "abc|def", "abc\n|def"],
    ["at the end of a line", "abc|", "abc\n|"],
    ["after spaces, which would be a line break mark", "abc  |def", "abc\n|def"],
    ["after the spaces of a line break mark, in front of the next line", "abc  |\ndef", "abc\n|\ndef"],
    ["in front of spaces that end the text", "abc|  ", "abc\n|"],
    ["in front of the spaces of a line break mark", "abc|  \ndef", "abc\n|\ndef"],
    ["between the spaces of a line break mark", "abc | \ndef", "abc\n|\ndef"],
    ["in front of a space and a word", "abc| def", "abc\n| def"],
    ["after a tab", "abc\t|def", "abc\n|def"],
    ["after a backslash, which would be a line break mark too", "C:\\|temp", "C:\\\\\n|temp"],
    ["after a backslash and a space", "C:\\ |temp", "C:\\\\\n|temp"],
    ["after an escaped backslash", "C:\\\\|temp", "C:\\\\\n|temp"],
    ["between Japanese letters", "\u4eca\u65e5\u306f|\u6674\u308c", "\u4eca\u65e5\u306f\n|\u6674\u308c"],
    ["in a quote", "> a|b", "> a\n> |b"],
    ["in a quote of a quote", "> > a|b", "> > a\n> > |b"],
    ["in a list item", "- a|b", "- a\n  |b"],
    ["in a numbered item", "10. a|b", "10. a\n    |b"],
    ["in a nested item", "- a\n  - b|c", "- a\n  - b\n    |c"],
    ["in the second line of an item", "- a\n  b|c", "- a\n  b\n  |c"],
    ["in a line that has no indent", "- a\nb|c", "- a\nb\n|c"],
    ["in a task", "- [ ] a|b", "- [ ] a\n  |b"],
    ["in a quote of an item", "- > a|b", "- > a\n  > |b"],
    ["in an item of a quote", "> - a|b", "> - a\n>   |b"],
  ])("should put it in %s", (_name, before, after) => {
    expect(broken(before)).toBe(after);
  });

  it.each(["abc|def", "abc  |def", "C:\\|temp", "> a|b", "- a|b", "10. a|b", "- a\n  - b|c", "- [ ] a|b", "- > a|b", "> - a|b"])("should keep what is shown but for the newline: %j", (marked) => {
    const shown = (text: string) => app.parse(text, { async: false }).replace(/\s+/g, "");
    const after = broken(marked) as string;
    expect(shown(after.replace("|", ""))).toBe(shown(marked.replace("|", "")));
    expect(shown(after.replace("|", ""))).not.toContain("<br>");
  });

  it("should replace a selection", () => {
    expect(MarkdownTextOps.insertSoftBreak("abXYcd", 2, 4, lexers)).toEqual({ text: "ab\ncd", selStart: 3, selEnd: 3 });
  });

  it.each(["abc\n|def", "abc  \n|def", "|abc", "> a\n> |b"])("should do what Enter does at the start of a line, where no text is before it: %j", (marked) => {
    expect(broken(marked)).toBe(broken(marked, MarkdownTextOps.insertHardBreak));
  });

  it.each(["`co|de`", "**a|**", "[a](h|t)", "$x|$", "<b|>a</b>", "&am|p;", "https://a.exam|ple", "# h|x", "```\nx|\n```", "$$\nx|", "- [ ] |", "<div>\nx|\n</div>", "|"])("should give a normal newline (null) where Enter does, or in a task with no text: %j", (marked) => {
    expect(broken(marked)).toBeNull();
  });
});

describe("AT-HB-69 cellBelowInSource: the same column in the next row (INV-118 (6))", () => {
  /** Summary: The function shall go down from the "^" of a table and return the table with the "^" where the caret is then. */
  function below(marked: string) {
    const text = marked.replace("^", "");
    const at = MarkdownTextOps.cellBelowInSource(text, marked.indexOf("^"));
    return at === null ? null : `${text.slice(0, at)}^${text.slice(at)}`;
  }
  const rows = (...lines: string[]) => lines.join("\n");

  it.each([
    ["from the header over the delimiter row", rows("| A | B^ |", "| --- | :-: |", "| x | yy |"), rows("| A | B |", "| --- | :-: |", "| x | yy^ |")],
    ["from the delimiter row", rows("| A | B |", "| -^-- | --- |", "| x | y |"), rows("| A | B |", "| --- | --- |", "| x^ | y |")],
    ["over no body row of dashes", rows("| A |", "| - |", "| x^ |", "| --- |"), rows("| A |", "| - |", "| x |", "| ---^ |")],
    ["into an empty cell, after the space", rows("| A^ |", "| - |", "|    |"), rows("| A |", "| - |", "| ^   |")],
    ["into the last cell of a shorter row", rows("| A | B^ |", "| - | - |", "| x |"), rows("| A | B |", "| - | - |", "| x^ |")],
    ["in a table without outer pipes", rows("A | B^", "- | -", "x | y  "), rows("A | B", "- | -", "x | y^  ")],
    ["past an escaped pipe", rows("| a \\| b | c^ |", "| - | - |", "| 1 | 2 |"), rows("| a \\| b | c |", "| - | - |", "| 1 | 2^ |")],
    ["from before the first pipe", rows("^| A | B |", "| - | - |", "| x | y |"), rows("| A | B |", "| - | - |", "| x^ | y |")],
    ["from after the last pipe", rows("| A | B |^", "| - | - |", "| x | y |"), rows("| A | B |", "| - | - |", "| x | y^ |")],
  ])("should go %s", (_name, before, after) => {
    expect(below(before)).toBe(after);
  });

  it.each([rows("| A |", "| - |", "| x^ |"), rows("| A^ |", "| - |"), "| A^ |", rows("| A |", "| - |", "| x^ |", "", "text")])("should give null in the last row: %j", (marked) => {
    expect(below(marked)).toBeNull();
  });
});

describe("AT-HB-70 (INV-71 (1-g)) a newline right behind the tag that starts a paragraph", () => {
  const BREAKS = [MarkdownTextOps.insertHardBreak, MarkdownTextOps.insertSoftBreak];

  it.each([
    ["a color tag", '<span style="color: #CF222E">|x</span> **b**', '\n<span style="color: #CF222E">|x</span> **b**'],
    ["a line break tag", "<br>|x **b**", "\n<br>|x **b**"],
    ["a tag in the second paragraph of a list item", "- a\n\n  <br>|x **b**", "- a\n\n  \n  <br>|x **b**"],
    ["a tag in a quote behind a paragraph", "a\n> <br>|x **b**", "a\n> \n> <br>|x **b**"],
    ["a tag in a quote", "> <br>|x **b**", "> \n> <br>|x **b**"],
  ])("should put it before %s, so that the rest of the paragraph keeps its formats", (_name, marked, expected) => {
    for (const insert of BREAKS) expect(broken(marked, insert)).toBe(expected);
    expect(app.parse(expected.replace("|", ""))).toContain("<strong>b</strong>");
  });

  it.each([
    ["a task's box", '- [ ] <span style="color: #CF222E">|x</span>', "<input"],
    ["the first item of a list in an item", "- a\n  - <br>|x", "<ul>\n<li>"],
    ["the first item of a list in a quote", "> - a\n>   - <br>|x", "<ul>\n<li>"],
    ["an item with a number", "1. a\n   1. <br>|x", "<ol>\n<li>"],
    ["a quote in an item", "- a\n- > <br>|x", "<blockquote>"],
  ])("should break the line behind the tag right behind %s, so that no mark stands alone on its line", (_name, marked, expected) => {
    for (const insert of BREAKS) {
      const html = app.parse(String(broken(marked, insert)).replace("|", "")) as string;
      expect(html).not.toMatch(/<h\d/);
      expect(html.split(expected)).toHaveLength((app.parse(marked.replace("|", "")) as string).split(expected).length);
    }
  });

  it("should break the line behind a tag on a later line, where no HTML block starts", () => {
    expect(broken("one\n<br>|x")).toBe("one\n<br>\n|x");
  });
});

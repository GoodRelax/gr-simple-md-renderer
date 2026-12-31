import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import MarkdownTextOps from "../js/classes/MarkdownTextOps.ts";
import { pastedLinkOp } from "../js/classes/InlineRuns.ts";

// Spec: INV-27, INV-69, INV-70, INV-71, INV-118.
// Why: null means that the browser does what it always does.

const app = new Marked();
app.use(markedKatex({ throwOnError: false }));
const lexBlocks = (src: string) => {
  const lexer = new app.Lexer(app.defaults);
  lexer.blockTokens(src, lexer.tokens);
  return lexer.tokens;
};
const lexers = { lexBlocks, lexInline: (src: string) => new app.Lexer(app.defaults).inlineTokens(src), colors: [] };
const LIMITS = { schemes: ["https:"], maxLength: 100 };
const PASTED = "https://a.example/";

/** Summary: The function shall press Enter at the "|" of a text and return the text with a "|" at the caret. */
function entered(marked: string, blockType: string | null, key: { isShift?: boolean; isHuge?: boolean } = {}) {
  const at = marked.indexOf("|");
  const selection = { text: marked.replace("|", ""), selStart: at, selEnd: at };
  const edit = MarkdownTextOps.editForEnter(selection, { blockType, isShift: false, isHuge: false, tableLineBreak: "<br>", ...key }, lexers);
  return edit && `${edit.text.slice(0, edit.selStart)}|${edit.text.slice(edit.selEnd)}`;
}

describe("what Enter puts into a block editor", () => {
  it.each([
    ["a break for the preview in a paragraph", "ab|cd", "paragraph", {}, "ab  \n|cd"],
    ["a break in the source only with Shift", "ab|cd", "paragraph", { isShift: true }, "ab\n|cd"],
    ["the same in an editor with no type", "ab|cd", null, {}, "ab  \n|cd"],
    ["nothing of its own in a heading", "# ab|", "heading", {}, null],
    ["nothing of its own in a huge paragraph", "ab|cd", "paragraph", { isHuge: true }, null],
    ["nothing of its own with Shift in a huge paragraph", "ab|cd", "paragraph", { isShift: true, isHuge: true }, null],
    ["nothing of its own in a table", "a|b", "table", {}, null],
    ["the text of a break with Shift in a table", "a|b", "table", { isShift: true }, "a<br>|b"],
    ["the text of a break also in a huge table", "a|b", "table", { isShift: true, isHuge: true }, "a<br>|b"],
  ])("AT-HB-71 should give %s", (_name, marked, blockType, key, after) => {
    expect(entered(marked, blockType, key)).toBe(after);
  });

  it("AT-HB-72 should put the break of a table in the place of the selected text", () => {
    const edit = MarkdownTextOps.editForEnter({ text: "abcd", selStart: 1, selEnd: 3 }, { blockType: "table", isShift: true, isHuge: false, tableLineBreak: "<br>" }, lexers);
    expect(edit).toEqual({ text: "a<br>d", selStart: 5, selEnd: 5 });
  });

  it("AT-HB-73 should read the line end marks of a type that has them, and give no reader for the others", () => {
    expect(MarkdownTextOps.hardBreakMarksFor("paragraph", lexers)?.("ab  \ncd")).toEqual([true, false]);
    expect(["table", "code", "heading"].map((type) => MarkdownTextOps.hardBreakMarksFor(type, lexers))).toEqual([null, null, null]);
  });
});

describe("a URL pasted on selected text (INV-69)", () => {
  const paste = (text: string, selStart: number, selEnd: number) => MarkdownTextOps.editForPastedUrl({ text, selStart, selEnd }, PASTED, LIMITS, lexers)?.text ?? null;

  it.each([
    ["the text a link", "see this now", 4, 8, `see [this](${PASTED}) now`],
    ["nothing with a caret only", "see this now", 4, 4, null],
    ["nothing on a selected URL, which the paste replaces", "see https://b.example now", 4, 21, null],
    ["nothing in code", "see `this` now", 5, 9, null],
  ])("AT-FR-77 should make %s", (_name, text, from, to, after) => {
    expect(paste(text, from, to)).toBe(after);
  });

  it("AT-FR-78 should take a selected address with a scheme that cannot be a link for a text", () => {
    expect(pastedLinkOp("https://b.example", PASTED, LIMITS)).toBeNull();
    expect(pastedLinkOp("ftp://b.example", PASTED, LIMITS)).toMatchObject({ kind: "link", url: PASTED, hasStrictEnds: true });
    expect(pastedLinkOp(`https://b.example/${"x".repeat(100)}`, PASTED, LIMITS)).not.toBeNull();
  });
});

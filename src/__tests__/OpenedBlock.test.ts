import { describe, it, expect } from "vitest";
import { Marked } from "marked";
import markedKatex from "marked-katex-extension";
import OpenedBlock from "../js/classes/OpenedBlock.ts";
import type { OpenedBlockFacts } from "../js/classes/OpenedBlock.ts";

// Spec: INV-21, INV-31, INV-49, INV-61, INV-71 (6), INV-73.

const app = new Marked();
app.use(markedKatex({ throwOnError: false }));
const lexers = {
  lexBlocks: (src: string) => {
    const lexer = new app.Lexer(app.defaults);
    lexer.blockTokens(src, lexer.tokens);
    return lexer.tokens;
  },
  lexFull: (src: string) => app.lexer(src),
  walkTokens: (tokens: Parameters<typeof app.walkTokens>[0], fn: (token: Parameters<Parameters<typeof app.walkTokens>[1]>[0]) => void) => void app.walkTokens(tokens, fn),
} as ConstructorParameters<typeof Object>[0] as Parameters<OpenedBlock["textToCommit"]>[1];

const opened = (facts: Partial<OpenedBlockFacts> = {}) => new OpenedBlock({ documentId: 1, blockId: 7, blockType: "paragraph", original: "Hello.", gap: null, ...facts });
const inGap = () => opened({ blockId: null, blockType: null, original: "", gap: { afterBlockId: 7 } });

describe("the text that a typed one is committed as", () => {
  it.each([
    ["nothing for the text as it was", opened(), "Hello.", null],
    ["a changed paragraph as typed", opened(), "Hello there.", "Hello there."],
    ["a line end of spaces that breaks a line", opened(), "Hello  \nthere.", "Hello  \nthere."],
    ["no spaces at the end of the block, which break no line", opened(), "Hello there.  ", "Hello there."],
    ["nothing when only such spaces were typed", opened(), "Hello.  ", null],
    ["the spaces of a code block", opened({ blockType: "code", original: "```\na\n```" }), "```\na  \n```", "```\na  \n```"],
    ["a table with its columns aligned", opened({ blockType: "table", original: "| A |\n|---|\n| x |" }), "| A |\n|---|\n| long |", "| A    |\n| ---- |\n| long |"],
    ["an emptied block as an empty text", opened(), "", ""],
    ["nothing for an empty document left blank", opened({ blockId: null, blockType: null, original: "" }), "  \n ", null],
    ["the first text of an empty document", opened({ blockId: null, blockType: null, original: "" }), "First.", "First."],
    ["a text in a gap without the blank lines around it", inGap(), "\n \nTyped.\n\n", "Typed."],
    ["nothing for a gap left blank", inGap(), "\n  \n", null],
  ])("AT-OPB-01 should give %s", (_name, block, typed, committed) => {
    expect(block.textToCommit(typed, lexers)).toBe(committed);
  });

  it("AT-OPB-02 should tell a typed text from the one it opened with", () => {
    expect([opened().isChangedBy("Hello."), opened().isChangedBy("Hello. "), inGap().isChangedBy("")]).toEqual([false, true, false]);
  });
});

describe("the text that an insert is planned on (INV-52, INV-73)", () => {
  it.each([
    ["the typed text and the caret of a block", opened(), { text: "\nab", selEnd: 2 }, { text: "\nab", selEnd: 2 }],
    ["the text that a gap commits, with the caret at the same letter", inGap(), { text: "\n\nab\n", selEnd: 3 }, { text: "ab", selEnd: 1 }],
    ["the start of it for a caret in the blank lines before", inGap(), { text: "\n\nab\n", selEnd: 1 }, { text: "ab", selEnd: 0 }],
    ["the end of it for a caret in the blank lines after", inGap(), { text: "\n\nab\n", selEnd: 5 }, { text: "ab", selEnd: 2 }],
  ])("AT-OPB-03 should give %s", (_name, block, typed, planned) => {
    expect(block.textForInsertPlan(typed)).toEqual(planned);
  });
});

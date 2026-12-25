import { describe, it, expect } from "vitest";
import { splitMarkdownWrapper } from "../js/textTransforms.ts";

describe("splitMarkdownWrapper: the body of a text from an AI tool (INV-44, spec 5.13)", () => {
  /** Summary: The function shall return the text without its wrapper, as a document is opened with. */
  const unwrapped = (text: string) => splitMarkdownWrapper(text).body;

  it.each([
    ["a wrapper of 3 backticks", "```markdown\n# Hello\n```", "# Hello"],
    ["a wrapper of 4 backticks", "````markdown\n# Hello\n````", "# Hello"],
    ["a wrapper of 5 or more backticks", "`````markdown\nsome content\n`````", "some content"],
    ["a wrapper named MARKDOWN", "```MARKDOWN\n# Title\n```", "# Title"],
    ["a wrapper named in mixed case (Markdown)", "```Markdown\n# Title\n```", "# Title"],
    ["a wrapper after leading blank lines", "\n\n```markdown\n# Hello\n```", "# Hello"],
    ["a wrapper with whitespace after the closing fence", "```markdown\n# Hello\n```   ", "# Hello"],
    ["a wrapper around code blocks", "```markdown\n# Title\n\n```js\nconsole.log('hi')\n```\n\nEnd\n```", "# Title\n\n```js\nconsole.log('hi')\n```\n\nEnd"],
    ["a wrapper around many lines", "```markdown\n# Title\n\n## Section\n\n- item 1\n- item 2\n```", "# Title\n\n## Section\n\n- item 1\n- item 2"],
  ])("should strip %s, and keep every line inside it", (_name, input, body) => {
    expect(unwrapped(input)).toBe(body);
  });

  it.each([
    ["a text without a wrapper", "# Hello World\n\nThis is plain markdown."],
    ["an empty text", ""],
    ["the opening fence of a language other than markdown", "```python\nprint('hi')\n```"], // Why: Only a `markdown` opening fence counts as a wrapper, and without one the closing fence stays too (5.13).
  ])("should keep %s as it is", (_name, input) => {
    expect(unwrapped(input)).toBe(input);
  });

  it("AT-WRAP-18 should keep the closing fence of a document that ends with a code block (change 00 (a))", () => {
    expect(unwrapped("# Doc\n\n```js\nx\n```")).toBe("# Doc\n\n```js\nx\n```");
  });
});

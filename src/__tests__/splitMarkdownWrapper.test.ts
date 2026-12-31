import { describe, it, expect } from "vitest";
import { splitMarkdownWrapper } from "../js/textTransforms.ts";
import { loadSampleLf } from "./helpers/samples.ts";

// Why: The inputs are LF, as line endings are normalized before the split (spec 5.14.1), and every case also checks that prefix + body + suffix gives the text (5.13 rule 4).

function expectRoundTrip(text: string) {
  const r = splitMarkdownWrapper(text);
  expect(r.prefix + r.body + r.suffix).toBe(text);
  return r;
}

function expectUnchanged(text: string) {
  const r = expectRoundTrip(text);
  expect(r).toEqual({ prefix: "", body: text, suffix: "" });
}

describe("splitMarkdownWrapper (change 00, spec 5.13)", () => {
  it("AT-WRAP-01 should strip a triple-backtick markdown wrapper (INV-38)", () => {
    const r = expectRoundTrip("```markdown\n# Hello\n```");
    expect(r).toEqual({ prefix: "```markdown\n", body: "# Hello", suffix: "\n```" });
  });

  it("AT-WRAP-02 should keep the newline after the closing fence in the suffix", () => {
    const r = expectRoundTrip("```markdown\n# Hello\n```\n");
    expect(r.suffix).toBe("\n```\n");
    expect(r.body).toBe("# Hello");
  });

  it("AT-WRAP-03 should not strip a nested inner code block", () => {
    const text = "````markdown\n# T\n\n```js\nx\n```\n````";
    const r = expectRoundTrip(text);
    expect(r.prefix).toBe("````markdown\n");
    expect(r.suffix).toBe("\n````");
    expect(r.body).toBe("# T\n\n```js\nx\n```");
  });

  it("AT-WRAP-04 should strip a six-backtick wrapper", () => {
    const r = expectRoundTrip("``````markdown\n# A\n``````");
    expect(r).toEqual({ prefix: "``````markdown\n", body: "# A", suffix: "\n``````" });
  });

  it("AT-WRAP-05 should put leading blank and whitespace-only lines into the prefix", () => {
    const r = expectRoundTrip("\n  \n```markdown\n# A\n```");
    expect(r.prefix).toBe("\n  \n```markdown\n");
    expect(r.body).toBe("# A");
  });

  it("AT-WRAP-06 should allow spaces after the markdown tag", () => {
    const r = expectRoundTrip("```markdown  \n# A\n```");
    expect(r).toEqual({ prefix: "```markdown  \n", body: "# A", suffix: "\n```" });
  });

  it("AT-WRAP-07 should put a blank line right after the opening fence into the prefix (Q5)", () => {
    const r = expectRoundTrip("```markdown\n\n# A\n```");
    expect(r.prefix).toBe("```markdown\n\n");
    expect(r.body).toBe("# A");
  });

  it.each(["MARKDOWN", "Markdown"])("AT-WRAP-08 should ignore the case of %s", (tag) => {
    const r = expectRoundTrip("```" + tag + "\n# A\n```");
    expect(r.body).toBe("# A");
    expect(r.prefix).toBe("```" + tag + "\n");
  });

  it.each([
    ["3 then 4", "```markdown\n# A\n````"],
    ["4 then 3", "````markdown\n# A\n```"],
  ])("AT-WRAP-09 should strip nothing when the backtick counts differ (%s)", (_name, text) => {
    expectUnchanged(text);
  });

  it.each([
    ["without final newline", "# Doc\n\ntext\n\n```js\nx\n```"],
    ["with final newline", "# Doc\n\ntext\n\n```js\nx\n```\n"],
  ])("AT-WRAP-10 should keep the closing fence of a document that ends with a code block (%s)", (_name, text) => {
    expectUnchanged(text);
  });

  it("AT-WRAP-11 should keep a document that starts with a markdown example block and ends with a paragraph", () => {
    expectUnchanged("```markdown\n# ex\n```\n\nSome text.\n");
  });

  it("AT-WRAP-12 should strip nothing when the closing fence is missing", () => {
    expectUnchanged("```markdown\n# A\n\nunfinished output");
  });

  it("AT-WRAP-13 should strip a document with an example first and a code block last, and keep the round trip (accepted limit, #76)", () => {
    const text = "```markdown\n# ex\n```\n\ntext\n\n```js\nx\n```";
    const r = expectRoundTrip(text);
    expect(r.prefix).toBe("```markdown\n");
    expect(r.suffix).toBe("\n```");
    expect(r.body).toBe("# ex\n```\n\ntext\n\n```js\nx");
  });

  it("AT-WRAP-14 should strip nothing for an empty wrapper (Q4)", () => {
    expectUnchanged("```markdown\n```");
  });

  it("AT-WRAP-15 should put spaces and blank lines after the closing fence into the suffix", () => {
    const r = expectRoundTrip("```markdown\n# A\n```  \n\n");
    expect(r.suffix).toBe("\n```  \n\n");
    expect(r.body).toBe("# A");
  });

  describe("AT-WRAP-16 fixed combinations keep the round trip and never trim", () => {
    const leads = ["", "\n", "\n  \n"];
    const fences = ["```", "````", "``````"];
    const tags = ["markdown", "MARKDOWN", "Markdown"];
    const ends = ["", "\n", "  ", "  \n\n"];
    const inner = "  # Title  \n\ntext with trailing spaces  ";
    const cases = [];
    for (const lead of leads)
      for (const fence of fences)
        for (const tag of tags)
          for (const end of ends) cases.push([lead, fence, tag, end]);

    it.each(cases)("should split the wrapper off for lead=%j fence=%s tag=%s end=%j", (lead, fence, tag, end) => {
      const text = lead + fence + tag + "\n" + inner + "\n" + fence + end;
      const r = expectRoundTrip(text);
      expect(r.prefix).toBe(lead + fence + tag + "\n");
      expect(r.body).toBe(inner);
      expect(r.suffix).toBe("\n" + fence + end);
    });

    it.each(leads.flatMap((lead) => ends.map((end) => [lead, end])))(
      "should strip nothing when not wrapped: lead=%j end=%j",
      (lead, end) => {
        expectUnchanged(lead + inner + end);
      },
    );
  });

  it("AT-WRAP-17 should split sample-data.md so that body + newline equals sample-data.txt (INV-38)", () => {
    const md = loadSampleLf("sample-data.md");
    const txt = loadSampleLf("sample-data.txt");
    const r = expectRoundTrip(md);
    expect(r.prefix).toBe("````markdown\n");
    expect(r.suffix).toBe("\n````\n");
    expect(r.body + "\n").toBe(txt);
  });

  it.each([
    ["one blank line", "```markdown\n\n```"],
    ["two blank lines", "```markdown\n\n\n```"],
  ])("AT-WRAP-19 should strip nothing when the wrapper holds only blank lines (%s)", (_name, text) => {
    expectUnchanged(text);
  });
});

// Why: Leading blank lines are read line by line, in time linear in their number (5.13 rule 1): the old pattern tried every way to split them into lines, doubling the time with each line, so that 30 lines took about 17 s. This check runs always (not only with GRSMD_PERF=1): it now takes well under 1 ms, so the budget leaves a margin of over 1,000 times on a loaded machine.
const LEADING_BUDGET_MS = 1000;

describe("splitMarkdownWrapper: many leading blank lines (5.13 rule 1, ReDoS)", () => {
  const timed = (text: string) => {
    const t0 = performance.now();
    const r = expectRoundTrip(text);
    return { r, ms: performance.now() - t0 };
  };

  it("AT-WRAP-20 should leave 30 leading blank lines before a heading unchanged, within 1,000 ms", () => {
    const text = "\n \n\t\n".repeat(10) + "## Section 0\n\nParagraph 0.\n";
    const { r, ms } = timed(text);
    expect(r).toEqual({ prefix: "", body: text, suffix: "" });
    expect(ms).toBeLessThan(LEADING_BUDGET_MS);
  });

  it("AT-WRAP-21 should put 10,000 leading blank and whitespace-only lines before a wrapper into the prefix within 1,000 ms", () => {
    const lead = "\n  \n\t \n".repeat(3333) + "\n";
    const text = lead + "```markdown\n# Hello\n```\n";
    const { r, ms } = timed(text);
    expect(r).toEqual({ prefix: lead + "```markdown\n", body: "# Hello", suffix: "\n```\n" });
    expect(ms).toBeLessThan(LEADING_BUDGET_MS);
  });

  // Why: The range of the white space of rule 1 is any white space but the newline (as \s), not only spaces and tabs; the old pattern passes this too, and a fix narrowed to [ \t] fails it.
  it("AT-WRAP-22 should put blank lines of NBSP, U+3000, form feed and vertical tab into the prefix, and strip nothing with white space before the fence", () => {
    const lead = " \n\u3000\n\f\n\v\n\u00a0\t \n";
    const r = expectRoundTrip(lead + "```markdown\n# Hello\n```");
    expect(r).toEqual({ prefix: lead + "```markdown\n", body: "# Hello", suffix: "\n```" });
    expectUnchanged("\n \u3000```markdown\n# Hello\n```");
  });
});

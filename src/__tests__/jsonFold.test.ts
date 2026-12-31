import { describe, it, expect, vi } from "vitest";
import { foldJsonOnce, unfoldJsonOnce } from "../js/jsonFold.ts";

// Spec: INV-92.

// Why: The timing (AT-JFO-13) is checked only with GRSMD_PERF=1 (test spec AT.1, review L7), because a loaded machine must not fail it; the result is checked always.
const PERF = process.env.GRSMD_PERF === "1";

const OWNER_BEFORE = [
  "{",
  '  "x": {',
  '    "aaa":"111",',
  '    "bbb":"222"',
  "  },",
  '  "y": {',
  '    "ccc":"333"',
  "  }",
  "}",
].join("\n");

const OWNER_AFTER = ["{", '  "x": { "aaa":"111", "bbb":"222" },', '  "y": { "ccc":"333" }', "}"].join("\n");

describe("jsonFold (INV-92; NE-10, NE-22)", () => {
  it("AT-JFO-01 should put each depth-1 object on one line at one fold of the owner's example", () => {
    expect(foldJsonOnce(OWNER_BEFORE)).toEqual({ text: OWNER_AFTER, changed: true });
  });

  it("AT-JFO-02 should give the text before the fold exactly at the unfold of the owner's example", () => {
    expect(unfoldJsonOnce(OWNER_AFTER, "  ")).toEqual({ text: OWNER_BEFORE, changed: true });
  });

  it("AT-JFO-03 should fold the deepest first in a deeper nesting, one level per call", () => {
    const text = ["{", '  "a": {', '    "b": [', "      1,", "      2", "    ],", '    "c": 3', "  }", "}"].join("\n");
    const once = foldJsonOnce(text);
    expect(once).toEqual({ text: ["{", '  "a": {', '    "b": [ 1, 2 ],', '    "c": 3', "  }", "}"].join("\n"), changed: true });
    const twice = foldJsonOnce(once.text as string);
    expect(twice).toEqual({ text: ["{", '  "a": { "b": [ 1, 2 ], "c": 3 }', "}"].join("\n"), changed: true });
  });

  it("AT-JFO-04 should never fold the root, and give changed false and the same text when nothing is left", () => {
    expect(foldJsonOnce(OWNER_AFTER)).toEqual({ text: OWNER_AFTER, changed: false });
    expect(foldJsonOnce('{\n  "a": 1\n}')).toEqual({ text: '{\n  "a": 1\n}', changed: false });
    expect(foldJsonOnce("42")).toEqual({ text: "42", changed: false });
  });

  it("AT-JFO-05 should give an error for invalid JSON in both commands", () => {
    expect(foldJsonOnce('{\n  "a": [\n 1,\n ]\n}')).toEqual({ error: "invalid" });
    expect(unfoldJsonOnce("{a: 1}", "  ")).toEqual({ error: "invalid" });
    expect(foldJsonOnce("")).toEqual({ error: "invalid" });
  });

  it("AT-JFO-06 should not split at or count brackets and commas inside strings", () => {
    const text = ["{", '  "s": [', '    "a,]b",', '    "c\\"{d"', "  ]", "}"].join("\n");
    const folded = foldJsonOnce(text);
    expect(folded).toEqual({ text: ["{", '  "s": [ "a,]b", "c\\"{d" ]', "}"].join("\n"), changed: true });
    expect(unfoldJsonOnce(folded.text as string, "  ")).toEqual({ text, changed: true });
  });

  it("AT-JFO-07 should unfold minified JSON from the root, one level per call", () => {
    const one = unfoldJsonOnce('{"a":[1,2],"b":{"c":"x"}}', "  ");
    expect(one).toEqual({ text: '{\n  "a":[1,2],\n  "b":{"c":"x"}\n}', changed: true });
    const two = unfoldJsonOnce(one.text as string, "  ");
    expect(two).toEqual({ text: '{\n  "a":[\n    1,\n    2\n  ],\n  "b":{\n    "c":"x"\n  }\n}', changed: true });
  });

  it("AT-JFO-08 should never unfold empty {} and [], and give changed false for nothing to unfold", () => {
    expect(unfoldJsonOnce('{\n  "a": {},\n  "b": [ ]\n}', "  ")).toEqual({ text: '{\n  "a": {},\n  "b": [ ]\n}', changed: false });
    expect(unfoldJsonOnce("[]", "\t")).toEqual({ text: "[]", changed: false });
  });

  it("AT-JFO-09 should indent the unfolded lines by the pair's line indent plus the unit, and keep what follows the close bracket", () => {
    const text = '[\n\t{"a": 1, "b": [2]}, 3\n]';
    expect(unfoldJsonOnce(text, "\t")).toEqual({ text: '[\n\t{\n\t\t"a": 1,\n\t\t"b": [2]\n\t}, 3\n]', changed: true });
  });

  it("AT-JFO-10 should unfold two pairs of the same depth on one line in one call", () => {
    const text = '{\n  "p": [1], "q": {"r": 2}\n}';
    expect(unfoldJsonOnce(text, "  ")).toEqual({ text: '{\n  "p": [\n    1\n  ], "q": {\n    "r": 2\n  }\n}', changed: true });
  });

  it("AT-JFO-16 should preserve indentation while searching for each line start at most once when unfolding many pairs", () => {
    const lines = [
      { indent: "  ", pairs: 2000 },
      { indent: "\t", pairs: 2 },
    ];
    const before = lines.map(({ indent, pairs }) => indent + Array(pairs).fill("[1,2]").join(", "));
    const after = lines.map(({ indent, pairs }) => indent + Array(pairs).fill(`[\n${indent}  1,\n${indent}  2\n${indent}]`).join(", "));
    const text = `[\n${before.join(",\n")}\n]`;
    const lastIndexOf = vi.spyOn(String.prototype, "lastIndexOf");
    try {
      const unfolded = unfoldJsonOnce(text, "  ");
      const lineSearches = lastIndexOf.mock.calls.filter(([search]) => search === "\n").length;
      expect(lineSearches).toBeLessThanOrEqual(lines.length);
      expect(unfolded).toEqual({ text: `[\n${after.join(",\n")}\n]`, changed: true });
    } finally {
      lastIndexOf.mockRestore();
    }
  });

  it("AT-JFO-11 should drop empty lines and trailing blanks inside a pair at a fold, and keep text after the close bracket", () => {
    const text = '[\n  {\n\n    "a": 1   \n  }  , 2\n]';
    expect(foldJsonOnce(text)).toEqual({ text: '[\n  { "a": 1 }  , 2\n]', changed: true });
  });

  it("AT-JFO-12 should join pairs that share a line at a fold (close of one, open of the next)", () => {
    const text = '[\n  {\n    "a": 1\n  }, {\n    "b": 2\n  }\n]';
    expect(foldJsonOnce(text)).toEqual({ text: '[\n  { "a": 1 }, { "b": 2 }\n]', changed: true });
  });

  it("AT-JFO-14 (INV-92) should change only the folded pairs at a fold, and keep blanks at the end of other lines (NE-22, G8)", () => {
    const text = '{\n  "a": {\n    "x": 1,\n    "y": 2\n  },   \n  "b": 3   \n}\n';
    expect(foldJsonOnce(text)).toEqual({ text: '{\n  "a": { "x": 1, "y": 2 },   \n  "b": 3   \n}\n', changed: true });
    // Why: Blanks after the open bracket are inside the pair, and text before it stays.
    const open = '{  \n  "k" :  {   \n    "v": 1\n  } \t\n}';
    expect(foldJsonOnce(open)).toEqual({ text: '{  \n  "k" :  { "v": 1 } \t\n}', changed: true });
  });

  it('AT-JFO-15 (INV-92) should join the members with ", " at a fold wherever the commas were written (NE-22)', () => {
    // Why: The commas stand at the line start, on a line of their own, and after blanks.
    const commaFirst = '{\n  "a": {\n      "x": 1\n    , "y": 2\n    ,\n    "z" :  3 ,\n    "w": [1,2]\n  }\n}';
    expect(foldJsonOnce(commaFirst)).toEqual({ text: '{\n  "a": { "x": 1, "y": 2, "z" :  3, "w": [1,2] }\n}', changed: true });
    // Why: The lines of a member over lines are trimmed and joined with one space.
    expect(foldJsonOnce('[\n  {\n    "k":\n\n      [1, 2]\n  }\n]')).toEqual({ text: '[\n  { "k": [1, 2] }\n]', changed: true });
    // Why: This pair over lines has no member.
    expect(foldJsonOnce('{\n  "e": [\n\n  ]\n}')).toEqual({ text: '{\n  "e": [ ]\n}', changed: true });
  });

  it("AT-JFO-13 (INV-92) should fold a 1 MB JSON twice and unfold it back to the same text (within 5,000 ms with GRSMD_PERF=1)", () => {
    const item = (i: number) => `  {\n    "id": ${i},\n    "name": "item ${i}",\n    "tags": [\n      "a",\n      "b"\n    ]\n  }`;
    const items = [];
    for (let i = 0; i < 12000; i++) items.push(item(i));
    const text = "[\n" + items.join(",\n") + "\n]";
    expect(text.length).toBeGreaterThan(1000000);
    const t0 = performance.now();
    const f1 = foldJsonOnce(text);
    const f2 = foldJsonOnce(f1.text as string);
    const u1 = unfoldJsonOnce(f2.text as string, "  ");
    const u2 = unfoldJsonOnce(u1.text as string, "  ");
    if (PERF) expect(performance.now() - t0).toBeLessThan(5000);
    expect((f2.text as string).split("\n")).toHaveLength(12002);
    expect(u2.text).toBe(text);
  });
});

import { describe, expect, it } from "vitest";
import HljsColorizer from "../js/classes/HljsColorizer.ts";
import { CONFIG } from "../js/config.ts";
import { jsonCommentHeads, jsonHead, jsonHtml, jsonPieces, jsonTokens } from "../js/jsonTokens.ts";
import { lineStarts } from "../js/nearScreenRange.ts";
import { lineTokens } from "../js/longLineTokens.ts";
import type { JsonHeads, JsonState } from "../js/jsonTokens.ts";

// Spec: SC-44, INV-148, AT-JWC.

const highlighter = new HljsColorizer();

function finish<T>(work: Generator<void, T>): T {
  let next = work.next();
  while (!next.done) next = work.next();
  return next.value;
}

function heads(text: string, previous: JsonHeads | null = null) {
  return finish(jsonCommentHeads(text, lineStarts(text), previous));
}

function fromPieces(line: string, size = CONFIG.codeEdit.jsonPieceChars) {
  const pieces = finish(jsonPieces(line, false, size));
  return pieces.states.map((state, index) => jsonHtml(line, pieces.cuts[index], pieces.cuts[index + 1], state)).join("");
}

function colorRuns(html: string) {
  const result = lineTokens(html);
  return { text: result.text, colors: result.tokens };
}

describe("AT-JWC JSON tokens (INV-148)", () => {
  it.each([
    '{"key":"value","other":true,"missing":null,"off":false}',
    '["a\\\\b","a\\"b","\\u1234",-2.37e-12,0,2E+10,0.5]',
    '  "a\\"b"   : "/* not a comment */",',
    '{"a":1,/* hello */"b":2}// tail',
    '["<tag>&\'",false,null]',
    '{"unfinished": "value',
    '{"unfinished": -123.45e',
    '  /* unfinished',
    '{"a":true,"b":false,"c":null}',
    '[-1,0,1.2,3.14e+5]',
  ])("AT-JWC-01 should match the bundled highlighter for %s", (line) => {
    const expected = highlighter.color(line, "json");
    expect(expected.isFailed).toBe(false);
    expect(colorRuns(jsonHtml(line))).toEqual(colorRuns(expected.html));
    expect(colorRuns(fromPieces(line, 3))).toEqual(colorRuns(expected.html));
  });

  it.each([2048, 2049, 130001, 160000])("AT-JWC-02 should keep the same color ranges at %i characters", (length) => {
    const tail = '":"a\\"b","n":-2.5e+8,"x":false}';
    const line = '{"' + "k".repeat(length - 2 - tail.length) + tail;
    expect(line).toHaveLength(length);
    expect(colorRuns(fromPieces(line))).toEqual(colorRuns(highlighter.color(line, "json").html));
  });

  it("AT-JWC-03 should resume an escaped string, exponent and block comment at each individual character", () => {
    const line = '{"a\\"key":-1.2e-34,"x":"a\\\\b"}/*x*/';
    let state: JsonState = null;
    const values = [];
    for (const at of Array.from({ length: line.length }, (_, index) => index)) {
      const result = jsonTokens(line, at, at + 1, state);
      values.push(...result.tokens.map((token) => [token.kind, line.slice(token.start, token.end)]));
      state = result.state;
    }
    expect(state).toBeNull();
    expect(values.filter(([kind]) => kind === "number").map(([, value]) => value).join("")).toBe("-1.2e-34");
    expect(values.filter(([kind]) => kind === "attr").map(([, value]) => value).join("")).toBe('"a\\"key""x"');
    expect(values.filter(([kind]) => kind === "comment").map(([, value]) => value).join("")).toBe("/*x*/");
    expect(colorRuns(fromPieces(line, 1))).toEqual(colorRuns(highlighter.color(line, "json").html));
  });

  it("AT-JWC-04 should close a comment carried into a line before reading a key", () => {
    const line = 'inside */ "key": null';
    const { tokens, state } = jsonTokens(line, 0, line.length, jsonHead(true));
    expect(tokens.map(({ kind, start, end }) => [kind, line.slice(start, end)])).toEqual([
      ["comment", "inside */"],
      ["attr", '"key"'],
      ["punctuation", ":"],
      ["literal", "null"],
    ]);
    expect(state).toBeNull();
  });

  it("AT-JWC-05 should skip the comment scan and allocate no table for a text without an opener", () => {
    const text = '"//"\n'.repeat(100000);
    const work = jsonCommentHeads(text, lineStarts(text));
    const first = work.next();
    expect(first.done).toBe(true);
    expect((first.value as JsonHeads).heads).toBeNull();
  });

  it("AT-JWC-06 should ignore quoted and escaped delimiters and delimiters after a line comment", () => {
    const text = [
      '"/*"',
      '"escaped \\" /*"',
      '// /*',
      '/* real',
      '',
      '"*/" // /*',
      '0',
      '/* again */ 1',
    ].join("\n");
    expect([...heads(text).heads!]).toEqual([0, 0, 0, 0, 1, 1, 0, 0]);
  });

  it("AT-JWC-07 should carry a comment to a distant line in one scan and stop after the matching close", () => {
    const text = "/*\n" + "1,\n".repeat(99997) + "*/\nfalse";
    const table = heads(text).heads!;
    expect(table).toHaveLength(100000);
    expect([table[0], table[1], table[50000], table[99998], table[99999]]).toEqual([0, 1, 1, 1, 0]);
  });

  it("AT-JWC-08 should update the affected suffix after a line insertion, deletion or delimiter change", () => {
    let text = "0\n/* a\nb\n*/\n1\n/* c\nd\n*/";
    let old = heads(text);
    for (const next of [
      text.replace("a", "a\nextra"),
      text.replace("/* a", "// a"),
      text.replace("*/", "still inside"),
      text.replace("b\n", ""),
      text.replaceAll("/*", "//"),
      text,
    ]) {
      const updated = heads(next, old);
      expect(updated.heads).toEqual(heads(next).heads);
      old = updated;
      text = next;
    }
    expect(old.text).toBe(text);
  });

  it("AT-JWC-09 should keep a comment open across empty lines and close at a piece boundary", () => {
    const text = "/*\n\n\n*/\n1";
    expect([...heads(text).heads!]).toEqual([0, 1, 1, 1, 0]);
    expect(jsonTokens("", 0, 0, jsonHead(true)).state).toEqual(jsonHead(true));
    expect(colorRuns(fromPieces("/*x*/true", 4))).toEqual(colorRuns(highlighter.color("/*x*/true", "json").html));
  });

  it.each([
    "\u{1f600}",
    "a\u0301",
    "\u{1f469}\u200d\u{1f4bb}",
    "\u{1f1ef}\u{1f1f5}",
    "\u{1f44d}\u{1f3fd}",
    "a" + "\u0301".repeat(100),
  ])("AT-JWC-44 should keep the grapheme %s in one piece", (cluster) => {
    const line = "x".repeat(511) + cluster + "y".repeat(1024);
    const { cuts } = finish(jsonPieces(line, false, 512));
    expect(cuts[1]).toBe(511 + cluster.length);
    expect(cuts.at(-1)).toBe(line.length);
    expect(cuts.some((cut) => cut > 511 && cut < 511 + cluster.length)).toBe(false);
  });

  it("AT-JWC-45 should escape markup in every token and in unrecognized text", () => {
    const line = '{"<img>":"<script>&"}/*<b>*/<iframe>';
    const html = fromPieces(line, 4);
    expect(html).not.toMatch(/<(?:script|img|iframe|b)>/);
    expect(lineTokens(html).text).toBe(line);
  });

  it("AT-JWC-62 should match the bundled JSON extensions, including a doctag across a piece cut", () => {
    const long = "// " + "x".repeat(507) + " TODO: review " + "x".repeat(2050);
    const samples = [
      "// TODO: review",
      long,
      "/* FIXME: review */",
      "{'key': +12, 'other': Infinity, 'last': -Infinity, 'missing': NaN, 'hex': +0xFF, 'value': '/*'}",
    ];
    for (const line of samples) {
      const expected = colorRuns(highlighter.color(line, "json").html);
      expect(colorRuns(jsonHtml(line))).toEqual(expected);
      expect(colorRuns(fromPieces(line))).toEqual(expected);
    }
    expect([...heads("'/*'\nfalse").heads!]).toEqual([0, 0]);
  });

  it("AT-JWC-46 should record the state at a cut through a key whose colon follows a later cut", () => {
    const line = '"' + "k".repeat(3000) + '"    : false';
    const { cuts, states } = finish(jsonPieces(line, false, 512));
    expect(states[1]?.kind).toBe("attr");
    expect(states[4]?.end).toBe(3002);
    expect(jsonTokens(line, cuts[4], cuts[5], states[4]).tokens).toEqual([{ kind: "attr", start: cuts[4], end: cuts[5] }]);
  });
});

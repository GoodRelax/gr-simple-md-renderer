import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { displayWidth, codePointWidth, unpackRanges } from "../js/textWidth.ts";

// Spec: INV-61, 5.14.13.

const here = dirname(fileURLToPath(import.meta.url));

describe("AT-TW displayWidth", () => {
  it.each([
    ["", 0],
    ["abc", 3],
    ["A1 !~", 5],
    ["\u6f22\u5b57", 4], // Why: These are kanji.
    ["\u304b\u306a\u30ab\u30ca", 8], // Why: These are hiragana and katakana.
    ["\uff21\uff11", 4], // Why: These are full-width A 1.
    ["\uff01\u3001\u3002", 6], // Why: This is full-width punctuation.
    ["\u3000", 2], // Why: This is the ideographic space.
    ["\uff76\uff85", 2], // Why: Half-width katakana (H) counts 1 each.
    ["\u25cb", 1], // Why: The white circle is Ambiguous.
    ["\u2460", 1], // Why: The circled one is Ambiguous.
    ["\u03b1", 1], // Why: The Greek alpha is Ambiguous.
    ["\u203b\u00d7", 2], // Why: The reference mark and the multiplication sign are Ambiguous.
    ["e\u0301", 1], // Why: This is e + combining acute (Mn).
    ["\u0488", 0], // Why: This is the combining cyrillic hundred thousands sign (Me).
    ["\u200d", 0], // Why: This is ZWJ (Cf).
    ["\u200b\u2060\ufeff\u00ad", 0], // Why: These are zero-width space, word joiner, BOM and soft hyphen (Cf).
    ["\ufe0f", 0], // Why: This is variation selector 16 (Mn).
    ["\udb40\udd00", 0], // Why: This is variation selector 17, U+E0100 (surrogate pair).
    ["\t", 1],
    ["\ud840\udc0b", 2], // Why: This is CJK extension B U+2000B (surrogate pair).
    ["\u0600", 1], // Why: The Arabic number sign is Cf but visible (prepended concatenation mark).
    ["\u304b\u3099", 2], // Why: This is ka + combining voiced mark (W and Mn: 0).
    ["a|b\\|c", 6],
  ])("should give %j the width %i", (text, width) => {
    expect(displayWidth(text)).toBe(width);
  });

  it("should add up the parts of a ZWJ emoji sequence and count VS16 as 1 (known limits, 5.14.13)", () => {
    // Why: man + ZWJ + woman is 2 + 0 + 2, though it is shown as one glyph of width 2.
    expect(displayWidth("\ud83d\udc68\u200d\ud83d\udc69")).toBe(4);
    // Why: The heavy black heart (N) + VS16 is 1 + 0, though it is shown as 2.
    expect(displayWidth("\u2764\ufe0f")).toBe(1);
  });

  it.each([
    [0x10ff, 1],
    [0x1100, 2],
    [0x115f, 2],
    [0x1160, 1], // Why: The Hangul jungseong filler is Lo, N.
    [0x303e, 2],
    [0x303f, 1],
    [0xff60, 2],
    [0xff61, 1],
    [0x1f1e6, 1], // Why: The regional indicator is N.
    [0x1f600, 2], // Why: The emoji is W.
    [0x1f3fb, 2], // Why: The skin tone modifier is W (known limit 5.14.13 (2)).
    [0x20000, 2],
    [0x3fffd, 2], // Why: An unassigned code point here is W by default.
    [0xe0001, 0], // Why: The language tag is Cf.
  ])("should give the boundary %d the width %i", (cp, width) => {
    expect(codePointWidth(cp)).toBe(width);
  });

  it.skipIf(process.versions.unicode !== "16.0")("should make the zero table exactly Mn + Me + Cf minus the 13 prepended concatenation marks (Unicode 16.0)", () => {
    const marks = new Set([0x600, 0x601, 0x602, 0x603, 0x604, 0x605, 0x6dd, 0x70f, 0x890, 0x891, 0x8e2, 0x110bd, 0x110cd]);
    const re = /^[\p{Mn}\p{Me}\p{Cf}]$/u;
    const wrong = [];
    for (let cp = 0; cp <= 0x10ffff; cp++) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      const zero = re.test(String.fromCodePoint(cp)) && !marks.has(cp);
      if ((codePointWidth(cp) === 0) !== zero) wrong.push(cp.toString(16));
      if (wrong.length > 5) break;
    }
    expect(wrong).toEqual([]);
  });

  it("should read the packed tables in unpackRanges: base-36 gaps and lengths, sorted and disjoint", () => {
    expect(unpackRanges("1.0,2.1,a.z")).toEqual([[1, 1], [3, 4], [14, 49]]);
    const src = readFileSync(resolve(here, "../js/textWidth.ts"), "utf8");
    for (const name of ["WIDE_PACKED", "ZERO_PACKED"]) {
      const m = new RegExp(`const ${name} =([^;]+);`).exec(src) as RegExpExecArray;
      const packed = m[1].replace(/[\s"+]/g, "");
      const ranges = unpackRanges(packed);
      expect(ranges.length, name).toBeGreaterThan(100);
      for (let i = 0; i < ranges.length; i++) {
        expect(ranges[i][0] <= ranges[i][1], name).toBe(true);
        if (i > 0) expect(ranges[i][0] > ranges[i - 1][1], name).toBe(true);
      }
    }
  });

  it("should name in the module the Unicode version and how its tables were made, and read no CONFIG / window / document (its one import is the pure ranges.ts)", () => {
    const src = readFileSync(resolve(here, "../js/textWidth.ts"), "utf8");
    expect(src).toMatch(/Unicode 16\.0\.0/);
    expect(src).toMatch(/EastAsianWidth\.txt/);
    expect(src).toMatch(/DerivedGeneralCategory\.txt/);
    expect([...src.matchAll(/\bimport\b.*/g)].map(([line]) => line.trim())).toEqual(['import { firstInOrder } from "./ranges.ts";']);
    expect(src).not.toMatch(/\b(window|document|CONFIG)\b/);
  });
});

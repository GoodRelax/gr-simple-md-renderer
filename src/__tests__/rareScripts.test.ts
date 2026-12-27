// Spec: 5.28.2 (2), INV-135 (2).

import { describe, it, expect } from "vitest";
import { fontSearchCost, rareParts, slowParts } from "../js/rareScripts.ts";

describe("AT-RSC rare parts in the text of a diagram (5.28.2 (2), INV-135 (2))", () => {
  it.each([
    ["Latin and digits", "Read 12 files, then stop."],
    ["Vietnamese and phonetic letters", "Ti\u1ebfng Vi\u1ec7t \u0259 \u1d40"],
    ["Japanese", "\u5c0e\u5165\u3059\u308b\u30ab\u30bf\u30ab\u30ca\u3002\uff21\uff76\u2f00"],
    ["Chinese, Bopomofo and rare ideographs", "\u7b80\u4f53\u4e2d\u6587 \u3105 \u3400\u{20000}\u{30000}\uf900 \u845b\u{e0100}"],
    ["Korean", "\ud55c\uad6d\uc5b4 \u1100\u3131"],
    ["Thai, Lao, Khmer, Myanmar and Tibetan", "\u0e20\u0e32\u0e29\u0e32 \u0e81\u0eb2 \u1781\u17d2\u1798 \u1019\u103c\u1014 \u0f56\u0f7c"],
    ["Arabic, Hebrew and Thaana", "\u0627\u0644\u0639 \u0750 \ufb50\ufe70 \u05e2\u05d1\u05e8 \u078b\u07a8"],
    ["the scripts of India", "\u0939\u093f \u09ac\u09be \u0a2a\u0a70 \u0a97\u0ac1 \u0b13\u0b21 \u0ba4\u0bae \u0c24\u0c46 \u0c95\u0ca8 \u0d2e\u0d32 \u0dc3\u0dd2"],
    ["Russian, Greek, Armenian and Georgian", "\u0440\u0443 \u03b5\u03bb\u1f00 \u0570\u0561 \u10e5\u10d0"],
    ["Amharic, Yi and Inuktitut", "\u12a0\u121b\u1380 \ua188\ua320 \u1403\u14c4"],
    ["emoji, flags, marks, signs and letters of mathematics", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467} \u{1f1ef}\u{1f1f5} \u{1f3f4}\u{e0067} \u26a0\ufe0f e\u0301 \u2192 \u2265 \u20ac \u{1d400}"],
    ["private use and the marks of formulas", "\ue0001m*l*\ue001 \ue0a0a\uf8ff\u{f0000}"],
    ["no letters", ""],
  ])("AT-RSC-01 should find no rare part in %s", (_name, text) => {
    expect(rareParts(text)).toBe(0);
  });

  it.each([
    ["one script", "\u1b05\u1b06\u1b07", 1],
    ["one script, and blanks", "\u1b05 \u1b06 a", 1],
    ["one script, with an ordinary letter or two blanks between", "\u1b05a\u1b06  \u1b07", 3],
    ["one script of 10, 11 and 21 letters", `${"\u13a0".repeat(10)}a${"\u13a0".repeat(11)}a${"\u13a0".repeat(21)}`, 6],
    ["an old script, and one of which a computer has some letters only", "\u{10300}\u{10301}\u{10d00}\u{10d01}", 4],
    ["two scripts", "\u1b05\uaa00\u1b05", 3],
    ["two scripts of one block", "\u1720\u1740\u1720\u1740", 4],
    ["two other scripts of one block, one of them a slowest one", "\u{11083}\u{110d0}", 4],
    ["the later blocks of Tamil and Sinhala", "\u{11fc0}\u{111e1}", 2],
    ["the later blocks of Latin, Cyrillic, Ethiopic, Georgian, Canadian syllables and Devanagari", "\u{1df00}\u{1e030}\u{1e7e0}\u1c90\u{11ab0}\u{11b00}", 6],
    ["signs of old scripts between ordinary letters", "a\u{10100}a\u1735a\u1cd3a\ua830a\u{1ec71}a\ufe2e", 6],
    ["three signs that few fonts have", "a\u24ffa\ufe47a\ufe48", 3],
    ["a rare letter beside one for private use", "\ue000\u1b05", 1],
    ["the words of sentences in Cherokee and Javanese", "\u13e3\u13b3\u13a9 \u13a0\u13a1 \ua9a7\ua9a4\ua9ad \ua9a4\ua9a4", 2],
    ["the two slowest scripts, three times each", "\u{11103}\u{11104} \u{11105}a\u{110d0}\u{110d1}", 6],
    ["a slowest script of 11 letters, beside another one", `${"\u{11103}".repeat(11)}\u1b05`, 7],
  ])("AT-RSC-02 should count the parts of %s", (_name, text, count) => {
    expect(rareParts(text)).toBe(count);
  });

  it.each([
    ["Latin, Greek, Cyrillic, Hebrew, Arabic and Thai", "a\u00e9\u03b5\u0440\u05e2\u0627\u0e20\u1ebf", 0],
    ["Japanese, Chinese and Korean", "a\u5c0e\u3059\u30ab\u3002\uff21\u3105\ud55c", 0],
    ["dashes, arrows, signs of mathematics and drawn lines", "\u2014\u2026\u2192\u2265\u2460\u2500\u2588\u25cf", 0],
    ["a sentence in Hindi", "\u0939\u093f\u0928\u094d\u0926\u0940 \u092a\u0930\u0940", 1],
    ["Tamil, Khmer and Hindi between Latin letters", "a\u0ba4\u0bae b\u1781c \u0939", 3],
    ["two such scripts side by side", "\u0ba4\u1781\u0ba4\u1781", 4],
    ["marks, joined letters and letters of mathematics, each", "a\u1dfb\u1dfb\ufc00\u{1d400}", 4],
    ["emoji, flags and families", "\u{1f600}\u2714\u26a0\ufe0f\u{1f1ef}\u{1f1f5}\u{1f468}\u200d\u{1f469}\u{1fae0}", 0],
    ["rare letters, which rareParts() counts, between ordinary ones", "\u13a0\u13a1 a\u{10300}\u0ba4\u{11fc0}\u0ba4", 2],
  ])("AT-RSC-04 should count the parts in a font of their own: %s", (_name, text, count) => {
    expect(slowParts(text)).toBe(count);
  });

  it("AT-RSC-05 should give each letter a cost that rareParts() or slowParts() counts, and no other one", () => {
    const letters = Array.from({ length: 0x20000 }, (_, code) => String.fromCodePoint(code));
    const wrong = letters.filter((letter) => fontSearchCost(letter) > 0 !== rareParts(letter) + slowParts(letter) > 0);
    expect(wrong).toEqual([]);
  });
});

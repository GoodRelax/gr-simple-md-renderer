// Spec: 5.28.2 (2), INV-135 (2).

import { describe, it, expect } from "vitest";
import { rareRuns } from "../js/rareScripts.ts";

const BALINESE = "\u1b05\u1b06\u1b07";
const CHAKMA = "\u{11103}\u{11104}";

describe("AT-RSC rare scripts in the text of a diagram (5.28.2 (2), INV-135 (2))", () => {
  it.each([
    ["Latin and digits", "Read 12 files, then stop."],
    ["Japanese", "\u5c0e\u5165\u3059\u308b\u30ab\u30bf\u30ab\u30ca\u3002"],
    ["Chinese and Korean", "\u7b80\u4f53\u4e2d\u6587 \ud55c\uad6d\uc5b4"],
    ["Thai and Arabic", "\u0e20\u0e32\u0e29\u0e32\u0e44\u0e17\u0e22 \u0627\u0644\u0639\u0631\u0628\u064a\u0629"],
    ["Hebrew, Hindi, Russian and Greek", "\u05e2\u05d1\u05e8\u05d9\u05ea \u0939\u093f\u0928\u094d\u0926\u0940 \u0440\u0443\u0441\u0441\u043a\u0438\u0439 \u03b5\u03bb"],
    ["Yi and Inuktitut", "\ua188\ua320 \u1403\u14c4"],
    ["emoji, marks and signs", "\u{1f468}\u200d\u{1f469}\u200d\u{1f467} e\u0301 \u2192 \u2265 \u{1d400}"],
    ["private use and the marks of formulas", "\ue0001m*l*\ue001 \ue0a0a\uf8ff"],
    ["no letters", ""],
  ])("AT-RSC-01 should find no rare script in %s", (_name, text) => {
    expect(rareRuns(text)).toBe(0);
  });

  it("AT-RSC-02 should count letters of one rare script that follow each other as one piece", () => {
    expect([rareRuns(BALINESE.repeat(100)), rareRuns(CHAKMA.repeat(100)), rareRuns(`the word ${BALINESE} here`), rareRuns(`${BALINESE} `.repeat(100))]).toEqual([1, 1, 1, 1]);
  });

  it("AT-RSC-03 should count a piece each time the script changes", () => {
    expect([rareRuns((BALINESE + CHAKMA).repeat(10)), rareRuns(`${BALINESE}a`.repeat(10)), rareRuns("\ue000\u1b05")]).toEqual([20, 10, 1]);
  });
});

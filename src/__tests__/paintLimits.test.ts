// Spec: 5.28.2 (2), INV-135 (2).

import { describe, it, expect } from "vitest";
import { LARGEST_LETTERS_PX, WIDEST_LINE_PX, dashesOn, limitedFont, limitedLetters, limitedWidth } from "../js/paintLimits.ts";

describe("AT-PNT the limits of painting (5.28.2 (2), INV-135 (2))", () => {
  it.each<[string | number, number, number | null]>([
    [16, 16, 16],
    ["48px", 16, 48],
    [LARGEST_LETTERS_PX, 16, LARGEST_LETTERS_PX],
    ["101px", 16, LARGEST_LETTERS_PX],
    ["30pt", 16, 40],
    ["5IN", 16, LARGEST_LETTERS_PX],
    ["9vw", 16, LARGEST_LETTERS_PX],
    ["2vw", 16, 40],
    ["3vh", 16, 30],
    ["2pc", 16, 32],
    ["2rem", 40, 32],
    ["2.54cm", 16, 96],
    ["12.7mm", 16, 48],
    ["2ex", 40, 40],
    ["3ch", 40, 60],
    [".5em", 40, 20],
    ["200%", 30, 60],
    ["2em", 60, LARGEST_LETTERS_PX],
    ["large", 16, null],
    ["", 16, null],
  ])("AT-PNT-01 should limit letters of %s in letters of %i px to %s px", (size, around, px) => {
    expect(limitedLetters(size, around)).toBe(px);
  });

  it("AT-PNT-02 should keep a font that is not too large as it is, and all but the size of one that is", () => {
    const font = { family: "a", size: LARGEST_LETTERS_PX, weight: 400 };
    expect(limitedFont(font)).toBe(font);
    expect(limitedFont({ ...font, size: 101 })).toEqual(font);
  });

  it.each<[string, number, number | null]>([
    ["2", 0, 2],
    ["4px", 16, 4],
    ["1000px", 16, WIDEST_LINE_PX],
    ["9999999999px", 16, WIDEST_LINE_PX],
    ["11in", 16, WIDEST_LINE_PX],
    ["1.5em", 100, 150],
    ["11em", 100, WIDEST_LINE_PX],
    ["10%", 500, 50],
    ["101%", 1000, WIDEST_LINE_PX],
    ["", 16, null],
  ])("AT-PNT-04 should limit a line of the width %s, with a share of %i px, to %s px", (width, whole, px) => {
    expect(limitedWidth(width, whole)).toBe(px);
  });

  it.each<[string, number]>([
    ["5", 60],
    ["1", 300],
    ["2.5px 3.5PX", 100],
    ["3 3", 100],
    ["4,2,1,3", 120],
    ["1 2 3", 150],
    ["0 5", 120],
    ["0 0 0 1", 1200],
    ["none", 0],
  ])("AT-PNT-03 should count the dashes that the pattern %s puts on a line of 600 px: %i", (pattern, dashes) => {
    expect(dashesOn(pattern, 600)).toBe(dashes);
  });

  it.each(["0.5", "5 0.999", "0.00001px", "0", "0 0", "-0 5", "-5", "5em", "5 1ex", "5ch", "5cm", "5%", "1in 4px", "5pt", "5vw", "calc(5px)", "var(--a)", "1e3", "large", "5 none", ""])("AT-PNT-05 should count the dashes of a pattern that only a crafted text has as endless: %s", (pattern) => {
    expect(dashesOn(pattern, 1)).toBe(Infinity);
  });
});

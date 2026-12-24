import { describe, it, expect } from "vitest";
import {
  areSameBytes,
  charCodesOf,
  countBefore,
  endOfMarksIn,
  endOfRun,
  firstInOrder,
  firstIndexIn,
  forEachCodePoint,
  forEachIndex,
  halveTo,
  indexRange,
  lastIndexIn,
  lineStartIn,
  mixedCodesOf,
  marksOf,
  nextMarkIn,
  occurrences,
  placesOf,
  sameEndLength,
  sameStartLength,
  sameTextEnd,
  sameTextStart,
  sizeBefore,
  startOfRun,
  swappedBytesOf,
  walkBackWhile,
  walkWhile,
} from "../js/ranges.ts";

// Why: Only ranges.ts moves an index by hand (review standard R3 "Boundaries and Indexes"), so each function is checked at its bounds: an empty range, the first index, the last one and none.

const GRINNING_FACE = "\ud83d\ude00";
const HIGH_SURROGATE = "\ud83d";
const HIRAGANA_A = "\u3042";
const NO_BREAK_SPACE = "\u00a0";

function visited(walk: (visit: (index: number) => void) => void): number[] {
  const indexes: number[] = [];
  walk((index) => indexes.push(index));
  return indexes;
}

describe("AT-IRG index ranges are half open, and one tested place moves the index", () => {
  it("AT-IRG-01 should give [start, end) in order from indexRange and forEachIndex, and nothing for an empty or a turned range", () => {
    const walks: Array<(start: number, end: number) => number[]> = [indexRange, (start, end) => visited((visit) => forEachIndex(start, end, visit))];
    for (const indexes of walks) {
      expect(indexes(2, 5)).toEqual([2, 3, 4]);
      expect(indexes(3, 4)).toEqual([3]);
      expect(indexes(3, 3)).toEqual([]);
      expect(indexes(4, 2)).toEqual([]);
    }
  });

  it("AT-IRG-02 should stop firstIndexIn at the first that holds, and give the end when none does (start for an empty or a turned range)", () => {
    const asked: number[] = [];
    const first = firstIndexIn(1, 6, (index) => asked.push(index) === 3);
    expect([first, asked]).toEqual([3, [1, 2, 3]]);
    expect(firstIndexIn(1, 6, (index) => index === 1)).toBe(1);
    expect(firstIndexIn(1, 6, (index) => index === 5)).toBe(5);
    expect(firstIndexIn(1, 6, (index) => index === 6)).toBe(6);
    expect(firstIndexIn(4, 4, () => true)).toBe(4);
    expect(firstIndexIn(5, 2, () => true)).toBe(5);
  });

  it("AT-IRG-03 should go back from the last index in lastIndexIn, and give start - 1 when none holds", () => {
    const asked: number[] = [];
    const last = lastIndexIn(1, 6, (index) => asked.push(index) === 3);
    expect([last, asked]).toEqual([3, [5, 4, 3]]);
    expect(lastIndexIn(1, 6, (index) => index === 1)).toBe(1);
    expect(lastIndexIn(1, 6, (index) => index === 0)).toBe(0);
    expect(lastIndexIn(0, 6, () => false)).toBe(-1);
    expect(lastIndexIn(0, 0, () => true)).toBe(-1);
  });

  it("AT-IRG-04 should find every possible place in firstInOrder, the end included, and ask no index outside the range", () => {
    for (const length of indexRange(0, 18)) {
      for (const place of indexRange(3, 3 + length + 1)) {
        const asked: number[] = [];
        const holds = (index: number) => asked.push(index) > 0 && index >= place;
        expect(firstInOrder(3, 3 + length, holds)).toBe(place);
        expect(asked.every((index) => index >= 3 && index < 3 + length)).toBe(true);
        expect(asked.length).toBeLessThanOrEqual(Math.ceil(Math.log2(length + 1)));
      }
    }
  });

  it("AT-IRG-05 should go on in halveTo after all that one probe passed, and read no item twice", () => {
    // Why: The null items stand for hidden children, which a probe skips.
    const items = [1, null, 2, null, null, null, 3, 9, null, 10];
    const read: number[] = [];
    const found = halveTo(0, items.length, (middle, end) => {
      const at = firstIndexIn(middle, end, (index) => read.push(index) > 0 && items[index] !== null);
      return at === end || (items[at] as number) > 5 ? middle : at + 1;
    });
    expect(found).toBe(7);
    expect(new Set(read).size).toBe(read.length);
    expect(halveTo(2, 2, () => 9)).toBe(2);
  });

  it("AT-IRG-06 should take steps of any length in walkWhile, stop where the step stays, and never pass the end", () => {
    const places: number[] = [];
    const end = walkWhile(0, 7, (at) => {
      places.push(at);
      return at + 3;
    });
    expect([end, places]).toEqual([7, [0, 3, 6]]);
    expect(walkWhile(0, 7, (at) => (at === 4 ? at : at + 2))).toBe(4);
    expect(walkWhile(5, 7, () => 1)).toBe(5);
    expect(walkWhile(7, 7, (at) => at + 1)).toBe(7);
    expect(walkWhile(8, 7, (at) => at + 1)).toBe(8);
  });

  it("AT-IRG-07 should give the ends of a run from endOfRun and startOfRun, up to the ends of the items", () => {
    const isA = (character: string) => character === "a";
    expect([endOfRun("aaba", 0, isA), endOfRun("aaba", 2, isA), endOfRun("aaba", 3, isA), endOfRun("aaba", 4, isA)]).toEqual([2, 2, 4, 4]);
    expect([startOfRun("abaa", 4, isA), startOfRun("abaa", 2, isA), startOfRun("abaa", 1, isA), startOfRun("abaa", 0, isA)]).toEqual([2, 2, 0, 0]);
  });

  it("AT-IRG-08 should add only the items before the end in sizeBefore", () => {
    const sizeOf = (word: string) => word.length;
    expect([0, 1, 3].map((end) => sizeBefore(["a", "bb", "ccc"], end, sizeOf))).toEqual([0, 1, 6]);
  });

  it("AT-IRG-09 should compare up to the shorter list and the limit in sameStartLength, sameEndLength and areSameBytes", () => {
    expect(sameStartLength([1, 2, 3], [1, 2, 4])).toBe(2);
    expect(sameStartLength([1, 2], [1, 2, 3])).toBe(2);
    expect(sameStartLength([], [1])).toBe(0);
    expect(sameEndLength([1, 2, 3], [9, 2, 3], 3)).toBe(2);
    expect(sameEndLength([5, 5, 5], [5, 5], 1)).toBe(1);
    expect(sameEndLength([1], [1], 0)).toBe(0);
    const bytes = (...values: number[]) => Uint8Array.from(values);
    expect(areSameBytes(bytes(), bytes())).toBe(true);
    expect(areSameBytes(bytes(1, 2), bytes(1, 2))).toBe(true);
    expect(areSameBytes(bytes(1, 2), bytes(1, 3))).toBe(false);
    expect(areSameBytes(bytes(1, 2), bytes(1, 2, 0))).toBe(false);
  });

  it("AT-IRG-10 should find every place of a change in sameTextStart and sameTextEnd, around the block of 256 characters too", () => {
    for (const length of [0, 1, 255, 256, 257, 511, 512, 513, 1300]) {
      const text = "ab".repeat(length).slice(0, length);
      expect(sameTextStart(text, text)).toBe(length);
      for (const at of [0, 1, 254, 255, 256, 257, 511, 768, length - 1].filter((place) => place >= 0 && place < length)) {
        const changed = `${text.slice(0, at)}#${text.slice(at + 1)}`;
        expect(sameTextStart(text, changed)).toBe(at);
        expect(sameTextEnd(text, changed, length)).toBe(length - 1 - at);
      }
    }
    expect(sameTextStart("abc", "abcd")).toBe(3);
    expect(sameTextEnd("xxxx", "xxxxx", 2)).toBe(2);
  });

  it("AT-IRG-11 should give every code unit from charCodesOf, change the two bytes over in swappedBytesOf, and take a surrogate pair as one and a lone surrogate as it is in forEachCodePoint", () => {
    const text = `a${GRINNING_FACE}${HIGH_SURROGATE}${HIRAGANA_A}`;
    expect([...charCodesOf(text)]).toEqual([0x61, 0xd83d, 0xde00, 0xd83d, 0x3042]);
    expect([...charCodesOf("")]).toEqual([]);
    expect([...swappedBytesOf(charCodesOf(`a${HIRAGANA_A}`))]).toEqual([0x6100, 0x4230]);
    const points: number[][] = [];
    forEachCodePoint(text, (codePoint, index) => points.push([codePoint, index]));
    expect(points).toEqual([[0x61, 0], [0x1f600, 1], [0xd83d, 3], [0x3042, 4]]);
  });

  it("AT-IRG-16 should mix every code unit of a text into mixedCodesOf: the first, the last and their order", () => {
    const texts = ["", "a", "ab", "ba", "bb", "aa", "abc", `a${GRINNING_FACE}`, `a${HIGH_SURROGATE}`];
    for (const half of [0, 1]) expect(new Set(texts.map((text) => mixedCodesOf(text)[half])).size).toBe(texts.length);
    expect(mixedCodesOf("ab")).toEqual(mixedCodesOf("ab"));
  });

  it("AT-IRG-12 should agree between placesOf, occurrences and countBefore, find no places that overlap, and take a start inside the text", () => {
    expect(placesOf("aaaaa", "aa")).toEqual([0, 2]);
    expect([...occurrences("aaaaa", "aa", 1)]).toEqual([1, 3]);
    expect(placesOf("a\nb\nc\n", "\n", 1, 5)).toEqual([1, 3]);
    expect(placesOf("a\nb\nc\n", "\n", 2, 3)).toEqual([]);
    expect([0, 1, 2, 4, 6].map((end) => countBefore("a\nb\nc\n", "\n", end))).toEqual([0, 0, 1, 2, 3]);
    expect(countBefore("a\nb\nc\n", "\n")).toBe(3);
    expect(countBefore("abc", "")).toBe(0);
  });

  it("AT-IRG-13 should pass what is no mark in nextMarkIn, and what is one in endOfMarksIn, and take a character outside ASCII as no mark", () => {
    const marks = marksOf(" \t");
    expect(nextMarkIn("ab c", 0, marks)).toBe(2);
    expect(nextMarkIn("ab c", 2, marks)).toBe(2);
    expect(nextMarkIn("ab c", 3, marks)).toBe(4);
    expect(nextMarkIn(`${HIRAGANA_A}${NO_BREAK_SPACE} `, 0, marks)).toBe(2);
    expect(endOfMarksIn(" \t a", 0, marks)).toBe(3);
    expect(endOfMarksIn("a ", 0, marks)).toBe(0);
    expect(endOfMarksIn(` ${NO_BREAK_SPACE}`, 0, marks)).toBe(1);
    expect([nextMarkIn("a", 5, marks), endOfMarksIn(" ", 5, marks)]).toEqual([5, 5]);
  });

  it("AT-IRG-14 should give the start of a line from lineStartIn, and the text's length for a line the text does not have", () => {
    const text = "a\n\nbc";
    expect([0, 1, 2, 3, 9].map((line) => lineStartIn(text, line))).toEqual([0, 2, 3, 5, 5]);
    expect([lineStartIn("", 0), lineStartIn("a\n", 1), lineStartIn("a\n", 2)]).toEqual([0, 2, 2]);
  });

  it("AT-IRG-15 should take steps of any length back in walkBackWhile, stop where the step stays, and never pass the start", () => {
    const places: number[] = [];
    const start = walkBackWhile(1, 9, (at) => {
      places.push(at);
      return at - 3;
    });
    expect([start, places]).toEqual([1, [9, 6, 3]]);
    expect(walkBackWhile(0, 7, (at) => (at === 3 ? at : at - 2))).toBe(3);
    expect(walkBackWhile(0, 5, () => 9)).toBe(5);
    expect(walkBackWhile(4, 4, (at) => at - 1)).toBe(4);
    expect(walkBackWhile(6, 4, (at) => at - 1)).toBe(4);
  });
});

import { describe, it, expect } from "vitest";
import { occurrences } from "../js/ranges.ts";
import { searchPattern, findMatches, countOccurrences, replaceOne, replaceAll } from "../js/textSearch.ts";

// Spec: INV-80 (2)(5).

const plain = { isRegex: false, matchesCase: false };
const regex = { isRegex: true, matchesCase: false };
const all = (text: string, query: string, options: { isRegex: boolean; matchesCase: boolean }, limit = 100) => findMatches(text, searchPattern(query, options) as RegExp, limit);
const where = (matches: RegExpExecArray[]) => matches.map((m) => [m.index, m[0]]);

describe("textSearch (INV-80)", () => {
  it("AT-SRCH-01 should take a plain query as it is: every regular expression sign is a character", () => {
    const text = "a.b a+b (a) [x] $1 ^ \\ a*b a?b {2} |";
    for (const query of [".", "a+b", "(a)", "[x]", "$1", "^", "\\", "a*b", "a?b", "{2}", "|"]) {
      expect(where(all(text, query, plain)), query).toEqual([[text.indexOf(query), query]]);
    }
    expect(searchPattern("", plain)).toBeNull();
    expect(searchPattern("", regex)).toBeNull();
  });

  it("AT-SRCH-02 should match ^ and $ at each line and the case by Match case, and throw a SyntaxError for an invalid expression", () => {
    const text = "# One\ntext\n# Two\nONE one";
    expect(where(all(text, "^# (\\w+)$", regex))).toEqual([[0, "# One"], [11, "# Two"]]);
    expect(where(all(text, "one", plain))).toEqual([[2, "One"], [17, "ONE"], [21, "one"]]);
    expect(where(all(text, "one", { isRegex: false, matchesCase: true }))).toEqual([[21, "one"]]);
    expect((searchPattern("one", plain) as RegExp).flags).toBe("gim");
    expect((searchPattern("one", { isRegex: true, matchesCase: true }) as RegExp).flags).toBe("gm");
    expect(() => searchPattern("(", regex)).toThrow(SyntaxError);
  });

  it("AT-SRCH-03 should count an empty match and move on by one, stop the matches at the limit, and leave the given pattern unchanged", () => {
    expect(where(all("a\nb\nc", "^", regex))).toEqual([[0, ""], [2, ""], [4, ""]]);
    expect(all("x".repeat(50), "x", plain, 10)).toHaveLength(10);
    const pattern = searchPattern("x", plain) as RegExp;
    pattern.lastIndex = 3;
    findMatches("xxxx", pattern, 100);
    expect(pattern.lastIndex).toBe(3);
  });

  it("AT-SRCH-05 (INV-80 (5)) should take the replacement of a plain search as it is, the $ forms too, in replaceOne / replaceAll, and count with no limit in replaceAll", () => {
    const text = "cat cat dog";
    const [first, second] = all(text, "cat", plain);
    expect(replaceOne(text, second, "$&s")).toBe("cat $&s dog");
    expect(replaceOne(text, first, "x")).toBe("x cat dog");
    expect(replaceAll(text, searchPattern("cat", plain) as RegExp, "$1")).toEqual({ text: "$1 $1 dog", count: 2 });
    expect(replaceAll(text, searchPattern("zzz", plain) as RegExp, "x")).toEqual({ text, count: 0 });
    expect(replaceAll("x".repeat(10050), searchPattern("x", plain) as RegExp, "y").count).toBe(10050);
  });

  it("AT-SRCH-13 (INV-80 (4)) should walk the places of a text in order, not overlapping, in occurrences, and count them in countOccurrences (0 for an empty needle)", () => {
    expect([...occurrences("aaaa", "aa")]).toEqual([0, 2]);
    expect([...occurrences("a cat, a Cat", "cat")]).toEqual([2]);
    expect([...occurrences("abc", "x")]).toEqual([]);
    expect(countOccurrences("aaaa", "aa")).toBe(2);
    expect(countOccurrences("line\nline\n", "\n")).toBe(2);
    expect(countOccurrences("abc", "")).toBe(0);
  });
});

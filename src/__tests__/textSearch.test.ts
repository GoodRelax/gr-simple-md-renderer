import { describe, it, expect } from "vitest";
import { occurrences } from "../js/ranges.ts";
import { searchPattern, findMatches, countOccurrences, replaceOne, replaceAll } from "../js/textSearch.ts";

// INV-80 (2)(5): the search and replace of Search, as pure functions.

const plain = { isRegex: false, matchCase: false };
const regex = { isRegex: true, matchCase: false };
const all = (text: string, query: string, options: { isRegex: boolean; matchCase: boolean }, limit = 100) => findMatches(text, searchPattern(query, options) as RegExp, limit);
const where = (matches: RegExpExecArray[]) => matches.map((m) => [m.index, m[0]]);

describe("textSearch (INV-80)", () => {
  it("AT-SRCH-01 a plain query is taken as it is: every regular expression sign is a character", () => {
    const text = "a.b a+b (a) [x] $1 ^ \\ a*b a?b {2} |";
    for (const query of [".", "a+b", "(a)", "[x]", "$1", "^", "\\", "a*b", "a?b", "{2}", "|"]) {
      expect(where(all(text, query, plain)), query).toEqual([[text.indexOf(query), query]]);
    }
    expect(searchPattern("", plain)).toBeNull();
    expect(searchPattern("", regex)).toBeNull();
  });

  it("AT-SRCH-02 the flags: ^ and $ at each line, the case by Match case; an invalid expression throws a SyntaxError", () => {
    const text = "# One\ntext\n# Two\nONE one";
    expect(where(all(text, "^# (\\w+)$", regex))).toEqual([[0, "# One"], [11, "# Two"]]);
    expect(where(all(text, "one", plain))).toEqual([[2, "One"], [17, "ONE"], [21, "one"]]);
    expect(where(all(text, "one", { isRegex: false, matchCase: true }))).toEqual([[21, "one"]]);
    expect((searchPattern("one", plain) as RegExp).flags).toBe("gim");
    expect((searchPattern("one", { isRegex: true, matchCase: true }) as RegExp).flags).toBe("gm");
    expect(() => searchPattern("(", regex)).toThrow(SyntaxError);
  });

  it("AT-SRCH-03 an empty match counts and the search moves on by one; the matches stop at the limit; the pattern given is not changed", () => {
    expect(where(all("a\nb\nc", "^", regex))).toEqual([[0, ""], [2, ""], [4, ""]]);
    expect(all("x".repeat(50), "x", plain, 10)).toHaveLength(10);
    const pattern = searchPattern("x", plain) as RegExp;
    pattern.lastIndex = 3;
    findMatches("xxxx", pattern, 100);
    expect(pattern.lastIndex).toBe(3);
  });

  it("AT-SRCH-05 (INV-80 (5)) replaceOne / replaceAll of a plain search: the replacement is taken as it is, the $ forms too; replaceAll counts with no limit", () => {
    const text = "cat cat dog";
    const [first, second] = all(text, "cat", plain);
    expect(replaceOne(text, second, "$&s")).toBe("cat $&s dog");
    expect(replaceOne(text, first, "x")).toBe("x cat dog");
    expect(replaceAll(text, searchPattern("cat", plain) as RegExp, "$1")).toEqual({ text: "$1 $1 dog", count: 2 });
    expect(replaceAll(text, searchPattern("zzz", plain) as RegExp, "x")).toEqual({ text, count: 0 });
    expect(replaceAll("x".repeat(10050), searchPattern("x", plain) as RegExp, "y").count).toBe(10050);
  });

  it("AT-SRCH-13 (INV-80 (4)) occurrences walks the places of a text in order, not overlapping; countOccurrences counts them (0 for an empty needle)", () => {
    expect([...occurrences("aaaa", "aa")]).toEqual([0, 2]);
    expect([...occurrences("a cat, a Cat", "cat")]).toEqual([2]);
    expect([...occurrences("abc", "x")]).toEqual([]);
    expect(countOccurrences("aaaa", "aa")).toBe(2);
    expect(countOccurrences("line\nline\n", "\n")).toBe(2);
    expect(countOccurrences("abc", "")).toBe(0);
  });
});

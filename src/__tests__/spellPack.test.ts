import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { FLAG_CHARS, forms, rankGroupOf, unpackDictionary } from "../js/spellPack.ts";
import { collectWords, dictionaryFiles, packDictionary, packingError } from "../../tools/spellDictionary.mjs";

/** Summary: The function shall give the words of a packed dictionary as a sorted list. */
const wordsOf = (packed: { stems: string; flags: string; ranks: string }) => unpackDictionary(packed).map(([word]) => word).sort();

describe("the packed spelling dictionary (INV-115 (1), spec 5.22.2)", () => {
  it("AT-SPK-01 should give from forms() the suffixes in flag order, with final e and y replaced", () => {
    expect(forms("walk").slice(0, 5)).toEqual(["walks", "walkes", "walked", "walkd", "walking"]);
    expect(forms("walk")).toHaveLength(20);
    expect(forms("make")).toContain("making");
    expect(forms("make")).toContain("makable");
    expect(forms("happy")).toContain("happily");
    expect(forms("happy")).toContain("happiness");
    expect(forms("make").length).toBeLessThanOrEqual(FLAG_CHARS.length);
    expect(forms("happy").length).toBeLessThanOrEqual(FLAG_CHARS.length);
    expect([10, 20, 35, 40, 50].map(rankGroupOf)).toEqual([0, 0, 1, 2, 2]);
  });

  it("AT-SPK-02 should pack and unpack a small list to the same words, each with its stem's rank", () => {
    const levels = collectWords([
      { level: 10, words: ["walk", "walks", "walked", "walking", "make", "making", "happy", "happily", "Abb\u00e9", "abb\u00e9", "don't"] },
      { level: 35, words: ["walker", "colour", "walk"] },
    ]);
    expect([...levels.keys()].sort()).toEqual(["colour", "don't", "happily", "happy", "make", "making", "walk", "walked", "walker", "walking", "walks"]);
    expect(levels.get("walk")).toBe(10);
    const packed = packDictionary(levels);
    expect(packingError(packed, levels)).toBeNull();
    expect(wordsOf(packed)).toEqual([...levels.keys()].sort());
    const ranks = new Map(unpackDictionary(packed));
    // Why: A form takes its stem's rank.
    expect(ranks.get("walker")).toBe(0);
    expect(ranks.get("colour")).toBe(1);
    expect(packed.stems.startsWith("A")).toBe(true);
  });

  it("AT-SPK-03 should give 63,367 words from the real word lists, the same after unpacking", () => {
    const require = createRequire(import.meta.url);
    const root = dirname(require.resolve("wordlist-english/package.json"));
    const lists = dictionaryFiles().map(({ file, level }) => ({ level, words: JSON.parse(readFileSync(join(root, file), "utf8")) }));
    expect(lists).toHaveLength(15);
    const levels = collectWords(lists);
    expect(levels.size).toBe(63367);
    const packed = packDictionary(levels);
    expect(packingError(packed, levels)).toBeNull();
    expect(new Set(wordsOf(packed)).size).toBe(63367);
  });

  it("AT-SPK-04 should report an error for a packed dictionary that lost or gained a word", () => {
    const levels = collectWords([{ level: 10, words: ["cat", "cats", "dog"] }]);
    const packed = packDictionary(levels);
    const lost = new Map(levels);
    lost.set("bird", 10);
    expect(packingError(packed, lost)).toMatch(/1 lost \(bird\)/);
    const gained = new Map(levels);
    gained.delete("dog");
    expect(packingError(packed, gained)).toMatch(/1 extra \(dog\)/);
    expect(packingError({ ...packed, ranks: packed.ranks + "0" }, levels)).toMatch(/stems/);
  });

  it("AT-SPK-05 should write at most 25 shared letters in the front coding", () => {
    const long = "a".repeat(30);
    const levels = collectWords([{ level: 10, words: [long, `${long}b`, `${long}x`] }]);
    const packed = packDictionary(levels);
    expect(packed.stems).toMatch(/^A[a]{30}Z/);
    expect(packingError(packed, levels)).toBeNull();
  });
});

import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { SpellDictionary } from "../js/spellCheck.ts";
import { unpackDictionary } from "../js/spellPack.ts";
import { collectWords, dictionaryFiles, packDictionary } from "../../tools/spellDictionary.mjs";
import { damerauDistance, lookupForm, matchCase } from "../js/wordForms.ts";

// Why: the 50 ms of AT-SPC-08 is checked only with GRSMD_PERF=1 (test spec AT.1): a loaded machine must not fail it.
const PERF = process.env.GRSMD_PERF === "1";

// Why: The small dictionary checks the rules, and the real one, built as the page builds it, checks the suggestions.
const small = new SpellDictionary([
  ["receive", 0], ["color", 0], ["colour", 1], ["john", 1], ["boss", 0], ["you", 0], ["do", 0], ["word", 0],
]);
let real: SpellDictionary;
beforeAll(() => {
  const require = createRequire(import.meta.url);
  const root = dirname(require.resolve("wordlist-english/package.json"));
  const lists = dictionaryFiles().map(({ file, level }) => ({ level, words: JSON.parse(readFileSync(join(root, file), "utf8")) }));
  real = new SpellDictionary(unpackDictionary(packDictionary(collectWords(lists))));
});

describe("whether a word is known (INV-113 (3))", () => {
  it("AT-SPC-01 should compare in lowercase (a capital at the start of a sentence is fine)", () => {
    expect(small.isKnown("Receive")).toBe(true);
    expect(small.isKnown("RECEIVE")).toBe(true);
    expect(small.isKnown("recieve")).toBe(false);
    expect(lookupForm("They\u2019re")).toBe("they're");
  });

  it("AT-SPC-02 should know both the American and the British spelling (the real dictionary)", () => {
    for (const word of ["color", "colour", "behavior", "behaviour", "center", "centre", "organize", "organise"]) {
      expect(real.isKnown(word), word).toBe(true);
    }
  });

  it("AT-SPC-03 should know possessive endings and contractions, with either apostrophe", () => {
    expect(small.isKnown("John's")).toBe(true);
    expect(small.isKnown("John\u2019s")).toBe(true);
    expect(small.isKnown("bosses'")).toBe(false);
    expect(small.isKnown("boss'")).toBe(true);
    expect(new SpellDictionary([["bosses", 0]]).isKnown("bosses'")).toBe(true);
    expect(small.isKnown("you're")).toBe(true);
    expect(small.isKnown("you\u2019ll")).toBe(true);
    expect(small.isKnown("don't")).toBe(true);
    expect(small.isKnown("can't")).toBe(true);
    expect(small.isKnown("won't")).toBe(true);
    expect(small.isKnown("xyzn't")).toBe(false);
    expect(real.isKnown("doesn't")).toBe(true);
    expect(real.isKnown("shouldn't")).toBe(true);
  });

  it("AT-SPC-04 should know an ignored word, with its possessive and contractions, from the set of the caller", () => {
    const ignored = new Set(["firefox"]);
    expect(small.isKnown("Firefox")).toBe(false);
    expect(small.isKnown("Firefox", ignored)).toBe(true);
    expect(small.isKnown("FIREFOX", ignored)).toBe(true);
    // Spec: INV-113 (3)(8).
    expect(small.isKnown("Firefox's", ignored)).toBe(true);
    expect(small.isKnown("Firefox\u2019s", ignored)).toBe(true);
    expect(small.isKnown("Firefoxes'", ignored)).toBe(false);
    expect(small.isKnown("Firefox'll", ignored)).toBe(true);
  });
});

describe("suggestions (INV-113 (6), spec 5.22.3)", () => {
  it("AT-SPC-05 should count a swap as one edit in the Damerau distance, and stop past the limit", () => {
    expect(damerauDistance("teh", "the", 2)).toBe(1);
    expect(damerauDistance("recieve", "receive", 2)).toBe(1);
    expect(damerauDistance("kitten", "sitting", 3)).toBe(3);
    expect(damerauDistance("abcdef", "uvwxyz", 2)).toBe(3);
    expect(damerauDistance("a", "abcd", 2)).toBe(3);
  });

  it("AT-SPC-06 should suggest at most the limit, best first: recieve -> receive, langauge -> language", () => {
    expect(real.suggest("recieve", 5)[0]).toBe("receive");
    expect(real.suggest("langauge", 5)[0]).toBe("language");
    expect(real.suggest("enviroment", 5)[0]).toBe("environment");
    expect(real.suggest("recieve", 5).length).toBeLessThanOrEqual(5);
    expect(real.suggest("recieve", 2)).toHaveLength(2);
  });

  it("AT-SPC-07 should keep a capital first letter in the suggestions", () => {
    expect(real.suggest("Recieve", 5)[0]).toBe("Receive");
    expect(matchCase("Langauge", "language")).toBe("Language");
    expect(matchCase("langauge", "language")).toBe("language");
  });

  it("AT-SPC-08 should give no suggestion for a word with nothing near, and take at most 50 ms for one word (with GRSMD_PERF=1)", () => {
    expect(small.suggest("zzzzzzzzzz", 5)).toEqual([]);
    const start = performance.now();
    expect(real.suggest("misspeled", 5)).toContain("misspelled");
    if (PERF) expect(performance.now() - start).toBeLessThan(50);
  });
});

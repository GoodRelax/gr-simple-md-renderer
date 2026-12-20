// Summary: the format of the packed spelling dictionary, shared by the build tool
// (tools/spellDictionary.mjs packs) and the page (unpackDictionary).
// Why: it imports nothing and reads no global state, so the build tool and the
// page run the same code.
// Spec: INV-115 (1), 5.22.2. A packed dictionary is three strings. stems: the stems
// in dictionary order, front coded (one letter A-Z for the length of the prefix
// shared with the stem before, 0-25, then the rest of the stem: lowercase letters
// and "'"). flags: per stem, the forms of forms(stem) that are words too, one
// character of FLAG_CHARS each, stems separated by a space. ranks: per stem, one
// digit, its rank group (RANK_GROUPS); a form takes the rank of its stem.

/** Spec: INV-115 (1), 5.22.2. */
export type PackedDictionary = { stems: string; flags: string; ranks: string };

/** Spec: 5.22.2. The suffixes every stem may take. */
export const SUFFIXES = Object.freeze([
  "s", "es", "ed", "d", "ing", "er", "ers", "r", "rs", "ly",
  "est", "st", "able", "ness", "ment", "ments", "y", "ion", "ions", "al",
]);

/** Spec: 5.22.2. The suffixes that replace a final "e". */
export const SUFFIXES_AFTER_E = Object.freeze(["ing", "able", "ion", "ions", "y"]);

/** Spec: 5.22.2. The suffixes that replace a final "y". */
export const SUFFIXES_AFTER_Y = Object.freeze(["ies", "ied", "ier", "iest", "ily", "iness"]);

/** Spec: 5.22.2. One character per place in forms(stem). */
export const FLAG_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Spec: 5.22.2. The longest shared prefix the front coding writes (A-Z). */
export const MAX_SHARED_PREFIX = 25;

/**
 * Spec: 5.22.2. Rank groups, from the SCOWL levels: the highest level of each
 * group. Group 0 is the most common words.
 */
export const RANK_GROUPS = Object.freeze([20, 35, 50]);

/**
 * Summary: the forms a stem may take, in the order of their flag characters.
 * @purity pure
 */
export function forms(stem: string): string[] {
  const out = SUFFIXES.map((suffix) => stem + suffix);
  if (stem.endsWith("e")) for (const suffix of SUFFIXES_AFTER_E) out.push(stem.slice(0, -1) + suffix);
  if (stem.endsWith("y")) for (const suffix of SUFFIXES_AFTER_Y) out.push(stem.slice(0, -1) + suffix);
  return out;
}

/**
 * Summary: the rank group of a SCOWL level.
 * @purity pure
 */
export function rankGroupOf(level: number): number {
  const group = RANK_GROUPS.findIndex((highest) => level <= highest);
  return group < 0 ? RANK_GROUPS.length - 1 : group;
}

/**
 * Summary: the words of a packed dictionary with their rank groups, each word
 * once (the first time it is made); a malformed dictionary throws.
 * @purity pure
 */
export function unpackDictionary(
  { stems, flags, ranks }: { stems: string; flags: string; ranks: string },
): Array<[string, number]> {
  const flagsOf = flags.split(" ");
  const seen = new Set();
  const words: Array<[string, number]> = [];
  /** @purity non-pure */
  const add = (word: string, rank: number) => {
    if (seen.has(word)) return;
    seen.add(word);
    words.push([word, rank]);
  };
  let previous = "";
  let index = 0;
  for (const part of stems.matchAll(/([A-Z])([^A-Z]*)/g)) {
    const stem = previous.slice(0, part[1].charCodeAt(0) - 65) + part[2];
    const rank = Number(ranks[index]);
    add(stem, rank);
    const stemForms = forms(stem);
    for (const flag of flagsOf[index] ?? "") add(stemForms[FLAG_CHARS.indexOf(flag)], rank);
    previous = stem;
    index++;
  }
  if (index !== ranks.length || index !== flagsOf.length) {
    throw new Error(`packed dictionary: ${index} stems, ${ranks.length} ranks, ${flagsOf.length} flag groups`);
  }
  return words;
}

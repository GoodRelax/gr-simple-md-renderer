// Summary: The module shall hold the format of the packed spelling dictionary, shared by the build tool (tools/spellDictionary.mjs packs) and the page (unpackDictionary).
// Why: this module imports nothing and reads no global state, so the build tool and the
// page run the same code.
// Spec: INV-115 (1), 5.22.2.

/** Spec: INV-115 (1), 5.22.2. */
export type PackedDictionary = { stems: string; flags: string; ranks: string };

/** Spec: 5.22.2. */
export const SUFFIXES = Object.freeze([
  "s", "es", "ed", "d", "ing", "er", "ers", "r", "rs", "ly",
  "est", "st", "able", "ness", "ment", "ments", "y", "ion", "ions", "al",
]);

/** Spec: 5.22.2. */
export const SUFFIXES_AFTER_E = Object.freeze(["ing", "able", "ion", "ions", "y"]);

/** Spec: 5.22.2. */
export const SUFFIXES_AFTER_Y = Object.freeze(["ies", "ied", "ier", "iest", "ily", "iness"]);

/** Spec: 5.22.2. */
export const FLAG_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Spec: 5.22.2. */
export const MAX_SHARED_PREFIX = 25;

/**
 * Spec: 5.22.2.
 * Summary: Each value shall be the highest SCOWL level of its rank group, and group 0 holds the most common words.
 */
export const RANK_GROUPS = Object.freeze([20, 35, 50]);

/**
 * Summary: The function shall return the forms a stem may take, in the order of their flag characters.
 * @purity pure
 */
export function forms(stem: string): string[] {
  const out = SUFFIXES.map((suffix) => stem + suffix);
  if (stem.endsWith("e")) for (const suffix of SUFFIXES_AFTER_E) out.push(stem.slice(0, -1) + suffix);
  if (stem.endsWith("y")) for (const suffix of SUFFIXES_AFTER_Y) out.push(stem.slice(0, -1) + suffix);
  return out;
}

/**
 * Summary: The function shall give a level above the highest one the last group.
 * @purity pure
 */
export function rankGroupOf(level: number): number {
  const group = RANK_GROUPS.findIndex((highest) => level <= highest);
  return group < 0 ? RANK_GROUPS.length - 1 : group;
}

/**
 * Summary: The function shall return the words of a packed dictionary with their rank groups, each word once (the first time it is made), and throw on a malformed dictionary.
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
  const parts = stems.match(/[A-Z][^A-Z]*/g) ?? [];
  for (const [index, part] of parts.entries()) {
    const stem = previous.slice(0, part.charCodeAt(0) - 65) + part.slice(1);
    const rank = Number(ranks[index]);
    add(stem, rank);
    const stemForms = forms(stem);
    for (const flag of flagsOf[index] ?? "") add(stemForms[FLAG_CHARS.indexOf(flag)], rank);
    previous = stem;
  }
  if (parts.length !== ranks.length || parts.length !== flagsOf.length) {
    throw new Error(`packed dictionary: ${parts.length} stems, ${ranks.length} ranks, ${flagsOf.length} flag groups`);
  }
  return words;
}

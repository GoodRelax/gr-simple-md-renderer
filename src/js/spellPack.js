// Summary: The module shall hold the format of the packed spelling dictionary, shared by the build tool (tools/spellDictionary.mjs packs) and the page (unpackDictionary).
// Why: this module imports nothing and reads no global state, so the build tool and the
// page run the same code.
// Spec: INV-115 (1), 5.22.2.

/**
 * Spec: INV-115 (1), 5.22.2.
 * @typedef {{stems: string, flags: string, ranks: string}} PackedDictionary
 */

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
 * @param {string} stem
 * @returns {string[]}
 */
export function forms(stem) {
  const out = SUFFIXES.map((suffix) => stem + suffix);
  if (stem.endsWith("e")) for (const suffix of SUFFIXES_AFTER_E) out.push(stem.slice(0, -1) + suffix);
  if (stem.endsWith("y")) for (const suffix of SUFFIXES_AFTER_Y) out.push(stem.slice(0, -1) + suffix);
  return out;
}

/**
 * Summary: The function shall give a level above the highest one the last group.
 * @purity pure
 * @param {number} level
 * @returns {number}
 */
export function rankGroupOf(level) {
  const group = RANK_GROUPS.findIndex((highest) => level <= highest);
  return group < 0 ? RANK_GROUPS.length - 1 : group;
}

/**
 * Summary: The function shall return the words of a packed dictionary with their rank groups, each word once (the first time it is made), and throw on a malformed dictionary.
 * @purity pure
 * @param {{stems: string, flags: string, ranks: string}} packed
 * @returns {Array<[string, number]>}
 */
export function unpackDictionary({ stems, flags, ranks }) {
  const flagsOf = flags.split(" ");
  const seen = new Set();
  /** @type {Array<[string, number]>} */
  const words = [];
  /**
   * @purity non-pure
   * @param {string} word
   * @param {number} rank
   */
  const add = (word, rank) => {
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

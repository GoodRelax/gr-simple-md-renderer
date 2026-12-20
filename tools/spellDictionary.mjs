// Summary: the spelling dictionary built from the wordlist-english word lists (SCOWL).
// Spec: INV-115 (1), 5.22.2. The functions here are pure; vite.config.js reads the
// JSON files and runs them at build time. The format is src/js/spellPack.ts.

import { FLAG_CHARS, MAX_SHARED_PREFIX, forms, rankGroupOf, unpackDictionary } from "../src/js/spellPack.ts";

/** Spec: INV-115 (1). The package the word lists come from. */
export const DICTIONARY_PACKAGE = "wordlist-english";

/** Spec: INV-115 (1). The dialects and SCOWL levels in the dictionary (owner ruling S3 = a). */
export const DICTIONARY_DIALECTS = Object.freeze(["english", "american", "british"]);
export const DICTIONARY_LEVELS = Object.freeze([10, 20, 35, 40, 50]);

/** Spec: 5.22.2. The words the dictionary keeps: ASCII lowercase letters and "'". */
const KEPT_WORD = /^[a-z']+$/;

/**
 * Summary: the files of the package the dictionary is made of, in the order they are read.
 * @purity pure
 * @returns {{file: string, level: number}[]} file is relative to the package root
 */
export function dictionaryFiles() {
  return DICTIONARY_LEVELS.flatMap((level) => DICTIONARY_DIALECTS.map((dialect) => ({ file: `${dialect}-words-${level}.json`, level })));
}

/**
 * Summary: each kept word with the lowest level it is listed at.
 * @purity pure
 * @param {{level: number, words: string[]}[]} lists
 * @returns {Map<string, number>}
 */
export function collectWords(lists) {
  const levels = new Map();
  for (const { level, words } of lists) {
    for (const word of words) {
      if (!KEPT_WORD.test(word)) continue;
      const known = levels.get(word);
      if (known === undefined || level < known) levels.set(word, level);
    }
  }
  return levels;
}

/**
 * Summary: the length of the prefix two words share, at most MAX_SHARED_PREFIX.
 * @purity pure
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function sharedPrefix(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && i < MAX_SHARED_PREFIX && a[i] === b[i]) i++;
  return i;
}

/**
 * Summary: the packed dictionary of the words (spec 5.22.2, steps 2 and 3).
 * @purity pure
 * @param {Map<string, number>} levels - word to SCOWL level
 * @returns {{stems: string, flags: string, ranks: string}}
 */
export function packDictionary(levels) {
  const used = new Set();
  const entries = [];
  // Why: shortest first, so a stem is met before its forms (each form is longer than its stem or sorts after it).
  const order = [...levels.keys()].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0));
  for (const word of order) {
    if (used.has(word)) continue;
    let flags = "";
    forms(word).forEach((form, i) => {
      if (form !== word && levels.has(form) && !used.has(form)) {
        used.add(form);
        flags += FLAG_CHARS[i];
      }
    });
    entries.push({ stem: word, flags, rank: rankGroupOf(/** @type {number} */ (levels.get(word))) });
  }
  entries.sort((a, b) => (a.stem < b.stem ? -1 : a.stem > b.stem ? 1 : 0));
  let previous = "";
  let stems = "";
  for (const { stem } of entries) {
    const shared = sharedPrefix(previous, stem);
    stems += String.fromCharCode(65 + shared) + stem.slice(shared);
    previous = stem;
  }
  return { stems, flags: entries.map((e) => e.flags).join(" "), ranks: entries.map((e) => e.rank).join("") };
}

/**
 * Summary: what is wrong with a packed dictionary against its words, or null.
 * Spec: INV-115 (1). The build fails unless unpacking gives the same set of words.
 * @purity pure
 * @param {{stems: string, flags: string, ranks: string}} packed
 * @param {Map<string, number>} levels
 * @returns {string|null}
 */
export function packingError(packed, levels) {
  let words;
  try {
    words = unpackDictionary(packed);
  } catch (error) {
    return /** @type {Error} */ (error).message;
  }
  const unpacked = new Set(words.map(([word]) => word));
  const lost = [...levels.keys()].filter((word) => !unpacked.has(word));
  const extra = [...unpacked].filter((word) => !levels.has(word));
  if (lost.length === 0 && extra.length === 0) return null;
  return `packed dictionary differs: ${lost.length} lost (${lost.slice(0, 3).join(", ")}), ${extra.length} extra (${extra.slice(0, 3).join(", ")})`;
}

/**
 * Summary: the module text of the packed dictionary, for the data block (spec 5.22.4).
 * @purity pure
 * @param {{stems: string, flags: string, ranks: string}} packed
 * @returns {string}
 */
export function dictionaryModule(packed) {
  return `export default ${JSON.stringify(packed)};`;
}

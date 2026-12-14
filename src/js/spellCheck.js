// Summary: whether an English word is in the spelling dictionary, and suggestions for one that is not.
// Spec: INV-113 (3)(6), 5.22.3. Pure module: no import, no global state.

/** Spec: 5.22.3. The weight of a rank group (0: most common) in the order of suggestions. */
const RANK_WEIGHT = Object.freeze([15, 35, 50]);

/** Spec: 5.22.3. The weights of the order of suggestions. */
const DISTANCE_WEIGHT = 30;
const RANK_FACTOR = 0.5;
const OTHER_FIRST_LETTER = 12;
const MAX_SHARED_PREFIX_BONUS = 6;

/**
 * Spec: INV-113 (3), 5.22.3. Contraction endings: the word list has no
 * contractions, so one is known when the part before its ending is.
 */
const CONTRACTION = /^(.+?)(n't|'re|'ve|'ll|'d|'m)$/;

/** Spec: 5.22.3. The parts before "n't" that are not words of their own (can't, won't, shan't). */
const NOT_STEMS = new Set(["ca", "wo", "sha"]);

/** Spec: INV-113 (6). The longest word length allowed one edit; longer words get two. */
const ONE_EDIT_MAX_LENGTH = 4;

/**
 * Summary: the restricted Damerau distance of two words (a swap of two neighbours is one edit), or max + 1 once it is over max.
 * @purity pure
 * @param {string} a
 * @param {string} b
 * @param {number} max
 * @returns {number}
 */
export function damerauDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let beforePrevious = null;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (beforePrevious && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, beforePrevious[j - 2] + 1);
      current[j] = value;
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    beforePrevious = previous;
    previous = current;
  }
  return Math.min(previous[b.length], max + 1);
}

/**
 * Summary: the number of letters two words share at their start.
 * @purity pure
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function sharedStart(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/**
 * Summary: the form a word is looked up in: lowercase, with the typographic apostrophe made "'".
 * @purity pure
 * @param {string} word
 * @returns {string}
 */
export function lookupForm(word) {
  return word.toLowerCase().replace(/\u2019/g, "'");
}

/**
 * Summary: a suggestion written like the word: a capital first letter stays one.
 * @purity pure
 * @param {string} word
 * @param {string} suggestion - lowercase
 * @returns {string}
 */
export function matchCase(word, suggestion) {
  return /^[A-Z]/.test(word) ? suggestion[0].toUpperCase() + suggestion.slice(1) : suggestion;
}

/**
 * Summary: the spelling dictionary: the words with their rank groups, by word and by length.
 * Spec: INV-113 (3)(6), 5.22.3. Made once from the unpacked dictionary
 * (spellPack.js) and not changed after; the set of ignored words belongs to the
 * caller and is passed in.
 */
export class SpellDictionary {
  /**
   * @param {Array<[string, number]>} entries - lowercase word and rank group
   * @purity non-pure
   */
  constructor(entries) {
    this._rankByWord = new Map();
    /** @type {string[][]} */
    this._wordsByLength = [];
    for (const [word, rank] of entries) {
      if (this._rankByWord.has(word)) continue;
      this._rankByWord.set(word, rank);
      (this._wordsByLength[word.length] ??= []).push(word);
    }
  }

  /** @returns {number} the number of words @purity semi-pure-immutable */
  get size() {
    return this._rankByWord.size;
  }

  /**
   * Summary: whether a word is known: in the dictionary (as is, without a possessive ending, or a contraction of a word) or ignored.
   * @purity semi-pure-immutable
   * @param {string} word
   * @param {Set<string>} [ignored] - lookup forms (lookupForm) the user ignored
   * @returns {boolean}
   */
  isKnown(word, ignored = new Set()) {
    const form = lookupForm(word);
    // Why: an ignored word counts as a dictionary word, so its possessive and contractions are known too (Firefox's).
    /**
     * @purity semi-pure-immutable
     * @param {string} w
     */
    const has = (w) => this._rankByWord.has(w) || ignored.has(w);
    if (has(form)) return true;
    if (form.endsWith("'s")) return has(form.slice(0, -2));
    if (form.endsWith("s'")) return has(form.slice(0, -1));
    const contraction = CONTRACTION.exec(form);
    if (!contraction) return false;
    const [, stem, ending] = contraction;
    return has(stem) || (ending === "n't" && NOT_STEMS.has(stem));
  }

  /**
   * Summary: up to limit suggestions for a word, best first, written like the word (spec 5.22.3).
   * @purity semi-pure-immutable
   * @param {string} word
   * @param {number} limit
   * @returns {string[]}
   */
  suggest(word, limit) {
    const form = lookupForm(word);
    const max = form.length <= ONE_EDIT_MAX_LENGTH ? 1 : 2;
    const found = [];
    for (let length = Math.max(1, form.length - max); length <= form.length + max; length++) {
      for (const candidate of this._wordsByLength[length] ?? []) {
        const distance = damerauDistance(form, candidate, max);
        if (distance > max) continue;
        const weight =
          distance * DISTANCE_WEIGHT +
          RANK_WEIGHT[this._rankByWord.get(candidate)] * RANK_FACTOR +
          (candidate[0] === form[0] ? 0 : OTHER_FIRST_LETTER) -
          Math.min(sharedStart(form, candidate), MAX_SHARED_PREFIX_BONUS);
        found.push({ weight, candidate });
      }
    }
    found.sort((x, y) => x.weight - y.weight || (x.candidate < y.candidate ? -1 : x.candidate > y.candidate ? 1 : 0));
    return found.slice(0, limit).map(({ candidate }) => matchCase(word, candidate));
  }
}

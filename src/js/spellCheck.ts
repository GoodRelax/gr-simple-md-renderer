// Summary: The module shall tell whether an English word is in the spelling dictionary, and give suggestions for one that is not.
// Spec: INV-113 (3)(6), 5.22.3.

/** Spec: 5.22.3. */
const RANK_WEIGHT = Object.freeze([15, 35, 50]);

/** Spec: 5.22.3. */
const DISTANCE_WEIGHT = 30;
const RANK_FACTOR = 0.5;
const OTHER_FIRST_LETTER = 12;
const MAX_SHARED_PREFIX_BONUS = 6;

/** Spec: INV-113 (3), 5.22.3. */
const CONTRACTION = /^(.+?)(n't|'re|'ve|'ll|'d|'m)$/;

/** Spec: 5.22.3. */
const NOT_STEMS = new Set(["ca", "wo", "sha"]);

/** Spec: INV-113 (6). */
const ONE_EDIT_MAX_LENGTH = 4;

/**
 * Summary: The function shall tell whether the two letters before i in a are those before j in b, swapped.
 * @purity pure
 */
function isNeighborSwap(a: string, b: string, i: number, j: number): boolean {
  return j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
}

/**
 * Summary: The function shall return the restricted Damerau distance of two words (a swap of two neighbours is one edit), or max + 1 once it is over max.
 * @purity pure
 */
export function damerauDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let beforePrevious = null;
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (beforePrevious && isNeighborSwap(a, b, i, j)) value = Math.min(value, beforePrevious[j - 2] + 1);
      current[j] = value;
      if (value < best) best = value;
    }
    if (best > max) return max + 1;
    beforePrevious = previous;
    previous = current;
  }
  return Math.min(previous[b.length], max + 1);
}

/** @purity pure */
function sharedStart(a: string, b: string): number {
  const shorterLength = Math.min(a.length, b.length);
  let i = 0;
  while (i < shorterLength && a[i] === b[i]) i++;
  return i;
}

/**
 * Summary: The function shall return the form a word is looked up in: lowercase, with the typographic apostrophe made "'".
 * @purity pure
 */
export function lookupForm(word: string): string {
  return word.toLowerCase().replace(/\u2019/g, "'");
}

/**
 * Summary: The function shall write a suggestion like the word, so that a capital first letter stays one.
 * @purity pure
 * @param suggestion - lowercase
 */
export function matchCase(word: string, suggestion: string): string {
  return /^[A-Z]/.test(word) ? suggestion[0].toUpperCase() + suggestion.slice(1) : suggestion;
}

/**
 * Spec: INV-113 (3)(6), 5.22.3.
 */
export class SpellDictionary {
  declare _rankByWord: Map<string, number>;
  declare _wordsByLength: string[][];

  /**
   * @param entries - lowercase word and rank group
   * @purity non-pure
   */
  constructor(entries: Array<[string, number]>) {
    this._rankByWord = new Map();
    this._wordsByLength = [];
    for (const [word, rank] of entries) {
      if (this._rankByWord.has(word)) continue;
      this._rankByWord.set(word, rank);
      (this._wordsByLength[word.length] ??= []).push(word);
    }
  }

  /**
   * @returns the number of words
   * @purity semi-pure-immutable
   */
  get size(): number {
    return this._rankByWord.size;
  }

  /**
   * Spec: INV-113 (3).
   * @purity semi-pure-immutable
   * @param ignored - lookup forms (lookupForm) the user ignored
   */
  isKnown(word: string, ignored: ReadonlySet<string> = new Set()): boolean {
    const form = lookupForm(word);
    // Why: an ignored word counts as a dictionary word, so its possessive and contractions are known too (Firefox's).
    /** @purity semi-pure-immutable */
    const has = (w: string) => this._rankByWord.has(w) || ignored.has(w);
    if (has(form)) return true;
    if (form.endsWith("'s")) return has(form.slice(0, -2));
    if (form.endsWith("s'")) return has(form.slice(0, -1));
    const contraction = CONTRACTION.exec(form);
    if (!contraction) return false;
    const [, stem, ending] = contraction;
    return has(stem) || (ending === "n't" && NOT_STEMS.has(stem));
  }

  /**
   * Spec: INV-113 (6), 5.22.3.
   * @purity semi-pure-immutable
   */
  suggest(word: string, limit: number): string[] {
    const form = lookupForm(word);
    const max = form.length <= ONE_EDIT_MAX_LENGTH ? 1 : 2;
    const found = [];
    for (let length = Math.max(1, form.length - max); length <= form.length + max; length++) {
      for (const candidate of this._wordsByLength[length] ?? []) {
        const distance = damerauDistance(form, candidate, max);
        if (distance > max) continue;
        const weight =
          distance * DISTANCE_WEIGHT +
          RANK_WEIGHT[this._rankByWord.get(candidate) as number] * RANK_FACTOR +
          (candidate[0] === form[0] ? 0 : OTHER_FIRST_LETTER) -
          Math.min(sharedStart(form, candidate), MAX_SHARED_PREFIX_BONUS);
        found.push({ weight, candidate });
      }
    }
    found.sort((x, y) => x.weight - y.weight || (x.candidate < y.candidate ? -1 : x.candidate > y.candidate ? 1 : 0));
    return found.slice(0, limit).map(({ candidate }) => matchCase(word, candidate));
  }
}

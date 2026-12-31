// Summary: The module shall tell whether an English word is in the spelling dictionary, and give suggestions for one that is not.
// Spec: INV-113 (3)(6), 5.22.3.

import { indexRange, sameTextStart } from "./ranges.ts";
import { damerauDistance, lookupForm, matchCase } from "./wordForms.ts";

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
    const isInDictionary = (w: string) => this._rankByWord.has(w) || ignored.has(w);
    if (isInDictionary(form)) return true;
    if (form.endsWith("'s")) return isInDictionary(form.slice(0, -2));
    if (form.endsWith("s'")) return isInDictionary(form.slice(0, -1));
    const contraction = CONTRACTION.exec(form);
    if (!contraction) return false;
    const [, stem, ending] = contraction;
    return isInDictionary(stem) || (ending === "n't" && NOT_STEMS.has(stem));
  }

  /**
   * Spec: INV-113 (6), 5.22.3.
   * @purity semi-pure-immutable
   */
  suggest(word: string, limit: number): string[] {
    const form = lookupForm(word);
    const max = form.length <= ONE_EDIT_MAX_LENGTH ? 1 : 2;
    const found = [];
    for (const length of indexRange(Math.max(1, form.length - max), form.length + max + 1)) {
      for (const candidate of this._wordsByLength[length] ?? []) {
        const distance = damerauDistance(form, candidate, max);
        if (distance > max) continue;
        const weight =
          distance * DISTANCE_WEIGHT +
          RANK_WEIGHT[this._rankByWord.get(candidate) as number] * RANK_FACTOR +
          (candidate[0] === form[0] ? 0 : OTHER_FIRST_LETTER) -
          Math.min(sameTextStart(form, candidate), MAX_SHARED_PREFIX_BONUS);
        found.push({ weight, candidate });
      }
    }
    found.sort((x, y) => x.weight - y.weight || (x.candidate < y.candidate ? -1 : x.candidate > y.candidate ? 1 : 0));
    return found.slice(0, limit).map(({ candidate }) => matchCase(word, candidate));
  }
}

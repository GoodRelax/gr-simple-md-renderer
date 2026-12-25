// Spec: INV-113.
// Summary: The module shall write a word in the form of the dictionary, and count the edits between two words.

import { indexRange } from "./ranges.ts";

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
  let previous = indexRange(0, b.length + 1);
  const columns = previous.slice(1);
  for (const i of indexRange(1, a.length + 1)) {
    const current = [i];
    let best = i;
    for (const j of columns) {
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

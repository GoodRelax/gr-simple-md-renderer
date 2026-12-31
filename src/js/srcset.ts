import { endOfRun, walkWhile } from "./ranges.ts";
import { trimTrailingRun } from "./textTransforms.ts";

/** Spec: INV-110 (4). */
const ASCII_WHITESPACE = /[\t\n\f\r ]/;

/** @purity pure */
function isBetweenCandidates(c: string): boolean {
  return ASCII_WHITESPACE.test(c) || c === ",";
}

/**
 * Spec: INV-110 (4).
 * @purity pure
 * @returns the index of the comma that ends the descriptors starting at start (one inside parentheses does not), or the end of the text
 */
function descriptorsEnd(srcset: string, start: number): number {
  let inParentheses = false;
  /** @purity non-pure */
  return endOfRun(srcset, start, (character) => {
    if (character === "," && !inParentheses) return false;
    if (character === (inParentheses ? ")" : "(")) inParentheses = !inParentheses;
    return true;
  });
}

/**
 * Spec: INV-143 (2).
 * Summary: The function shall write a srcset again with the address of each candidate changed and its descriptors as they are, or return it as written when no address changes.
 * @purity pure
 */
export function srcsetWithAddresses(srcset: string, addressOf: (url: string) => string): string {
  const candidates = srcsetCandidates(srcset).map(({ url, descriptors }) => ({ url, address: addressOf(url), descriptors }));
  if (candidates.every(({ url, address }) => address === url)) return srcset;
  return candidates.map(({ address, descriptors }) => `${address} ${descriptors}`.trim()).join(", ");
}

/**
 * Spec: INV-19, INV-110 (4).
 * @purity pure
 * @returns descriptors is "" when the candidate has none
 */
export function srcsetCandidates(srcset: string): { url: string; descriptors: string }[] {
  const candidates: { url: string; descriptors: string }[] = [];
  /** @purity non-pure */
  walkWhile(0, srcset.length, (at) => {
    const start = endOfRun(srcset, at, isBetweenCandidates);
    if (start >= srcset.length) return start;
    const urlEnd = endOfRun(srcset, start, (character) => !ASCII_WHITESPACE.test(character));
    const url = srcset.slice(start, urlEnd);
    if (url.endsWith(",")) {
      candidates.push({ url: trimTrailingRun(url, ","), descriptors: "" });
      return urlEnd;
    }
    const end = descriptorsEnd(srcset, urlEnd);
    candidates.push({ url, descriptors: srcset.slice(urlEnd, end).trim() });
    return end;
  });
  return candidates;
}

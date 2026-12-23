/** Spec: INV-110 (4). */
const ASCII_WHITESPACE = /[\t\n\f\r ]/;

/** @purity pure */
function isBetweenCandidates(c: string): boolean {
  return ASCII_WHITESPACE.test(c) || c === ",";
}

/**
 * Summary: The function shall return where the descriptors that start at an offset end: at the next comma outside parentheses, or at the end of the text.
 * @purity pure
 */
function descriptorsEnd(srcset: string, start: number): number {
  let inParentheses = false;
  let i = start;
  const isCandidateEnd = () => srcset[i] === "," && !inParentheses;
  while (i < srcset.length && !isCandidateEnd()) {
    if (srcset[i] === "(") inParentheses = true;
    else if (srcset[i] === ")") inParentheses = false;
    i++;
  }
  return i;
}

/**
 * Spec: INV-19, INV-110 (4).
 * @purity pure
 * @returns descriptors is "" when the candidate has none
 */
export function srcsetCandidates(srcset: string): { url: string; descriptors: string }[] {
  const candidates = [];
  let i = 0;
  while (i < srcset.length) {
    while (i < srcset.length && isBetweenCandidates(srcset[i])) i++;
    if (i >= srcset.length) break;
    let end = i;
    while (end < srcset.length && !ASCII_WHITESPACE.test(srcset[end])) end++;
    let url = srcset.slice(i, end);
    i = end;
    let descriptors = "";
    if (url.endsWith(",")) {
      while (url.endsWith(",")) url = url.slice(0, -1);
    } else {
      const start = i;
      i = descriptorsEnd(srcset, start);
      descriptors = srcset.slice(start, i).trim();
    }
    candidates.push({ url, descriptors });
  }
  return candidates;
}

/** Spec: INV-110 (4). */
const ASCII_WHITESPACE = /[\t\n\f\r ]/;

/** @purity pure */
function isBetweenCandidates(c: string): boolean {
  return ASCII_WHITESPACE.test(c) || c === ",";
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
      let inParentheses = false;
      const start = i;
      const isCandidateEnd = () => srcset[i] === "," && !inParentheses;
      while (i < srcset.length && !isCandidateEnd()) {
        if (inParentheses) {
          if (srcset[i] === ")") inParentheses = false;
        } else if (srcset[i] === "(") {
          inParentheses = true;
        }
        i++;
      }
      descriptors = srcset.slice(start, i).trim();
    }
    candidates.push({ url, descriptors });
  }
  return candidates;
}

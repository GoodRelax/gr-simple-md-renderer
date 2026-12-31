// Spec: INV-69.
// Summary: The module shall write a URL as the destination of a link.

/**
 * Spec: INV-69.
 * Summary: The function shall write "\" as %5C, and with "<", ">" or unbalanced parentheses write the destination as <...> with "<" ">" as %3C %3E, without a normalization by new URL().
 * Why: A URL that passed isLinkableUrl has no white space, so none is escaped here.
 * Why: In a table cell the writer (InlineRuns) writes the pipes as \|, so none is escaped here.
 * @purity pure
 */
export function toDestination(url: string): string {
  const s = String(url).trim().replace(/\\/g, "%5C");
  if (!/[<>]/.test(s) && hasBalancedParentheses(s)) return s;
  return `<${s.replace(/</g, "%3C").replace(/>/g, "%3E")}>`;
}

/** @purity pure */
function hasBalancedParentheses(s: string) {
  let depth = 0;
  for (const ch of s) {
    if (ch === "(") depth++;
    else if (ch === ")" && --depth < 0) return false;
  }
  return depth === 0;
}

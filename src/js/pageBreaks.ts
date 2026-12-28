// Spec: INV-107, 5.29.
// Summary: The module shall recognize page break tokens and choose the marks that separate visible content.

import type { DocumentToken } from "./documentTokens.ts";

/** Summary: The type shall say how a block contributes to pagination. */
export type PageBreakKind = "mark" | "content" | "hidden";

const COMMANDS = new Set(["\\newpage", "\\pagebreak", "\\clearpage"]);

/**
 * Spec: INV-107.
 * Summary: The function shall tell whether a top-level token is a page break marker.
 * @purity pure
 */
export function isPageBreakToken(token: Pick<DocumentToken, "type" | "raw">): boolean {
  if (token.type === "hr") return token.raw.trimStart().startsWith("*");
  return token.type === "paragraph" && COMMANDS.has(token.raw.trim());
}

/**
 * Spec: INV-107.
 * Summary: The function shall return the index of the last mark between each pair of visible content blocks.
 * @purity pure
 */
export function breakingMarks(kinds: readonly PageBreakKind[]): number[] {
  const breaks: number[] = [];
  let hasContent = false;
  let pending = -1;
  for (const [index, kind] of kinds.entries()) {
    if (kind === "mark" && hasContent) pending = index;
    if (kind !== "content") continue;
    if (pending !== -1) breaks.push(pending);
    pending = -1;
    hasContent = true;
  }
  return breaks;
}

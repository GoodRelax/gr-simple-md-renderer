// Spec: INV-47.
// Summary: The module shall determine whether the displayed table matches the requested content.

/**
 * Spec: INV-47.
 * Why: An in-place write supersedes the HTML recorded when the wrapper was drawn.
 * @purity pure
 */
export function isCurrentTablePreview(
  key: string,
  writtenKey: string | null = null,
  shownHtml: string | null = null,
  cachedHtml: string | null = null,
): boolean {
  if (writtenKey !== null) return writtenKey === key;
  return cachedHtml !== null && shownHtml === cachedHtml;
}

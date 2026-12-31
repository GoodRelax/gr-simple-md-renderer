// Spec: INV-147.
// Summary: The module shall prepare the path shown in a full-path link notice.

const MAX_EXAMPLE_LENGTH = 80;

/**
 * Spec: INV-147 (3).
 * Summary: The function shall resolve the Markdown escapes next to a pipe in an inline table destination.
 * Why: The table lexer has already removed the table escape. The inline renderer reads each remaining pair of backslashes as one.
 * @purity pure
 */
export function tableLinkExample(path: string): string {
  return path.replace(/\\+/g, (slashes, start: number) => (path[start + slashes.length] === "|" ? "\\".repeat(Math.floor(slashes.length / 2)) : slashes));
}

/**
 * Spec: INV-147 (3).
 * Summary: The function shall shorten a long example to its start, a horizontal ellipsis, and its file name or the end of that name.
 * @purity pure
 */
export function shortenFullPathExample(path: string): string {
  if (path.length <= MAX_EXAMPLE_LENGTH) return path;

  const lastSeparator = Math.max(path.lastIndexOf("/", path.length - 2), path.lastIndexOf("\\", path.length - 2));
  const fileNameLength = path.length - lastSeparator - 1;
  const suffixLength = Math.min(fileNameLength, MAX_EXAMPLE_LENGTH - 2);
  const prefixLength = MAX_EXAMPLE_LENGTH - 1 - suffixLength;
  const prefix = path.slice(0, prefixLength).replace(/[\uD800-\uDBFF]$/, "");
  const suffix = path.slice(-suffixLength).replace(/^[\uDC00-\uDFFF]/, "");
  return `${prefix}\u2026${suffix}`;
}

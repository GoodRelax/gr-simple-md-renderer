// Spec: INV-135.
// Summary: The module shall make the source of a diagram ready for mermaid.

/**
 * Why: The text of a diagram in a list or a quote keeps its indent, and mermaid's own run() takes the common one off, which renderSync() does not.
 * @purity pure
 */
export function preparedSource(source: string): string {
  const text = source.replace(/\n[\t ]*$/, "");
  const indents = (text.match(/\n(?:[\t ]+|\S)/g) ?? []).map((start) => start.match(/[\t ]/g)?.length ?? 0);
  const common = indents.length > 0 ? Math.min(...indents) : 0;
  return text.replace(new RegExp(`\n[\t ]{${common}}`, "g"), "\n").trim().replace(/<br\s*\/?>/gi, "<br/>");
}

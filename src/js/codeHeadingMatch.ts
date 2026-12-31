// Spec: INV-91.

export type CodeHeading = { line: number; level: number; label: string };

/** Spec: INV-91. @purity pure */
export function replacementCodeHeading(
  before: CodeHeading | null,
  after: readonly CodeHeading[],
): number | null {
  if (!before) return null;
  const matches = after.filter(/** @purity pure */ (entry) => entry.level === before.level && entry.label === before.label);
  if (matches.length === 1) return matches[0].line;
  return matches.find(/** @purity pure */ (entry) => entry.line === before.line)?.line ?? null;
}

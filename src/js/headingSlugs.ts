// Spec: INV-126.
// Summary: The module shall make the ids of headings as GitHub does.

/** Why: GitHub keeps letters, marks, decimal digits, connectors such as "_", hyphens and spaces. */
const DROPPED_FROM_SLUG = /[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu;

/**
 * Spec: INV-126 (1).
 * Summary: The function shall return the anchor that GitHub gives a heading of this text, before a number for a repeated one.
 * @purity pure
 */
export function headingSlug(text: string): string {
  return text.toLowerCase().replace(DROPPED_FROM_SLUG, "").replaceAll(" ", "-");
}

/**
 * Spec: INV-126 (1).
 * Summary: The function shall return the anchors of the slugs in their order, with -1, -2 and so on after a slug that is taken.
 * @purity pure
 */
export function numberRepeated(slugs: string[]): string[] {
  const taken: Map<string, number> = new Map();
  /** @purity non-pure */
  const numbered = (slug: string): string => {
    let count = taken.get(slug) ?? 0;
    let anchor = slug;
    while (taken.has(anchor)) anchor = `${slug}-${++count}`;
    taken.set(slug, count);
    if (anchor !== slug) taken.set(anchor, 0);
    return anchor;
  };
  return slugs.map(numbered);
}

/** @purity pure */
export function decodedOrAsWritten(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

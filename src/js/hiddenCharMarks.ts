import { findHiddenRuns, mayHoldHiddenChars } from "./hiddenChars.ts";

// Spec: INV-101 (4), INV-101 (5), 5.21.4.
// Summary: A mark shall be an empty inline element right before each run, its label shown by CSS (style.css, .grsmd-hidden-mark::before).
// Why: The characters stay in their text node and the mark holds no text, so copy, search, the Index
// and the cell text do not see it.
// Why: The marks are known by reference, so a document's own span with this class is not one.

export const HIDDEN_MARK_CLASS = "grsmd-hidden-mark";

const MARKS = new WeakSet();

/** @purity semi-pure-mutable */
export function isHiddenMark(node: Node | null): boolean {
  return node !== null && MARKS.has(node);
}

/** @purity semi-pure-mutable */
export function firstTextNode(root: Node): Text | null {
  return document.createTreeWalker(root, NodeFilter.SHOW_TEXT).nextNode() as Text | null;
}

/** @purity non-pure */
function createMark(label: string): HTMLSpanElement {
  const mark = document.createElement("span");
  mark.className = HIDDEN_MARK_CLASS;
  mark.setAttribute("aria-hidden", "true");
  mark.setAttribute("data-label", label);
  MARKS.add(mark);
  return mark;
}

/**
 * @purity semi-pure-mutable
 * @param skip - a selector
 */
function candidateTexts(root: Node, skip: string | null): Text[] {
  /** @purity semi-pure-mutable */
  const accept = (node: Node): number => {
    if (node.nodeType === Node.TEXT_NODE) return mayHoldHiddenChars((node as Text).data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    const isLeftOut = MARKS.has(node) || (skip && (node as Element).matches(skip));
    if (isLeftOut) return NodeFilter.FILTER_REJECT;
    return NodeFilter.FILTER_SKIP;
  };
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, { acceptNode: accept });
  const texts: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n as Text);
  return texts;
}

/**
 * Spec: INV-101 (4), 5.21.1.
 * Why: A run that already has its mark keeps it, so this may run again over marked text.
 * Summary: skip shall select the elements whose text gets no mark (diagrams, math), and textStart is the text node whose index 0 is the start of the whole text, where a U+FEFF is no hidden character, or null.
 * @purity non-pure
 * @returns the marks put in
 */
export function markHiddenChars(
  root: Node,
  { skip = null, textStart = null }: { skip?: string | null; textStart?: Text | null } = {},
): number {
  const isInLeftOut = skip && root.nodeType === Node.ELEMENT_NODE && (root as Element).closest(skip);
  if (isInLeftOut) return 0;
  if (!mayHoldHiddenChars(root.textContent as string)) return 0;
  let added = 0;
  for (const text of candidateTexts(root, skip)) {
    const runs = findHiddenRuns(text.data, { textStart: text === textStart });
    // Why: Going from the last run back, splitting keeps the earlier offsets.
    for (let i = runs.length - 1; i >= 0; i--) {
      const { start, label } = runs[i];
      if (start === 0 && isHiddenMark(text.previousSibling)) {
        (text.previousSibling as Element).setAttribute("data-label", label);
        continue;
      }
      const rest = start === 0 ? text : text.splitText(start);
      rest.before(createMark(label));
      added++;
    }
  }
  return added;
}

/**
 * Spec: INV-63.
 * Why: A table cell opened for editing and code about to be colored again need the text joined as it was.
 * @purity non-pure
 * @returns the marks taken out
 */
export function unmarkHiddenChars(root: Element): number {
  let removed = 0;
  for (const mark of root.querySelectorAll(`span.${HIDDEN_MARK_CLASS}`)) {
    if (!MARKS.has(mark)) continue;
    mark.remove();
    removed++;
  }
  if (removed > 0) root.normalize();
  return removed;
}

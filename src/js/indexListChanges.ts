// Spec: INV-77 (2).
// Summary: The module shall make and update Index entries and find the blocks that need new entries.

import { indexBlockWithChangedHeading, isIndexBlock } from "./indexHeadingDom.ts";
import type { MarkdownHeading } from "./indexHeadingDom.ts";

/**
 * Spec: INV-77 (2).
 * Summary: The function shall return the blocks that need entries in reverse document order, or null for a full rebuild.
 * Why: Inserting from the end puts each block's next entry in place before it is needed.
 * @purity non-pure
 */
export function indexBlocksToInsert(
  records: readonly MutationRecord[],
  preview: HTMLElement,
  entriesByBlock: Map<Node, HTMLButtonElement[]>,
  headingOf: WeakMap<Element, HTMLElement>,
  readHeadingsOfBlock: (block: HTMLElement) => readonly MarkdownHeading[],
): HTMLElement[] | null {
  const added = new Set<HTMLElement>();
  const changed = new Set<HTMLElement>();
  for (const record of records) {
    if (record.target !== preview) {
      const block = indexBlockWithChangedHeading(record, preview);
      if (block) changed.add(block);
      continue;
    }
    for (const node of record.removedNodes) removeBlockEntries(node, entriesByBlock);
    for (const node of record.addedNodes) if (isIndexBlock(node)) added.add(node);
  }
  if (added.size > 0 && added.size >= preview.childElementCount) return null;

  for (const block of changed) {
    if (added.has(block)) continue;
    const entries = entriesByBlock.get(block) ?? [];
    if (updateIndexLabels(entries, readHeadingsOfBlock(block), headingOf)) continue;
    removeBlockEntries(block, entriesByBlock);
    added.add(block);
  }

  const blocks = [...added].filter((block) => block.parentNode === preview);
  return blocks.sort(laterFirst);
}

/** @purity non-pure */
function createIndexEntry(kind: string, label: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `index-entry index-${kind}`;
  button.textContent = label;
  return button;
}

/** Spec: INV-91. @purity non-pure */
export function createOutlineEntry({ level, label }: { level: number; label: string }): HTMLButtonElement {
  return createIndexEntry(`h${level}`, label);
}

/** Spec: INV-77. @purity non-pure */
export function createHeadingEntries(headings: readonly MarkdownHeading[], headingOf: WeakMap<Element, HTMLElement>): HTMLButtonElement[] {
  /** @purity non-pure */
  return headings.map(({ element, label }) => {
    const entry = createIndexEntry(element.tagName.toLowerCase(), label);
    headingOf.set(entry, element);
    return entry;
  });
}

/** @purity non-pure */
export function fragmentOf(nodes: readonly HTMLElement[]): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const node of nodes) fragment.append(node);
  return fragment;
}

/**
 * Summary: The function shall return null when no later block has entries.
 * @purity semi-pure-mutable
 */
export function firstEntryAfter(block: HTMLElement, entriesByBlock: Map<Node, HTMLButtonElement[]>): HTMLButtonElement | null {
  for (let next = block.nextElementSibling; next; next = next.nextElementSibling) {
    const entries = entriesByBlock.get(next);
    if (entries) return entries[0];
  }
  return null;
}

/** Spec: INV-77 (2). @purity non-pure */
function removeBlockEntries(block: Node, entriesByBlock: Map<Node, HTMLButtonElement[]>) {
  for (const entry of entriesByBlock.get(block) ?? []) entry.remove();
  entriesByBlock.delete(block);
}

/** Spec: INV-77 (2). @purity non-pure */
function updateIndexLabels(
  entries: readonly HTMLButtonElement[],
  headings: readonly MarkdownHeading[],
  headingOf: WeakMap<Element, HTMLElement>,
): boolean {
  const hasSameHeadings = entries.length === headings.length && entries.every((entry, i) => headingOf.get(entry) === headings[i].element);
  if (!hasSameHeadings) return false;
  for (const [i, entry] of entries.entries()) {
    const label = headings[i].label;
    if (entry.textContent !== label) entry.textContent = label;
  }
  return true;
}

/**
 * Summary: The function shall put the later sibling first.
 * @purity semi-pure-mutable
 */
function laterFirst(a: Node, b: Node): number {
  return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1;
}

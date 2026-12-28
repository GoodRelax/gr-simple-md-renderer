// Spec: INV-77 (2).
// Summary: The module shall update existing Index entries and find the blocks that need new entries.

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
  headingsOfBlock: (block: HTMLElement) => readonly MarkdownHeading[],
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
    if (updateIndexLabels(entries, headingsOfBlock(block), headingOf)) continue;
    removeBlockEntries(block, entriesByBlock);
    added.add(block);
  }

  const blocks = [...added].filter((block) => block.parentNode === preview);
  return blocks.sort(laterFirst);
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
  const sameHeadings = entries.length === headings.length && entries.every((entry, i) => headingOf.get(entry) === headings[i].element);
  if (!sameHeadings) return false;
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

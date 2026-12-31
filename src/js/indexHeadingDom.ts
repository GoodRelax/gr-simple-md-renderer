// Spec: INV-77 (1)(2), INV-144 (3)(6).
// Summary: The module shall read Index labels and watch heading changes that affect paging.

import { textWithTex } from "./documentAnchors.ts";
import type { CodeHeading } from "./codeHeadingMatch.ts";

export type MarkdownHeading = { element: HTMLElement; label: string };
export type PagingHeading = MarkdownHeading | CodeHeading;

const HEADING_TAG = /^H[1-6]$/;

/** Spec: INV-77 (1). @purity semi-pure-mutable */
export function isIndexBlock(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && node.classList.contains("md-block");
}

/** Spec: INV-77 (1). @purity semi-pure-mutable */
export function isIndexHeading(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && HEADING_TAG.test(node.tagName);
}

/** Spec: INV-77 (1). @purity semi-pure-mutable */
export function readHeadingLabel(element: HTMLElement): string {
  return textWithTex(element, ".external-image-placeholder").replace(/\s+/g, " ").trim();
}

/** Spec: INV-77 (2), INV-144 (3). @purity non-pure */
export function indexBlockWithChangedHeading(
  record: MutationRecord,
  preview: HTMLElement,
  changedHeading?: (heading: HTMLElement) => void,
): HTMLElement | null {
  for (let node: Node | null = record.target; node && node !== preview; node = node.parentNode) {
    const heading = node;
    const block = heading.parentNode;
    const isHeadingInTopLevelBlock = block?.parentNode === preview && isIndexBlock(block) && isIndexHeading(heading);
    if (isHeadingInTopLevelBlock) {
      changedHeading?.(heading);
      return block;
    }
  }
  const block = record.target;
  if (block.parentNode !== preview || !isIndexBlock(block)) return null;
  const added = [...record.addedNodes].filter(isIndexHeading);
  for (const heading of added) changedHeading?.(heading);
  return added.length > 0 || [...record.removedNodes].some(isIndexHeading) ? block : null;
}

/** Spec: INV-144 (3). @purity semi-pure-mutable */
export function hasSamePagingHeadings(
  before: readonly PagingHeading[],
  after: readonly PagingHeading[],
  originalOf?: (element: HTMLElement) => Element | null,
): boolean {
  if (before.length !== after.length) return false;
  return before.every(/** @purity semi-pure-mutable */ (entry, i) => {
    const next = after[i];
    if (entry === next) return true;
    if (entry.label !== next.label) return false;
    if ("line" in entry) return "line" in next && entry.line === next.line && entry.level === next.level;
    return "element" in next && entry.element === (originalOf ? originalOf(next.element) : next.element);
  });
}

/** Spec: INV-144 (3)(6). @purity non-pure */
export function watchHeadingSize(element: Element, changed: () => void): () => void {
  if (typeof ResizeObserver === "undefined") return () => void 0;
  const observer = new ResizeObserver(changed);
  observer.observe(element, { box: "border-box" });
  /** @purity non-pure */
  return () => observer.disconnect();
}

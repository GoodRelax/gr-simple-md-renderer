// Spec: INV-77 (2), INV-144 (5).
// Summary: The module shall keep visible Index entries in place across a change to the Full list.

import { firstInOrder } from "./ranges.ts";

type EntryPlace = { entry: Element; offset: number };

/**
 * Spec: INV-77 (2), INV-144 (5).
 * Why: The sticky pager covers the first part of the panel. A binary search skips the entries above it even in a long document.
 * @purity semi-pure-mutable
 */
function readVisibleEntries(panel: HTMLElement, pager: HTMLElement): EntryPlace[] {
  const places: EntryPlace[] = [];
  if (panel.clientHeight === 0) return places;
  const top = panel.getBoundingClientRect().top;
  const bottom = top + panel.clientTop + panel.clientHeight;
  const edge = pager.getBoundingClientRect().bottom;
  const children = panel.children;
  const first = firstInOrder(1, children.length,
    /** Spec: INV-77 (2). @purity semi-pure-mutable */
    (index) => children[index].getBoundingClientRect().bottom > edge,
  );
  for (let entry = children.item(first); entry; entry = entry.nextElementSibling) {
    const rect = entry.getBoundingClientRect();
    if (rect.top >= bottom) break;
    if (entry.classList.contains("index-entry")) places.push({ entry, offset: rect.top - top });
  }
  return places;
}

/**
 * Spec: INV-77 (2).
 * Summary: The function shall restore the first surviving visible entry or the original scroll position when none survives.
 * Why: Some browsers already compensate for an insertion above the reader. Measuring the remaining displacement avoids a second correction.
 * @purity non-pure
 */
export function keepIndexPlace(panel: HTMLElement, pager: HTMLElement, change: () => void): void {
  const scrollTop = panel.scrollTop;
  const places = readVisibleEntries(panel, pager);
  change();
  const kept = places.find(
    /** Spec: INV-77 (2). @purity semi-pure-mutable */
    ({ entry }) => entry.parentNode === panel,
  );
  if (!kept) {
    if (panel.scrollTop !== scrollTop) panel.scrollTop = scrollTop;
    return;
  }
  const offset = kept.entry.getBoundingClientRect().top - panel.getBoundingClientRect().top;
  const displacement = offset - kept.offset;
  if (displacement !== 0) panel.scrollTop += displacement;
}

// Spec: INV-144 (3).
// Summary: The module shall report when the view scrolls away from a remembered position.

import type ScrollMemento from "./classes/ScrollMemento.ts";

/** Spec: INV-144 (3). @purity non-pure */
export function watchScrollDeparture(scroll: ScrollMemento, scrollTop: number, departed: () => void): () => void {
  const source = scroll.isDocumentScrollUsed ? window : scroll.container;
  /** Spec: INV-144 (3). @purity non-pure */
  const onScroll = (event: Event) => {
    const isView = event.target === source || (source === window && event.target === scroll.container.ownerDocument);
    if (isView && scroll.readScrollTop() !== scrollTop) departed();
  };

  source.addEventListener("scroll", onScroll, true);
  /** Spec: INV-144 (3). @purity non-pure */
  const stop = () => source.removeEventListener("scroll", onScroll, true);
  return stop;
}

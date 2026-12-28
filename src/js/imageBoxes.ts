// Spec: INV-117.
// Summary: The module shall create the size observer and identify the images affected by preview mutations.

/** Spec: INV-117. @purity non-pure */
export function createImageBoxObserver(refresh: (images: HTMLImageElement[]) => void): ResizeObserver | null {
  if (typeof ResizeObserver !== "function") return null;
  return new ResizeObserver(
    /** Spec: INV-117. @purity non-pure */
    (entries) => refresh(entries.flatMap(({ target }) => target instanceof HTMLImageElement ? [target] : [])),
  );
}

/** Spec: INV-117. @purity non-pure */
function collectImages(nodes: NodeList, images: Set<HTMLImageElement>) {
  for (const node of nodes) {
    if (node instanceof HTMLImageElement) images.add(node);
    else if (node instanceof Element) {
      for (const image of node.querySelectorAll("img")) images.add(image);
    }
  }
}

/** Spec: INV-117. @purity semi-pure-mutable */
export function readChangedImages(records: MutationRecord[]) {
  const added = new Set<HTMLImageElement>();
  const removed = new Set<HTMLImageElement>();
  for (const { addedNodes, removedNodes } of records) {
    collectImages(addedNodes, added);
    collectImages(removedNodes, removed);
  }
  return { added, removed };
}

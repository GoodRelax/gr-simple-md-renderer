// Spec: INV-120 (6).
// Summary: The module shall find the images that share a logical line with text during a redraw.

const BLOCK_ELEMENTS = "address, article, aside, blockquote, dd, details, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, pre, section, summary, table, td, th, ul";

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function isLineBoundary(element: Element): boolean {
  if (element.matches("br")) return true;
  return element instanceof HTMLElement && (element.matches(BLOCK_ELEMENTS) || getComputedStyle(element).display === "block");
}

/** Spec: INV-120 (6). @purity non-pure */
function lineContainerOf(element: Element, containers: Map<Element, Element>): Element {
  const path: Element[] = [];
  let current = element;
  while (!containers.has(current)) {
    path.push(current);
    const parent = current.parentElement;
    if (!parent || isLineBoundary(current)) break;
    current = parent;
  }
  const container = containers.get(current) ?? current;
  for (const item of path) containers.set(item, container);
  return container;
}

/** Spec: INV-120. @purity semi-pure-mutable */
function preservesLineBreaks(element: Element | null): boolean {
  for (let parent = element; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    const collapse = style.getPropertyValue("white-space-collapse");
    if (collapse) return /^(?:preserve|preserve-breaks|break-spaces)$/.test(collapse);
    if (style.whiteSpace) return /^(?:pre|pre-wrap|pre-line|break-spaces)$/.test(style.whiteSpace);
    if (parent.matches("pre")) return true;
  }
  return false;
}

/**
 * Spec: INV-120.
 * Why: Inline wrappers can span a line break. A nested block ends the current line and is scanned separately if it contains a candidate.
 * @purity non-pure
 */
function addImagesWithoutText(container: Element, candidates: ReadonlySet<HTMLImageElement>, result: Set<HTMLImageElement>) {
  if (container instanceof HTMLImageElement && candidates.has(container)) result.add(container);
  let lineImages: HTMLImageElement[] = [];
  let hasText = false;

  /** Spec: INV-120 (6). @purity non-pure */
  const finishLine = () => {
    if (!hasText) {
      for (const image of lineImages) result.add(image);
    }
    lineImages = [];
    hasText = false;
  };

  /** Spec: INV-120. @purity non-pure */
  const addText = (node: Node) => {
    const text = node.textContent ?? "";
    const firstBreak = text.search(/[\r\n]/);
    if (firstBreak < 0 || !preservesLineBreaks(node.parentElement)) {
      hasText ||= text.trim() !== "";
      return;
    }
    hasText ||= text.slice(0, firstBreak).trim() !== "";
    finishLine();
    const lastBreak = Math.max(text.lastIndexOf("\r"), text.lastIndexOf("\n"));
    hasText = text.slice(lastBreak + 1).trim() !== "";
  };

  const pending: Node[] = [];
  if (container.firstChild) pending.push(container.firstChild);
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node.nextSibling) pending.push(node.nextSibling);
    if (node instanceof Element && isLineBoundary(node)) {
      finishLine();
      continue;
    }
    if (node instanceof HTMLImageElement && candidates.has(node)) lineImages.push(node);
    else if (node.nodeType === Node.TEXT_NODE) addText(node);
    if (node.firstChild) pending.push(node.firstChild);
  }
  finishLine();
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
export function imagesOnLinesWithoutText(images: Iterable<HTMLImageElement>): Set<HTMLImageElement> {
  const candidates = new Set(images);
  const containers = new Map<Element, Element>();
  const result = new Set<HTMLImageElement>();
  const toScan = new Set<Element>();
  for (const image of candidates) toScan.add(lineContainerOf(image, containers));
  for (const container of toScan) addImagesWithoutText(container, candidates, result);
  return result;
}

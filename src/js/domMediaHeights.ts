// Spec: INV-120 (6).
// Summary: The module shall keep the heights of PlantUML boxes and document images while a redraw replaces them.

export const PLANTUML_SELECTOR = "code.language-plantuml, code.language-puml";
// Why: A failed request leaves its error inside the wrapper, and the two count as one diagram.
export const PLANTUML_BOX_SELECTOR = `${PLANTUML_SELECTOR}, .plantuml-loading, .plantuml-pending, .plantuml-wrapper, :not(.plantuml-wrapper) > .plantuml-error`;

const HEIGHT_CLASS = "grsmd-media-height";
const PAPER_HEIGHT = "--grsmd-media-paper-min-height";
const BLOCK_ELEMENTS = "address, article, aside, blockquote, dd, details, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, li, main, nav, ol, p, pre, section, summary, table, td, th, ul";

type InlineValue = { value: string; priority: string };
type HeldHeight = { height: number; minHeight: InlineValue; paperHeight: InlineValue };
type MediaHeights = { diagrams: number[]; images: number[] };

const held = new WeakMap<HTMLElement, HeldHeight>();
const imagePlaceholders = new WeakSet<HTMLElement>();

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function inlineValue(style: CSSStyleDeclaration, property: string): InlineValue {
  return { value: style.getPropertyValue(property), priority: style.getPropertyPriority(property) };
}

/** Spec: INV-120 (6). @purity non-pure */
function holdHeight(box: HTMLElement, height: number) {
  const { style } = box;
  const minHeight = inlineValue(style, "min-height");
  held.set(box, { height, minHeight, paperHeight: inlineValue(style, PAPER_HEIGHT) });
  style.setProperty(PAPER_HEIGHT, minHeight.value || "initial");
  style.setProperty("min-height", `${height}px`);
  box.classList.add(HEIGHT_CLASS);
}

/** Spec: INV-120 (6). @purity non-pure */
export function clearMediaHeight(box: HTMLElement) {
  const previous = held.get(box);
  if (!previous) return;
  const { minHeight, paperHeight } = previous;
  box.style.setProperty("min-height", minHeight.value, minHeight.priority);
  box.style.setProperty(PAPER_HEIGHT, paperHeight.value, paperHeight.priority);
  box.classList.remove(HEIGHT_CLASS);
  held.delete(box);
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function plantUmlBox(place: HTMLElement): HTMLElement {
  const parent = place.parentElement;
  const isSourceInPre = parent?.tagName === "PRE" && place.matches(PLANTUML_SELECTOR);
  return isSourceInPre ? parent : place;
}

/** Spec: INV-120 (6). @purity non-pure */
export function movePlantUmlHeight(place: HTMLElement, next: HTMLElement) {
  const box = plantUmlBox(place);
  const previous = held.get(box);
  if (!previous) return;
  clearMediaHeight(box);
  if (next.matches(".plantuml-loading, .plantuml-wrapper")) holdHeight(next, previous.height);
}

/** Spec: INV-120 (6). @purity non-pure */
export function noteImagePlaceholder(placeholder: HTMLElement) {
  imagePlaceholders.add(placeholder);
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function imageSlots(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("img, .external-image-placeholder")].filter(/** @purity semi-pure-mutable */ (slot) => {
    if (imagePlaceholders.has(slot)) return true;
    return slot instanceof HTMLImageElement && !slot.closest(".plantuml-wrapper, .mermaid, svg");
  });
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function hasLoaded(img: HTMLImageElement | null): boolean {
  return img !== null && img.complete && img.naturalWidth > 0;
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function readHeight(box: HTMLElement, loaded: boolean): number {
  return held.get(box)?.height ?? (loaded ? box.getBoundingClientRect().height : 0);
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
export function readMediaHeights(root: ParentNode): MediaHeights {
  const diagrams = [...root.querySelectorAll<HTMLElement>(PLANTUML_BOX_SELECTOR)].map(/** @purity semi-pure-mutable */ (place) => {
    const image = place.querySelector<HTMLImageElement>(":scope > img.plantuml-diagram");
    return readHeight(plantUmlBox(place), hasLoaded(image));
  });
  const images = imageSlots(root).map(/** @purity semi-pure-mutable */ (slot) => {
    const image = slot instanceof HTMLImageElement ? slot : null;
    return readHeight(slot, hasLoaded(image));
  });
  return { diagrams, images };
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function isBlock(element: HTMLElement): boolean {
  return element.matches(BLOCK_ELEMENTS) || getComputedStyle(element).display === "block";
}

type SiblingDirection = "previousSibling" | "nextSibling";

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function nearestLineContent(start: Node | null, direction: SiblingDirection): "text" | "break" | null {
  for (let node = start; node; node = node[direction]) {
    if (node.nodeType === Node.TEXT_NODE && node.textContent?.trim()) return "text";
    if (!(node instanceof Element)) continue;
    const isLineBoundary = node.matches("br") || (node instanceof HTMLElement && isBlock(node));
    if (isLineBoundary) return "break";
    const child = direction === "previousSibling" ? node.lastChild : node.firstChild;
    const content = nearestLineContent(child, direction);
    if (content) return content;
  }
  return null;
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function hasTextOnLine(img: HTMLImageElement, direction: SiblingDirection): boolean {
  for (let element: HTMLElement | null = img; element?.parentElement; element = element.parentElement) {
    if (isBlock(element)) return false;
    const content = nearestLineContent(element[direction], direction);
    if (content) return content === "text";
  }
  return false;
}

/** Spec: INV-120 (6). @purity semi-pure-mutable */
function canHoldImage(img: HTMLImageElement): boolean {
  return !hasTextOnLine(img, "previousSibling") && !hasTextOnLine(img, "nextSibling");
}

/** Spec: INV-120 (6), INV-110. @purity non-pure */
function holdImageWhileLoading(img: HTMLImageElement, height: number) {
  const hasSource = img.src || img.srcset || img.parentElement?.querySelector("source[srcset]");
  const cannotHold = !hasSource || hasLoaded(img) || !canHoldImage(img);
  if (cannotHold) return;
  holdHeight(img, height);

  let src = img.src;
  let srcset = img.srcset;

  /** @purity non-pure */
  const finish = () => {
    clearMediaHeight(img);
    img.removeEventListener("load", finish);
    img.removeEventListener("error", onError);
  };

  /** @purity non-pure */
  const onError = () => {
    // Why: A Reload retry can change the request in the same error dispatch.
    /** @purity non-pure */
    queueMicrotask(() => {
      if (img.src === src && img.srcset === srcset) {
        finish();
        return;
      }
      src = img.src;
      srcset = img.srcset;
    });
  };

  img.addEventListener("load", finish);
  img.addEventListener("error", onError);
}

/** Spec: INV-120 (6). @purity non-pure */
export function applyMediaHeights(root: ParentNode, heights: MediaHeights) {
  const diagrams = [...root.querySelectorAll<HTMLElement>(PLANTUML_SELECTOR)];
  if (diagrams.length === heights.diagrams.length) {
    diagrams.forEach(/** @purity non-pure */ (place, index) => {
      const height = heights.diagrams[index];
      if (height > 0) holdHeight(plantUmlBox(place), height);
    });
  }
  const images = imageSlots(root);
  if (images.length === heights.images.length) {
    images.forEach(/** @purity non-pure */ (slot, index) => {
      const height = heights.images[index];
      if (height > 0 && slot instanceof HTMLImageElement) holdImageWhileLoading(slot, height);
    });
  }
}

// Spec: INV-126, FS-34.
// Why: The places are looked up when a link is pressed, so the page gets no ids that could clash with the app's own, and typing costs nothing.

import { MATH_PENDING_CLASS } from "./lazyMath.ts";
import { trimUrlWhitespace } from "./urlEnds.ts";

const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6";
/** Why: Mermaid makes ids of its own inside a drawn diagram. */
const DIAGRAM_SELECTOR = ".mermaid, .plantuml-wrapper";
/** Why: GitHub leaves an image and its alt out of a heading's anchor, and the placeholder stands for an image. */
const IMAGE_PLACEHOLDER_SELECTOR = ".external-image-placeholder";
/** Why: GitHub keeps letters, marks, decimal digits, connectors such as "_", hyphens and spaces. */
const DROPPED_FROM_SLUG = /[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]/gu;

/**
 * Spec: INV-77 (1), INV-81 (3), INV-126 (1).
 * Summary: The function shall return the text of an element with math as its TeX source (KaTeX keeps it in the annotation, and a formula still waiting for KaTeX in data-tex), without the elements that leftOut selects.
 * @purity semi-pure-mutable
 * @param leftOut - a selector, or null
 */
export function textWithTex(element: HTMLElement, leftOut: string | null = null): string {
  const pendingMath = `.${MATH_PENDING_CLASS}[data-tex]`;
  if (!element.querySelector([".katex", pendingMath, ...(leftOut ? [leftOut] : [])].join(", "))) return element.textContent as string;
  const copy = element.cloneNode(true) as HTMLElement;
  for (const math of copy.querySelectorAll(".katex")) {
    math.replaceWith(math.querySelector("annotation")?.textContent ?? "");
  }
  for (const math of copy.querySelectorAll(pendingMath) as NodeListOf<HTMLElement>) {
    math.replaceWith(math.dataset.tex as string);
  }
  if (leftOut) for (const part of copy.querySelectorAll(leftOut)) part.remove();
  return copy.textContent as string;
}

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
function decodedOrAsWritten(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Spec: INV-126 (1)(2).
 * Summary: The function shall map each name of a place in the document to its element: the ids and the anchors of the headings, then the names of the a elements, where the first of two in the document wins.
 * @purity semi-pure-mutable
 */
function namedPlaces(preview: HTMLElement): Map<string, Element> {
  /** @purity semi-pure-mutable */
  const all = (selector: string) => [...preview.querySelectorAll<HTMLElement>(selector)].filter((element) => !element.closest(DIAGRAM_SELECTOR));
  const headings = all(HEADING_SELECTOR);
  const anchors = numberRepeated(headings.map((heading) => headingSlug(textWithTex(heading, IMAGE_PLACEHOLDER_SELECTOR))));
  const anchorOf = new Map(headings.map((heading, i) => [heading, anchors[i]]));
  const places: Map<string, Element> = new Map();
  for (const element of all(`[id], ${HEADING_SELECTOR}`)) {
    for (const name of [element.getAttribute("id"), anchorOf.get(element)]) {
      if (name && !places.has(name)) places.set(name, element);
    }
  }
  for (const link of all("a[name]")) {
    const name = link.getAttribute("name");
    if (name && !places.has(name)) places.set(name, link);
  }
  return places;
}

/**
 * Spec: INV-126.
 * Summary: The function shall return the element that a link such as #chapter-2 leads to, or null when the document has no such place.
 * Why: As on GitHub, the name is tried as written, then percent-decoded, then in lower case; # and #top lead to the start, as HTML says.
 * @purity semi-pure-mutable
 * @param href - starts with # (isAnchorLink)
 */
export function findAnchor(preview: HTMLElement, href: string): Element | null {
  const written = trimUrlWhitespace(href).slice(1);
  const decoded = decodedOrAsWritten(written);
  const places = namedPlaces(preview);
  const found = places.get(written) ?? places.get(decoded) ?? places.get(decoded.toLowerCase());
  if (found) return found;
  // Why: A block that only edit mode shows (a comment at the start) has no place in the view.
  return decoded === "" || decoded.toLowerCase() === "top" ? preview.querySelector(":scope > :not(.md-block-hidden)") : null;
}

/**
 * Spec: INV-126 (3).
 * Summary: The function shall open the closed details around the place, the outer ones too, but not one whose summary holds the place.
 * @purity non-pure
 */
export function openDetailsAround(preview: HTMLElement, place: Element) {
  for (let parent = place.parentElement; parent && parent !== preview; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement && !parent.querySelector(":scope > summary")?.contains(place)) parent.open = true;
  }
}

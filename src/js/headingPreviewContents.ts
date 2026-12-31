// Spec: INV-19, INV-144.
// Summary: The module shall prepare saved block contents for measuring a heading without changing the live document.

import { isIndexHeading } from "./indexHeadingDom.ts";

const savedBlocks = new WeakMap<HTMLElement, { wrapper: Element; contents: DocumentFragment }>();

/** Spec: INV-144. @purity non-pure */
export function rememberHeadingPreviewContents(preview: HTMLElement, wrapper: Element, contents: DocumentFragment) {
  savedBlocks.set(preview, { wrapper, contents });
}

/** Spec: INV-144. @purity semi-pure-mutable */
export function savedBlockHasHeading(preview: HTMLElement): boolean {
  const saved = savedBlocks.get(preview);
  if (!saved) return false;
  return [...saved.contents.children].some(isIndexHeading);
}

/** Spec: INV-144. @purity semi-pure-mutable */
export function readHeadingPreviewContents(preview: HTMLElement, wrapper: HTMLElement): ParentNode | null {
  if (wrapper.querySelector(".grsmd-cell-editing")) return null;
  if (!wrapper.classList.contains("md-block-editing")) return wrapper;
  const saved = savedBlocks.get(preview);
  return saved?.wrapper === wrapper ? saved.contents : null;
}

/** Spec: INV-19, INV-144. @purity non-pure */
export function prepareHeadingPreviewContents(contents: DocumentFragment, source: ParentNode | null) {
  const images = source?.querySelectorAll("img");
  for (const [i, image] of [...contents.querySelectorAll("img")].entries()) {
    const original = images?.[i];
    if (original?.naturalWidth && original.naturalHeight) {
      image.style.aspectRatio = `${original.naturalWidth} / ${original.naturalHeight}`;
      if (!image.hasAttribute("width")) image.width = original.naturalWidth;
    }
  }
  for (const element of contents.querySelectorAll("[src], [srcset], [poster]")) {
    element.removeAttribute("src");
    element.removeAttribute("srcset");
    element.removeAttribute("poster");
  }
  // Why: Inert controls still join radio groups when connected.
  for (const radio of contents.querySelectorAll('input[type="radio"][name]')) radio.removeAttribute("name");
}

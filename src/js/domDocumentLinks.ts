// Spec: INV-124, INV-126, INV-149.
// Summary: The module shall identify the preview links handled by the app.

import { anchorOfLink, isRelativeLink } from "./linkAddresses.ts";

type DocumentLink = { kind: "anchor" | "relative"; href: string };

/**
 * Spec: INV-30 (14), INV-124 (1).
 * Why: An SVG link can carry its address in xlink:href.
 * @purity semi-pure-mutable
 */
export function linkAddressOf(link: Element): string | null {
  return link.getAttribute("href") ?? link.getAttribute("xlink:href");
}

/**
 * Spec: INV-124, INV-126, INV-149.
 * Summary: The function shall identify an in-document or relative link under the press.
 * @purity semi-pure-mutable
 */
export function documentLinkOf(preview: HTMLElement, event: MouseEvent): DocumentLink | null {
  if (event.button > 1 || !(event.target instanceof Element)) return null;
  const link = event.target.closest("a, area");
  if (!link || !preview.contains(link)) return null;
  if (link instanceof HTMLElement && link.isContentEditable) return null;
  const href = linkAddressOf(link);
  if (href === null) return null;
  const anchor = anchorOfLink(href, link.baseURI);
  if (anchor !== null) return { kind: "anchor", href: anchor };
  return isRelativeLink(href, link.baseURI) ? { kind: "relative", href } : null;
}

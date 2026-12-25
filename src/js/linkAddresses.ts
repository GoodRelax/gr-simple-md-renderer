// Spec: INV-124.
// Summary: The module shall tell what kind of address a link has, and whether a URL can be one.

import { trimUrlWhitespace } from "./urlEnds.ts";

// Spec: INV-69.
// Summary: The pattern shall match the C0 controls (the tab too), DEL, the C1 controls, any white space, the soft hyphen, the bidirectional controls, the deprecated format characters, U+180E, the zero width characters and U+FEFF.
// Why: new URL() would drop or encode them, so what is checked would not be what is written.
const NOT_IN_URL = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]|\s/;

/**
 * Spec: INV-69.
 * Summary: The function shall check the string as it is written (toDestination).
 * @purity pure
 * @param schemes - CONFIG.edit.linkSchemes ("https:", ...)
 * @param maxLength - CONFIG.edit.maxPastedUrlLength
 */
export function isLinkableUrl(text: string | null, schemes: string[], maxLength: number): boolean {
  if (typeof text !== "string") return false;
  const s = text.trim();
  const isWrittenAsUrl = s !== "" && s.length <= maxLength && !NOT_IN_URL.test(s);
  if (!isWrittenAsUrl) return false;
  let url;
  try {
    url = new URL(s);
  } catch {
    return false;
  }
  return schemes.includes(url.protocol);
}

/** @purity pure */
function urlOrNull(address: string, baseUrl?: string): URL | null {
  try {
    return new URL(address, baseUrl);
  } catch {
    return null;
  }
}

/**
 * Spec: INV-126.
 * Summary: The function shall return true for a link address that names a place in the document (#x).
 * @purity pure
 */
function isAnchorLink(href: string): boolean {
  return trimUrlWhitespace(href).startsWith("#");
}

/**
 * Spec: INV-126.
 * Summary: The function shall return the place in the document (#x) that a link address names, also when it is written with the whole address of the page, or null.
 * Why: The browser would follow such an address inside the page, and move the focus to a part of the app that has the name (INV-140 (4)).
 * @purity pure
 * @param pageUrl - of the page
 */
export function anchorOfLink(href: string, pageUrl: string): string | null {
  if (isAnchorLink(href)) return href;
  const [target, page] = [urlOrNull(href), new URL(pageUrl)];
  if (!target?.href.includes("#")) return null;
  const place = target.hash || "#";
  target.hash = page.hash = "";
  return target.href === page.href ? place : null;
}

/**
 * Spec: INV-124.
 * Summary: The function shall return true for a link address that leads to another place next to the page itself (b.md, ../a/, /a.md, ?q, an empty address), and false for a place in the document (#x), an address with a scheme, and another site (//host/x).
 * Why: On a file: page //host/x names a folder of the network, which fails like any other relative link.
 * @purity pure
 * @param href - as written in the document
 * @param baseUrl - of the page
 */
export function isRelativeLink(href: string, baseUrl: string): boolean {
  if (isAnchorLink(href)) return false;
  const target = urlOrNull(href, baseUrl);
  if (!target || urlOrNull(href)?.href === target.href) return false;
  return target.protocol === "file:" || target.host === new URL(baseUrl).host;
}

/**
 * Spec: INV-124 (2).
 * Summary: The function shall return the last name in the path of a link address, decoded and without characters that show nothing, or "" when the path has no name.
 * @purity pure
 */
export function linkedFileName(href: string): string {
  const path = trimUrlWhitespace(href).split(/[?#]/)[0];
  const name = path.split(/[\\/]/).filter((part) => !/^\.*$/.test(part)).at(-1) ?? "";
  let decoded = name;
  try {
    decoded = decodeURIComponent(name);
  } catch {
    // Why: A name with a stray % is shown as written.
  }
  return decoded.replace(/\p{C}/gu, "").trim();
}

/**
 * Why: marked writes the href URI-encoded, so the attribute is compared with the encoded href too.
 * @purity pure
 */
export function isSameHref(attribute: string | null, href: string): boolean {
  if (attribute === href) return true;
  try {
    return attribute === encodeURI(href).replace(/%25/g, "%");
  } catch {
    return false;
  }
}

/** @purity pure */
export function isSameUrl(href: unknown, url: string) {
  if (typeof href !== "string") return false;
  const h = href.trim();
  if (h === url) return true;
  try {
    return new URL(h).href === new URL(url).href;
  } catch {
    return false;
  }
}

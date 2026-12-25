// Spec: INV-19.
// Summary: The module shall tell whether an attribute of an element makes the browser fetch.

import { trimUrlWhitespace } from "./urlEnds.ts";
import { srcsetCandidates } from "./srcset.ts";
import { SVG_NAMESPACE } from "./utils.ts";
import { canCssValueFetch } from "./cssFetch.ts";

// Spec: INV-19.
// Why: Only these schemes are guaranteed not to touch the network, so a local URL starts with data: or blob: after trimUrlWhitespace (the characters URL parsing strips).
// Why: Everything else is external (http(s), protocol-relative "//host", and
// relative paths), because the document is pasted or dropped, so a relative path
// would resolve against the host serving this app, which is a request the author
// of the .md controls.
// Why: URL parsing strips only C0 controls and SPACE, so a candidate that starts with U+00A0 or U+3000 is a relative URL.
const LOCAL_URL = /^(?:data|blob):/i;

// Why: DOMPurify keeps these attributes (other than <img src/srcset>) by default, and they make the browser fetch a URL as soon as the element is rendered (<video src/poster>, <audio src>, <source src/srcset>, <track src>, <input type=image src>, <table background>).
// Why: They are removed for good rather than gated, because they are rare in
// Markdown, have no natural placeholder, and media is blocked by the CSP anyway
// (no media-src).
export const FETCHING_ATTRS = ["src", "srcset", "poster", "background"];

// Why: The browser parses these attributes as CSS, where url(...) or image-set(...) can fetch a remote resource, so only same-document fragments (url(#id)) and raster images in a data: URL survive (cssFetch.ts).
export const CSS_ATTRS = [
  "style",
  "fill",
  "stroke",
  "filter",
  "mask",
  "clip-path",
  "marker-start",
  "marker-mid",
  "marker-end",
  "cursor",
];

export const HREFS = ["href", "xlink:href"];

/** @purity pure */
export function isLocalUrl(value: string) {
  return LOCAL_URL.test(trimUrlWhitespace(value));
}

/**
 * Spec: INV-19, INV-110 (4).
 * @purity pure
 */
export function srcsetUrls(srcset: string): string[] {
  return srcsetCandidates(srcset).map((candidate) => candidate.url);
}

/**
 * Spec: INV-19.
 * Why: A second reading keeps an external URL held even where srcsetUrls and the browser's parser disagree
 * @purity pure
 */
export function approximateSrcsetUrls(srcset: string): string[] {
  return srcset
    .split(/,\s*/)
    .map((candidate) => candidate.trim().split(/\s+/)[0])
    .filter(Boolean);
}

/**
 * Spec: INV-19, INV-110 (4).
 * @purity pure
 */
export function isLocalSrcset(srcset: string): boolean {
  return srcsetUrls(srcset).every(isLocalUrl) && approximateSrcsetUrls(srcset).every(isLocalUrl);
}

/**
 * Spec: INV-19.
 * Summary: The function shall tell whether an attribute (a lowercase name) with this value can make the browser fetch something.
 * Why: SVG elements such as <image> and <feImage> load their href, while links (<a>) only navigate. An element that takes its definition from an href opens a data: URL as a document of its own, which can fetch, so a data: URL stays in <image> only, where it is a picture.
 * @purity pure
 */
export function canAttributeFetch(node: Element, name: string, value: string): boolean {
  if (FETCHING_ATTRS.includes(name)) return name === "srcset" ? !isLocalSrcset(value) : !isLocalUrl(value);
  if (HREFS.includes(name)) {
    const tag = node.nodeName.toLowerCase();
    const isOnlyFollowed = node.namespaceURI !== SVG_NAMESPACE || tag === "a" || trimUrlWhitespace(value).startsWith("#");
    if (isOnlyFollowed) return false;
    return tag !== "image" || !isLocalUrl(value);
  }
  return CSS_ATTRS.includes(name) && canCssValueFetch(value);
}

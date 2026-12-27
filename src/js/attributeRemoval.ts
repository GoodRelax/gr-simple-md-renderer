// Spec: INV-19.
// Summary: The module shall take off an element the attributes that make the browser fetch.
// Why: The functions that only read a value stand in attributeFetches.ts, apart from this change of an element (5.16.2).

import { CSS_ATTRS, FETCHING_ATTRS, HREFS, canAttributeFetch, isLocalSrcset, isLocalUrl } from "./attributeFetches.ts";
import { SVG_NAMESPACE, attributeBeforeCleaning } from "./utils.ts";

// Summary: The constants shall name the attributes that keep the src and the srcset of an image until the consent.
export const PENDING_SRC = "data-external-src";
export const PENDING_SRCSET = "data-external-srcset";

const REMOVED_ATTRS = [...FETCHING_ATTRS, ...HREFS, ...CSS_ATTRS];

/**
 * Spec: INV-19.
 * Summary: The function shall take off an element each attribute that makes the browser fetch, and keep the src and the srcset of an image in PENDING_SRC and PENDING_SRCSET.
 * Why: The check of each element (DOMPurify afterSanitizeAttributes) calls it before the element is inserted into the live document, so no request can start from the attributes it removes.
 * @purity non-pure
 */
export function removeFetchingAttributes(element: Element) {
  if (element.nodeType !== 1) return;
  const tag = element.nodeName.toLowerCase();

  // Why: Only this function may write these markers, so the document's own are never trusted.
  element.removeAttribute(PENDING_SRC);
  element.removeAttribute(PENDING_SRCSET);

  if (tag === "img" && element.namespaceURI !== SVG_NAMESPACE) {
    holdAttribute(element, "src", PENDING_SRC);
    holdAttribute(element, "srcset", PENDING_SRCSET);
  }

  for (const name of REMOVED_ATTRS) {
    const value = attributeBeforeCleaning(element, name);
    if (value !== null && canAttributeFetch(element, name, value)) element.removeAttribute(name);
  }
}

/**
 * @param name - "src" | "srcset"
 * @purity non-pure
 */
function holdAttribute(img: Element, name: string, pendingName: string) {
  const value = img.getAttribute(name);
  if (value === null) return;
  const isLocal = name === "srcset" ? isLocalSrcset(value) : isLocalUrl(value);
  if (isLocal) return;
  img.setAttribute(pendingName, value);
  img.removeAttribute(name);
}

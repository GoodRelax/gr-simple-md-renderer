// Spec: INV-140.
// Why: The style sheet keeps all of the preview inside its box and under the parts of the app (#preview in style.css), and the elements of a document lose here what is made to leave the place where they stand, and what names a part of the app.

import { MATHML_NAMESPACE, SVG_NAMESPACE } from "./utils.ts";

const KEPT_POSITIONS = new Set(["", "static", "relative", "absolute"]);
const LINKS = ["href", "xlink:href"];
// Summary: The constant shall name every attribute of the HTML standard and of WAI-ARIA whose value holds ids of other elements, and that the sanitizer does not take off everywhere.
const ID_REFERENCES = new Set([
  "for", "form", "headers", "itemref", "list",
  "aria-actions", "aria-activedescendant", "aria-controls", "aria-describedby", "aria-details",
  "aria-errormessage", "aria-flowto", "aria-labelledby", "aria-owns",
]);

// Summary: The variable shall hold the ids of the parts of the app that the page has from its start.
let appPartIds: ReadonlySet<string> = new Set();

/**
 * Spec: INV-140 (4).
 * Summary: The function shall take the ids of the parts of the app, and from then on let no press on a label of the document reach an element outside the preview.
 * Why: The app makes some parts later, and the text of a document is cleaned only once, so the press is checked when it comes.
 * @purity non-pure
 * @param ids - of the whole page before a document is shown
 */
export function guardAppParts(preview: HTMLElement, ids: Iterable<string>) {
  appPartIds = new Set(ids);
  /** @purity non-pure */
  preview.addEventListener("click", (e) => {
    const control = (e.target as Element).closest("label")?.control;
    if (control && !preview.contains(control)) e.preventDefault();
  }, true);
}

/**
 * Spec: INV-140 (4).
 * Summary: The function shall take the ids of the parts of the app out of each attribute that names elements, and the attribute too when no other id is left.
 * Why: The browser takes the first element of the page that has the id, so a reference to an id of the app does not lead to an element of the document that has the same one.
 * @purity non-pure
 */
function dropReferencesToApp(element: Element) {
  for (const { name, value } of [...element.attributes]) {
    if (!ID_REFERENCES.has(name)) continue;
    const ids = value.split(/\s+/).filter(Boolean);
    const kept = ids.filter((id) => !appPartIds.has(id));
    if (kept.length === ids.length) continue;
    if (kept.length === 0) element.removeAttribute(name);
    else element.setAttribute(name, kept.join(" "));
  }
}

/**
 * Spec: INV-140 (3).
 * Why: The browser's own reading of the style is asked, so each way to write a value counts as the browser takes it, a variable too.
 * Why: An element made here is asked, because a form gives its field named "style" in the place of its style.
 * @purity non-pure
 */
function dropLeavingPosition(element: Element) {
  const written = element.getAttribute("style") ?? "";
  if (!/position/i.test(written)) return;
  const reader = document.createElement("span");
  reader.setAttribute("style", written);
  if (KEPT_POSITIONS.has(reader.style.position.toLowerCase())) return;
  reader.style.removeProperty("position");
  element.setAttribute("style", reader.style.cssText);
}

/**
 * Spec: INV-140 (3)(4), INV-124.
 * Summary: The function shall take off an element of a document a position that does not go with the text, a reference to a part of the app, and the links of a formula in MathML and of an animation.
 * Why: Only some browsers follow a link of MathML, and no press on one passes the checks of the links of a document.
 * Why: The link of an animation names the element that moves; without it the animation moves its parent.
 * @purity non-pure
 */
export function confineElement(element: Element) {
  const isAnimation = element.namespaceURI === SVG_NAMESPACE && element.localName.startsWith("animate");
  if (isAnimation || element.namespaceURI === MATHML_NAMESPACE) for (const name of LINKS) element.removeAttribute(name);
  if (!element.hasAttributes()) return;
  dropReferencesToApp(element);
  dropLeavingPosition(element);
}

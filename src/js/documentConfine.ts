// Spec: INV-140.
// Why: The style sheet keeps all of the preview inside its box and under the parts of the app (#preview in style.css), and the elements of a document lose here what is made to leave the place where they stand, and what names a part of the app or gives the look of one.

import ownClasses from "grsmd-own-classes";
import { MATHML_NAMESPACE, SVG_NAMESPACE, attributeBeforeCleaning } from "./utils.ts";

const KEPT_POSITIONS = new Set(["", "static", "relative", "absolute"]);
const LINKS = ["href", "xlink:href"];
// Summary: The constant shall name every attribute of the HTML standard and of WAI-ARIA whose value holds ids of other elements, and that the sanitizer does not take off everywhere.
const ID_REFERENCES = new Set([
  "for", "form", "headers", "itemref", "list",
  "aria-actions", "aria-activedescendant", "aria-controls", "aria-describedby", "aria-details",
  "aria-errormessage", "aria-flowto", "aria-labelledby", "aria-owns",
]);
// Summary: The constant shall name those whose whole value is one id, with any space in it (the for of a label; that of an output is a list).
const ONE_ID_REFERENCES = new Set(["for", "form", "list", "aria-activedescendant"]);
// Why: The HTML standard divides a list at these characters only, so any other space belongs to an id or a class.
const HTML_SPACES = /[\t\n\f\r ]+/;

// Summary: The constant shall hold the classes that the style sheets give to the parts of the app (tools/ownPartRules.mjs).
const OWN_CLASSES: ReadonlySet<string> = new Set(ownClasses.split(" "));

/**
 * Spec: INV-140 (4).
 * Summary: The function shall let no press on a label of the document reach an element outside the preview from then on.
 * Why: The app makes some parts later, and the text of a document is cleaned only once, so the press is checked when it comes.
 * @purity non-pure
 */
export function keepLabelPressesInside(preview: HTMLElement) {
  /** @purity non-pure */
  preview.addEventListener("click", (e) => {
    const control = (e.target as Element).closest("label")?.control;
    if (control && !preview.contains(control)) e.preventDefault();
  }, true);
}

/**
 * Spec: INV-140 (4)(5).
 * Summary: The function shall take the names of the app out of an attribute, and the attribute too when no other name is left.
 * @param isOneName - the whole value is one name, not a list
 * @purity non-pure
 */
function dropNames(element: Element, attribute: string, ofApp: ReadonlySet<string>, isOneName = false) {
  const value = attributeBeforeCleaning(element, attribute) ?? "";
  const names = isOneName ? [value] : value.split(HTML_SPACES).filter(Boolean);
  const kept = names.filter((name) => !ofApp.has(name));
  if (kept.length === names.length) return;
  if (kept.length === 0) element.removeAttribute(attribute);
  else element.setAttribute(attribute, kept.join(" "));
}

/**
 * Spec: INV-140 (4).
 * Why: The browser takes the first element of the page that has an id, so a reference to an id of the app does not lead to an element of the document that has the same one.
 * @purity non-pure
 */
function dropReferencesToApp(element: Element, appPartIds: ReadonlySet<string>) {
  for (const { name } of [...element.attributes]) {
    if (!ID_REFERENCES.has(name)) continue;
    const isListOfOutput = name === "for" && element.localName === "output";
    dropNames(element, name, appPartIds, ONE_ID_REFERENCES.has(name) && !isListOfOutput);
  }
}

/**
 * Spec: INV-140 (5).
 * Summary: The function shall take the classes of the parts of the app off an element of a document or of a diagram.
 * Why: A document has no style sheet of its own, so such a class does nothing but bring the look of a part of the app.
 * Why: What GRSMD itself puts into a document gets its classes later, so it keeps them.
 * @purity non-pure
 */
export function dropOwnClasses(element: Element) {
  dropNames(element, "class", OWN_CLASSES);
}

/**
 * Spec: INV-140 (3).
 * Why: The browser's own reading of the style is asked, so each way to write a value counts as the browser takes it, a variable too.
 * Why: An element made here is asked, because a form gives its field named "style" in the place of its style.
 * @purity non-pure
 */
function dropLeavingPosition(element: Element) {
  const written = attributeBeforeCleaning(element, "style") ?? "";
  if (!/position/i.test(written)) return;
  const reader = document.createElement("span");
  reader.setAttribute("style", written);
  if (KEPT_POSITIONS.has(reader.style.position.toLowerCase())) return;
  reader.style.removeProperty("position");
  element.setAttribute("style", reader.style.cssText);
}

/** Spec: INV-117, INV-139. @purity pure */
const isImageLength = (value: string) => /^(?:[+-]?(?:\d|\.\d)|(?:calc|clamp|min|max)\()/i.test(value) && !/\bvar\(/i.test(value);

/**
 * Spec: INV-117, INV-139.
 * Why: The screen and paper fit must combine their caps with the document's inline caps. The underlying declarations still size images in table cells.
 * @purity non-pure
 */
function keepImageSizing(image: HTMLImageElement) {
  const { style } = image;
  for (const property of ["width", "height", "min-width", "min-height", "max-width", "max-height", "object-fit", "box-sizing"]) {
    if (style.getPropertyPriority(property) === "important") style.setProperty(property, style.getPropertyValue(property));
  }

  const inlineWidthSet = style.width && style.width !== "auto";
  const hasWrittenWidth = inlineWidthSet || image.hasAttribute("width");
  const attributeHeight = image.getAttribute("height")?.match(/^\s*\+?((?:\d+(?:\.\d*)?|\.\d+)%?)/)?.[1];
  const writtenHeight = style.height || (attributeHeight
    ? `${parseFloat(attributeHeight)}${attributeHeight.endsWith("%") ? "%" : "px"}`
    : "");
  const heightCap = hasWrittenWidth && isImageLength(writtenHeight) ? writtenHeight : "";

  for (const property of ["max-width", "max-height"]) {
    const name = `--grsmd-image-${property}`;
    const value = style.getPropertyValue(property);
    const maximum = isImageLength(value) ? value : "";
    const height = property === "max-height" ? heightCap : "";
    if (maximum && height) style.setProperty(name, `min(${maximum}, ${height})`);
    else if (maximum || height) style.setProperty(name, maximum || height);
    else style.removeProperty(name);
  }
  if (inlineWidthSet || heightCap) image.classList.add("grsmd-image-width-set");
}

/**
 * Spec: INV-140 (3)(4)(5), INV-124, INV-117.
 * Summary: The function shall take off an element of a document a position that does not go with the text, a reference to a part of the app, the classes of one, and the links of a formula in MathML and of an animation.
 * Why: Only some browsers follow a link of MathML, and no press on one passes the checks of the links of a document.
 * Why: The link of an animation names the element that moves; without it the animation moves its parent.
 * @param appPartIds - the ids of the parts of the app that the page has from its start
 * @purity non-pure
 */
export function confineElement(element: Element, appPartIds: ReadonlySet<string>) {
  const isAnimation = element.namespaceURI === SVG_NAMESPACE && element.localName.startsWith("animate");
  if (isAnimation || element.namespaceURI === MATHML_NAMESPACE) for (const name of LINKS) element.removeAttribute(name);
  if (element.attributes.length === 0) return;
  dropReferencesToApp(element, appPartIds);
  dropOwnClasses(element);
  dropLeavingPosition(element);
  if (element instanceof HTMLImageElement) keepImageSizing(element);
}

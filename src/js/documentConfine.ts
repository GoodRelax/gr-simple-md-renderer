// Spec: INV-140.
// Why: The style sheet keeps all of the preview inside its box and under the parts of the app (#preview in style.css), and the elements of a document lose here what is made to leave the place where they stand.

import { MATHML_NAMESPACE } from "./utils.ts";

const KEPT_POSITIONS = new Set(["", "static", "relative", "absolute"]);
const MATHML_LINKS = ["href", "xlink:href"];

/**
 * Spec: INV-140 (3), INV-124.
 * Summary: The function shall take a position that does not go with the text off an element of a document, and the links off the elements of a formula in MathML.
 * Why: The browser's own reading of the style is asked, so each way to write a value counts as the browser takes it, a variable too.
 * Why: Only some browsers follow a link of MathML, and no press on one passes the checks of the links of a document.
 * @purity non-pure
 */
export function confineElement(element: Element) {
  if (element.namespaceURI === MATHML_NAMESPACE) for (const name of MATHML_LINKS) element.removeAttribute(name);
  if (!/position/i.test(element.getAttribute("style") ?? "")) return;
  const { style } = element as HTMLElement;
  if (!style) return element.removeAttribute("style");
  if (!KEPT_POSITIONS.has(style.position.toLowerCase())) style.removeProperty("position");
}

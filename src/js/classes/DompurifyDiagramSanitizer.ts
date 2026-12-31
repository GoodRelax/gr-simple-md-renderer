// Spec: 5.16.7, 5.28, INV-19, CON-12.
import createPurify from "dompurify";
import type { DOMPurify } from "dompurify";
import type { DiagramSanitizerPort } from "../libraryPorts.ts";

// Why: Mermaid's pictures hold SVG only and, with colors written as values, no style sheet, so nothing of HTML and no style is let in (CON-12).
const SVG_CONFIG = {
  ADD_ATTR: ["dominant-baseline", "target"], // Why: Without its target, a link of a label opens in the place of GRSMD.
  FORBID_TAGS: ["img", "foreignobject", "foreignObject", "style"],
  RETURN_DOM_FRAGMENT: true as const,
};

/** Summary: The class shall clean the drawing of a diagram with a DOMPurify instance of its own, which has no hook. */
export default class DompurifyDiagramSanitizer implements DiagramSanitizerPort {
  declare _purify: DOMPurify;

  /** @purity non-pure */
  constructor() {
    this._purify = createPurify(window);
  }

  /** @purity semi-pure-immutable */
  sanitize(markup: string): DocumentFragment {
    return this._purify.sanitize(markup, SVG_CONFIG) as DocumentFragment;
  }
}

// Spec: 5.16.7, OS-14, INV-19.
import createPurify from "dompurify";
import type { Config, DOMPurify } from "dompurify";
import type { DocumentSanitizerPort } from "../libraryPorts.ts";

// Why: Without the MathML wrappers KaTeX emits (<semantics><mrow>...</mrow><annotation encoding="application/x-tex">TeX</annotation></semantics>), DOMPurify unwraps <annotation> and leaves the raw TeX as stray text inside <math>, which screen readers then read aloud.
// Why: <annotation> holds text only, and <annotation-xml> (the HTML integration point) stays forbidden.
// Why: <style> is forbidden because a stylesheet in the document could fetch remote resources (@import, url()) and restyle the whole app, including the external image placeholders; GitHub drops it too.
// Why: A popover shows over the whole page, the parts of the app too (INV-140 (1)).
export const PURIFY_CONFIG = Object.freeze({
  ADD_TAGS: Object.freeze(["semantics", "annotation"]),
  ADD_ATTR: Object.freeze(["encoding"]),
  FORBID_TAGS: Object.freeze(["style"]),
  FORBID_ATTR: Object.freeze(["popover", "popovertarget", "popovertargetaction"]),
});

/** Summary: The class shall clean the HTML of a document with a DOMPurify instance of its own. */
export default class DompurifyDocumentSanitizer implements DocumentSanitizerPort {
  declare _purify: DOMPurify;

  /** @purity non-pure */
  constructor() {
    // Why: A private DOMPurify instance keeps our hook from changing what mermaid sees, because mermaid sanitizes its labels with the same bundled DOMPurify.
    this._purify = createPurify(window);
    // Why: The configuration is set once, because a config passed per call is cloned and parsed again on every call (DOMPurify), which for the ~15,000 blocks of a 1 MB document cost more than the sanitizing itself.
    this._purify.setConfig(PURIFY_CONFIG as Config);
  }

  /** @purity non-pure */
  checkElements(check: (element: Element) => void) {
    this._purify.addHook("afterSanitizeAttributes", check);
  }

  /** @purity semi-pure-immutable */
  sanitize(html: string): string {
    return this._purify.sanitize(html);
  }
}

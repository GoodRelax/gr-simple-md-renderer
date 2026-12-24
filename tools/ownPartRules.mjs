// Spec: INV-140 (5).
// Summary: The module shall keep the rules that the app writes for its own parts, by their ids, off the elements of a document, which can have the same ids.
// Why: The style sheet names a part by its id alone, and the build adds where the part stands, so nobody can forget it in a new rule.
// Why: :where() counts nothing in the order of the rules, so no rule wins or loses by it.

// Summary: The constant shall hold the ids of the app's own parts that stand in the preview.
// Why: Each of them is a direct child of the preview, and an element of a document stands deeper, in its block.
const PARTS_IN_PREVIEW = new Set(["affordanceText", "codeEditBody", "codeViewBody"]);
const IN_PREVIEW = ":where(body > #preview > *)";
const OUTSIDE_PREVIEW = ":where(:not(#preview *))";

/**
 * Summary: The function shall add to each id of a selector the place where the part of the app stands.
 * @param {string} selector
 * @returns {string} the selector, whose ids name parts of the app only; an id in the value of an attribute stays as it is
 * @purity pure
 */
export function ofOwnParts(selector) {
  /**
   * @param {string} written
   * @param {string} [id]
   * @purity pure
   */
  const withPlace = (written, id) => {
    if (id === undefined) return written;
    return written + (PARTS_IN_PREVIEW.has(id) ? IN_PREVIEW : OUTSIDE_PREVIEW);
  };
  return selector.replace(/\[[^\]]*\]|#([A-Za-z][\w-]*)/g, withPlace);
}

// Summary: The constant shall be the PostCSS plugin of the build and the dev server that does so in every rule.
/** @type {import("postcss").Plugin} */
export const ownPartRules = {
  postcssPlugin: "own-part-rules",
  /** @purity non-pure */
  Once(root) {
    /** @purity non-pure */
    root.walkRules(/#/, (rule) => {
      rule.selector = ofOwnParts(rule.selector);
    });
  },
};

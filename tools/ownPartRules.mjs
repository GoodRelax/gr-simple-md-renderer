// Spec: INV-140 (5).
// Summary: The module shall keep the rules that the app writes for its own parts off the elements of a document, which can have the same ids and classes.
// Why: Both halves are made from the style sheets, so nobody can forget them in a new rule.

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { APP_VIRTUAL } from "./notices.mjs";

// Summary: The constant shall say where a part of the app can stand: outside the preview, or as a direct child of it.
// Why: An element of a document stands deeper, in its block.
// Why: :where() counts nothing in the order of the rules, so no rule wins or loses by it.
const NOT_IN_A_DOCUMENT = ":where(:not(#preview > * *))";

/**
 * Summary: The function shall add to each id of a selector the place where a part of the app can stand.
 * @param {string} selector
 * @returns {string} the selector, whose ids name parts of the app only; an id in the value of an attribute stays as it is
 * @purity pure
 */
export function ofOwnParts(selector) {
  return selector.replace(/(\[[^\]]*\])|#[A-Za-z][\w-]*/g, (written, attribute) => (attribute ? written : written + NOT_IN_A_DOCUMENT));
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

// Summary: The constant shall match the classes that belong to the text of a document: the colors of code, the formulas, and a formula that waits for KaTeX.
// Why: The parser writes the formulas before the document is cleaned, and a document can hold code that was colored elsewhere.
const CLASSES_OF_THE_TEXT = /^(?:hljs(?:-.+)?|class_|function_|inherited__|language_|katex(?:-display)?|math-pending)$/;

/**
 * Summary: The function shall return the classes that the rules of a style sheet name, without those of the text of a document.
 * Why: A class cannot be limited by its place, because GRSMD puts parts with a class into the blocks of a document (a diagram, a placeholder), so an element of a document loses the class instead (documentConfine.ts).
 * @param {string} css
 * @returns {string[]}
 * @throws {Error} a selector has a name with an escape or a letter outside ASCII, which would be read as another name or not at all
 * @purity pure
 */
export function ownClassNames(css) {
  const names = new Set();
  for (const [, written] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{};]+)\{/g)) {
    const selector = written.replace(/\[[^\]]*\]/g, "");
    if (/[^\t-\r -~]|\\/.test(selector)) throw new Error(`The style sheets of the app name classes in ASCII without an escape, but not in: ${selector.trim()}`);
    for (const [, name] of selector.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) if (!CLASSES_OF_THE_TEXT.test(name)) names.add(name);
  }
  return [...names].sort();
}

const OWN_CLASSES_ID = "grsmd-own-classes";

/**
 * Summary: The function shall make the plugin that gives the app these classes of all its style sheets, as one text with spaces.
 * @param {string} projectDir
 * @returns {import("vite").Plugin}
 * @purity pure
 */
export function ownClasses(projectDir) {
  const stylesDir = join(projectDir, "src/css");
  return {
    name: "own-classes",
    /** @purity pure */
    resolveId(source) {
      return source === OWN_CLASSES_ID ? `${APP_VIRTUAL}${OWN_CLASSES_ID}` : null;
    },
    /** @purity non-pure */
    load(id) {
      if (id !== `${APP_VIRTUAL}${OWN_CLASSES_ID}`) return null;
      const files = readdirSync(stylesDir).filter((name) => name.endsWith(".css")).map((name) => join(stylesDir, name));
      for (const file of files) this.addWatchFile(file);
      const css = files.map((file) => readFileSync(file, "utf8")).join("\n");
      return `export default ${JSON.stringify(ownClassNames(css).join(" "))};`;
    },
  };
}

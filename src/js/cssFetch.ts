// Spec: INV-19.
// Why: The rule is an allow list, so a url( counts as local only when its whole argument, up to the closing parenthesis, is a fragment or a data: URL of a raster image, and each url( of the value is checked on its own, wherever it stands.
// Why: An SVG can hold references of its own, so a data: URL of any other type does not count as local, and a document cannot know a blob: URL of this page.
const LOCAL_TARGET = String.raw`(?:#|data:image\/(?:png|gif|jpe?g|webp|avif|bmp)[;,])`;
const CSS_SPACE = String.raw`[\t\n\f\r ]*`;
const LOCAL_ARGUMENT = [
  String.raw`"[\t ]*${LOCAL_TARGET}[^"\\\n\f\r]*"`,
  String.raw`'[\t ]*${LOCAL_TARGET}[^'\\\n\f\r]*'`,
  String.raw`${LOCAL_TARGET}[^"'()\\\t\n\f\r ]*`,
].join("|");
const CSS_URL_NOT_LOCAL = new RegExp(String.raw`url\((?!${CSS_SPACE}(?:${LOCAL_ARGUMENT})${CSS_SPACE}\))`, "i");
// Why: A value with a CSS function that can fetch, with @import or with an escape is dropped whole, because it is rare and the rule stays easy to check.
const CSS_FETCHING = /\\|(?:image|image-set|cross-fade|element|src|filter|attr)\(|@import/i;
const CSS_URL = /url\(/i;
const CSS_COMMENT = "/*";

/**
 * Spec: INV-19.
 * Summary: The function shall tell whether the value of a CSS attribute can make the browser fetch something, and a value it cannot read plainly counts as one that can.
 * Why: No value needs a comment beside a url(, so such a value counts too, while a comment in a value without url( does not.
 * @purity pure
 */
export function canCssValueFetch(css: string): boolean {
  if (CSS_FETCHING.test(css) || CSS_URL_NOT_LOCAL.test(css)) return true;
  return css.includes(CSS_COMMENT) && CSS_URL.test(css);
}

/**
 * Spec: INV-19.
 * Summary: The function shall tell whether the text of a <style> can make the browser fetch something, by the rule of a CSS value and with every comment counted as one that can.
 * Why: The style sheets that mermaid writes hold no comment and no escape (measured on 133 kinds of diagrams, 2026-12-22), so the rule is stricter here.
 * @purity pure
 */
export function canStyleSheetFetch(text: string): boolean {
  return text.includes(CSS_COMMENT) || canCssValueFetch(text);
}

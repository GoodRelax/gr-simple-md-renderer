// Spec: INV-83, INV-70.
// Summary: The module shall read the look that a block editor takes from the rendered block.
// Why: One list serves both the block editor and the marks layer behind it, so both lay out their text alike
// and a property added here reaches the layer too.

export const EDITOR_TEXT_PROPS = Object.freeze(["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing"]);
// Summary: The constant shall hold the properties of the room around the text (a code block's box).
export const EDITOR_PADDING_PROPS = Object.freeze(["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]);

// Spec: INV-83, 5.14.13.
// Summary: Each entry shall name the selectors of the rendered element a block editor takes its text style from (the first that matches), the element whose margins it takes, and whether it takes its padding too (a code block's).
// Summary: A block type that is not here (a table's source, math, a diagram, HTML) shall keep the monospace.
const MATCHED_TEXT: Record<string, { text: string[]; box: string; padding?: boolean }> = {
  paragraph: { text: ["p"], box: "p" },
  heading: { text: ["h1, h2, h3, h4, h5, h6"], box: "h1, h2, h3, h4, h5, h6" },
  list: { text: ["li"], box: "ul, ol" },
  blockquote: { text: ["blockquote p", "blockquote"], box: "blockquote" },
  code: { text: ["pre code", "pre"], box: "pre", padding: true },
};

/** @purity semi-pure-mutable */
function pickStyleProps(style: CSSStyleDeclaration, props: ReadonlyArray<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const prop of props) out[prop] = (style as unknown as Record<string, string>)[prop];
  return out;
}

/**
 * Spec: INV-83.
 * Summary: The method shall return the text style (font, size, weight, line height, margins, and a code block's padding) a block editor takes from the rendered block (the body text's for a new block: an empty document, a gap), or null so that the editor keeps its monospace (style.css).
 * Why: The style comes from the rendered block, so it is read before the block's content is taken out.
 * @purity semi-pure-mutable
 */
export function matchedTextStyle(preview: Element, wrapper: Element, blockType: string | null, isNew: boolean): Record<string, string> | null {
  if (isNew) return pickStyleProps(getComputedStyle(preview), EDITOR_TEXT_PROPS);
  const spec = MATCHED_TEXT[blockType as string];
  if (!spec) return null;
  let text = null;
  for (const selector of spec.text) {
    text = wrapper.querySelector(selector);
    if (text) break;
  }
  if (!text) return null;
  const box = getComputedStyle(wrapper.querySelector(spec.box) ?? text);
  return {
    ...pickStyleProps(getComputedStyle(text), EDITOR_TEXT_PROPS),
    ...pickStyleProps(box, ["marginTop", "marginBottom", ...(spec.padding ? EDITOR_PADDING_PROPS : [])]),
  };
}

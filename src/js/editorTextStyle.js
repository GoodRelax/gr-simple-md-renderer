// Spec: INV-83, INV-70.
// Why: One list serves both the block editor and the marks layer behind it, so both lay out their text alike
// and a property added here reaches the layer too.

// Summary: The list holds the properties of the text itself.
export const EDITOR_TEXT_PROPS = Object.freeze(["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing"]);
// Summary: The list holds the properties of the room around the text (a code block's box).
export const EDITOR_PADDING_PROPS = Object.freeze(["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]);

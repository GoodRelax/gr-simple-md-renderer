// Spec: 5.28.6.
// Summary: The module shall give the bytes of KaTeX's fonts, which the style sheets of the page hold as data URIs.

import { base64Bytes } from "./base64.ts";


const DATA_URI = /data:font\/woff2;base64,([\w+/=]+)/;

/**
 * Summary: The function shall return the rules of a style sheet, and none of one that the page may not read.
 * Why: An extension of the browser can add a sheet of another site.
 * @purity semi-pure-mutable
 */
function rulesOf(sheet: CSSStyleSheet): CSSRule[] {
  try {
    return [...sheet.cssRules];
  } catch {
    return [];
  }
}

/**
 * Summary: The function shall return the WOFF2 file of a face of KaTeX, such as "Main-BoldItalic".
 * Why: The file holds each font once, for the formulas of the text, and the page reads its own style sheet without a request.
 * @throws {Error} the page has no such font as data (the dev server, which gives the fonts as files)
 * @purity semi-pure-mutable
 */
export function katexFont(sheets: Iterable<CSSStyleSheet>, face: string): Uint8Array {
  const [family, look] = face.split("-");
  const weight = look.includes("Bold");
  const slant = look.includes("Italic");
  for (const rule of [...sheets].flatMap(rulesOf)) {
    const { style } = rule as CSSFontFaceRule;
    const isFamily = style?.getPropertyValue("font-family").replace(/["']/g, "") === `KaTeX_${family}`;
    const isLook = isFamily && /bold|700/.test(style.getPropertyValue("font-weight")) === weight && (style.getPropertyValue("font-style") === "italic") === slant;
    const data = isLook ? DATA_URI.exec(style.getPropertyValue("src"))?.[1] : null;
    if (data) return base64Bytes(data);
  }
  throw new Error(`no font ${face}`);
}

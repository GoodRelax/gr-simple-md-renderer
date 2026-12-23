// Spec: INV-81, 5.17.1.
// Why: vite-plugin-singlefile puts the whole module script and the CSS in <head>,
// so nothing shows and nothing works until the file has all arrived. Here
// the file is laid out so that the page is usable after the first tens of
// kilobytes (order O2, owner decision 2026-10-21):
//   1 <meta charset>, the CSP (added later by the CSP plugin), the head
//   2 <style>: the CSS without the KaTeX @font-face rules
//   3 the markup
//   4 the receiver (src/js/boot.ts), a classic script
//   5 the core, a classic script (the module code in a strict function)
//   6 mermaid, 7 highlight.js, 8 KaTeX: each a data block
//     <script type="text/plain" id="grsmd-lib-NAME"> and a one-line script
//     that says it has arrived and hands the block over by reference (the
//     loader never looks it up by id: a document's id could stand in)
//   9 <style>: the KaTeX @font-face rules (fonts as data URIs)
//  10 the PlantUML encoder, as 6 to 8
//  11 the spelling dictionary, as 6 to 8; it runs only when first needed
//     (INV-115 (2), spec 5.22.4)
// The functions here are pure; vite.config.js runs them on the build output.

import { parseAst } from "vite";
import { DATA_ID_PREFIX, DICTIONARY_NAMES, LIBRARY_NAMES } from "../src/js/libraryNames.ts";

export { DATA_ID_PREFIX };

/**
 * Summary: The constant shall hold the on-demand libraries in the order they are put in the file (O2), with their entries (src/js/lazy/NAME.ts), where mermaid's "dompurify" and "marked" are the core's.
 */
export const LAZY_LIBRARIES = Object.freeze(
  LIBRARY_NAMES.map((name) => Object.freeze({ name, entry: `src/js/lazy/${name}.ts`, sharesPackages: name === "mermaid" })),
);

/**
 * Spec: INV-115 (2), 5.22.4.
 * Summary: The constant shall hold the data that runs only when first needed, put after the libraries, with its entry (src/js/lazy/NAME.ts).
 */
export const LAZY_DICTIONARIES = Object.freeze(DICTIONARY_NAMES.map((name) => Object.freeze({ name, entry: `src/js/lazy/${name}.ts` })));

/**
 * Spec: CON-03.
 * Why: The libraries write text of the document to the console (mermaid's own KaTeX, its parser and its layout library too) and not all of them have a setting for it, so each on-demand script runs with a console that writes nothing. An error still reaches GRSMD, which logs its name.
 * @purity pure
 * @param {string} code - the script of one library
 * @returns {string}
 */
export function withSilentConsole(code) {
  return `((console)=>{${code}\n})(new Proxy({},{get:()=>()=>{}}));`;
}

/** Summary: The KaTeX fonts shall come right after this library. */
export const FONTS_AFTER = "katex";

/**
 * Summary: The function shall return the script after a library's data block, which says the data is all in and hands over the element right before the script (made by the parser).
 * @purity pure
 * @param {string} name
 * @returns {string}
 */
export function arrivalNote(name) {
  return `__grsmdBoot.arrive(${JSON.stringify(name)},document.currentScript.previousElementSibling)`;
}

/**
 * Summary: The function shall return whether the HTML parser ends a script element whose text is this at the end tag that follows it, following the tokenizer's script data states (HTML 13.2.5).
 * Why: After "<!--" the text is escaped, so a "<script" there opens the double-escaped state, where the end tag does not end the element, and "-->" goes back to the start.
 * @purity pure
 * @param {string} text
 * @returns {boolean}
 */
export function endsAtItsEndTag(text) {
  const lower = text.toLowerCase();
  let escaped = false;
  let double = false;
  let dashes = 0; // Summary: The variable shall count the "-" in a row just before, in an escaped state.
  for (let i = 0; i < lower.length; i++) {
    const c = lower[i];
    if (!escaped) {
      if (c === "<" && lower.startsWith("<!--", i)) {
        escaped = true;
        dashes = 2;
        i += 3;
      }
      continue;
    }
    if (c === "-") {
      dashes++;
      continue;
    }
    if (c === ">" && dashes >= 2) {
      escaped = false;
      double = false;
    } else if (c === "<" && !double && lower.startsWith("<script", i) && /[\t\n\f\r />]/.test(lower[i + 7] ?? "")) {
      double = true;
      i += 6;
    }
    dashes = 0;
  }
  return !double;
}

/** Summary: The pattern shall find the text of a script that escapeScriptData writes another way. */
const NEEDS_ESCAPE_RE = /<\/script|\0/i;

/**
 * Summary: The function shall return the texts, as written, of all tagged templates in a syntax tree.
 * @purity pure
 * @param {any} tree
 * @returns {string[]}
 */
function taggedTexts(tree) {
  const texts = [];
  const nodes = [tree];
  while (nodes.length > 0) {
    const node = nodes.pop();
    if (node.type === "TaggedTemplateExpression") {
      for (const part of node.quasi.quasis) texts.push(part.value.raw);
    }
    for (const value of Object.values(node)) {
      if (value && typeof value === "object") nodes.push(value);
    }
  }
  return texts;
}

/**
 * Summary: The function shall return a script's code as the text of a <script> element, with every "</script" written "<\/script" (the same code in a string, a template, a regular expression or a comment, where it can only be).
 * Summary: The function shall write a NUL character of the code as "\x00".
 * Why: The minifier writes "\0" in a string as the character itself, and the HTML parser puts U+FFFD in its place, so the script would be another one than the build hashed for the CSP and the browser would not run it.
 * Why: A backslash before the character has no meaning of its own, so it goes with it.
 * Why: Only a tagged template (String.raw) reads its text as written, so there the escape would change the value; such a template fails the build.
 * Why: Text that the parser would not end at the element's end tag would take the rest of the page with it, so it fails the build.
 * @purity pure
 * @param {string} code
 * @param {string} name - for the error
 * @returns {string}
 */
export function escapeScriptData(code, name) {
  if (NEEDS_ESCAPE_RE.test(code) && taggedTexts(parseAst(code)).some((text) => NEEDS_ESCAPE_RE.test(text))) {
    throw new Error(`${name}: a tagged template (String.raw) holds "</script" or a NUL character, and its escape would change the text`);
  }
  const text = code
    .replace(/<\/(script)/gi, "<\\/$1")
    .replace(/(\\*)\0/g, (_match, slashes) => `${slashes.slice(slashes.length % 2)}\\x00`);
  if (!endsAtItsEndTag(text)) {
    throw new Error(`${name}: its text would not end at </script> ("<!--" and "<script" in it)`);
  }
  return text;
}

/**
 * Why: A classic script runs as soon as it is parsed, while an inline module script waits for the whole file.
 * Why: The code is a bundle with no import or export left, and import.meta has no meaning outside a module, so it fails the build.
 * @purity pure
 * @param {string} code
 * @returns {string}
 */
export function classicCore(code) {
  if (code.includes("import.meta")) throw new Error("the core uses import.meta; it cannot run as a classic script");
  return `(()=>{"use strict";\n${code}\n})();`;
}

/**
 * @purity pure
 * @param {string} css
 * @returns {{css: string, fonts: string}}
 */
export function splitFontFaces(css) {
  const faces = css.match(/@font-face\s*\{[^}]*\}/g) ?? [];
  return { css: css.replace(/@font-face\s*\{[^}]*\}/g, ""), fonts: faces.join("") };
}

/**
 * @purity pure
 * @param {string} html - vite-plugin-singlefile's output
 * @param {{boot: string, libraries: {name: string, code: string}[], dictionaries?: {name: string, code: string}[]}} parts
 *   boot: the receiver's code; libraries: in LAZY_LIBRARIES order;
 *   dictionaries: in LAZY_DICTIONARIES order, after the libraries
 * @returns {string}
 */
export function layoutForFastStartup(html, { boot, libraries, dictionaries = [] }) {
  // Why: The code itself may hold "</head>" or "<body>" (in strings), so the parts
  // are found one after the other.
  const scriptStart = html.indexOf('<script type="module"');
  const codeStart = html.indexOf(">", scriptStart) + 1;
  const codeEnd = html.indexOf("</script>", codeStart);
  const styleStart = html.indexOf("<style", codeEnd);
  const cssStart = html.indexOf(">", styleStart) + 1;
  const cssEnd = html.indexOf("</style>", cssStart);
  const headEnd = html.indexOf("</head>", cssEnd);
  const bodyEnd = html.lastIndexOf("</body>");
  if ([scriptStart, codeEnd, styleStart, cssEnd, headEnd].includes(-1) || bodyEnd < headEnd) {
    throw new Error("unexpected layout of the built file");
  }
  if (html.slice(0, scriptStart).includes("<body") || html.slice(codeEnd, styleStart).includes("<body") || html.slice(cssEnd, headEnd).includes("<body")) {
    throw new Error("the module script and the inlined <style> are not in <head>");
  }

  const core = html.slice(codeStart, codeEnd);
  const { css, fonts } = splitFontFaces(html.slice(cssStart, cssEnd));
  const head =
    html.slice(0, scriptStart).replace(/\s+$/, "") +
    html.slice(codeEnd + "</script>".length, styleStart) +
    `<style>${css}</style>` +
    html.slice(cssEnd + "</style>".length, headEnd);

  const tail = [`<script>${escapeScriptData(boot, "boot")}</script>`, `<script>${escapeScriptData(classicCore(core), "core")}</script>`];
  for (const { name, code } of libraries) {
    tail.push(
      `<script type="text/plain" id="${DATA_ID_PREFIX}${name}">${escapeScriptData(code, name)}</script>`,
      `<script>${arrivalNote(name)}</script>`,
    );
    if (name === FONTS_AFTER) tail.push(`<style>${fonts}</style>`);
  }
  for (const { name, code } of dictionaries) {
    tail.push(
      `<script type="text/plain" id="${DATA_ID_PREFIX}${name}">${escapeScriptData(code, name)}</script>`,
      `<script>${arrivalNote(name)}</script>`,
    );
  }
  return `${head}${html.slice(headEnd, bodyEnd)}${tail.join("\n")}\n${html.slice(bodyEnd)}`;
}

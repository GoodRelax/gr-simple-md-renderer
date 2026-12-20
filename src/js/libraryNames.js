// Spec: INV-81.
// Why: The receiver (boot.js), the loader (LibraryLoader) and the build (tools/fastStartup.mjs) share these names, so they sit in one place.

/**
 * Spec: INV-81 (5).
 * Summary: A document's own id that starts with this prefix is dropped when it is sanitized.
 */
export const APP_ID_PREFIX = "grsmd-";

/** Summary: The id of a library's data block is the prefix and the library's name. */
export const DATA_ID_PREFIX = `${APP_ID_PREFIX}lib-`;

/** Summary: The libraries that run on demand are listed in the order they arrive (O2). */
export const LIBRARY_NAMES = Object.freeze(["mermaid", "hljs", "katex", "plantuml"]);

/**
 * Spec: INV-115 (2), 5.22.4.
 * Why: A dictionary runs only when first needed and is not counted in 11-g, so it is not one of LIBRARY_NAMES.
 */
export const DICTIONARY_NAMES = Object.freeze(["spell"]);

/**
 * Spec: INV-81, INV-115 (2).
 * Summary: The type maps each name to what its script hands over (boot.js provide).
 * @typedef {{mermaid: import("mermaid").Mermaid, hljs: import("highlight.js").HLJSApi, katex: import("./lazyMath.js").KatexLike, plantuml: {encode(text: string): string}, spell: {packed: import("./spellPack.js").PackedDictionary}}} LibraryByName
 */

/**
 * Spec: INV-81.
 * Summary: The name of the library tells which of the values it is (LibraryByName).
 * @typedef {LibraryByName[keyof LibraryByName]} Library
 */

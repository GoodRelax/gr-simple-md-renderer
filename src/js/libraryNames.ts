import type { Mermaid } from "mermaid";
import type { HLJSApi } from "highlight.js";
import type { KatexLike } from "./lazyMath.ts";
import type { PackedDictionary } from "./spellPack.ts";

// Spec: INV-81.
// Why: The receiver (boot.ts), the loader (LibraryLoader) and the build (tools/fastStartup.mjs) share these names, so they sit in one place.

/**
 * Spec: INV-81 (5).
 * Summary: A document's own id that starts with this prefix is dropped when it is sanitized.
 */
export const APP_ID_PREFIX = "grsmd-";

/** Summary: The id of a library's data block is the prefix and the library's name. */
export const DATA_ID_PREFIX = `${APP_ID_PREFIX}lib-`;

/** Summary: The libraries run on demand in the order they arrive (O2). */
export const LIBRARY_NAMES = Object.freeze(["mermaid", "hljs", "katex", "plantuml"]);

/**
 * Spec: INV-115 (2), 5.22.4. The data that runs only when first needed, after the
 * libraries in the file: never run early, not counted in 11-g.
 */
export const DICTIONARY_NAMES = Object.freeze(["spell"]);

/** Spec: INV-81, INV-115 (2). What the script of each name hands over (boot.ts provide). */
type LibraryByName = {
  mermaid: Mermaid;
  hljs: HLJSApi;
  katex: KatexLike;
  plantuml: { encode(text: string): string };
  spell: { packed: PackedDictionary };
};

/** Spec: INV-81. One of the things a script hands over; the name tells which (LibraryByName). */
export type Library = LibraryByName[keyof LibraryByName];

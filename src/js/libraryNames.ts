import type { RenderResult, SvgRenderOptions, renderErrorSvg } from "mermaid";
import type { DiagramDrawer } from "./classes/MermaidDrawer.ts";
import type { CodeColorizerPort, PlantUmlEncoderPort } from "./libraryPorts.ts";
import type { KatexLike } from "./lazyMath.ts";
import type { PackedDictionary } from "./spellPack.ts";

// Spec: INV-81.
// Why: The receiver (boot.ts), the loader (LibraryLoader) and the build (tools/fastStartup.mjs) share these names, so they sit in one place.

/**
 * Spec: INV-81 (5).
 * Summary: The sanitizer shall drop a document's own id that starts with this prefix.
 */
export const APP_ID_PREFIX = "grsmd-";

/** Summary: The id of a library's data block shall be the prefix and the library's name. */
export const DATA_ID_PREFIX = `${APP_ID_PREFIX}lib-`;

/** Summary: The list shall give the libraries that run on demand in the order they arrive (O2). */
export const LIBRARY_NAMES = Object.freeze(["mermaid", "hljs", "katex", "plantuml"]);

/** Spec: INV-129. */
export const WORKER_LIBRARY_NAME = "hljs";

/**
 * Spec: INV-115 (2), 5.22.4.
 * Why: A dictionary runs only when first needed and is not counted in 11-g, so it is not one of LIBRARY_NAMES.
 */
export const DICTIONARY_NAMES = Object.freeze(["spell"]);

/**
 * Spec: 5.28.
 * Summary: The type shall be what GRSMD uses of mermaid (src/js/lazy/mermaid.ts).
 */
export type MermaidLibrary = {
  /** Summary: The promise shall resolve when every kind of diagram is loaded, so that renderSync() can draw it. */
  ready: Promise<void>;
  renderSync: (text: string, options: SvgRenderOptions) => RenderResult;
  renderErrorSvg: typeof renderErrorSvg;
};

/**
 * Spec: INV-81, INV-115 (2).
 * Summary: The type shall map each name to what its script hands over (boot.ts provide).
 */
type LibraryByName = {
  mermaid: MermaidLibrary | DiagramDrawer; // Why: The script hands mermaid over, and the loader puts what draws with it in its place (5.28).
  hljs: CodeColorizerPort;
  katex: KatexLike;
  plantuml: PlantUmlEncoderPort;
  spell: { packed: PackedDictionary };
};

/**
 * Spec: INV-81.
 * Summary: The name of the library shall tell which of the values it is (LibraryByName).
 */
export type Library = LibraryByName[keyof LibraryByName];

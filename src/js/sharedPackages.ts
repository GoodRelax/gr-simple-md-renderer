// Spec: INV-81 (2), 5.17.2, 5.28.
// Why: mermaid itself cleans and splits its labels with DOMPurify and marked, so no class of the app can stand between them; the file keeps one copy of each package, which this module hands on.
import DOMPurify from "dompurify";
import { Marked } from "marked";

/** Summary: The type shall be the packages of the core that mermaid uses (vite.config.js, SHARED_PACKAGES). */
export type SharedPackages = { dompurify: typeof DOMPurify; marked: Pick<Marked, "lexer"> };

/**
 * Why: The marked is one that the extensions of the core do not touch.
 * @purity semi-pure-immutable
 */
export function sharedPackages(): SharedPackages {
  return { dompurify: DOMPurify, marked: new Marked() };
}

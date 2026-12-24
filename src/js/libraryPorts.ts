// Spec: 3.2, 5.16.7.
// Summary: The module shall hold the ports of the outside libraries, types only, which one class for each library implements.
// Why: The drawing code names what it needs in the app's words, so a new version of a library changes the class behind the port and nothing else.

import type { DocumentToken, DocumentTokens, LinkDefinitions } from "./documentTokens.ts";

/** Summary: MarkedParser shall implement the port, whose HTML is not sanitized yet and whose methods throw what the library throws. */
export interface MarkdownParserPort {
  /** Summary: The method shall return the blocks of a text without the tokens inside them, with the link definitions found (INV-41). */
  lexBlocks(src: string): DocumentTokens;
  lexFull(src: string): DocumentTokens;
  lexInline(src: string, links?: LinkDefinitions): DocumentToken[];
  walkTokens(tokens: DocumentToken[], fn: (token: DocumentToken) => void): void;
  documentHtml(src: string): string;
  /** Summary: The method shall return the HTML of one block, with the reference links of the whole document. */
  blockHtml(raw: string, links?: LinkDefinitions): string;
  /** Summary: The method shall return the HTML of an inline text, as a table cell holds one. */
  inlineHtml(src: string, links?: LinkDefinitions): string;
}

/** Summary: HljsColorizer shall implement the port, in the page and in the Worker (INV-129). */
export interface CodeColorizerPort {
  /** Summary: The method shall tell whether the library colors this language, by its name or by another name of it. */
  isKnownLanguage(language: string): boolean;
  /** Summary: The method shall return the language that the text looks like, or null. */
  detect(text: string): string | null;
  /** Summary: The method shall return the text as escaped HTML with the colors, or without them and with isFailed when the library gave up. */
  color(text: string, language: string): { html: string; isFailed: boolean };
  /** Summary: The method shall do, once a language, the work that the library leaves to the first text it colors in that language; the sample is such a text. */
  prepare(language: string, sample: string): void;
  /** Summary: The method shall tell whether the classes of a code block name a language, known or not, or no coloring. */
  hasLanguageName(block: HTMLElement): boolean;
  /** Summary: The method shall color a code block in the language that its classes name, and leave a block that it cannot color as it is. */
  colorBlock(block: HTMLElement): void;
}

/** Summary: DompurifyDocumentSanitizer shall implement the port. */
export interface DocumentSanitizerPort {
  /** Summary: The method shall have the function called for each element that stays, after its attributes were cleaned (INV-19). */
  checkElements(check: (element: Element) => void): void;
  /** Summary: The method shall return the HTML without what could run or restyle the app (OS-14). */
  sanitize(html: string): string;
}

/** Summary: DompurifyDiagramSanitizer shall implement the port. */
export interface DiagramSanitizerPort {
  /** Summary: The method shall return the drawing of a diagram as a fragment of SVG only, without what could run (5.28). */
  sanitize(markup: string): DocumentFragment;
}

/** Summary: The type shall be what one drawing gives: the content of the box (null: nothing could be drawn). */
export type Drawing = {
  content: DocumentFragment | null;
  /** Summary: The field shall make the placeholder of the images that wait for the consent. */
  held?: (redraw: (placeholder: HTMLElement) => void) => HTMLElement;
  error?: unknown;
};

/** Summary: MermaidDrawer shall implement the port, which MermaidRenderer draws with. */
export interface DiagramDrawer {
  /** Why: What is drawn at once needs no wait, so a print can take it (INV-132 (6)). */
  draw(source: string, box: HTMLElement, width: number, theme: string): Drawing | Promise<Drawing>;
}

/**
 * Spec: 5.28.
 * Summary: The port shall be what MermaidDrawer uses of mermaid, which openMermaid() makes (src/js/lazy/openMermaid.ts).
 */
export interface MermaidLibrary {
  /** Summary: The promise shall resolve when every kind of diagram is loaded, so that renderSync() can draw it. */
  ready: Promise<void>;
  /** Summary: The method shall return the picture as the text of an SVG that is not cleaned yet, and throw what mermaid throws. */
  renderSync(text: string, options: { id: string; config: { theme: "dark" | "default"; gantt?: { useWidth: number } } }): { svg: string };
  /** Summary: The method shall return the picture that tells of an error of renderSync(). */
  renderErrorSvg(error: unknown): string;
}

/** Summary: PlantUmlTextEncoder shall implement the port. */
export interface PlantUmlEncoderPort {
  /** Summary: The method shall return the source of a diagram as the PlantUML server reads it in a URL. */
  encode(text: string): string;
}

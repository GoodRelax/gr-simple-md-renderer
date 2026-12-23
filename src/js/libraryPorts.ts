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
  knows(language: string): boolean;
  /** Summary: The method shall return the language that the text looks like, or null. */
  detect(text: string): string | null;
  /** Summary: The method shall return the text as escaped HTML with the colors, or without them and with hasFailed when the library gave up. */
  color(text: string, language: string): { html: string; hasFailed: boolean };
  /** Summary: The method shall tell whether the classes of a code block name a language, known or not, or no coloring. */
  namesLanguage(block: HTMLElement): boolean;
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
  /** Summary: The method shall return the drawing of a diagram as a fragment without what could run and without images (5.28). */
  sanitize(markup: string): DocumentFragment;
}

/** Summary: PlantUmlTextEncoder shall implement the port. */
export interface PlantUmlEncoderPort {
  /** Summary: The method shall return the source of a diagram as the PlantUML server reads it in a URL. */
  encode(text: string): string;
}

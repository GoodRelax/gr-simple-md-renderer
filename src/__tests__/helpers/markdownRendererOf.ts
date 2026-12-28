import DompurifyDocumentSanitizer from "../../js/classes/DompurifyDocumentSanitizer.ts";
import HljsColorizer from "../../js/classes/HljsColorizer.ts";
import MarkdownRenderer from "../../js/classes/MarkdownRenderer.ts";
import PageBreakMarks from "../../js/classes/PageBreakMarks.ts";
import { imagePartsOf } from "./consentParts.ts";
import type MarkedParser from "../../js/classes/MarkedParser.ts";
import type { LazyMath } from "../../js/lazyMath.ts";
import type { CodeColorizerPort } from "../../js/libraryPorts.ts";

/**
 * Summary: The function shall make a renderer with the checks of a document, as main.ts does.
 * @param options - colorizer: null for a page where highlight.js has not run; appPartIds: the ids of the parts of the app (INV-140 (4))
 */
export function markdownRendererOf(
  preview: HTMLElement,
  parser: MarkedParser,
  { colorizer = new HljsColorizer(), sanitizer = new DompurifyDocumentSanitizer(), math = null, appPartIds = [] }: { colorizer?: CodeColorizerPort | null; sanitizer?: DompurifyDocumentSanitizer; math?: LazyMath | null; appPartIds?: Iterable<string> } = {},
): MarkdownRenderer {
  return new MarkdownRenderer(preview, parser, colorizer, sanitizer, {
    ...imagePartsOf(preview),
    appPartIds: new Set(appPartIds),
    pageBreakMarks: new PageBreakMarks(),
  }, math);
}

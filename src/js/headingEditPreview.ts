// Spec: INV-144, 5.11.
// Summary: The module shall measure the prospective Markdown document while the open field retains its focus and text.

import { hiddenKind } from "./classes/MarkdownBlockModel.ts";
import type MarkdownBlockModel from "./classes/MarkdownBlockModel.ts";
import { readHeadingPreviewContents, prepareHeadingPreviewContents, savedBlockHasHeading } from "./headingPreviewContents.ts";
import type BlockEditController from "./classes/BlockEditController.ts";

export type HeadingEditPreview = {
  root: HTMLElement;
  scrollTop: number;
  originalOf: (heading: HTMLElement) => Element | null;
  measureAt: (heading: HTMLElement) => Element;
};

/** Spec: INV-144, INV-19. @purity non-pure */
export function withHeadingEditPreview(
  editor: BlockEditController,
  model: MarkdownBlockModel,
  hasHeadings: () => boolean,
  read: (view: HeadingEditPreview) => number | null,
): number | null {
  const { preview, blockLocator, scrollMemento } = editor;
  const rendered = editor.drawing.rendering.getRenderedModel();
  const isUnchangedAndEmpty = model === rendered && !savedBlockHasHeading(preview) && !hasHeadings();
  if (isUnchangedAndEmpty) return null;
  const oldBlocks = new Map(rendered?.getBlocks().map(/** @purity pure */ (block) => [block.id, block]));
  const root = preview.cloneNode(false) as HTMLElement;
  const template = preview.ownerDocument.createElement("template");
  const originals = new WeakMap<Element, Element>();
  for (const block of model.getBlocks()) {
    const old = oldBlocks.get(block.id);
    const shown = blockLocator.getBlockElement(block.id);
    const hasSameSource = old?.raw === block.raw && old.type === block.type && rendered?.links === model.links;
    const html = hasSameSource && shown ? null : blockLocator.cachedBlockHtml(block, model.links);
    const canCopy = shown && (html === null || blockLocator.isShownHtml(block.id, html));
    const source = canCopy ? readHeadingPreviewContents(preview, shown) : null;
    const copy = source && shown ? shown.cloneNode(false) as HTMLElement : document.createElement("div");
    copy.classList.remove("md-block-editing");
    copy.classList.add("md-block");
    if (block.type === "table") copy.classList.add("md-block-table");
    if (source) {
      /** @purity non-pure */
      template.content.replaceChildren(...[...source.childNodes].map((node) => template.content.ownerDocument.importNode(node, true)));
    } else {
      const nextHtml = html ?? blockLocator.cachedBlockHtml(block, model.links);
      if (hiddenKind(block, nextHtml)) copy.classList.add("md-block-hidden");
      template.innerHTML = nextHtml;
    }
    prepareHeadingPreviewContents(template.content, source);
    copy.append(template.content);
    if (source) {
      [...copy.children].forEach(/** @purity non-pure */ (child, i) => originals.set(child, source.children[i]));
    }
    root.append(copy);
  }

  const scrollTop = scrollMemento.readScrollTop();
  /** @purity semi-pure-mutable */
  const originalOf = (heading: HTMLElement) => originals.get(heading) ?? null;
  const rect = preview.getBoundingClientRect();
  if (rect.width === 0 || !preview.isConnected) {
    return read({ root, scrollTop, originalOf, measureAt: (heading) => originalOf(heading) ?? heading });
  }

  const usesDocumentScroll = scrollMemento.isDocumentScrollUsed;
  root.inert = true;
  Object.assign(root.style, {
    position: "fixed",
    visibility: "hidden",
    boxSizing: "border-box",
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: usesDocumentScroll ? "auto" : `${rect.height}px`,
  });
  preview.after(root);
  try {
    if (!usesDocumentScroll) root.scrollTop = scrollTop;
    const nextScrollTop = usesDocumentScroll
      ? Math.min(scrollTop, Math.max(0, document.documentElement.scrollHeight - window.innerHeight + root.offsetHeight - preview.offsetHeight))
      : root.scrollTop;
    if (usesDocumentScroll) root.style.top = `${rect.top + scrollTop - nextScrollTop}px`;
    return read({ root, scrollTop: nextScrollTop, originalOf, measureAt: (heading) => heading });
  } finally {
    root.remove();
  }
}


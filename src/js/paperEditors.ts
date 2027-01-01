import { textOutsidePictures } from "./embeddedImages.ts";
import MarkdownBlockModel from "./classes/MarkdownBlockModel.ts";
import type { BlockLexer } from "./classes/MarkdownBlockModel.ts";

/**
 * Spec: FS-14, INV-151 (5).
 * Why: A text box has the height that its text needs on the screen, so on a narrower paper its last lines, and the words typed last, would be cut off.
 * @purity non-pure
 */
export function showEditorsOnPaper(preview: HTMLElement, model: MarkdownBlockModel | null = null, lex: BlockLexer | null = null): () => void {
  const pictureWrappers: Element[] = [];
  const texts: HTMLElement[] = [];
  for (const editor of preview.querySelectorAll<HTMLTextAreaElement>("textarea.md-block-editor")) {
    const wrapper = editor.closest(".md-block");
    const id = Number(wrapper?.getAttribute("data-block-id"));
    const index = model?.findIndexById(id) ?? -1;
    const original = model?.getBlocks()[index];
    const draft = editor.value;
    const isOriginal = original !== undefined && MarkdownBlockModel.toEditableText(original.raw) === draft;
    const ranges = isOriginal ? model?.pictureRanges : lex ? MarkdownBlockModel.fromBody(draft, lex).pictureRanges : null;
    const offset = isOriginal && ranges?.length ? model?.startOffsetOf(id) ?? 0 : 0;
    const printable = ranges?.length ? textOutsidePictures(draft, ranges, offset).map((part) => part.text).join("") : draft;
    const isOnlyPictureSource = printable !== draft && /^[ \t\r\n]*$/.test(printable);
    if (wrapper && isOnlyPictureSource) {
      wrapper.classList.add("grsmd-paper-picture-definition");
      pictureWrappers.push(wrapper);
      continue;
    }
    const text = document.createElement("div");
    const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(editor);
    Object.assign(text.style, { fontFamily, fontSize, fontWeight, lineHeight });
    text.className = "grsmd-paper-text";
    text.hidden = true;
    text.textContent = printable;
    editor.after(text);
    texts.push(text);
  }
  /** @purity non-pure */
  return () => {
    for (const text of texts) text.remove();
    for (const wrapper of pictureWrappers) wrapper.classList.remove("grsmd-paper-picture-definition");
  };
}

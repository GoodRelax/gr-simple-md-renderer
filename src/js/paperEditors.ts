/**
 * Spec: FS-14.
 * Summary: The function shall put the whole text of each open block editor beside it for the paper (print.css), and return the step that takes this back.
 * Why: A text box has the height that its text needs on the screen, so on a narrower paper its last lines, and the words typed last, would be cut off.
 * @purity non-pure
 */
export function showEditorsOnPaper(preview: HTMLElement): () => void {
  /** @purity non-pure */
  const texts = [...preview.querySelectorAll<HTMLTextAreaElement>("textarea.md-block-editor")].map((editor) => {
    const text = document.createElement("div");
    const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(editor);
    Object.assign(text.style, { fontFamily, fontSize, fontWeight, lineHeight });
    text.className = "grsmd-paper-text";
    text.hidden = true;
    text.textContent = editor.value;
    editor.after(text);
    return text;
  });
  /** @purity non-pure */
  return () => {
    for (const text of texts) text.remove();
  };
}

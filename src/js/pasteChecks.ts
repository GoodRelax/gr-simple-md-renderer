// Spec: INV-81.
// Summary: The module shall tell whether a pasted text starts a document.

/**
 * Summary: The function shall return true when the top editor is empty and the text is not blank, and the caller checks the initial state.
 * @purity pure
 */
export function canPasteStartDocument(editorValue: string, text: string): boolean {
  return editorValue.trim() === "" && text.trim() !== "";
}

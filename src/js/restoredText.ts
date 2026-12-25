// Spec: INV-21 (18).
// Summary: The module shall let the browser put back into #editor what the user typed there when the page comes again (Back, or a reload in Firefox), and keep the text of a document from coming back.
// Why: Chromium looks at autocomplete when the page is left, but Firefox only when it reads the page, and WebKit puts the text back in any case. So a hidden field (#editorTextOwner), which the browser puts back together with #editor, tells whose text that is.
// Why: Chromium tells the fields apart by their names, and puts the text of another field without a name into #editor when it kept none of #editor, so the two fields have names.

const OF_DOCUMENT = "document";

/**
 * Spec: INV-21 (18).
 * Summary: The function shall let the browser keep the text of #editor for the next time the page comes, or not.
 * @purity non-pure
 * @param owner - #editorTextOwner
 * @param isKept - true for a text of the user that is not displayed yet, false for the text of a document
 */
export function letBrowserKeepText(editor: HTMLTextAreaElement, owner: HTMLInputElement, isKept: boolean) {
  owner.value = isKept ? "" : OF_DOCUMENT;
  if (isKept) editor.removeAttribute("autocomplete");
  else editor.setAttribute("autocomplete", "off");
}

/**
 * Spec: INV-21 (18).
 * Summary: The function shall empty #editor when the browser put the text of a document back into it.
 * Why: The page has no document then, so the next dropped file would ask about a text that the user did not type.
 * @purity non-pure
 */
export function dropKeptDocumentText(editor: HTMLTextAreaElement | null, owner: HTMLInputElement | null) {
  if (!editor || owner?.value !== OF_DOCUMENT) return;
  owner.value = "";
  editor.value = "";
}

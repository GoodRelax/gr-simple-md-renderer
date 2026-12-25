// Spec: INV-21 (18).
// Summary: The module shall keep the browser from storing what a text field of the app holds, and so from putting it back when the page comes again.
// Why: The README promises that nothing is stored, and Firefox writes the texts of the fields into its session files on the disk.

// Summary: The constant shall hold the id of the empty form of index.html that says autocomplete="off".
const FORM_ID = "unkeptText";

/**
 * Spec: INV-21 (18).
 * Summary: The function shall mark a text field that the app makes, as index.html marks #editor.
 * Why: Chromium and Firefox look at the autocomplete of a textarea, but WebKit only at that of the form that the textarea belongs to.
 * @purity non-pure
 */
export function keepTextFromBrowser(field: HTMLTextAreaElement) {
  field.setAttribute("autocomplete", "off");
  field.setAttribute("form", FORM_ID);
}

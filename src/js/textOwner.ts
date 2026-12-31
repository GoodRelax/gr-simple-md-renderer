/**
 * Spec: INV-55 (6), 5.14.11.
 * Summary: The function shall tell whether the text of an editor belongs to the document that is there now.
 * Why: A document takes the place of another before the editors of the other one have ended, and when their end throws they stay, so each way from an editor into the document asks here first; else the old text would go into the new file.
 * @purity pure
 * @param openedOn - the number of the document that the editor was opened on, or null for none
 * @param now - the number of the document that is there now, or null for none
 */
export function isTextOfDocument(openedOn: number | null, now: number | null): boolean {
  return openedOn === now;
}

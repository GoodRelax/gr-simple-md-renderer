/**
 * Spec: INV-55 (6), 5.14.11, CON-03.
 * Summary: The function shall tell whether the text of an editor belongs to the document that is there now, and write the name of the editor to the console when it does not.
 * Why: A document takes the place of another before the editors of the other one have ended, and when their end throws they stay, so each way from an editor into the document asks here first; else the old text would go into the new file.
 * @purity non-pure
 * @param editor - a fixed name of the program
 * @param openedOn - the number of the document that the editor was opened on, or null for none
 * @param now - the number of the document that is there now, or null for none
 */
export function isTextOfDocument(editor: string, openedOn: number | null, now: number | null): boolean {
  if (openedOn === now) return true;
  console.error(`The text of ${editor} was not taken: it is of document ${openedOn}, and document ${now} is there`);
  return false;
}

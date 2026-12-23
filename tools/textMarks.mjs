// Spec: CON-18, 5.2.1.
// Why: A text or a file that names a screen part shall take the name by its ID, so that a changed name is one changed row of the original.
//
// A mark is "{{TXT-16 Edit}}": the ID is what counts, and the word after it is a copy for the reader, which tools/uiTexts.mjs keeps equal to the original.

const MARK = /\{\{((?:TXT|TRM)-[1-9]\d*)(?: ([^{}]*))?\}\}/g;

/**
 * Summary: The function shall return the IDs of the marks of a text, in order.
 * @param {string} text
 * @returns {string[]}
 * @purity pure
 */
export function markedIds(text) {
  return [...text.matchAll(MARK)].map((match) => match[1]);
}

/**
 * Summary: The function shall return the text with each mark replaced by the name that its ID stands for.
 * @param {string} text
 * @param {(id: string, index: number) => string} nameOf - gets the place of the mark too, and throws on an ID it does not know
 * @returns {string}
 * @purity semi-pure-immutable
 */
export function expandMarks(text, nameOf) {
  return text.replace(MARK, (_mark, id, _copy, index) => nameOf(id, index));
}

/**
 * Summary: The function shall return the text with the reader's copy of each mark written again from its ID.
 * @param {string} text
 * @param {(id: string, index: number) => string} nameOf
 * @returns {string}
 * @purity semi-pure-immutable
 */
export function refreshMarks(text, nameOf) {
  return text.replace(MARK, (_mark, id, _copy, index) => `{{${id} ${nameOf(id, index)}}}`);
}

/**
 * Summary: The function shall return the text with each mark replaced by the copy it holds.
 * Why: The checks keep the copy equal to the original, so a reader of one file needs no other file.
 * @param {string} text
 * @returns {string}
 * @purity pure
 */
export function readMarks(text) {
  return text.replace(MARK, (_mark, _id, copy) => copy ?? "");
}

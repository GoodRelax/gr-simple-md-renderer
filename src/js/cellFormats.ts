// Spec: INV-62.
// Summary: The module shall tell whether the HTML of a table cell holds texts and the elements of the formats only.

// Why: DOMPurify drops an HTML comment, so the cell's HTML still matches and a WYSIWYG cell would lose the comment when written (review CR-2).
export const HTML_COMMENT = "<!--";

// Why: These are the elements, with the attributes each may have, that a cell may be written with to open as rendered in another nesting (X02); any other (a title on strong, a class) would be lost (CR-3).
const FORMAT_ATTRIBUTES: ReadonlyMap<string, readonly string[]> = new Map([["strong", []], ["b", []], ["em", []], ["i", []], ["br", []], ["a", ["href", "title"]], ["span", ["style"]]]);

/**
 * Summary: The function shall tell whether the HTML of a cell before its cleaning holds nothing but texts and the elements of the formats, with the attributes that the normal form keeps.
 * Why: A tag such as <?x> or <!x> is a comment for the browser.
 * @purity pure
 */
export function hasOnlyFormatElements(html: string): boolean {
  const template = document.createElement("template");
  template.innerHTML = html;
  if (template.innerHTML.includes(HTML_COMMENT)) return false;
  /** @purity pure */
  return [...template.content.querySelectorAll("*")].every((el) => {
    const allowed = FORMAT_ATTRIBUTES.get(el.localName);
    return allowed !== undefined && el.getAttributeNames().every((name) => allowed.includes(name));
  });
}

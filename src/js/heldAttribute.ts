/**
 * Summary: The function shall return the step that gives the attribute of the element its value of now again.
 * @purity semi-pure-mutable
 */
export function holdAttribute(element: Element, name: string): () => void {
  const value = element.getAttribute(name);
  /** @purity non-pure */
  return () => {
    element.setAttribute(name, value ?? ""); // Why: WebKit keeps an empty style attribute when one that a script wrote is only removed.
    if (value === null) element.removeAttribute(name);
  };
}
